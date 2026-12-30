// ==================== ORBIT 完整截图与标注工作台 (Screenshot Studio) ====================
// 纯图标极简工具栏 + 3 档大小切换 + 原像素无损 PNG 渲染与导出
(function () {
  const COLORS = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#ffffff'];
  const SIZE_PRESETS = {
    sm: { lineWidth: 2, fontSize: 15, mosaicBlock: 8 },
    md: { lineWidth: 4, fontSize: 22, mosaicBlock: 13 },
    lg: { lineWidth: 7, fontSize: 32, mosaicBlock: 20 }
  };

  let overlay = null;
  let baseImg = null;
  let mode = 'select';
  let tool = null;
  let sizeKey = 'md';
  let color = '#ef4444';
  let actions = [];
  let activeDraft = null;
  let sel = null;
  let dragState = null;
  let callbacks = {};
  let keyHandler = null;
  let mouseMoveHandler = null;
  let mouseUpHandler = null;

  function getSizeCfg(key) {
    return SIZE_PRESETS[key] || SIZE_PRESETS.md;
  }

  function loadImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('截图图像加载失败'));
      img.src = dataUrl;
    });
  }

  function closeStudio() {
    if (keyHandler) {
      window.removeEventListener('keydown', keyHandler, true);
      keyHandler = null;
    }
    if (mouseMoveHandler) {
      window.removeEventListener('mousemove', mouseMoveHandler);
      mouseMoveHandler = null;
    }
    if (mouseUpHandler) {
      window.removeEventListener('mouseup', mouseUpHandler);
      mouseUpHandler = null;
    }
    if (overlay) {
      overlay.remove();
      overlay = null;
    }
    baseImg = null;
    actions = [];
    activeDraft = null;
    sel = null;
    dragState = null;
  }

  function drawArrow(ctx, x1, y1, x2, y2, w, col) {
    const headLen = Math.max(13, w * 4.2);
    const angle = Math.atan2(y2 - y1, x2 - x1);
    ctx.save();
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = w;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2 - headLen * 0.65 * Math.cos(angle), y2 - headLen * 0.65 * Math.sin(angle));
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
    ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function applyMosaicStroke(ctx, srcCanvas, points, blockSize) {
    if (!points || points.length === 0) return;
    const block = Math.max(6, Math.round(blockSize));
    const sw = srcCanvas.width;
    const sh = srcCanvas.height;
    const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
    const painted = new Set();

    for (const pt of points) {
      const r = block * 1.4;
      const minBx = Math.max(0, Math.floor((pt.x - r) / block));
      const maxBx = Math.min(Math.floor((sw - 1) / block), Math.floor((pt.x + r) / block));
      const minBy = Math.max(0, Math.floor((pt.y - r) / block));
      const maxBy = Math.min(Math.floor((sh - 1) / block), Math.floor((pt.y + r) / block));
      for (let by = minBy; by <= maxBy; by++) {
        for (let bx = minBx; bx <= maxBx; bx++) {
          const k = `${bx},${by}`;
          if (painted.has(k)) continue;
          painted.add(k);
          const px = bx * block;
          const py = by * block;
          const bw = Math.min(block, sw - px);
          const bh = Math.min(block, sh - py);
          const sampleX = Math.min(sw - 1, px + Math.floor(bw / 2));
          const sampleY = Math.min(sh - 1, py + Math.floor(bh / 2));
          const d = srcCtx.getImageData(sampleX, sampleY, 1, 1).data;
          ctx.fillStyle = `rgb(${d[0]},${d[1]},${d[2]})`;
          ctx.fillRect(px, py, bw, bh);
        }
      }
    }
  }

  function renderAction(ctx, act, srcCanvas, scaleX, scaleY) {
    const sx = scaleX || 1;
    const sy = scaleY || 1;
    const avgS = (sx + sy) / 2;
    const cfg = getSizeCfg(act.sizeKey);
    const lw = cfg.lineWidth * avgS;
    ctx.save();
    if (act.type === 'rect') {
      ctx.strokeStyle = act.color;
      ctx.lineWidth = lw;
      ctx.lineJoin = 'round';
      ctx.strokeRect(act.x * sx, act.y * sy, act.w * sx, act.h * sy);
    } else if (act.type === 'arrow') {
      drawArrow(ctx, act.x1 * sx, act.y1 * sy, act.x2 * sx, act.y2 * sy, lw, act.color);
    } else if (act.type === 'pen' && act.points.length > 1) {
      ctx.strokeStyle = act.color;
      ctx.lineWidth = lw;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(act.points[0].x * sx, act.points[0].y * sy);
      for (let i = 1; i < act.points.length; i++) {
        ctx.lineTo(act.points[i].x * sx, act.points[i].y * sy);
      }
      ctx.stroke();
    } else if (act.type === 'mosaic') {
      const scaledPts = act.points.map((p) => ({ x: p.x * sx, y: p.y * sy }));
      applyMosaicStroke(ctx, srcCanvas, scaledPts, cfg.mosaicBlock * avgS);
    } else if (act.type === 'text' && act.text) {
      const fontSize = Math.round(cfg.fontSize * avgS);
      ctx.font = `700 ${fontSize}px "Microsoft YaHei UI", system-ui, sans-serif`;
      ctx.textBaseline = 'top';
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillText(act.text, act.x * sx + 1.5, act.y * sy + 1.5);
      ctx.fillStyle = act.color;
      ctx.fillText(act.text, act.x * sx, act.y * sy);
    }
    ctx.restore();
  }

  async function open({ dataUrl, initialMode = 'select', onCopy, onSave }) {
    closeStudio();
    if (!dataUrl) return;
    callbacks = { onCopy, onSave };
    baseImg = await loadImage(dataUrl);
    mode = initialMode === 'annotate' ? 'annotate' : 'select';
    tool = mode === 'annotate' ? 'rect' : null;
    actions = [];
    activeDraft = null;

    overlay = document.createElement('div');
    overlay.className = 'ss-studio-overlay';
    overlay.innerHTML = `
      <div class="ss-studio-stage" id="ss-studio-stage">
        <canvas id="ss-base-canvas" class="ss-canvas"></canvas>
        <canvas id="ss-draw-canvas" class="ss-canvas ss-draw-canvas"></canvas>
        <div id="ss-dim-mask" class="ss-dim-mask"></div>
        <div id="ss-sel-box" class="ss-sel-box hidden">
          <div id="ss-size-badge" class="ss-size-badge">0 × 0</div>
          <span class="ss-handle h-nw"></span>
          <span class="ss-handle h-n"></span>
          <span class="ss-handle h-ne"></span>
          <span class="ss-handle h-e"></span>
          <span class="ss-handle h-se"></span>
          <span class="ss-handle h-s"></span>
          <span class="ss-handle h-sw"></span>
          <span class="ss-handle h-w"></span>
        </div>
        <input id="ss-text-input" class="ss-text-input hidden" type="text" placeholder="输入文字..." />
        <div id="ss-toolbar" class="ss-toolbar hidden">
          <button type="button" class="ss-ico-btn ${tool === 'rect' ? 'active' : ''}" data-tool="rect" title="矩形（再次点击可回到移动选框）">
            <svg viewBox="0 0 20 20" fill="none"><rect x="3.5" y="4.5" width="13" height="11" rx="1.8" stroke="currentColor" stroke-width="1.8"/></svg>
          </button>
          <button type="button" class="ss-ico-btn" data-tool="arrow" title="箭头">
            <svg viewBox="0 0 20 20" fill="none"><path d="M4.5 15.5L15 5M15 5H8.5M15 5V11.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <button type="button" class="ss-ico-btn" data-tool="pen" title="画笔">
            <svg viewBox="0 0 20 20" fill="none"><path d="M4 15.8L7.4 15L15.4 7C16 6.4 16 5.4 15.4 4.8L15.2 4.6C14.6 4 13.6 4 13 4.6L5 12.6L4 15.8Z" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"/></svg>
          </button>
          <button type="button" class="ss-ico-btn" data-tool="mosaic" title="马赛克">
            <svg viewBox="0 0 20 20" fill="none"><rect x="3.5" y="3.5" width="4" height="4" fill="currentColor"/><rect x="11.5" y="3.5" width="4" height="4" fill="currentColor"/><rect x="7.5" y="7.5" width="4" height="4" fill="currentColor"/><rect x="3.5" y="11.5" width="4" height="4" fill="currentColor"/><rect x="11.5" y="11.5" width="4" height="4" fill="currentColor"/></svg>
          </button>
          <button type="button" class="ss-ico-btn" data-tool="text" title="文字">
            <svg viewBox="0 0 20 20" fill="none"><path d="M4.5 5H15.5M10 5V15.5M7.5 15.5H12.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
          </button>
          <span class="ss-tb-sep"></span>
          <div class="ss-size-row" title="大小">
            <button type="button" class="ss-size-btn ${sizeKey === 'sm' ? 'active' : ''}" data-size="sm" title="小"><span style="width:5px;height:5px;"></span></button>
            <button type="button" class="ss-size-btn ${sizeKey === 'md' ? 'active' : ''}" data-size="md" title="中"><span style="width:8px;height:8px;"></span></button>
            <button type="button" class="ss-size-btn ${sizeKey === 'lg' ? 'active' : ''}" data-size="lg" title="大"><span style="width:12px;height:12px;"></span></button>
          </div>
          <span class="ss-tb-sep"></span>
          <div class="ss-color-row">
            ${COLORS.map((c) => `<button type="button" class="ss-color-dot ${c === color ? 'active' : ''}" data-color="${c}" style="background:${c};" title="颜色"></button>`).join('')}
          </div>
          <span class="ss-tb-sep"></span>
          <button type="button" class="ss-ico-btn" data-act="undo" title="撤销 (Ctrl+Z)">
            <svg viewBox="0 0 20 20" fill="none"><path d="M7.5 6.5L4 10L7.5 13.5M4.5 10H12C14.5 10 16 11.4 16 13.5C16 14.5 15.6 15.3 14.8 15.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <button type="button" class="ss-ico-btn" data-act="reselect" title="重选区域">
            <svg viewBox="0 0 20 20" fill="none"><path d="M6 3.5V14H16.5M3.5 6H14V16.5" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <button type="button" class="ss-ico-btn" data-act="save" title="保存 PNG">
            <svg viewBox="0 0 20 20" fill="none"><path d="M10 3.8V12.2M10 12.2L6.8 9M10 12.2L13.2 9M4.2 15.5H15.8" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <button type="button" class="ss-ico-btn is-close" data-act="close" title="取消 (Esc)">
            <svg viewBox="0 0 20 20" fill="none"><path d="M5.5 5.5L14.5 14.5M14.5 5.5L5.5 14.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
          </button>
          <button type="button" class="ss-ico-btn is-primary" data-act="copy" title="复制完成 (Enter)">
            <svg viewBox="0 0 20 20" fill="none"><path d="M4.5 10.4L8.2 14L15.6 6.4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const stage = overlay.querySelector('#ss-studio-stage');
    const baseCanvas = overlay.querySelector('#ss-base-canvas');
    const drawCanvas = overlay.querySelector('#ss-draw-canvas');
    const dimMask = overlay.querySelector('#ss-dim-mask');
    const selBox = overlay.querySelector('#ss-sel-box');
    const sizeBadge = overlay.querySelector('#ss-size-badge');
    const toolbar = overlay.querySelector('#ss-toolbar');
    const textInput = overlay.querySelector('#ss-text-input');

    const maxW = Math.max(360, window.innerWidth - 48);
    const maxH = Math.max(260, window.innerHeight - 92);
    const isLongImage = baseImg.height > baseImg.width * 1.65 && mode === 'annotate';
    const fitScale = isLongImage
      ? Math.min(1, maxW / baseImg.width)
      : Math.min(1, maxW / baseImg.width, maxH / baseImg.height);
    const dispW = Math.max(200, Math.round(baseImg.width * fitScale));
    const dispH = Math.max(120, Math.round(baseImg.height * fitScale));
    const scaleX = baseImg.width / dispW;
    const scaleY = baseImg.height / dispH;

    // CSS 尺寸适配窗口，内部画布保持 100% 原始无损物理分辨率
    stage.style.width = `${dispW}px`;
    stage.style.height = `${dispH}px`;
    baseCanvas.style.width = `${dispW}px`;
    baseCanvas.style.height = `${dispH}px`;
    drawCanvas.style.width = `${dispW}px`;
    drawCanvas.style.height = `${dispH}px`;
    baseCanvas.width = baseImg.width;
    baseCanvas.height = baseImg.height;
    drawCanvas.width = baseImg.width;
    drawCanvas.height = baseImg.height;

    const baseCtx = baseCanvas.getContext('2d', { willReadFrequently: true });
    baseCtx.imageSmoothingEnabled = false;
    baseCtx.drawImage(baseImg, 0, 0);
    const drawCtx = drawCanvas.getContext('2d');

    function redrawAnnotations() {
      drawCtx.clearRect(0, 0, drawCanvas.width, drawCanvas.height);
      for (const act of actions) {
        renderAction(drawCtx, act, baseCanvas, scaleX, scaleY);
      }
      if (activeDraft) {
        renderAction(drawCtx, activeDraft, baseCanvas, scaleX, scaleY);
      }
    }

    function updateSelUI() {
      if (!sel || sel.w < 4 || sel.h < 4) {
        selBox.classList.add('hidden');
        dimMask.style.clipPath = '';
        toolbar.classList.add('hidden');
        return;
      }
      selBox.classList.remove('hidden');
      selBox.style.left = `${sel.x}px`;
      selBox.style.top = `${sel.y}px`;
      selBox.style.width = `${sel.w}px`;
      selBox.style.height = `${sel.h}px`;

      const realW = Math.max(1, Math.round(sel.w * scaleX));
      const realH = Math.max(1, Math.round(sel.h * scaleY));
      sizeBadge.textContent = `${realW} × ${realH}`;
      sizeBadge.style.top = sel.y < 30 ? '4px' : '-26px';

      const isFull = sel.x <= 1 && sel.y <= 1 && sel.w >= dispW - 2 && sel.h >= dispH - 2;
      dimMask.classList.toggle('hidden', isFull && mode === 'annotate');

      const x1 = sel.x;
      const y1 = sel.y;
      const x2 = sel.x + sel.w;
      const y2 = sel.y + sel.h;
      dimMask.style.clipPath = `polygon(0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${x1}px ${y1}px, ${x1}px ${y2}px, ${x2}px ${y2}px, ${x2}px ${y1}px, ${x1}px ${y1}px)`;

      toolbar.classList.remove('hidden');
      const tbW = toolbar.offsetWidth || 430;
      const tbLeft = Math.max(6, Math.min(dispW - tbW - 6, sel.x + sel.w - tbW));
      const belowY = sel.y + sel.h + 10;
      const tbTop = belowY + 46 <= dispH ? belowY : Math.max(8, sel.y - 46);
      toolbar.style.left = `${Math.round(tbLeft)}px`;
      toolbar.style.top = `${Math.round(tbTop)}px`;
    }

    if (mode === 'annotate') {
      sel = { x: 0, y: 0, w: dispW, h: dispH };
      dimMask.classList.add('hidden');
      updateSelUI();
    }

    function exportResultDataUrl() {
      const box = sel && sel.w >= 4 && sel.h >= 4 ? sel : { x: 0, y: 0, w: dispW, h: dispH };
      const outCanvas = document.createElement('canvas');
      outCanvas.width = baseImg.width;
      outCanvas.height = baseImg.height;
      const outCtx = outCanvas.getContext('2d');
      outCtx.imageSmoothingEnabled = false;
      outCtx.drawImage(baseCanvas, 0, 0);
      outCtx.drawImage(drawCanvas, 0, 0);

      const cx = Math.max(0, Math.round(box.x * scaleX));
      const cy = Math.max(0, Math.round(box.y * scaleY));
      const cw = Math.max(1, Math.min(baseImg.width - cx, Math.round(box.w * scaleX)));
      const ch = Math.max(1, Math.min(baseImg.height - cy, Math.round(box.h * scaleY)));

      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = cw;
      cropCanvas.height = ch;
      const cctx = cropCanvas.getContext('2d');
      cctx.imageSmoothingEnabled = false;
      cctx.drawImage(outCanvas, cx, cy, cw, ch, 0, 0, cw, ch);
      return { dataUrl: cropCanvas.toDataURL('image/png'), width: cw, height: ch };
    }

    function commitTextInput() {
      if (textInput.classList.contains('hidden')) return;
      const txt = textInput.value.trim();
      const tx = Number(textInput.dataset.x || 0);
      const ty = Number(textInput.dataset.y || 0);
      textInput.value = '';
      textInput.classList.add('hidden');
      if (txt) {
        actions.push({ type: 'text', x: tx, y: ty, text: txt, color, sizeKey });
        redrawAnnotations();
      }
    }

    textInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); commitTextInput(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); textInput.value = ''; textInput.classList.add('hidden'); }
    });
    textInput.addEventListener('blur', commitTextInput);

    function getStagePoint(ev) {
      const rect = stage.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(dispW, ev.clientX - rect.left)),
        y: Math.max(0, Math.min(dispH, ev.clientY - rect.top))
      };
    }

    const CURSOR_MAP = {
      nw: 'nwse-resize',
      se: 'nwse-resize',
      ne: 'nesw-resize',
      sw: 'nesw-resize',
      n: 'ns-resize',
      s: 'ns-resize',
      w: 'ew-resize',
      e: 'ew-resize'
    };

    function hitTestSelection(pt) {
      if (!sel || sel.w < 4 || sel.h < 4) return null;
      const x1 = sel.x;
      const y1 = sel.y;
      const x2 = sel.x + sel.w;
      const y2 = sel.y + sel.h;
      const cr = 9;
      const er = 6;
      if (Math.abs(pt.x - x1) <= cr && Math.abs(pt.y - y1) <= cr) return 'nw';
      if (Math.abs(pt.x - x2) <= cr && Math.abs(pt.y - y1) <= cr) return 'ne';
      if (Math.abs(pt.x - x1) <= cr && Math.abs(pt.y - y2) <= cr) return 'sw';
      if (Math.abs(pt.x - x2) <= cr && Math.abs(pt.y - y2) <= cr) return 'se';
      if (pt.x >= x1 - er && pt.x <= x2 + er) {
        if (Math.abs(pt.y - y1) <= er) return 'n';
        if (Math.abs(pt.y - y2) <= er) return 's';
      }
      if (pt.y >= y1 - er && pt.y <= y2 + er) {
        if (Math.abs(pt.x - x1) <= er) return 'w';
        if (Math.abs(pt.x - x2) <= er) return 'e';
      }
      if (pt.x > x1 && pt.x < x2 && pt.y > y1 && pt.y < y2) return 'move';
      return null;
    }

    function updateStageCursor(pt) {
      if (dragState) {
        if (dragState.kind === 'move') stage.style.cursor = 'move';
        else if (dragState.kind === 'resize') stage.style.cursor = CURSOR_MAP[dragState.dir] || 'crosshair';
        else stage.style.cursor = 'crosshair';
        return;
      }
      const hit = hitTestSelection(pt);
      if (hit && hit !== 'move') {
        stage.style.cursor = CURSOR_MAP[hit] || 'crosshair';
      } else if (hit === 'move') {
        stage.style.cursor = tool ? (tool === 'text' ? 'text' : 'crosshair') : 'move';
      } else {
        stage.style.cursor = 'crosshair';
      }
    }

    stage.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest('#ss-toolbar') || e.target === textInput) return;
      commitTextInput();
      const pt = getStagePoint(e);

      if (mode === 'select' && !sel) {
        dragState = { kind: 'select', x0: pt.x, y0: pt.y };
        sel = { x: pt.x, y: pt.y, w: 0, h: 0 };
        return;
      }

      const hit = hitTestSelection(pt);
      if (hit && hit !== 'move') {
        dragState = {
          kind: 'resize',
          dir: hit,
          start: { x1: sel.x, y1: sel.y, x2: sel.x + sel.w, y2: sel.y + sel.h }
        };
        updateStageCursor(pt);
        return;
      }

      if (hit === 'move') {
        if (!tool) {
          dragState = {
            kind: 'move',
            x0: pt.x,
            y0: pt.y,
            origX: sel.x,
            origY: sel.y,
            w: sel.w,
            h: sel.h
          };
          updateStageCursor(pt);
          return;
        }
        if (tool === 'text') {
          textInput.style.left = `${Math.round(pt.x)}px`;
          textInput.style.top = `${Math.round(pt.y)}px`;
          textInput.style.color = color;
          textInput.style.fontSize = `${getSizeCfg(sizeKey).fontSize}px`;
          textInput.dataset.x = String(pt.x);
          textInput.dataset.y = String(pt.y);
          textInput.classList.remove('hidden');
          setTimeout(() => textInput.focus(), 10);
          return;
        }
        if (tool === 'rect') activeDraft = { type: 'rect', x: pt.x, y: pt.y, w: 0, h: 0, color, sizeKey };
        else if (tool === 'arrow') activeDraft = { type: 'arrow', x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y, color, sizeKey };
        else if (tool === 'pen' || tool === 'mosaic') activeDraft = { type: tool, points: [pt], color, sizeKey };
        dragState = { kind: 'draw', x0: pt.x, y0: pt.y };
      } else if (mode === 'select') {
        actions = [];
        redrawAnnotations();
        tool = null;
        toolbar.querySelectorAll('[data-tool]').forEach((b) => b.classList.remove('active'));
        dragState = { kind: 'select', x0: pt.x, y0: pt.y };
        sel = { x: pt.x, y: pt.y, w: 0, h: 0 };
      }
    });

    mouseMoveHandler = (e) => {
      if (!overlay) return;
      const pt = getStagePoint(e);
      if (!dragState) {
        updateStageCursor(pt);
        return;
      }
      if (dragState.kind === 'select') {
        sel = {
          x: Math.min(dragState.x0, pt.x),
          y: Math.min(dragState.y0, pt.y),
          w: Math.abs(pt.x - dragState.x0),
          h: Math.abs(pt.y - dragState.y0)
        };
        updateSelUI();
      } else if (dragState.kind === 'move') {
        const nx = Math.max(0, Math.min(dispW - dragState.w, dragState.origX + (pt.x - dragState.x0)));
        const ny = Math.max(0, Math.min(dispH - dragState.h, dragState.origY + (pt.y - dragState.y0)));
        sel = { x: nx, y: ny, w: dragState.w, h: dragState.h };
        updateSelUI();
      } else if (dragState.kind === 'resize') {
        let { x1, y1, x2, y2 } = dragState.start;
        const d = dragState.dir;
        if (d.includes('w')) x1 = pt.x;
        if (d.includes('e')) x2 = pt.x;
        if (d.includes('n')) y1 = pt.y;
        if (d.includes('s')) y2 = pt.y;
        let nx = Math.min(x1, x2);
        let ny = Math.min(y1, y2);
        let nw = Math.max(10, Math.abs(x2 - x1));
        let nh = Math.max(10, Math.abs(y2 - y1));
        if (nx + nw > dispW) nx = Math.max(0, dispW - nw);
        if (ny + nh > dispH) ny = Math.max(0, dispH - nh);
        sel = { x: nx, y: ny, w: nw, h: nh };
        updateSelUI();
      } else if (dragState.kind === 'draw' && activeDraft) {
        if (activeDraft.type === 'rect') {
          activeDraft.x = Math.min(dragState.x0, pt.x);
          activeDraft.y = Math.min(dragState.y0, pt.y);
          activeDraft.w = Math.abs(pt.x - dragState.x0);
          activeDraft.h = Math.abs(pt.y - dragState.y0);
        } else if (activeDraft.type === 'arrow') {
          activeDraft.x2 = pt.x;
          activeDraft.y2 = pt.y;
        } else {
          activeDraft.points.push(pt);
        }
        redrawAnnotations();
      }
    };
    window.addEventListener('mousemove', mouseMoveHandler);

    mouseUpHandler = (e) => {
      if (!dragState) return;
      if (dragState.kind === 'select') {
        if (!sel || sel.w < 10 || sel.h < 10) sel = null;
        updateSelUI();
      } else if (dragState.kind === 'draw' && activeDraft) {
        const valid =
          (activeDraft.type === 'rect' && (activeDraft.w > 3 || activeDraft.h > 3)) ||
          (activeDraft.type === 'arrow' && Math.hypot(activeDraft.x2 - activeDraft.x1, activeDraft.y2 - activeDraft.y1) > 4) ||
          ((activeDraft.type === 'pen' || activeDraft.type === 'mosaic') && activeDraft.points.length > 1);
        if (valid) actions.push(activeDraft);
        activeDraft = null;
        redrawAnnotations();
      }
      dragState = null;
      if (overlay) updateStageCursor(getStagePoint(e));
    };
    window.addEventListener('mouseup', mouseUpHandler);

    stage.addEventListener('dblclick', async (e) => {
      if (e.target.closest('#ss-toolbar') || !sel || sel.w < 10 || sel.h < 10) return;
      commitTextInput();
      const res = exportResultDataUrl();
      const cb = callbacks.onCopy;
      closeStudio();
      if (typeof cb === 'function') await cb(res);
    });

    toolbar.querySelectorAll('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.tool;
        tool = tool === next ? null : next;
        toolbar.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
      });
    });

    toolbar.querySelectorAll('[data-size]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sizeKey = btn.dataset.size;
        toolbar.querySelectorAll('[data-size]').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    toolbar.querySelectorAll('[data-color]').forEach((dot) => {
      dot.addEventListener('click', () => {
        color = dot.dataset.color;
        toolbar.querySelectorAll('[data-color]').forEach((d) => d.classList.toggle('active', d === dot));
      });
    });

    toolbar.querySelectorAll('[data-act]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const act = btn.dataset.act;
        if (act === 'undo') {
          actions.pop();
          redrawAnnotations();
        } else if (act === 'reselect') {
          actions = [];
          redrawAnnotations();
          mode = 'select';
          tool = null;
          toolbar.querySelectorAll('[data-tool]').forEach((b) => b.classList.remove('active'));
          dimMask.classList.remove('hidden');
          sel = null;
          updateSelUI();
        } else if (act === 'copy') {
          commitTextInput();
          const res = exportResultDataUrl();
          const cb = callbacks.onCopy;
          closeStudio();
          if (typeof cb === 'function') await cb(res);
        } else if (act === 'save') {
          commitTextInput();
          const res = exportResultDataUrl();
          const cb = callbacks.onSave;
          closeStudio();
          if (typeof cb === 'function') await cb(res);
        } else if (act === 'close') {
          closeStudio();
        }
      });
    });

    keyHandler = async (e) => {
      if (!overlay) return;
      if (document.activeElement === textInput) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeStudio();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        actions.pop();
        redrawAnnotations();
      } else if (e.key === 'Enter' && sel && sel.w >= 10 && sel.h >= 10) {
        e.preventDefault();
        commitTextInput();
        const res = exportResultDataUrl();
        const cb = callbacks.onCopy;
        closeStudio();
        if (typeof cb === 'function') await cb(res);
      } else if (sel && sel.w >= 10 && sel.h >= 10 && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        if (e.key === 'ArrowLeft') sel.x = Math.max(0, sel.x - step);
        else if (e.key === 'ArrowRight') sel.x = Math.min(dispW - sel.w, sel.x + step);
        else if (e.key === 'ArrowUp') sel.y = Math.max(0, sel.y - step);
        else if (e.key === 'ArrowDown') sel.y = Math.min(dispH - sel.h, sel.y + step);
        updateSelUI();
      }
    };
    window.addEventListener('keydown', keyHandler, true);
  }

  window.OrbitScreenshotStudio = {
    open,
    close: closeStudio
  };
})();
