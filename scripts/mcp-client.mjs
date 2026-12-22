import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

const { name, version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

// A short-lived stdio *client*. No socket, shell or extra MCP server to register.
export async function withMcp(recipe, work, { cwd, timeout = 60000 } = {}) {
  const child = spawn(recipe.command, recipe.args, {
    cwd,
    windowsHide: true,
    env: { ...process.env, ...recipe.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const closed = once(child, 'close').catch(() => {})
  let seq = 0,
    errText = '',
    failure
  const awaiting = new Map()
  function fail(error) {
    failure ??= error
    for (const pending of awaiting.values()) pending.reject(failure)
    awaiting.clear()
  }
  child.stderr.setEncoding('utf8').on('data', (chunk) => {
    errText = (errText + chunk).slice(-1200)
  })
  child.on('error', fail)
  child.stdin.on('error', fail)
  child.on('close', (code) => fail(Error('MCP exited ' + code + ' ' + errText.trim())))
  function send(fields) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...fields }) + '\n')
  }
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  lines.on('line', (line) => {
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      return fail(Error('MCP stdout에 잘못된 JSON이 있습니다'))
    }
    if (!msg || msg.jsonrpc !== '2.0') return fail(Error('Invalid JSON-RPC response'))
    if (msg.method) {
      if (msg.id != null)
        send(
          msg.method === 'ping'
            ? { id: msg.id, result: {} }
            : { id: msg.id, error: { code: -32601, message: 'Unsupported client request' } },
        )
      return
    }
    const task = awaiting.get(msg.id)
    if (!task) return
    awaiting.delete(msg.id)
    if (msg.error) task.reject(Error(msg.error.message))
    else task.resolve(msg.result)
  })
  async function request(method, params = {}) {
    if (failure) throw failure
    const id = ++seq
    const timer = setTimeout(() => fail(Error('MCP timeout: ' + method)), timeout)
    try {
      return await new Promise((resolve, reject) => {
        awaiting.set(id, { resolve, reject })
        send({ id, method, params })
      })
    } finally {
      clearTimeout(timer)
      awaiting.delete(id)
    }
  }
  try {
    const init = await request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name, version },
    })
    if (
      !['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'].includes(init.protocolVersion) ||
      !init.capabilities?.tools
    )
      throw Error('MCP tools not supported: ' + init.protocolVersion)
    send({ method: 'notifications/initialized' })
    async function list() {
      let cursor
      const tools = []
      do {
        const page = await request('tools/list', cursor ? { cursor } : {})
        tools.push(...page.tools)
        cursor = page.nextCursor
        if (tools.length > 500) throw Error('Unexpected tool count')
      } while (cursor)
      return tools
    }
    async function call(name, args = {}) {
      const result = await request('tools/call', { name, arguments: args })
      const message =
        result.content
          ?.filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('\n') ?? ''
      let payload = result.structuredContent
      if (name === 'execute_blender_code' && !payload?.status && message.trim().startsWith('{')) {
        payload = JSON.parse(message)
      }
      if (result.isError || /^### Error\b/m.test(message) || payload?.status === 'error')
        throw Error(name + ': ' + String(payload?.message || message).slice(0, 1000))
      if (name === 'execute_blender_code' && payload?.status !== 'ok')
        throw Error('Unexpected Blender response')
      return result
    }
    return await work({ call, list, server: init.serverInfo })
  } finally {
    child.stdin.end()
    const finished = await Promise.race([closed.then(() => true), delay(3500, false, { ref: false })])
    if (!finished) {
      child.kill()
      await Promise.race([closed, delay(2000, undefined, { ref: false })])
    }
    lines.close()
  }
}
