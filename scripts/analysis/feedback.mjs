import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { readPng } from './compare.mjs'
import { encodePng } from './png.mjs'
import { readManifest } from './manifest.mjs'

const usage = `node scripts/analysis/feedback.mjs make PUBLIC_DIR --task "TASK" --out NEW_DIR
node scripts/analysis/feedback.mjs collect SET.json ANSWER.json [ANSWER.json ...]`
const digest = data => createHash('sha256').update(data).digest('hex')
const roles = { user: '사용자', expert: '디자인 전문가', synthetic: '모의 시험·AI' }
const statuses = { clear: '다음 행동이 분명함', unsure: '확신하기 어려움', blocked: '막힘' }
const decisions = { tie: '동률', none: '모두 부적합', unsure: '판단 보류' }
const validText = (s, max = 500) => typeof s === 'string' && s.length <= max && s.trim().length > 0
const validCase = name => /^[a-z][a-z0-9_-]{0,31}$/i.test(name)
const labelsFor = n => [...'ABCD'].slice(0, n)

function loadPublic(dir) {
  const root = resolve(dir)
  if (!lstatSync(root).isDirectory()) throw Error('Expected the public directory from directions.mjs')
  const names = readdirSync(root).filter(f => f.toLowerCase().endsWith('.png'))
  const inputs = new Set(names)
  // A condition named "dark-gray" also produces a sheet named "dark-gray.png".
  const cases = names.filter(f => f.endsWith('-gray.png')).map(f => f.slice(0, -9))
    .filter(name => inputs.has(name + '-A.png')).sort()
  if (!cases.length || cases.length > 12 || cases.some(name => !validCase(name)))
    throw Error('Expected 1–12 comparison sets from directions.mjs')
  const count = names.length / cases.length - 2
  if (!Number.isInteger(count) || count < 2 || count > 4) throw Error('Expected 2–4 candidates in each set')
  const labels = labelsFor(count)
  let remaining = 36000000
  const views = cases.map(name => {
    inputs.delete(name + '-gray.png')
    if (!inputs.delete(name + '.png')) throw Error('Missing comparison sheet')
    let size
    const images = labels.map(label => {
      const filename = name + '-' + label + '.png'
      if (!inputs.delete(filename)) throw Error('Missing comparison image')
      const path = join(root, filename)
      const stat = lstatSync(path)
      if (!stat.isFile() || stat.nlink !== 1) throw Error('Expected unlinked public images')
      const image = readPng(path)
      const dimensions = image.width + ' × ' + image.height
      size ??= dimensions
      if (size !== dimensions) throw Error('Image sizes differ within a case')
      remaining -= image.width * image.height
      if (remaining < 0) throw Error('More than 36 million pixels across cases')
      // Re-encode so ancillary chunks and invisible RGB cannot identify a contributor.
      for (let i = 0; i < image.data.length; i += 4) {
        if (!image.data[i + 3]) image.data.fill(0, i, i + 3)
      }
      return encodePng(image)
    })
    return { name, size, images }
  })
  return { views, labels }
}

function fields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || keys.some(k => !Object.hasOwn(value, k)))
    throw Error('Missing or unexpected fields')
}

function setId(set) {
  fields(set, ['version', 'round', 'task', 'cases'])
  if (set.version !== 1 || typeof set.round !== 'string' || !/^[0-9a-f-]{36}$/.test(set.round) ||
      !validText(set.task) || !Array.isArray(set.cases) ||
      !set.cases.length || set.cases.length > 12) throw Error('Invalid review set')
  const count = set.cases[0]?.images?.length
  const names = new Set()
  for (const view of set.cases) {
    fields(view, ['name', 'images'])
    if (typeof view.name !== 'string' || !validCase(view.name) || names.has(view.name) ||
        !Array.isArray(view.images) || count < 2 || count > 4 || view.images.length !== count ||
        view.images.some(hash => typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)))
      throw Error('Invalid review case')
    names.add(view.name)
  }
  return digest(JSON.stringify(set))
}

