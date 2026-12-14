import { join, resolve } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { withMcp } from './mcp-client.mjs'

const range = (x, min, max) => Number.isInteger(x) && x >= min && x <= max
export function plan(url, size = '1366x768', steps = []) {
  const { protocol, hostname, username, password } = new URL(url)
  if (
    !['http:', 'https:'].includes(protocol) ||
    username ||
    password ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(hostname)
  )
    throw Error('로컬 테스트 URL만 입력하세요')
  const match = /^(\d+)x(\d+)$/.exec(size)
  const width = Number(match?.[1]),
    height = Number(match?.[2])
  if (!range(width, 240, 4096) || !range(height, 200, 4096)) throw Error('Invalid viewport')
  if (!Array.isArray(steps) || steps.length > 60) throw Error('Expected up to 60 steps')
  for (const step of steps) {
    if (!step || Object.keys(step).length !== 1) throw Error('One action per step')
    const [k, v] = Object.entries(step)[0]
    if (k === 'wait' && range(v, 1, 30)) continue
    if (
      k === 'click' &&
      Array.isArray(v) &&
      v.length === 2 &&
      range(v[0], 0, width - 1) &&
      range(v[1], 0, height - 1)
    )
      continue
    if (k === 'key' && typeof v === 'string' && /^[\w+ -]{1,48}$/.test(v)) continue
    if (k === 'shot' && typeof v === 'string' && /^[a-z0-9][a-z0-9_-]{0,40}$/.test(v)) continue
    if (['expect', 'select'].includes(k) && typeof v === 'string' && v.length && v.length <= 200) continue
    throw Error('Invalid step: ' + k)
  }
  const shots = steps.flatMap((step) => (step.shot ? [step.shot] : []))
  if (new Set([...shots, 'final']).size !== shots.length + 1) throw Error('Duplicate or reserved shot name')
  return { url, width, height, steps }
}

const pageStats = String(() => {
  const visible = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
  const rect = (el) => {
    const { x, y, width, height } = el.getBoundingClientRect()
    return { x, y, width, height }
  }
  const buttons = Array.from(document.querySelectorAll('button,[role=button],a[href]')).filter(visible)
  return {
    documentWidth: document.documentElement.scrollWidth,
    viewport: [innerWidth, innerHeight],
    lang: document.documentElement.lang,
    canvases: Array.from(document.querySelectorAll('canvas')).filter(visible).map(rect),
    buttons: buttons.length,
    pressed: buttons
      .filter((el) => el.getAttribute('aria-pressed') === 'true')
      .map((el) => buttons.indexOf(el)),
    controls: buttons.slice(0, 80).map((el) => ({
      box: rect(el),
      type: el.tagName,
      fontSize: getComputedStyle(el).fontSize,
      overflow: el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1,
      disabled: el.matches(':disabled,[aria-disabled=true]'),
    })),
  }
})
export async function capture(recipe, job, output) {
  const cwd = resolve(output)
  await mkdir(cwd, { recursive: false })
  const { url, width, height, steps } = job
  return withMcp(
    recipe,
    async ({ call, server }) => {
      const images = []
      const text = async (name, args) =>
        (await call(name, args)).content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('\n')
      const shot = async (label) => {
        const filename = label + '.png'
        await call('browser_take_screenshot', { filename, type: 'png', scale: 'css' })
        const data = await readFile(join(cwd, filename))
        if (
          data.readUInt32BE(0) !== 0x89504e47 ||
          data.readUInt32BE(16) !== width ||
          data.readUInt32BE(20) !== height
        )
          throw Error('Unexpected screenshot resolution')
        const stats = await text('browser_evaluate', { function: pageStats })
        const json = stats.match(/### Result\s+([\s\S]*?)(?=\n### |$)/)?.[1]
        if (!json) throw Error('Missing page metrics')
        images.push({ filename, metrics: JSON.parse(json) })
      }
      await call('browser_resize', { width, height })
      await call('browser_navigate', { url })
      for (const step of steps) {
        if (step.key) await call('browser_press_key', { key: step.key })
        if (step.select) await call('browser_click', { target: step.select })
        if (step.click) await call('browser_mouse_click_xy', { x: step.click[0], y: step.click[1] })
        if (step.wait) await call('browser_wait_for', { time: step.wait })
        if (step.expect) await call('browser_wait_for', { text: step.expect })
        if (step.shot) await shot(step.shot)
      }
      await shot('final')
      const errors = await text('browser_console_messages', { level: 'error' })
      const report = { server, origin: new URL(url).origin, width, height, images, errors }
      await writeFile(join(cwd, 'capture.json'), JSON.stringify(report, null, 2), { flag: 'wx' })
      return report
    },
    { cwd },
  )
}
