const esc = (text) =>
  String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
function pct(v) {
  if (v == null) return '측정 제외'
  if (v > 0 && v < 0.0001) return '&lt;0.01%'
  if (v < 1 && v > 0.9999) return '&gt;99.99%'
  return (100 * v).toFixed(2) + '%'
}

function regionSummary(m) {
  if (!m.difference?.region) return ''
  const { x, y, width, height } = m.options.region
  const { inside, outside, firstOutside } = m.difference.region
  const location = firstOutside ? ` · 바깥 첫 변경 (${firstOutside.x}, ${firstOutside.y})` : ''
  return `<p>지정 영역 (${x}, ${y}) ${width} × ${height} px · 안쪽 ${inside}픽셀 변경 · 바깥 ${outside}픽셀 변경${location}</p>`
}

function palette(frame) {
  return frame.palette
    .map((p) => `<li><i style="background:${p.color}"></i> ${p.color} <small>${pct(p.share)}</small></li>`)
    .join('')
}

function widths(m) {
  if (!m.before.widthBandsPx || !m.after.widthBandsPx) return ''
  const row = (name, frame) =>
    `<tr><th>${name}</th>${frame.widthBandsPx.map((x) => `<td>${x == null ? '—' : x.toFixed(1)}</td>`).join('')}</tr>`
  return `<h2>실루엣 너비</h2><p>각 대상의 바깥 상자를 위에서부터 높이의 10%씩 나눴습니다. 행마다 양 끝을 잰 평균 길이(px)로, 중간의 빈 공간도 포함합니다.</p>
    <div class="scroll"><table><thead><tr><th>구간</th>${Array.from({ length: 10 }, (_, i) => `<th>${i * 10}–${i * 10 + 10}%</th>`).join('')}</tr></thead>
    <tbody>${row('기준', m.before)}${row('결과', m.after)}</tbody></table></div>`
}