export function collect(set, answers) {
  const id = setId(set)
  const labels = labelsFor(set.cases[0].images.length)
  const ids = new Set()
  const choices = [...labels, ...Object.keys(decisions)]
  const groups = Object.fromEntries(Object.keys(roles).map(role =>
    [role, { counts: Object.fromEntries(choices.map(k => [k, 0])), responses: [] }]))
  if (!answers.length || answers.length > 200) throw Error('Expected 1–200 responses')
  for (const answer of answers) {
    fields(answer, ['setId', 'responseId', 'role', 'observations', 'choice', 'reason'])
    if (answer.setId !== id) throw Error('Response belongs to another task or image set')
    if (typeof answer.responseId !== 'string' || !/^[0-9a-f]{32}$/.test(answer.responseId))
      throw Error('Invalid response ID')
    if (ids.has(answer.responseId)) throw Error('Duplicate response ID')
    ids.add(answer.responseId)
    if (!Object.keys(roles).includes(answer.role) || !choices.includes(answer.choice) || !validText(answer.reason))
      throw Error('Invalid role, choice or reason')
    fields(answer.observations, labels)
    for (const views of Object.values(answer.observations)) {
      fields(views, set.cases.map(view => view.name))
      for (const item of Object.values(views)) {
        fields(item, ['first', 'action', 'status', 'issue'])
        if (!validText(item.first) || !validText(item.action) || !Object.keys(statuses).includes(item.status) ||
            typeof item.issue !== 'string' || item.issue.length > 500 ||
            (item.status !== 'clear' && !item.issue.trim())) throw Error('Incomplete observation')
      }
    }
    const group = groups[answer.role]
    group.counts[answer.choice]++
    group.responses.push(answer)
  }
  return { setId: id, task: set.task, labels, cases: set.cases.map(c => c.name), selfReported: true, groups }
}

// Serialized into the offline document. Keep participant answers in this page until download.
function reviewPage(setId, labels, cases) {
  const form = document.querySelector('form')
  const message = document.querySelector('output')
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
  const zoom = document.querySelector('dialog')
  for (const button of form.querySelectorAll('button.preview')) {
    button.onclick = () => {
      const image = button.querySelector('img')
      zoom.querySelector('h2').textContent = image.alt
      const viewport = zoom.querySelector('figure')
      viewport.replaceChildren(image.cloneNode())
      zoom.showModal()
      viewport.scrollTo(0, 0)
      viewport.focus({ preventScroll: true })
    }
  }
  const validate = () => {
    message.textContent = ''
    for (const key of labels) {
      for (const view of cases) {
        const prefix = key + '-' + view + '-'
        const required = form.elements[prefix + 'status'].value !== 'clear'
        const details = form.elements[prefix + 'issue']
        details.required = required
        details.parentElement.hidden = !required && !details.value
      }
    }
    for (const field of form.querySelectorAll('textarea')) {
      field.setCustomValidity(field.required && !field.value.trim() ? '내용을 입력해 주세요.' : '')
    }
  }
  form.addEventListener('input', validate)
  form.addEventListener('change', validate)
  validate()
  form.onsubmit = event => {
    event.preventDefault()
    validate()
    if (!form.reportValidity()) return
    const data = new FormData(form)
    const observations = {}
    for (const key of labels) {
      observations[key] = {}
      for (const view of cases) {
        const value = field => data.get(key + '-' + view + '-' + field).trim()
        observations[key][view] = { first: value('first'), action: value('action'), status: value('status'), issue: value('issue') }
      }
    }
    const answer = { setId, responseId: id, role: data.get('role'), observations,
      choice: data.get('choice'), reason: data.get('reason').trim() }
    const link = document.createElement('a')
    link.download = 'feedback-' + id + '.json'
    link.href = URL.createObjectURL(new Blob([JSON.stringify(answer, null, 2)], { type: 'application/json' }))
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    message.textContent = '다운로드 목록에서 응답 파일을 확인하세요.'
  }
}

