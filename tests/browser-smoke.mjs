import { readFile, mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { launch } from '../integrations/playwright/index.mjs'
import { capture, plan } from '../scripts/capture.mjs'

const recipe = await launch(process.env.DESIGN_MASTER_HOME || join(homedir(), '.design-master'))
const out = process.argv[2] ? resolve(process.argv[2]) : await mkdtemp(join(tmpdir(), 'dm-board-'))
await mkdir(out, { recursive: true })
const html = await readFile(new URL('../templates/design/ice-brief.html', import.meta.url))
const steps = JSON.parse(await readFile(new URL('./board-steps.json', import.meta.url)))
const server = createServer((req, res) => {
  if (req.url !== '/') return res.writeHead(204).end()
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html)
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  for (const size of ['1366x768', '1920x1080', '390x844']) {
    const job = plan('http://127.0.0.1:' + server.address().port + '/', size, steps)
    const report = await capture(recipe, job, join(out, size))
    assert.equal(report.images.length, 2)
    assert.match(report.errors, /Errors: 0\b/)
    assert.equal(report.images[0].metrics.pressed.length, 2)
    assert.equal(report.images[1].metrics.pressed.length, 3)
    assert.notDeepEqual(report.images[0].metrics.pressed, report.images[1].metrics.pressed)
    for (const { metrics } of report.images) {
      assert.ok(metrics.documentWidth <= job.width)
      assert.ok(metrics.buttons >= 7)
    }
    assert.notDeepEqual(
      await readFile(join(out, size, 'before.png')),
      await readFile(join(out, size, 'final.png')),
    )
    console.log(size, report.errors.slice(0, 160), report.images[1].metrics.viewport)
  }
  console.log(out)
} finally {
  server.close()
}
