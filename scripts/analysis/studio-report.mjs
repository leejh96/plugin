// Static local report. Image paths are generated case IDs, never inspected page URLs.
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
const labels = { captured: '수집 완료', failed: '불일치', unverified: '미검증' }
const signals = { badge: '배지', rounded: '둥근 모서리', gradient: '그라데이션', card: '카드', longCopy: '긴 설명' }
const format = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
  ? escape(value.slice(0, 8)) + '…' : escape(value)

function describe(row, patterns) {
  const { id, profile, status, parity, screen } = row
  const notes = []
  const add = text => notes.push('<li>' + escape(text) + '</li>')
  if (row.stage) add('수집 중단 · ' + row.stage)
  if (row.overflow) add('문서 가로 넘침')
  if (row.incompleteImages) add('화면에서 읽지 못한 이미지 ' + row.incompleteImages + '개')
  if (row.errors || row.blocked) add('페이지 오류 및 요청 실패 ' + row.errors + '건 · 차단 ' + row.blocked + '건')
  if (row.environmentMismatch?.length) add('실행 환경 불일치 · ' + row.environmentMismatch.join(', '))
  for (const item of (parity?.unverified ?? row.unresolved ?? []).slice(0, 6))
    add([item.id, item.field, item.reason].join(' · '))
  if (parity) {
    add('대조한 속성 ' + parity.checked + '개 · 불일치 ' + parity.differences.length +
      '개 · 승인 예외 ' + parity.exceptions.length + '개 · 미확인 ' + parity.unverified.length + '개')
    for (const item of parity.differences.slice(0, 8))
      notes.push('<li><strong>' + escape(item.id + ' / ' + item.field) + '</strong> ' +
        format(item.expected) + ' → ' + format(item.actual) + '</li>')
  }
  if (screen && patterns.length) {
    const candidates = Object.entries(patterns[screen - 1].signals).map(([key, item]) =>
      (signals[key] ?? key) + ' ' + item.count)
    if (candidates.length) add('반복 검토 후보 · ' + candidates.join(' / '))
  }
  const key = escape(id)
  return `<article>
    ${screen ? '<a class="shot" href="' + key + '.png"><img loading="lazy" alt="' + key + ' 화면 원본" src="' + key + '.png"></a>' : '<div class="shot">캡처 없음</div>'}
    <div><small>${screen ? '화면 ' + screen + '　' : ''}${escape(profile.browser)} · ${profile.width} × ${profile.height} · ${escape(profile.locale)}</small>
    <h2>${key} <em class="${status}">${labels[status]}</em></h2>
    ${notes.length ? '<ul>' + notes.join('') + '</ul>' : ''}
    ${screen ? '<a href="' + key + '.json">관찰 기록</a>' : ''}</div></article>`
}

export function renderStudio(summary, system, patterns, comparison) {
  const colors = system?.tokens.filter(t => t.category === 'color' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(t.value)) ?? []
  const pairs = comparison?.pairs.filter(pair => pair.layout === 'similar') ?? []
  return `<!doctype html><html lang="ko"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'">
<title>Design Master · 화면 비교</title>
<style>
*{box-sizing:border-box}body{margin:auto;max-width:1120px;padding:4vw 5vw 72px;color:#192422;background:#faf9f5;font:16px/1.65 system-ui,sans-serif;word-break:keep-all;overflow-wrap:anywhere}
header{border-top:4px solid;padding:1em 0 2em}small{font-size:14px;color:#465350}h1,h2{line-height:1.3;letter-spacing:-.03em}h1{font-size:clamp(28px,4vw,52px);margin:.35em 0}h2{margin:.4em 0}a{color:#07594e;text-underline-offset:4px}a:focus-visible{outline:3px solid #a74919;outline-offset:3px}
article{display:grid;grid-template-columns:minmax(180px,38%) 1fr;gap:26px;border-top:1px solid #9aa5a0;padding:32px 0}
.shot{display:grid;place-items:center;background:#ebeae5}img{display:block;max-width:100%;max-height:370px}
ul{padding-left:1.2em}li{margin-bottom:.3em}em{display:inline-block;font:600 15px system-ui;color:#07594e}.failed{color:#9f2405}.unverified{color:#814300}
aside{display:flex;flex-wrap:wrap;gap:10px 18px;margin:16px 0;font:14px monospace}i{display:inline-block;width:1em;height:1em;vertical-align:middle;border:1px solid #0003;margin-right:5px}
@media(max-width:640px){article{grid-template-columns:1fr;gap:12px}}
</style><header><small>DESIGN MASTER　/　${escape(summary.platform)}</small>
<h1>화면 비교 · ${summary.cases.length}개 조건</h1>
<p>${Object.entries(labels).map(([k, label]) => label + ' ' + summary.cases.filter(c => c.status === k).length).join('　')}</p>
${summary.mode === 'targets' ? '<p>지정한 요소만 대조했습니다. 디자인 규칙과 반복 구도는 수집하지 않았습니다.</p>' : ''}
<a href="summary.json">전체 판정 기록</a>
${system ? '　<a href="system.json">디자인 규칙 후보</a>　<a href="patterns.json">반복 구도 분석</a>' : ''}
<aside>${colors.map(t => '<span><i style="background:' + t.value + '"></i>' + t.value + ' × ' + t.count + '</span>').join('')}</aside>
${pairs.length ? '<p>비슷한 구도 ' + pairs.length + '쌍 · 화면 ' + pairs.slice(0, 12).map(p => p.screens.join('–')).join(', ') + (pairs.length > 12 ? ' 외 ' + (pairs.length - 12) + '쌍 · 반복 구도 분석에서 전체 보기' : '') + '</p>' : ''}
<small>수집 완료는 디자인 승인을 뜻하지 않습니다. 화면을 열어 실제 크기로 확인하세요. 반복은 사용 목적에 따라 유지할 수 있습니다.</small>
</header>${summary.cases.map(row => describe(row, patterns)).join('')}</html>`
}