function render(set, labels, views) {
  const task = set.task.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const options = values => Object.entries(values).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')
  const blocks = labels.map((key, i) => `
    <section aria-label="시안 ${key}">
      <h2>시안 ${key}</h2>
      <div class="images">${views.map(({ name, size, images }) => `
        <div role="group" aria-label="시안 ${key} · ${name}">
        <button class="preview" type="button" aria-label="시안 ${key} ${name} 원본 크기">
          <img alt="시안 ${key} · ${name}" src="data:image/png;base64,${images[i].toString('base64')}">
          <span>${name} · ${size} <b aria-hidden="true">↗</b></span>
        </button>
        <label>가장 먼저 보인 것<textarea rows="1" name="${key}-${name}-first" maxlength="500" required></textarea></label>
        <label>다음에 할 행동과 그 단서<textarea rows="1" name="${key}-${name}-action" maxlength="500" required></textarea></label>
        <label>과제를 보고 느낀 점<select name="${key}-${name}-status" required>
          <option value="">선택</option>${options(statuses)}</select></label>
        <label>막히거나 헷갈린 위치와 이유<textarea name="${key}-${name}-issue" maxlength="500"></textarea></label>
        </div>`).join('')}</div>
    </section>`).join('')
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>시안 비교</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#faf9f4;color:#182d2a;font:16px/1.55 system-ui,sans-serif;word-break:keep-all;overflow-wrap:anywhere}
main{max-width:1136px;margin:auto;padding:clamp(16px,4vw,48px)}
h1,h2,p,figure{margin:0}h1{font-size:clamp(23px,3vw,36px);line-height:1.34;letter-spacing:-.035em}
h2{font-size:22px;letter-spacing:-.02em}p{color:#435b55;font-size:15px;margin-top:12px}
section,footer{margin-top:36px;padding-top:18px;border-top:1px solid #8c9b94}
.images,.fields{display:grid;gap:18px;margin-top:16px;align-items:start}
.images{grid-template-columns:repeat(auto-fit,minmax(min(100%,370px),1fr))}
.fields{grid-template-columns:repeat(2,minmax(0,1fr))}
label{display:block;font-weight:600}[hidden]{display:none!important}.images label{margin-top:14px}
button,textarea,select{font:inherit;font-weight:400;color:inherit;background:white;border:1px solid #6f837b;border-radius:4px;padding:10px}
button{cursor:pointer;min-height:44px}
select,textarea{display:block;margin-top:6px;width:100%}textarea{resize:vertical}
:focus-visible{outline:3px solid #b53b1c;outline-offset:3px}
.preview{width:100%;padding:0;border:0;overflow:hidden;background:#ebeae3;cursor:zoom-in}
.preview img{max-width:100%;max-height:65vh;display:block;margin:auto}
.preview span{display:flex;justify-content:space-between;padding:10px 14px;background:#e2e7df;font-size:14px}
.preview:hover span{background:#cfded3}
:required:is(textarea,select):user-invalid{border-color:#a52319}
label:has(textarea[name$="-issue"]:optional){color:#506159}
label:has(textarea[name$="-issue"]:optional):before{content:"(선택) ";font-weight:400}
footer>label,footer button{margin-top:18px}
footer button,dialog button{background:#164f43;color:white;padding-inline:22px;border:0}
footer button:hover,dialog button:hover{background:#0b342c}
output{display:block;margin-top:8px}
dialog{width:96vw;max-width:96vw;border:0;padding:16px;color:inherit}
dialog::backdrop{background:#0d2224ba}
header{display:flex;justify-content:space-between;align-items:center;gap:14px}
figure{max-height:72vh;overflow:auto;margin-top:14px}figure img{display:block}
@media(max-width:650px){.fields{grid-template-columns:1fr;gap:12px}footer button{width:100%}}
</style></head>
<body><main>
<h1>${task}</h1>
<p>정지 화면을 보고 답해 주세요. 이미지를 선택하면 원본 크기로 볼 수 있습니다. 개인 정보는 적지 마세요.</p>
<noscript>파일을 저장하려면 자바스크립트를 켜세요.</noscript>
<form autocomplete="off">${blocks}
<footer><h2>비교 결과</h2>
<div class="fields">
<label>과제에 가장 적합한 시안<select name="choice" required><option value="">선택</option>
${labels.map(key => `<option value="${key}">시안 ${key}</option>`).join('')}${options(decisions)}</select></label>
<label>응답자 구분<select name="role" required><option value="">선택</option>${options(roles)}</select></label>
</div>
<label>그렇게 판단한 근거<textarea name="reason" maxlength="500" required></textarea></label>
<button type="submit">응답 파일 저장</button><output aria-live="polite"></output>
</footer></form>
<dialog aria-labelledby="picture"><header><h2 id="picture"></h2><button type="button" onclick="this.closest('dialog').close()">닫기</button></header>
<figure tabindex="0" aria-label="원본 크기 보기"></figure></dialog>
</main><script>(${reviewPage})('${setId(set)}',${JSON.stringify(labels)},${JSON.stringify(views.map(v => v.name))})</script></body></html>`
}

export function make(dir, task, out) {
  if (!validText(task) || !out?.trim()) throw Error(usage)
  const { views, labels } = loadPublic(dir)
  const set = { version: 1, round: randomUUID(), task: task.trim(),
    cases: views.map(v => ({ name: v.name, images: v.images.map(digest) })) }
  const html = render(set, labels, views)
  const folder = resolve(out)
  mkdirSync(folder)
  const page = join(folder, 'review.html')
  const manifest = join(folder, 'set.json')
  writeFileSync(page, html, { flag: 'wx', mode: 0o600 })
  writeFileSync(manifest, JSON.stringify(set, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  return { page, manifest, setId: setId(set) }
}

function read(path) {
  try {
    const stat = lstatSync(path)
    if (stat.isFile() && stat.nlink === 1) return readManifest(path, 512 * 1024)
  } catch {
    // JSON.parse errors may quote private response text. Never echo the input or filename.
  }
  throw Error('Expected an unlinked UTF-8 JSON file up to 512 KiB with unique keys')
}

const entry = process.argv[1]
if (entry && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const { positionals, values } = parseArgs({ allowPositionals: true, options: {
      task: { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean' },
    } })
    const [action, path, ...answers] = positionals
    if (values.help) console.log(usage)
    else if (action === 'make' && path && !answers.length)
      console.log(JSON.stringify(make(path, values.task, values.out)))
    else if (action === 'collect' && path && answers.length && answers.length <= 200 && !Object.keys(values).length)
      console.log(JSON.stringify(collect(read(path), answers.map(read)), null, 2))
    else throw Error(usage)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
