// ==================== ORBIT 完整截图与标注工作台 (Screenshot Studio) ====================
// 支持：1) 区域框选截图（带实时尺寸标尺与选区微调）
//       2) 专业标注：矩形、箭头、自由画笔、马赛克脱敏、文字、5色切换、逐步撤销 (Ctrl+Z)
//       3) 支持对可视区截图 / 整页长截图直接二次进入标注模式
(function () {
  const COLORS = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#ffffff'];

  let overlay = null;
  let baseImg = null;
  let mode = 'select'; // 'select' | 'annotate'
  let tool = 'rect';   // 'rect' | 'arrow' | 'pen' | 'mosaic' | 'text'
  let color = '#ef4444';
  let lineWidth = 3;
  let actions = [];
  let activeDraft = null;
  let sel = null; // { x, y, w, h } in CSS px relative to stage canvas
  let dragState = null;
  let callbacks = {};
  let keyHandler = null;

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
    const headLen = Math.max(12, w * 4.2);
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

  function applyMosaicStroke(ctx, srcCanvas, points, brushSize) {
    if (!points || points.length === 0) return;
    const block = Math.max(8, Math.round(brushSize * 2.2));
    const sw = srcCanvas.width;
    const sh = srcCanvas.height;
    const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
    const painted = new Set();

    for (const pt of points) {
      const r = Math.max(block, brushSize * 3.2);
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
    const lw = (act.lineWidth || 3) * ((sx + sy) / 2);
    ctx.save();
    if (act.type === 'rect') {
      ctx.strokeStyle = act.color;
      ctx.lineWidth = lw;
      ctx.lineJoin = 'round';
      ctx.strokeRect(act.x * sx, act.y * sy, act.w * sx, act.h * sy);
    } else if (act.type === 'arrow') {
      drawArrow(ctx, act.x1 * sx, act.y1 * sy, act.x2 * sx, act.y2 * sy, lw, act.color);
    } else if (act.type === 'pen') {
      if (act.points.length > 1) {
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
      }
    } else if (act.type === 'mosaic') {
      const scaledPts = act.points.map((p) => ({ x: p.x * sx, y: p.y * sy }));
      applyMosaicStroke(ctx, srcCanvas, scaledPts, lw);
    } else if (act.type === 'text' && act.text) {
      const fontSize = Math.round(16 * ((sx + sy) / 2));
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
    tool = 'rect';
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
        </div>
        <div id="ss-hint-bar" class="ss-hint-bar">拖动鼠标框选截图区域 · 双击或按 Enter 复制 · Esc 取消</div>
        <input id="ss-text-input" class="ss-text-input hidden" type="text" placeholder="输入标注文字，回车确认" />
        <div id="ss-toolbar" class="ss-toolbar hidden">
          <button type="button" class="ss-tb-btn active" data-tool="rect" title="矩形框选重点">▭ 矩形</button>
          <button type="button" class="ss-tb-btn" data-tool="arrow" title="绘制箭头">↗ 箭头</button>
          <button type="button" class="ss-tb-btn" data-tool="pen" title="自由画笔">✎ 画笔</button>
          <button type="button" class="ss-tb-btn" data-tool="mosaic" title="马赛克脱敏（遮挡 IP/手机号/密码）">▦ 马赛克</button>
          <button type="button" class="ss-tb-btn" data-tool="text" title="添加文字标注">T 文字</button>
          <span class="ss-tb-sep"></span>
          <div class="ss-color-row">
            ${COLORS.map((c) => `<button type="button" class="ss-color-dot ${c === color ? 'active' : ''}" data-color="${c}" style="background:${c};" title="切换画笔颜色"></button>`).join('')}
          </div>
          <span class="ss-tb-sep"></span>
          <button type="button" class="ss-tb-btn" data-act="undo" title="撤销上一步 (Ctrl+Z)">↩ 撤销</button>
          <button type="button" class="ss-tb-btn" data-act="reselect" title="重新框选区域">✂ 重选</button>
          <button type="button" class="ss-tb-btn" data-act="save" title="另存为 PNG 文件">💾 保存</button>
          <button type="button" class="ss-tb-btn is-primary" data-act="copy" title="复制图片到剪贴板 (Enter)">✓ 复制完成</button>
          <button type="button" class="ss-tb-btn is-close" data-act="close" title="取消 (Esc)">✕</button>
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
    const hintBar = overlay.querySelector('#ss-hint-bar');
    const toolbar = overlay.querySelector('#ss-toolbar');
    const textInput = overlay.querySelector('#ss-text-input');

    // 计算适配视口的画布展示尺寸（保留超长图垂直滚动支持）
    const maxW = Math.max(360, window.innerWidth - 48);
    const maxH = Math.max(260, window.innerHeight - 92);
    const isLongImage = baseImg.height > baseImg.width * 1.65 && mode === 'annotate';
    const fitScale = isLongImage
      ? Math.min(1, maxW / baseImg.width)
      : Math.min(1, maxW / baseImg.width, maxH / baseImg.height);
    const dispW = Math.max(200, Math.round(baseImg.width * fitScale));
    const dispH = Math.max(120, Math.round(baseImg.height * fitScale));

    stage.style.width = `${dispW}px`;
    stage.style.height = `${dispH}px`;
    baseCanvas.width = dispW;
    baseCanvas.height = dispH;
    drawCanvas.width = dispW;
    drawCanvas.height = dispH;

    const baseCtx = baseCanvas.getContext('2d', { willReadFrequently: true });
    const drawCtx = drawCanvas.getContext('2d');
    baseCtx.drawImage(baseImg, 0, 0, dispW, dispH);

    // 用于导出的原始高清离屏画布
    const fullSrcCanvas = document.createElement('canvas');
    fullSrcCanvas.width = baseImg.width;
    fullSrcCanvas.height = baseImg.height;
    fullSrcCanvas.getContext('2d', { willReadFrequently: true }).drawImage(baseImg, 0, 0);

    function redrawAnnotations() {
      drawCtx.clearRect(0, 0, dispW, dispH);
      for (const act of actions) {
        renderAction(drawCtx, act, baseCanvas, 1, 1);
      }
      if (activeDraft) {
        renderAction(drawCtx, activeDraft, baseCanvas, 1, 1);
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

      const realW = Math.max(1, Math.round((sel.w / dispW) * baseImg.width));
      const realH = Math.max(1, Math.round((sel.h / dispH) * baseImg.height));
      sizeBadge.textContent = `${realW} × ${realH}`;

      // 镂空暗遮罩（只高亮选区内部）
      const x1 = sel.x;
      const y1 = sel.y;
      const x2 = sel.x + sel.w;
      const y2 = sel.y + sel.h;
      dimMask.style.clipPath = `polygon(0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${x1}px ${y1}px, ${x1}px ${y2}px, ${x2}px ${y2}px, ${x2}px ${y1}px, ${x1}px ${y1}px)`;

      // 定位工具栏在选区正下方（若底部空间不够则贴在选区上方或内部底部）
      toolbar.classList.remove('hidden');
      const tbW = toolbar.offsetWidth || 620;
      const tbLeft = Math.max(6, Math.min(dispW - tbW - 6, sel.x + sel.w - tbW));
      const belowY = sel.y + sel.h + 10;
      const tbTop = belowY + 46 <= dispH ? belowY : Math.max(8, sel.y - 46);
      toolbar.style.left = `${Math.round(tbLeft)}px`;
      toolbar.style.top = `${Math.round(tbTop)}px`;
    }

    if (mode === 'annotate') {
      sel = { x: 0, y: 0, w: dispW, h: dispH };
      dimMask.classList.add('hidden');
      hintBar.textContent = '标注模式：可选矩形 / 箭头 / 画笔 / 马赛克脱敏 / 文字 · Ctrl+Z 撤销 · Enter 复制完成';
      updateSelUI();
    }

    function exportResultDataUrl() {
      const box = sel && sel.w >= 4 && sel.h >= 4 ? sel : { x: 0, y: 0, w: dispW, h: dispH };
      const sx = baseImg.width / dispW;
      const sy = baseImg.height / dispH;

      const outCanvas = document.createElement('canvas');
      outCanvas.width = baseImg.width;
      outCanvas.height = baseImg.height;
      const outCtx = outCanvas.getContext('2d');
      outCtx.drawImage(baseImg, 0, 0);
      for (const act of actions) {
        renderAction(outCtx, act, fullSrcCanvas, sx, sy);
      }

      const cx = Math.max(0, Math.round(box.x * sx));
      const cy = Math.max(0, Math.round(box.y * sy));
      const cw = Math.max(1, Math.min(baseImg.width - cx, Math.round(box.w * sx)));
      const ch = Math.max(1, Math.min(baseImg.height - cy, Math.round(box.h * sy)));

      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = cw;
      cropCanvas.height = ch;
      cropCanvas.getContext('2d').drawImage(outCanvas, cx, cy, cw, ch, 0, 0, cw, ch);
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
        actions.push({ type: 'text', x: tx, y: ty, text: txt, color, lineWidth });
        redrawAnnotations();
      }
    }

    textInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        commitTextInput();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        textInput.value = '';
        textInput.classList.add('hidden');
      }
    });
    textInput.addEventListener('blur', commitTextInput);

    function getStagePoint(ev) {
      const rect = stage.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(dispW, ev.clientX - rect.left)),
        y: Math.max(0, Math.min(dispH, ev.clientY - rect.top))
      };
    }

    stage.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('#ss-toolbar') || e.target === textInput) return;
      commitTextInput();
      const pt = getStagePoint(e);

      if (mode === 'select' && !sel) {
        dragState = { kind: 'select', x0: pt.x, y0: pt.y };
        sel = { x: pt.x, y: pt.y, w: 0, h: 0 };
        hintBar.classList.add('hidden');
        return;
      }

      // 已有选区：在选区内点击即开始标注
      if (sel && pt.x >= sel.x && pt.x <= sel.x + sel.w && pt.y >= sel.y && pt.y <= sel.y + sel.h) {
        if (tool === 'text') {
          textInput.style.left = `${Math.round(pt.x)}px`;
          textInput.style.top = `${Math.round(pt.y)}px`;
          textInput.style.color = color;
          textInput.dataset.x = String(pt.x);
          textInput.dataset.y = String(pt.y);
          textInput.classList.remove('hidden');
          setTimeout(() => textInput.focus(), 10);
          return;
        }
        if (tool === 'rect') {
          activeDraft = { type: 'rect', x: pt.x, y: pt.y, w: 0, h: 0, color, lineWidth };
        } else if (tool === 'arrow') {
          activeDraft = { type: 'arrow', x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y, color, lineWidth };
        } else if (tool === 'pen' || tool === 'mosaic') {
          activeDraft = { type: tool, points: [pt], color, lineWidth };
        }
        dragState = { kind: 'draw', x0: pt.x, y0: pt.y };
      } else if (mode === 'select') {
        // 点击选区外：重新拉新选区
        actions = [];
        redrawAnnotations();
        dragState = { kind: 'select', x0: pt.x, y0: pt.y };
        sel = { x: pt.x, y: pt.y, w: 0, h: 0 };
      }
    });

    stage.addEventListener('mousemove', (e) => {
      if (!dragState) return;
      const pt = getStagePoint(e);
      if (dragState.kind === 'select') {
        sel = {
          x: Math.min(dragState.x0, pt.x),
          y: Math.min(dragState.y0, pt.y),
          w: Math.abs(pt.x - dragState.x0),
          h: Math.abs(pt.y - dragState.y0)
        };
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
        } else if (activeDraft.type === 'pen' || activeDraft.type === 'mosaic') {
          activeDraft.points.push(pt);
        }
        redrawAnnotations();
      }
    });

    const finishDrag = () => {
      if (!dragState) return;
      if (dragState.kind === 'select') {
        if (!sel || sel.w < 10 || sel.h < 10) {
          sel = null;
          updateSelUI();
        } else {
          updateSelUI();
        }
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
    };

    window.addEventListener('mouseup', finishDrag);

    stage.addEventListener('dblclick', async (e) => {
      if (e.target.closest('#ss-toolbar') || !sel || sel.w < 10 || sel.h < 10) return;
      commitTextInput();
      const res = exportResultDataUrl();
      const cb = callbacks.onCopy;
      closeStudio();
      if (typeof cb === 'function') await cb(res);
    });

    // 工具栏按钮交互
    toolbar.querySelectorAll('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        tool = btn.dataset.tool;
        toolbar.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('active', b === btn));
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
          dimMask.classList.remove('hidden');
          sel = null;
          updateSelUI();
          hintBar.classList.remove('hidden');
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
      }
    };
    window.addEventListener('keydown', keyHandler, true);
  }

  window.OrbitScreenshotStudio = {
    open,
    close: closeStudio
  };
})();
