/* ORBIT 运维扩展模块：1. 分系统服务器资源配置台账  2. 故障复盘画板 (Easel) */
(function () {
  function $(id) {
    return document.getElementById(id);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ==================== 一、服务器资源配置台账（分系统管理） ====================
  let srvActiveSys = '全部';
  let srvActiveEnv = '全部';
  let srvEditingId = '';
  let srvBoardCache = null;

  function getEnvClass(env) {
    if (env === '生产') return 'env-prod';
    if (env === '测试') return 'env-test';
    return 'env-dr';
  }

  async function refreshServersData() {
    if (!window.vaultAPI || !window.vaultAPI.getOpsBoard) return;
    srvBoardCache = await window.vaultAPI.getOpsBoard();
    if (typeof window.__orbitSyncOpsBoard === 'function') {
      window.__orbitSyncOpsBoard(srvBoardCache);
    }
    renderServersModal();
  }

  function renderServersModal() {
    const board = srvBoardCache || {};
    const systems = Array.isArray(board.serverSystems) && board.serverSystems.length
      ? board.serverSystems
      : ['维修资金系统', '监管平台', '数据库/中间件', '前置机/堡垒机', '其他系统'];
    const allServers = Array.isArray(board.servers) ? board.servers : [];

    // 更新弹窗标题计数
    const subEl = $('srv-total-sub');
    if (subEl) subEl.textContent = `共 ${allServers.length} 台`;

    // 系统分类胶囊栏
    const sysBar = $('srv-sys-bar');
    if (sysBar) {
      if (srvActiveSys !== '全部' && !systems.includes(srvActiveSys)) srvActiveSys = '全部';
      const pills = ['全部', ...systems];
      sysBar.innerHTML = '';
      for (const s of pills) {
        const cnt = s === '全部' ? allServers.length : allServers.filter((x) => (x.system || '') === s).length;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `pb-cat-pill ${srvActiveSys === s ? 'active' : ''}`;
        btn.textContent = `${s} ${cnt}`;
        btn.addEventListener('click', () => {
          srvActiveSys = s;
          renderServersModal();
        });
        sysBar.appendChild(btn);
      }
    }

    // 下拉选项同步
    const sysSel = $('srv-f-system');
    if (sysSel) {
      const prev = sysSel.value;
      sysSel.innerHTML = systems.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
      if (systems.includes(prev)) sysSel.value = prev;
    }

    // 过滤列表
    const q = ($('srv-search')?.value || '').trim().toLowerCase();
    const list = allServers.filter((item) => {
      if (srvActiveSys !== '全部' && (item.system || '') !== srvActiveSys) return false;
      if (srvActiveEnv !== '全部' && (item.env || '生产') !== srvActiveEnv) return false;
      if (!q) return true;
      return [item.system, item.name, item.privateIp, item.publicIp, item.os, item.ports, item.note, item.cpu, item.memory, item.disk]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });

    const grid = $('srv-grid');
    if (!grid) return;
    if (list.length === 0) {
      grid.innerHTML = '<div class="empty-state" style="grid-column:1/-1;padding:30px;">暂无匹配的服务器记录，点击右上角「+ 新增服务器」开始登记。</div>';
      return;
    }

    grid.innerHTML = '';
    for (const s of list) {
      const card = document.createElement('div');
      card.className = 'srv-card';
      const specs = [s.cpu, s.memory, s.disk].filter(Boolean).join(' · ');
      card.innerHTML = `
        <div class="srv-card-top">
          <div class="srv-card-title-wrap">
            <span class="srv-env-tag ${getEnvClass(s.env)}">${esc(s.env || '生产')}</span>
            <strong class="srv-card-name" title="${esc(s.name)}">${esc(s.name)}</strong>
          </div>
          <div class="srv-card-ops">
            <button type="button" class="acc-op-btn" data-act="edit" title="编辑">
              <svg viewBox="0 0 16 16" fill="none"><path d="M11.2 2.8L13.2 4.8L5.6 12.4L3 13L3.6 10.4L11.2 2.8Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>
            </button>
            <button type="button" class="acc-op-btn danger" data-act="del" title="删除">
              <svg viewBox="0 0 16 16" fill="none"><path d="M3.5 4.5H12.5M6 4.5V3.2C6 2.8 6.3 2.5 6.7 2.5H9.3C9.7 2.5 10 2.8 10 3.2V4.5M4.8 4.5L5.3 12.6C5.3 13.1 5.7 13.5 6.2 13.5H9.8C10.3 13.5 10.7 13.1 10.7 12.6L11.2 4.5" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
          </div>
        </div>
        <div class="srv-sys-line">
          <span class="srv-sys-pill">${esc(s.system || '其他系统')}</span>
          ${s.os ? `<span class="srv-os-text">${esc(s.os)}</span>` : ''}
        </div>
        <div class="srv-ip-rows">
          ${s.privateIp ? `<button type="button" class="srv-ip-chip" data-copy="${esc(s.privateIp)}" title="点击复制内网 IP"><span>内网</span><code>${esc(s.privateIp)}</code></button>` : ''}
          ${s.publicIp ? `<button type="button" class="srv-ip-chip public" data-copy="${esc(s.publicIp)}" title="点击复制公网 IP"><span>公网</span><code>${esc(s.publicIp)}</code></button>` : ''}
        </div>
        ${specs ? `<div class="srv-spec-line"><strong>配置</strong><span>${esc(specs)}</span></div>` : ''}
        ${s.ports ? `<div class="srv-spec-line"><strong>端口</strong><code>${esc(s.ports)}</code></div>` : ''}
        ${s.note ? `<div class="srv-note">${esc(s.note)}</div>` : ''}
      `;

      card.querySelectorAll('[data-copy]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const val = btn.getAttribute('data-copy');
          if (!val) return;
          await window.vaultAPI.copyText(val);
          if (typeof window.showToast === 'function') window.showToast(`已复制 IP：${val}`, 'success');
        });
      });

      card.querySelector('[data-act="edit"]').addEventListener('click', () => openServerForm(s));
      card.querySelector('[data-act="del"]').addEventListener('click', async () => {
        const ok = typeof window.showConfirm === 'function'
          ? await window.showConfirm(`确定要删除服务器「${s.name}」记录吗？`, '删除服务器记录')
          : true;
        if (!ok) return;
        await window.vaultAPI.deleteOpsServer(s.id);
        await refreshServersData();
        if (typeof window.showToast === 'function') window.showToast('已删除服务器记录', 'success');
      });

      grid.appendChild(card);
    }
  }

  function openServerForm(srv = null) {
    const panel = $('srv-form-panel');
    if (!panel) return;
    srvEditingId = srv ? srv.id : '';
    const titleEl = $('srv-form-title');
    if (titleEl) titleEl.textContent = srv ? '编辑服务器配置' : '新增服务器配置';
    $('srv-f-system').value = (srv && srv.system) || (srvActiveSys !== '全部' ? srvActiveSys : $('srv-f-system').options[0]?.value || '维修资金系统');
    $('srv-f-env').value = (srv && srv.env) || '生产';
    $('srv-f-name').value = (srv && srv.name) || '';
    $('srv-f-private-ip').value = (srv && srv.privateIp) || '';
    $('srv-f-public-ip').value = (srv && srv.publicIp) || '';
    $('srv-f-cpu').value = (srv && srv.cpu) || '';
    $('srv-f-mem').value = (srv && srv.memory) || '';
    $('srv-f-disk').value = (srv && srv.disk) || '';
    $('srv-f-os').value = (srv && srv.os) || '';
    $('srv-f-ports').value = (srv && srv.ports) || '';
    $('srv-f-note').value = (srv && srv.note) || '';
    panel.classList.remove('hidden');
    $('srv-f-name').focus();
  }

  function openServersModal() {
    const modal = $('servers-modal');
    if (!modal) return;
    $('srv-form-panel')?.classList.add('hidden');
    modal.classList.remove('hidden');
    refreshServersData();
  }

  // ==================== 二、内置故障复盘画板 (Easel) ====================
  let easelTool = 'rect'; // pen | rect | arrow | text
  let easelColor = '#ef4444';
  let easelLineWidth = 3;
  let easelActiveId = '';
  let easelBgImg = null;
  let easelShapes = []; // 矢量标注层，支持无限撤销
  let easelDrawing = false;
  let easelDraft = null;
  let easelSaveTimer = null;

  function getEaselCanvas() {
    return $('easel-canvas');
  }

  function renderEaselCanvas() {
    const canvas = getEaselCanvas();
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // 深色网格底板
    ctx.fillStyle = '#12141a';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.045)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 28) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 28) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // 绘制粘贴/导入的截图背景
    if (easelBgImg) {
      const ratio = Math.min((w - 24) / easelBgImg.width, (h - 24) / easelBgImg.height, 1);
      const dw = easelBgImg.width * ratio;
      const dh = easelBgImg.height * ratio;
      const dx = (w - dw) / 2;
      const dy = (h - dh) / 2;
      ctx.drawImage(easelBgImg, dx, dy, dw, dh);
    } else if (easelShapes.length === 0 && !easelDraft) {
      ctx.fillStyle = 'rgba(255,255,255,0.34)';
      ctx.font = '15px "Microsoft YaHei UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('按 Ctrl+V 直接粘贴报错截图，或点击上方「涂鸦 / 红框 / 箭头」开始故障复盘标注', w / 2, h / 2);
      ctx.textAlign = 'left';
    }

    const drawOne = (s) => {
      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = s.width || 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (s.type === 'pen' && Array.isArray(s.points) && s.points.length > 1) {
        ctx.beginPath();
        ctx.moveTo(s.points[0].x, s.points[0].y);
        for (let i = 1; i < s.points.length; i++) {
          ctx.lineTo(s.points[i].x, s.points[i].y);
        }
        ctx.stroke();
      } else if (s.type === 'rect') {
        ctx.strokeRect(s.x1, s.y1, s.x2 - s.x1, s.y2 - s.y1);
      } else if (s.type === 'arrow') {
        ctx.beginPath();
        ctx.moveTo(s.x1, s.y1);
        ctx.lineTo(s.x2, s.y2);
        ctx.stroke();
        const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
        const headLen = 14;
        ctx.beginPath();
        ctx.moveTo(s.x2, s.y2);
        ctx.lineTo(s.x2 - headLen * Math.cos(angle - Math.PI / 6), s.y2 - headLen * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(s.x2 - headLen * Math.cos(angle + Math.PI / 6), s.y2 - headLen * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fill();
      } else if (s.type === 'text' && s.text) {
        ctx.font = 'bold 16px "Microsoft YaHei UI", sans-serif';
        const metrics = ctx.measureText(s.text);
        ctx.fillStyle = 'rgba(12, 14, 19, 0.82)';
        ctx.fillRect(s.x1 - 5, s.y1 - 18, metrics.width + 10, 24);
        ctx.fillStyle = s.color;
        ctx.fillText(s.text, s.x1, s.y1);
      }
      ctx.restore();
    };

    for (const s of easelShapes) drawOne(s);
    if (easelDraft) drawOne(easelDraft);
  }

  function loadImageOntoEasel(dataUrl) {
    if (!dataUrl) {
      easelBgImg = null;
      renderEaselCanvas();
      return;
    }
    const img = new Image();
    img.onload = () => {
      easelBgImg = img;
      renderEaselCanvas();
    };
    img.src = dataUrl;
  }

  function scheduleSaveCurrentEasel() {
    clearTimeout(easelSaveTimer);
    easelSaveTimer = setTimeout(async () => {
      const canvas = getEaselCanvas();
      if (!canvas || !window.vaultAPI || !window.vaultAPI.saveOpsEasel) return;
      const title = ($('easel-title-input')?.value || '').trim();
      const notes = $('easel-notes-input')?.value || '';
      const imageDataUrl = canvas.toDataURL('image/png');
      const saved = await window.vaultAPI.saveOpsEasel({
        id: easelActiveId || undefined,
        title,
        imageDataUrl,
        notes
      });
      if (saved && saved.id) {
        easelActiveId = saved.id;
        await refreshEaselsSelector();
      }
    }, 500);
  }

  async function refreshEaselsSelector() {
    if (!window.vaultAPI || !window.vaultAPI.getOpsBoard) return;
    const ob = await window.vaultAPI.getOpsBoard();
    const list = Array.isArray(ob.easels) ? ob.easels : [];
    const sel = $('easel-select');
    if (!sel) return;
    if (list.length === 0) {
      sel.innerHTML = '<option value="">新建空白画板</option>';
      return;
    }
    sel.innerHTML = list.map((e) => `<option value="${esc(e.id)}">${esc(e.title)}</option>`).join('');
    if (easelActiveId && list.some((e) => e.id === easelActiveId)) {
      sel.value = easelActiveId;
    }
    return list;
  }

  async function selectEaselById(id) {
    const ob = await window.vaultAPI.getOpsBoard();
    const list = Array.isArray(ob.easels) ? ob.easels : [];
    const found = list.find((e) => e.id === id);
    easelShapes = [];
    if (!found) {
      easelActiveId = '';
      if ($('easel-title-input')) $('easel-title-input').value = `故障复盘 ${new Date().toLocaleDateString('zh-CN')}`;
      if ($('easel-notes-input')) {
        $('easel-notes-input').value = '【故障现象】\n\n【根因分析】\n\n【处理过程】\n\n【改进措施】\n';
      }
      loadImageOntoEasel('');
      return;
    }
    easelActiveId = found.id;
    if ($('easel-title-input')) $('easel-title-input').value = found.title || '';
    if ($('easel-notes-input')) $('easel-notes-input').value = found.notes || '';
    loadImageOntoEasel(found.imageDataUrl || '');
  }

  async function openEaselModal(initialDataUrl = '') {
    const modal = $('easel-modal');
    if (!modal) return;
    modal.classList.remove('hidden');
    const list = await refreshEaselsSelector();
    if (initialDataUrl) {
      easelActiveId = '';
      easelShapes = [];
      if ($('easel-title-input')) $('easel-title-input').value = `截图复盘 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
      if ($('easel-notes-input')) {
        $('easel-notes-input').value = '【故障现象】\n\n【根因分析】\n\n【处理过程】\n';
      }
      loadImageOntoEasel(initialDataUrl);
      scheduleSaveCurrentEasel();
    } else if (list && list.length > 0) {
      await selectEaselById(easelActiveId || list[0].id);
    } else {
      await selectEaselById('');
    }
  }

  function initOpsExtraModules() {
    // 1. 服务器台账事件绑定
    $('btn-close-servers')?.addEventListener('click', () => $('servers-modal')?.classList.add('hidden'));
    $('btn-srv-new')?.addEventListener('click', () => openServerForm(null));
    $('btn-srv-form-cancel')?.addEventListener('click', () => $('srv-form-panel')?.classList.add('hidden'));
    $('srv-search')?.addEventListener('input', renderServersModal);
    $('srv-env-filter')?.addEventListener('change', (e) => {
      srvActiveEnv = e.target.value || '全部';
      renderServersModal();
    });

    $('btn-srv-add-sys')?.addEventListener('click', async () => {
      const box = $('srv-new-sys-row');
      if (!box) return;
      box.classList.toggle('hidden');
      if (!box.classList.contains('hidden')) $('srv-new-sys-input')?.focus();
    });

    const commitNewSys = async () => {
      const name = ($('srv-new-sys-input')?.value || '').trim();
      if (!name) return;
      await window.vaultAPI.addOpsServerSystem(name);
      $('srv-new-sys-input').value = '';
      $('srv-new-sys-row')?.classList.add('hidden');
      srvActiveSys = name;
      await refreshServersData();
      if (typeof window.showToast === 'function') window.showToast(`已新增业务系统分类「${name}」`, 'success');
    };
    $('btn-srv-create-sys')?.addEventListener('click', commitNewSys);
    $('srv-new-sys-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitNewSys();
      }
    });

    $('srv-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saved = await window.vaultAPI.saveOpsServer({
        id: srvEditingId || undefined,
        system: $('srv-f-system').value,
        env: $('srv-f-env').value,
        name: $('srv-f-name').value,
        privateIp: $('srv-f-private-ip').value,
        publicIp: $('srv-f-public-ip').value,
        cpu: $('srv-f-cpu').value,
        memory: $('srv-f-mem').value,
        disk: $('srv-f-disk').value,
        os: $('srv-f-os').value,
        ports: $('srv-f-ports').value,
        note: $('srv-f-note').value
      });
      if (!saved) {
        if (typeof window.showToast === 'function') window.showToast('请至少填写主机名或 IP 地址', 'error');
        return;
      }
      $('srv-form-panel')?.classList.add('hidden');
      await refreshServersData();
      if (typeof window.showToast === 'function') window.showToast(srvEditingId ? '已更新服务器配置' : '已保存服务器配置', 'success');
    });

    $('btn-srv-export-md')?.addEventListener('click', async () => {
      const all = (srvBoardCache && srvBoardCache.servers) || [];
      if (all.length === 0) {
        if (typeof window.showToast === 'function') window.showToast('暂无可导出的服务器记录');
        return;
      }
      const lines = [
        '| 所属系统 | 环境 | 主机名/用途 | 内网 IP | 公网 IP | 配置规格 | 操作系统 | 端口 | 备注 |',
        '| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |'
      ];
      for (const s of all) {
        const spec = [s.cpu, s.memory, s.disk].filter(Boolean).join(' / ');
        lines.push(`| ${s.system || ''} | ${s.env || ''} | ${s.name || ''} | ${s.privateIp || ''} | ${s.publicIp || ''} | ${spec} | ${s.os || ''} | ${s.ports || ''} | ${s.note || ''} |`);
      }
      await window.vaultAPI.copyText(lines.join('\n'));
      if (typeof window.showToast === 'function') window.showToast(`已复制 ${all.length} 台服务器 Markdown 台账表格`, 'success');
    });

    // 2. 故障复盘画板 (Easel) 事件绑定
    $('btn-close-easel')?.addEventListener('click', () => $('easel-modal')?.classList.add('hidden'));
    $('easel-select')?.addEventListener('change', (e) => selectEaselById(e.target.value));
    $('btn-easel-new')?.addEventListener('click', () => selectEaselById(''));
    $('btn-easel-del')?.addEventListener('click', async () => {
      if (!easelActiveId) return;
      await window.vaultAPI.deleteOpsEasel(easelActiveId);
      easelActiveId = '';
      const list = await refreshEaselsSelector();
      await selectEaselById(list && list[0] ? list[0].id : '');
      if (typeof window.showToast === 'function') window.showToast('已删除当前画板', 'success');
    });

    $('easel-title-input')?.addEventListener('input', scheduleSaveCurrentEasel);
    $('easel-notes-input')?.addEventListener('input', scheduleSaveCurrentEasel);

    document.querySelectorAll('[data-easel-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        easelTool = btn.getAttribute('data-easel-tool');
        document.querySelectorAll('[data-easel-tool]').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    document.querySelectorAll('[data-easel-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        easelColor = btn.getAttribute('data-easel-color');
        document.querySelectorAll('[data-easel-color]').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    $('btn-easel-undo')?.addEventListener('click', () => {
      easelShapes.pop();
      renderEaselCanvas();
      scheduleSaveCurrentEasel();
    });
    $('btn-easel-clear')?.addEventListener('click', () => {
      easelShapes = [];
      easelBgImg = null;
      renderEaselCanvas();
      scheduleSaveCurrentEasel();
    });
    $('btn-easel-copy-img')?.addEventListener('click', async () => {
      const canvas = getEaselCanvas();
      if (!canvas) return;
      await window.vaultAPI.copyImageDataUrl(canvas.toDataURL('image/png'));
      if (typeof window.showToast === 'function') window.showToast('已复制复盘画板图片到剪贴板，可直接发群', 'success');
    });
    $('btn-easel-save-img')?.addEventListener('click', async () => {
      const canvas = getEaselCanvas();
      if (!canvas) return;
      const title = ($('easel-title-input')?.value || 'ORBIT故障复盘').replace(/[\\/:*?"<>|]/g, '-');
      const res = await window.vaultAPI.saveDataUrlPng({
        dataUrl: canvas.toDataURL('image/png'),
        defaultName: `${title}.png`
      });
      if (res && !res.canceled && typeof window.showToast === 'function') {
        window.showToast('已导出复盘画板 PNG 图片', 'success');
      }
    });

    // 画布鼠标绘制
    const canvas = getEaselCanvas();
    if (canvas) {
      const getPos = (e) => {
        const rect = canvas.getBoundingClientRect();
        return {
          x: ((e.clientX - rect.left) * canvas.width) / rect.width,
          y: ((e.clientY - rect.top) * canvas.height) / rect.height
        };
      };
      canvas.addEventListener('mousedown', (e) => {
        const p = getPos(e);
        if (easelTool === 'text') {
          const txtInput = $('easel-text-input');
          const txt = (txtInput && txtInput.value.trim()) || '故障点';
          easelShapes.push({ type: 'text', x1: p.x, y1: p.y, text: txt, color: easelColor });
          renderEaselCanvas();
          scheduleSaveCurrentEasel();
          return;
        }
        easelDrawing = true;
        if (easelTool === 'pen') {
          easelDraft = { type: 'pen', color: easelColor, width: easelLineWidth, points: [p] };
        } else {
          easelDraft = { type: easelTool, color: easelColor, width: easelLineWidth, x1: p.x, y1: p.y, x2: p.x, y2: p.y };
        }
      });
      canvas.addEventListener('mousemove', (e) => {
        if (!easelDrawing || !easelDraft) return;
        const p = getPos(e);
        if (easelDraft.type === 'pen') {
          easelDraft.points.push(p);
        } else {
          easelDraft.x2 = p.x;
          easelDraft.y2 = p.y;
        }
        renderEaselCanvas();
      });
      const finishDraw = () => {
        if (!easelDrawing || !easelDraft) return;
        easelDrawing = false;
        easelShapes.push(easelDraft);
        easelDraft = null;
        renderEaselCanvas();
        scheduleSaveCurrentEasel();
      };
      canvas.addEventListener('mouseup', finishDraw);
      canvas.addEventListener('mouseleave', finishDraw);
    }

    // 支持在打开画板时直接 Ctrl+V 粘贴剪贴板截图
    window.addEventListener('paste', (e) => {
      const modal = $('easel-modal');
      if (!modal || modal.classList.contains('hidden')) return;
      if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (const item of items) {
        if (item.type && item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (!blob) continue;
          const reader = new FileReader();
          reader.onload = () => {
            loadImageOntoEasel(reader.result);
            scheduleSaveCurrentEasel();
            if (typeof window.showToast === 'function') window.showToast('已将剪贴板截图贴入复盘画板', 'success');
          };
          reader.readAsDataURL(blob);
          e.preventDefault();
          break;
        }
      }
    });
  }

  window.openServersModal = openServersModal;
  window.openEaselModal = openEaselModal;
  window.initOpsExtraModules = initOpsExtraModules;
})();