export function renderReport(m, images) {
  const { matte, threshold, alpha } = m.options
  const names = ['기준', '결과', '차이']
  const frame = (key, index) => {
    const v = m[key]
    return `<article><h2>${names[index]} <span>${esc(v.file)}</span></h2>
    <p>${v.width} × ${v.height}${v.bounds ? ` · 대상 ${v.bounds.width} × ${v.bounds.height} px` : ''}</p>
    <ul>${palette(v)}</ul></article>`
  }
  return `<!doctype html><html lang="ko"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>디자인 비교 · ${esc(m.after.file)}</title>
<style>
*{box-sizing:border-box}body{font-family:system-ui,sans-serif;color:#f6f9fa;background:#10141b;margin:0;line-height:1.55;word-break:keep-all}
main{max-width:1520px;margin:auto;padding:clamp(16px,4vw,54px)}header{letter-spacing:.14em;color:#82ddc5;font-size:12px;font-weight:750}
h1{font-size:clamp(24px,3vw,36px);margin:.35em 0}h2{font-size:18px;margin:1.5em 0 .25em}
p,span,small{color:#bfc9d7}p{font-size:14px;margin:.25em 0 .8em}span{font-weight:400;font-size:15px;overflow-wrap:anywhere}
strong{font-variant-numeric:tabular-nums;font-size:22px;display:block}section,.pair,.frames{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
section{grid-template-columns:repeat(auto-fit,minmax(150px,1fr));margin:22px 0 30px}
section div{border-top:1px solid #475164;padding:10px 0;color:#c0cddb;font-size:14px}strong{color:#fff}
aside{margin:10px 0;color:#ffd29f}label{display:inline-block;cursor:pointer;margin:4px;padding:7px 14px;border:1px solid #56637b;border-radius:5px}
input{position:absolute;opacity:0}input:checked+label{background:#abefdb;color:#172330}input:focus-visible+label{outline:3px solid #ffbe76}
.frames{margin-top:10px}figure{margin:0;min-width:0}figcaption{font-size:14px;color:#d3dce6;margin:8px 0}
img{display:block;max-width:100%;max-height:78vh;background:${matte};object-fit:contain;margin:auto}
#side:checked~.frames .im2,#a:checked~.frames figure:not(.im0),#b:checked~.frames figure:not(.im1),#d:checked~.frames figure:not(.im2){display:none}
#side:not(:checked)~.frames{grid-template-columns:100%}
ul{display:flex;gap:6px;flex-wrap:wrap;padding:0}li{list-style:none;padding:6px;background:#212936;border-radius:4px;font-size:13px;font-family:monospace}
i{display:inline-block;border-radius:50%;width:16px;height:16px;vertical-align:middle;border:1px solid #8791a1}
.scroll{overflow:auto}table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}
th,td{padding:9px;text-align:right;border-bottom:1px solid #465265;white-space:nowrap}
footer{margin-top:32px;border-top:1px solid #465265;padding-top:14px}
@media(min-width:661px){
main{padding-top:20px}h1{margin:.1em 0;font-size:28px}section{margin:14px 0 10px}
section div{padding:5px 0}.frames{margin-top:0}img{max-height:clamp(330px,100vh - 302px,78vh)}
}
@media(max-width:660px){.pair,.frames{grid-template-columns:100%}label{padding:6px 9px}}
</style>
<main><header>DESIGN MASTER / VISUAL REVIEW</header>
<h1>기준과 결과 비교</h1>
<p>같은 장면과 구도인지 먼저 확인하세요. 차이가 크거나 작다는 사실만으로 디자인의 우열을 판단할 수 없습니다.</p>
${m.warnings.map((msg) => `<aside>${esc(msg)}</aside>`).join('')}
<section>
<div>변경된 픽셀 비율<strong>${pct(m.difference?.changedRatio)}</strong>${m.difference ? m.difference.changedPixels + '픽셀 변경' : ''}</div>
<div>채널 평균 절대 오차<strong>${m.difference?.meanAbsoluteChannelDelta.toFixed(2) ?? '측정 제외'}</strong></div>
<div>실루엣 겹침 · IoU<strong>${pct(m.silhouetteIoU)}</strong></div>
${m.contrast ? `<div>지정한 두 색의 대비<strong>${m.contrast.ratio.toFixed(3)}:1</strong>${m.contrast.colors.map(esc).join(' / ')}</div>` : ''}
</section>
${regionSummary(m)}
${['side', 'a', 'b', 'd']
  .slice(0, images.length + 1)
  .map(
    (id, i) =>
      `<input id="${id}" name="view" type="radio" ${i ? '' : 'checked'}><label for="${id}">${i ? names[i - 1] : '나란히'}</label>`,
  )
  .join('')}
<div class="frames">${images.map((png, i) => `<figure class="im${i}"><figcaption>${names[i]}</figcaption><img alt="${names[i]} 이미지" src="data:image/png;base64,${png.toString('base64')}"></figure>`).join('')}</div>
<div class="pair">${frame('before', 0)}${frame('after', 1)}</div>
<p>불투명도 ${alpha}/255 이상인 원본 픽셀을 각 색 채널 16단계로 묶어, 가장 넓은 여섯 그룹의 평균색과 면적 비율을 표시합니다.</p>
${widths(m)}
<footer>
<p>배경색 ${matte} 위에 합성한 RGB 값 중 한 채널이라도 ${threshold}/255를 초과해 달라지면 주황색으로 표시합니다. 합성은 sRGB 코드값 기준이며 색상 프로필은 적용하지 않습니다.</p>
<p>실루엣 겹침은 알파 마스크의 교집합 면적을 합집합 면적으로 나눈 값입니다. 실제 위치를 유지하므로 구도와 자세에도 영향을 받습니다.</p>
<p>두 색의 대비는 직접 지정한 최종 sRGB 색만 비교합니다. 표시값은 반올림되므로 경계 판정에는 metrics.json의 원래 값을 사용하세요.</p>
</footer></main></html>`
}
