import { randomInt } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { readPng } from './compare.mjs'
import { encodePng } from './png.mjs'

const usage =
  'node scripts/analysis/critique.mjs candidate-a.png candidate-b.png --out NEW_DIR [--reference ref.png]'

function isImage(image) {
  return (
    image !== null &&
    typeof image === 'object' &&
    Number.isSafeInteger(image.width) &&
    image.width > 0 &&
    Number.isSafeInteger(image.height) &&
    image.height > 0 &&
    Buffer.isBuffer(image.data) &&
    image.data.length === image.width * image.height * 4
  )
}

export function renderCritiqueHtml({ width, height, pngA, pngB, pngRef = null }) {
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) {
    throw new Error('Expected positive integer dimensions')
  }
  if (!Buffer.isBuffer(pngA) || !Buffer.isBuffer(pngB) || (pngRef !== null && !Buffer.isBuffer(pngRef))) {
    throw new Error('Expected encoded PNG buffers')
  }
  const hasRef = pngRef !== null
  const b64A = pngA.toString('base64')
  const b64B = pngB.toString('base64')
  const b64Ref = hasRef ? pngRef.toString('base64') : null

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:">
<title>블라인드 비교</title>
<style>
*{box-sizing:border-box}
[hidden]{display:none!important}
html,body{margin:0;padding:0;background:#11161e;color:#f3f6fa;font-family:system-ui,-apple-system,sans-serif;line-height:1.4;word-break:keep-all}
main{max-width:1760px;margin:0 auto;padding:10px 14px 14px}
.top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 12px;margin-bottom:8px}
h1{margin:0;font-size:15px;font-weight:700;color:#eef3f9}
.status{margin:0;font-size:12px;color:#9eb0c6;font-variant-numeric:tabular-nums}
.toolbar,.flip-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 8px}
.group{display:flex;flex-wrap:wrap;gap:4px;align-items:center}
button{appearance:none;background:#1b2331;color:#e7eef6;border:1px solid #425067;border-radius:5px;padding:5px 10px;min-height:32px;font:inherit;font-size:12px;cursor:pointer;touch-action:manipulation}
button:hover{background:#253042;border-color:#687b98}
button[aria-pressed="true"]{background:#a8eed8;color:#101c27;border-color:#a8eed8;font-weight:700}
button:focus-visible,.viewport:focus-visible,summary:focus-visible{outline:3px solid #ffbe76;outline-offset:2px}
.board{display:grid;gap:10px;grid-template-columns:repeat(2,minmax(0,1fr))}
.board[data-cols="3"]{grid-template-columns:repeat(3,minmax(0,1fr))}
.board[data-cols="1"]{grid-template-columns:minmax(0,1fr)}
.panel{margin:0;min-width:0;background:#151b24;border:1px solid #2b3546;border-radius:6px;overflow:hidden;display:flex;flex-direction:column}
.panel figcaption{display:flex;justify-content:space-between;align-items:center;gap:6px;padding:5px 10px;background:#1a212e;border-bottom:1px solid #2b3546;font-size:12px}
.slot-label{font-weight:700;color:#f5f8fc}
.pos-tag{font-size:11px;color:#98aac0}
.viewport{position:relative;height:clamp(300px,calc(100vh - 148px),860px);background:#13171f;overflow:hidden;user-select:none}
.board[data-zoom="fit"] .viewport{display:flex;align-items:center;justify-content:center}
.board[data-zoom="fit"] .stage{flex:0 0 auto;max-width:100%;max-height:100%}
.board[data-zoom="fit"] .stage img{display:block;width:100%;height:100%;object-fit:contain}
.board[data-zoom="scaled"] .viewport{overflow:auto;display:block;cursor:grab}
.board[data-zoom="scaled"] .viewport.dragging{cursor:grabbing}
.board[data-zoom="scaled"] .stage{margin:0 auto}
.board[data-zoom="scaled"] .stage img{display:block;width:100%;height:100%;max-width:none;max-height:none}
.stage{position:relative;background-image:linear-gradient(45deg,#212835 25%,transparent 25%),linear-gradient(-45deg,#212835 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#212835 75%),linear-gradient(-45deg,transparent 75%,#212835 75%);background-size:16px 16px;background-position:0 0,0 8px,8px -8px,-8px 0;background-color:#191f2a}
.board[data-pixelated="1"] .stage img{image-rendering:pixelated}
.help{margin-top:8px;font-size:12px;color:#9fb0c6}
.help summary{cursor:pointer;display:inline-block;padding:4px 0;color:#c9d5e4}
.help p{margin:6px 0 0}
@media(max-width:980px){
.board[data-cols="3"]{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media(max-width:700px){
main{padding:8px}
.top{margin-bottom:6px}
.toolbar,.flip-bar{gap:4px;margin-bottom:6px}
.group{gap:3px}
button{padding:4px 7px;min-height:30px;font-size:11px}
.panel figcaption{padding:4px 8px;font-size:11px}
.board,.board[data-cols="3"]{grid-template-columns:minmax(0,1fr);gap:8px}
.viewport{height:clamp(190px,40vh,420px)}
.board[data-cols="1"] .viewport{height:clamp(240px,calc(100vh - 168px),560px)}
}
</style>
</head>
<body>
<main>
<header class="top">
<h1>블라인드 비교</h1>
<p class="status" id="status" aria-live="polite"></p>
</header>
<div class="toolbar" role="toolbar" aria-label="비교 도구">
<div class="group" role="group" aria-label="보기 방식">
<button type="button" id="mode-side" aria-pressed="true">나란히</button>
<button type="button" id="mode-flip" aria-pressed="false">같은 자리</button>
</div>
<div class="group" role="group" aria-label="후보 제어">
<button type="button" id="btn-swap" aria-label="후보 순서 교환">교환</button>
${hasRef ? '<button type="button" id="btn-ref" aria-pressed="true">참고</button>' : ''}
</div>
<div class="group" role="group" aria-label="배율">
<button type="button" id="zoom-fit" aria-pressed="true">맞춤</button>
<button type="button" id="zoom-100" aria-pressed="false">100%</button>
<button type="button" id="zoom-out" aria-label="축소">-</button>
<button type="button" id="zoom-in" aria-label="확대">+</button>
<button type="button" id="zoom-200" aria-pressed="false">200%</button>
<button type="button" id="zoom-400" aria-pressed="false">400%</button>
</div>
</div>
<div class="flip-bar" id="flip-bar" hidden role="group" aria-label="같은 자리 선택">
<button type="button" id="flip-left" aria-pressed="true">후보 A</button>
<button type="button" id="flip-right" aria-pressed="false">후보 B</button>
${hasRef ? '<button type="button" id="flip-ref" aria-pressed="false">참고</button>' : ''}
</div>
<section class="board" id="board" data-cols="${hasRef ? '3' : '2'}" data-zoom="fit" data-pixelated="0">
<figure class="panel" id="panel-left">
<figcaption><span class="slot-label" id="label-left">후보 A</span></figcaption>
<div class="viewport" id="vp-left" tabindex="0" aria-label="후보 A 화면"><div class="stage"><img id="img-left" width="${width}" height="${height}" alt="후보 A 이미지" draggable="false" src="data:image/png;base64,${b64A}"></div></div>
</figure>
<figure class="panel" id="panel-right">
<figcaption><span class="slot-label" id="label-right">후보 B</span></figcaption>
<div class="viewport" id="vp-right" tabindex="0" aria-label="후보 B 화면"><div class="stage"><img id="img-right" width="${width}" height="${height}" alt="후보 B 이미지" draggable="false" src="data:image/png;base64,${b64B}"></div></div>
</figure>
${
  hasRef
    ? `<figure class="panel" id="panel-ref">
<figcaption><span class="slot-label">참고</span><span class="pos-tag">기준</span></figcaption>
<div class="viewport" id="vp-ref" tabindex="0" aria-label="참고 이미지 화면"><div class="stage"><img id="img-ref" width="${width}" height="${height}" alt="참고 이미지" draggable="false" src="data:image/png;base64,${b64Ref}"></div></div>
</figure>`
    : ''
}
</section>
<details class="help">
<summary>단축키 · 안내</summary>
<p>1: 나란히 · 2: 같은 자리 · S: 순서 교환 · T: 후보 전환${hasRef ? ' · R: 참고 표시/복귀' : ''} · 0: 맞춤 · O: 원본 100% · + / -: 동기 확대·축소 · 방향키: 확대 시 동기 이동(Shift 빠르게). 드래그와 스크롤은 모든 화면에 동기화됩니다.</p>
<p>후보 순서는 무작위이며 점수·자동 판정·네트워크 없이 로컬에서만 동작합니다. 파일 이름·경로·메타데이터는 포함되지 않았고 대응표는 출력 폴더의 별도 파일에 저장됩니다.</p>
</details>
</main>
<script>
(function () {
  var W = ${width}, H = ${height}, HAS_REF = ${hasRef ? 'true' : 'false'};
  var ZOOM_STEPS = [0.125, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
  var board = document.getElementById('board');
  var statusEl = document.getElementById('status');
  var modeSideBtn = document.getElementById('mode-side');
  var modeFlipBtn = document.getElementById('mode-flip');
  var swapBtn = document.getElementById('btn-swap');
  var refBtn = document.getElementById('btn-ref');
  var zoomFitBtn = document.getElementById('zoom-fit');
  var zoom100Btn = document.getElementById('zoom-100');
  var zoomOutBtn = document.getElementById('zoom-out');
  var zoomInBtn = document.getElementById('zoom-in');
  var zoom200Btn = document.getElementById('zoom-200');
  var zoom400Btn = document.getElementById('zoom-400');
  var flipBar = document.getElementById('flip-bar');
  var flipLeftBtn = document.getElementById('flip-left');
  var flipRightBtn = document.getElementById('flip-right');
  var flipRefBtn = document.getElementById('flip-ref');
  var panelLeft = document.getElementById('panel-left');
  var panelRight = document.getElementById('panel-right');
  var panelRef = document.getElementById('panel-ref');
  var labelLeft = document.getElementById('label-left');
  var labelRight = document.getElementById('label-right');
  var vpLeft = document.getElementById('vp-left');
  var vpRight = document.getElementById('vp-right');
  var vpRef = document.getElementById('vp-ref');
  var imgLeft = document.getElementById('img-left');
  var imgRight = document.getElementById('img-right');
  var imgRef = document.getElementById('img-ref');
  var viewports = Array.prototype.slice.call(board.querySelectorAll('.viewport'));
  var SRC = {
    A: imgLeft.getAttribute('src'),
    B: imgRight.getAttribute('src'),
    ref: imgRef ? imgRef.getAttribute('src') : null
  };

  var mode = 'side';
  var swapped = false;
  var renderedSwapped = false;
  var activeFlip = 'left';
  var lastCandidateSlot = 'A';
  var showRef = HAS_REF;
  var zoom = 'fit';
  var pan = { x: 0.5, y: 0.5 };
  var syncing = false;

  function leftSlot() { return swapped ? 'B' : 'A'; }
  function rightSlot() { return swapped ? 'A' : 'B'; }
  function slotToSide(slot) { return leftSlot() === slot ? 'left' : 'right'; }
  function vpForSide(side) {
    if (side === 'left') return vpLeft;
    if (side === 'right') return vpRight;
    if (side === 'ref') return vpRef;
    return null;
  }
  function focusedPanelSide() {
    var el = document.activeElement;
    if (!el) return null;
    if (panelLeft.contains(el)) return 'left';
    if (panelRight.contains(el)) return 'right';
    if (panelRef && panelRef.contains(el)) return 'ref';
    return null;
  }
  function activeViewport() {
    var preferred = mode === 'flip' ? vpForSide(activeFlip) : vpForSide(slotToSide(lastCandidateSlot));
    if (preferred && !preferred.closest('[hidden]')) return preferred;
    for (var i = 0; i < viewports.length; i++) {
      if (!viewports[i].closest('[hidden]')) return viewports[i];
    }
    return null;
  }
  function syncSlotImages() {
    if (renderedSwapped === swapped) return;
    renderedSwapped = swapped;
    imgLeft.setAttribute('src', SRC[leftSlot()]);
    imgRight.setAttribute('src', SRC[rightSlot()]);
  }
  function syncSlotLabels() {
    var l = leftSlot();
    var r = rightSlot();
    labelLeft.textContent = '후보 ' + l;
    labelRight.textContent = '후보 ' + r;
    vpLeft.setAttribute('aria-label', '후보 ' + l + ' 화면');
    vpRight.setAttribute('aria-label', '후보 ' + r + ' 화면');
    imgLeft.setAttribute('alt', '후보 ' + l + ' 이미지');
    imgRight.setAttribute('alt', '후보 ' + r + ' 이미지');
    flipLeftBtn.textContent = '후보 ' + l;
    flipRightBtn.textContent = '후보 ' + r;
  }

  function isVisibleViewport(vp) {
    return !vp.parentElement.hidden && vp.clientWidth > 0 && vp.clientHeight > 0;
  }

  function visibleViewports() {
    return viewports.filter(isVisibleViewport);
  }

  function viewportInnerSize(vp) {
    var rect = vp.getBoundingClientRect();
    return {
      w: Math.min(vp.clientWidth, Math.floor(rect.width)),
      h: Math.min(vp.clientHeight, Math.floor(rect.height))
    };
  }

  function getFitScale(vp) {
    if (!vp || !isVisibleViewport(vp)) return 1;
    var size = viewportInnerSize(vp);
    if (size.w <= 0 || size.h <= 0) return 1;
    return Math.min(size.w / W, size.h / H);
  }

  function fitStages() {
    visibleViewports().forEach(function (vp) {
      var st = vp.firstElementChild;
      var scale = getFitScale(vp);
      var size = viewportInnerSize(vp);
      var fw = Math.min(size.w, Math.max(1, Math.floor(W * scale)));
      var fh = Math.min(size.h, Math.max(1, Math.floor(H * scale)));
      st.style.width = fw + 'px';
      st.style.height = fh + 'px';
    });
  }

  function capturePan(vp) {
    if (typeof zoom !== 'number' || !isVisibleViewport(vp)) return;
    var sw = Math.round(W * zoom);
    var sh = Math.round(H * zoom);
    pan.x = sw > vp.clientWidth ? Math.min(1, Math.max(0, (vp.scrollLeft + vp.clientWidth / 2) / sw)) : 0.5;
    pan.y = sh > vp.clientHeight ? Math.min(1, Math.max(0, (vp.scrollTop + vp.clientHeight / 2) / sh)) : 0.5;
  }

  function applyPan(exclude) {
    if (typeof zoom !== 'number') return;
    var sw = Math.round(W * zoom);
    var sh = Math.round(H * zoom);
    syncing = true;
    try {
      visibleViewports().forEach(function (vp) {
        if (vp === exclude) return;
        var maxX = Math.max(0, vp.scrollWidth - vp.clientWidth);
        var maxY = Math.max(0, vp.scrollHeight - vp.clientHeight);
        var left = Math.min(maxX, Math.max(0, Math.round(pan.x * sw - vp.clientWidth / 2)));
        var top = Math.min(maxY, Math.max(0, Math.round(pan.y * sh - vp.clientHeight / 2)));
        vp.scrollLeft = left;
        vp.scrollTop = top;
        vp._progLeft = vp.scrollLeft;
        vp._progTop = vp.scrollTop;
      });
    } finally {
      syncing = false;
    }
  }

  function syncFrom(source) {
    if (syncing || typeof zoom !== 'number' || !isVisibleViewport(source)) return;
    capturePan(source);
    applyPan(source);
  }

  function recordCurrentCandidateSlot() {
    if (activeFlip === 'left') lastCandidateSlot = leftSlot();
    else if (activeFlip === 'right') lastCandidateSlot = rightSlot();
  }

  function render() {
    var prevFocus = document.activeElement;
    syncSlotImages();
    syncSlotLabels();

    modeSideBtn.setAttribute('aria-pressed', String(mode === 'side'));
    modeFlipBtn.setAttribute('aria-pressed', String(mode === 'flip'));
    flipBar.hidden = mode !== 'flip';

    if (mode === 'side') {
      panelLeft.hidden = false;
      panelRight.hidden = false;
      if (panelRef) panelRef.hidden = !showRef;
      board.dataset.cols = HAS_REF && showRef ? '3' : '2';
    } else {
      panelLeft.hidden = activeFlip !== 'left';
      panelRight.hidden = activeFlip !== 'right';
      if (panelRef) panelRef.hidden = activeFlip !== 'ref';
      board.dataset.cols = '1';
    }

    if (refBtn) {
      refBtn.setAttribute('aria-pressed', String(mode === 'side' ? showRef : activeFlip === 'ref'));
    }
    flipLeftBtn.setAttribute('aria-pressed', String(activeFlip === 'left'));
    flipRightBtn.setAttribute('aria-pressed', String(activeFlip === 'right'));
    if (flipRefBtn) flipRefBtn.setAttribute('aria-pressed', String(activeFlip === 'ref'));

    var isScaled = typeof zoom === 'number';
    board.dataset.zoom = isScaled ? 'scaled' : 'fit';
    board.dataset.pixelated = isScaled && zoom >= 2 ? '1' : '0';
    zoomFitBtn.setAttribute('aria-pressed', String(zoom === 'fit'));
    zoom100Btn.setAttribute('aria-pressed', String(zoom === 1));
    zoom200Btn.setAttribute('aria-pressed', String(zoom === 2));
    zoom400Btn.setAttribute('aria-pressed', String(zoom === 4));

    if (isScaled) {
      var sw = Math.round(W * zoom) + 'px';
      var sh = Math.round(H * zoom) + 'px';
      viewports.forEach(function (vp) {
        vp.firstElementChild.style.width = sw;
        vp.firstElementChild.style.height = sh;
      });
      applyPan(null);
    } else {
      fitStages();
    }

    if (
      prevFocus &&
      prevFocus !== document.body &&
      prevFocus !== document.documentElement &&
      prevFocus.closest('[hidden]')
    ) {
      var nextVp = activeViewport();
      if (nextVp) nextVp.focus({ preventScroll: true });
    }

    var zoomText = isScaled ? (zoom === 1 ? '원본 100%' : Math.round(zoom * 100) + '%') : '맞춤';
    statusEl.textContent = zoomText + ' · ' + W + '×' + H;
  }

  function setMode(next) {
    if (typeof zoom === 'number') {
      var vis = visibleViewports();
      if (vis.length) capturePan(vis[0]);
    }
    if (next === 'flip' && mode !== 'flip') {
      var focusedSide = focusedPanelSide();
      if (focusedSide) activeFlip = focusedSide;
    }
    mode = next;
    if (mode === 'flip') recordCurrentCandidateSlot();
    render();
  }

  function setFlip(target) {
    if (typeof zoom === 'number') {
      var vis = visibleViewports();
      if (vis.length) capturePan(vis[0]);
    }
    activeFlip = target;
    recordCurrentCandidateSlot();
    render();
  }

  function swapOrder() {
    if (typeof zoom === 'number') {
      var vis = visibleViewports();
      if (vis.length) capturePan(vis[0]);
    }
    swapped = !swapped;
    if (mode === 'flip') recordCurrentCandidateSlot();
    render();
  }

  function setZoom(next) {
    if (typeof zoom === 'number') {
      var vis = visibleViewports();
      if (vis.length) capturePan(vis[0]);
    } else if (typeof next === 'number') {
      pan.x = 0.5;
      pan.y = 0.5;
    }
    zoom = next;
    render();
  }

  function stepZoom(dir) {
    var cur = typeof zoom === 'number' ? zoom : getFitScale(visibleViewports()[0]);
    if (dir < 0) {
      var lower = null;
      for (var i = ZOOM_STEPS.length - 1; i >= 0; i--) {
        if (ZOOM_STEPS[i] < cur - 1e-4) {
          lower = ZOOM_STEPS[i];
          break;
        }
      }
      if (lower !== null) {
        setZoom(lower);
      } else {
        var smaller = Math.max(0.05, Math.floor(cur * 750) / 1000);
        setZoom(smaller < cur ? smaller : cur);
      }
    } else {
      var higher = null;
      for (var j = 0; j < ZOOM_STEPS.length; j++) {
        if (ZOOM_STEPS[j] > cur + 1e-4) {
          higher = ZOOM_STEPS[j];
          break;
        }
      }
      setZoom(higher !== null ? higher : Math.max(cur, ZOOM_STEPS[ZOOM_STEPS.length - 1]));
    }
  }

  function toggleFlipCandidate() {
    if (mode !== 'flip') {
      setMode('flip');
      return;
    }
    if (activeFlip === 'ref') {
      setFlip(slotToSide(lastCandidateSlot));
      return;
    }
    setFlip(activeFlip === 'left' ? 'right' : 'left');
  }

  function toggleReference() {
    if (!HAS_REF) return;
    if (mode === 'side') {
      if (typeof zoom === 'number') {
        var vis = visibleViewports();
        if (vis.length) capturePan(vis[0]);
      }
      showRef = !showRef;
      render();
    } else if (activeFlip === 'ref') {
      setFlip(slotToSide(lastCandidateSlot));
    } else {
      recordCurrentCandidateSlot();
      setFlip('ref');
    }
  }

  modeSideBtn.addEventListener('click', function () { setMode('side'); });
  modeFlipBtn.addEventListener('click', function () { setMode('flip'); });
  swapBtn.addEventListener('click', swapOrder);
  if (refBtn) refBtn.addEventListener('click', toggleReference);
  zoomFitBtn.addEventListener('click', function () { setZoom('fit'); });
  zoom100Btn.addEventListener('click', function () { setZoom(1); });
  zoom200Btn.addEventListener('click', function () { setZoom(2); });
  zoom400Btn.addEventListener('click', function () { setZoom(4); });
  zoomOutBtn.addEventListener('click', function () { stepZoom(-1); });
  zoomInBtn.addEventListener('click', function () { stepZoom(1); });
  flipLeftBtn.addEventListener('click', function () { setFlip('left'); });
  flipRightBtn.addEventListener('click', function () { setFlip('right'); });
  if (flipRefBtn) flipRefBtn.addEventListener('click', toggleReference);

  viewports.forEach(function (vp) {
    var drag = null;
    vp.addEventListener('scroll', function () {
      if (syncing || typeof zoom !== 'number' || !isVisibleViewport(vp)) return;
      if (
        typeof vp._progLeft === 'number' &&
        typeof vp._progTop === 'number' &&
        Math.abs(vp.scrollLeft - vp._progLeft) <= 1 &&
        Math.abs(vp.scrollTop - vp._progTop) <= 1
      ) {
        return;
      }
      vp._progLeft = null;
      vp._progTop = null;
      syncFrom(vp);
    }, { passive: true });

    vp.addEventListener('pointerdown', function (e) {
      if (typeof zoom !== 'number' || e.button !== 0) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: vp.scrollLeft, top: vp.scrollTop };
      vp.classList.add('dragging');
      if (vp.setPointerCapture) vp.setPointerCapture(e.pointerId);
    });
    vp.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      vp.scrollLeft = drag.left - (e.clientX - drag.x);
      vp.scrollTop = drag.top - (e.clientY - drag.y);
      vp._progLeft = vp.scrollLeft;
      vp._progTop = vp.scrollTop;
      syncFrom(vp);
    });
    function endDrag(e) {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      vp.classList.remove('dragging');
      if (vp.releasePointerCapture) {
        try { vp.releasePointerCapture(e.pointerId); } catch (_) {}
      }
    }
    vp.addEventListener('pointerup', endDrag);
    vp.addEventListener('pointercancel', endDrag);
  });

  function onLayoutResize() {
    if (typeof zoom === 'number') applyPan(null);
    else fitStages();
  }

  window.addEventListener('resize', onLayoutResize);
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(onLayoutResize).observe(board);
  }

  document.addEventListener('keydown', function (e) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    var target = e.target;
    var tag = target && target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (target && target.isContentEditable)) return;
    var key = e.key;
    if (key === '1') { e.preventDefault(); setMode('side'); }
    else if (key === '2') { e.preventDefault(); setMode('flip'); }
    else if (key === 's' || key === 'S') { e.preventDefault(); swapOrder(); }
    else if (key === 't' || key === 'T') { e.preventDefault(); toggleFlipCandidate(); }
    else if ((key === 'r' || key === 'R') && HAS_REF) { e.preventDefault(); toggleReference(); }
    else if (key === '0') { e.preventDefault(); setZoom('fit'); }
    else if (key === 'o' || key === 'O') { e.preventDefault(); setZoom(1); }
    else if (key === '+' || key === '=') { e.preventDefault(); stepZoom(1); }
    else if (key === '-' || key === '_') { e.preventDefault(); stepZoom(-1); }
    else if (typeof zoom === 'number' && (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown')) {
      var vis = visibleViewports();
      if (!vis.length) return;
      e.preventDefault();
      var step = e.shiftKey ? 160 : 48;
      var vp = vis[0];
      if (key === 'ArrowLeft') vp.scrollLeft -= step;
      if (key === 'ArrowRight') vp.scrollLeft += step;
      if (key === 'ArrowUp') vp.scrollTop -= step;
      if (key === 'ArrowDown') vp.scrollTop += step;
      vp._progLeft = vp.scrollLeft;
      vp._progTop = vp.scrollTop;
      syncFrom(vp);
    }
  });

  render();
})();
</script>
</body>
</html>
`
}

export function createCritique(first, second, { reference = null, randomBit = () => randomInt(2) } = {}) {
  if (!isImage(first) || !isImage(second)) {
    throw new Error('Expected two decoded RGBA8 PNG candidate images')
  }
  if (reference !== null && !isImage(reference)) {
    throw new Error('Expected a decoded RGBA8 PNG reference image')
  }
  if (first.width !== second.width || first.height !== second.height) {
    throw new Error('Candidates must have matching dimensions')
  }
  if (reference !== null && (reference.width !== first.width || reference.height !== first.height)) {
    throw new Error('Reference and candidates must have matching dimensions')
  }
  const bit = randomBit()
  if (bit !== 0 && bit !== 1) {
    throw new Error('randomBit must return 0 or 1')
  }
  const order = bit === 0 ? [0, 1] : [1, 0]
  const ordered = bit === 0 ? [first, second] : [second, first]
  // Re-encode with encodePng to strip all PNG text, EXIF, and custom metadata chunks.
  const pngA = encodePng(ordered[0])
  const pngB = encodePng(ordered[1])
  const pngRef = reference !== null ? encodePng(reference) : null
  const html = renderCritiqueHtml({ width: first.width, height: first.height, pngA, pngB, pngRef })
  return {
    html,
    order,
    dimensions: { width: first.width, height: first.height },
    hasReference: reference !== null,
  }
}

export function writeCritique(firstPath, secondPath, { outDir, referencePath = null, randomBit = () => randomInt(2) }) {
  if (!outDir || typeof outDir !== 'string' || !outDir.trim()) {
    throw new Error(usage)
  }
  const resolvedFirst = resolve(firstPath)
  const resolvedSecond = resolve(secondPath)
  const resolvedRef = referencePath ? resolve(referencePath) : null
  const out = resolve(outDir)

  const first = readPng(resolvedFirst)
  const second = readPng(resolvedSecond)
  const reference = resolvedRef ? readPng(resolvedRef) : null
  const result = createCritique(first, second, { reference, randomBit })

  const inputs = [resolvedFirst, resolvedSecond]
  const key = {
    dimensions: result.dimensions,
    slots: {
      A: {
        inputIndex: result.order[0],
        file: basename(inputs[result.order[0]]),
        path: inputs[result.order[0]],
      },
      B: {
        inputIndex: result.order[1],
        file: basename(inputs[result.order[1]]),
        path: inputs[result.order[1]],
      },
    },
    reference: resolvedRef
      ? {
          file: basename(resolvedRef),
          path: resolvedRef,
        }
      : null,
  }

  mkdirSync(dirname(out), { recursive: true })
  mkdirSync(out) // Existing folders, files, and links must never be overwritten.
  const htmlPath = join(out, 'critique.html')
  const keyPath = join(out, 'key.json')
  writeFileSync(htmlPath, result.html, { flag: 'wx' })
  writeFileSync(keyPath, JSON.stringify(key, null, 2) + '\n', { flag: 'wx' })
  return {
    html: htmlPath,
    key: keyPath,
    dimensions: result.dimensions,
    hasReference: result.hasReference,
  }
}

function main() {
  const str = { type: 'string' }
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: str, reference: str, help: { type: 'boolean' } },
  })
  if (values.help) return console.log(usage)
  if (!values.out || !values.out.trim() || positionals.length !== 2) throw new Error(usage)
  if (values.reference !== undefined && !values.reference.trim()) {
    throw new Error('Expected a PNG path for --reference')
  }
  const summary = writeCritique(positionals[0], positionals[1], {
    outDir: values.out,
    referencePath: values.reference ?? null,
  })
  console.log(JSON.stringify(summary))
}

const entry = process.argv[1]
if (entry && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
