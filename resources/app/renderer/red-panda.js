// ==================== 3D 毛绒手办双形态互动团宠（小红熊猫 & 黑白大熊猫） ====================
// 1) 双形态一键切换：3D 橘棕色小红熊猫 / 3D 黑白大熊猫（自动记忆偏好）
// 2) 多样化展示位置：首页主舞台 / 全局可拖拽悬浮挂件 / 隐藏
// 3) 丰富动作库：摸头蹭手、戳肚皮挠痒痒、喂苹果(捧苹果)、喂竹叶(嘴边啃竹叶)、喂奶茶(吸溜奶茶)、
//    随机才艺(360°打滚/欢呼蹦跳/伸懒腰/害羞歪头) + 空闲自主日常微动作
(function () {
  const PREFS_KEY = 'orbit_panda_prefs_v1';

  const MASCOT_ASSETS = {
    red: {
      idle: '../assets/mascots/red-idle.webp',
      apple: '../assets/mascots/red-happy.webp',
      name: '小橘'
    },
    giant: {
      idle: '../assets/mascots/giant-idle.webp',
      apple: null,
      name: '团子'
    }
  };

  const CHILL_QUOTES = [
    { text: '慢一点也没关系，系统稳稳跑着，你也在稳稳发光。', tag: '慢节奏' },
    { text: '今天的目标很简单：不背锅、不加班、准点喝杯好喝的。', tag: '小目标' },
    { text: '重启能解决 90% 的问题，深呼吸和热茶能解决剩下的 10%。', tag: '运维哲学' },
    { text: '服务器需要定期巡检，你的好心情也需要每天充充电。', tag: '充充电' },
    { text: '所有没报警的安静时刻，都是你过去细心排查换来的底气。', tag: '夸夸你' },
    { text: '风平浪静就是最高级别的浪漫，祝你今天 0 告警。', tag: '好运签' },
    { text: '工作是做不完的，但今天的晚风和落日只出现这一次。', tag: '晚风' },
    { text: '遇到棘手问题先别慌，站起来接杯水，答案常在路上冒出来。', tag: '松弛感' },
    { text: '把复杂的留给脚本，把轻松的留给自己。', tag: '偷个懒' },
    { text: '生活不是 24 小时高可用集群，偶尔也要允许自己低功耗运行。', tag: '低功耗' },
    { text: '别盯着屏幕焦虑啦，抬头看看窗外，顺便眨眨眼。', tag: '护眼' },
    { text: '代码和工单都有边界，但你的快乐没有上限。', tag: '好心情' },
    { text: '备份做好了，心就定了一半；咖啡泡好了，今天稳了一大半。', tag: '稳稳的' },
    { text: '今天也是顺顺利利、全绿无报错的一天。', tag: '全绿' }
  ];

  const PET_LINES = {
    red: [
      '呼噜呼噜~ 歪头蹭蹭你的手心！',
      '耳朵软软垂下来啦，摸头太治愈了~',
      '贴贴！把我的毛绒好运分你一半 ✨',
      '嘿嘿，再揉下去毛都要炸成蒲公英啦~',
      '被夸夸了！今天继续稳稳护航~'
    ],
    giant: [
      '滚滚~ 团子被摸得圆滚滚啦！',
      '黑眼圈发誓，今天绝不让你加班！',
      '头顶小嫩芽晃呀晃，好运马上来 ✨',
      '揉揉软肚皮，全天 0 告警~',
      '哼唧哼唧，国宝级运维能量 +10%！'
    ]
  };

  const TICKLE_LINES = [
    '哈哈哈好痒呀！肚皮不能乱戳啦~',
    '咯咯咯~ 别挠痒痒，要笑成一团毛球啦！',
    '呀！再戳我就要原地滚给你看咯 💫'
  ];

  const TRICK_LIST = [
    {
      anim: 'anim-roll',
      tag: '原地打滚',
      particles: ['💫', '✨', '🌟'],
      lines: ['看我来一个丝滑 360° 滚筒翻滚！', '咕噜咕噜滚一圈，把 Bug 全都压扁！']
    },
    {
      anim: 'anim-jump',
      tag: '开心起飞',
      particles: ['🎉', '✨', '⭐'],
      lines: ['耶！原地起跳欢呼，今天一定准点下班！', '蹦跶一下！电量瞬间回满 100%！']
    },
    {
      anim: 'anim-stretch',
      tag: '伸个懒腰',
      particles: ['🌿', '💭', '✨'],
      lines: ['呼——伸个大大的懒腰，你也活动下肩膀吧~', '阿呜~ 舒展一下筋骨，颈椎保护 +1！']
    },
    {
      anim: 'anim-shy',
      tag: '害羞晃晃',
      particles: ['💗', '🌸', '✨'],
      lines: ['唔… 一直盯着我看我会不好意思的啦~', '偷偷歪头瞄你一眼，认真工作的你好酷！']
    }
  ];

  const FEED_REACTIONS = {
    apple: {
      label: '脆苹果',
      emoji: '🍎',
      anim: 'anim-apple',
      particles: ['🍎', '✨', '💛'],
      lines: [
        '咔嚓咔嚓！捧着甜脆红苹果，幸福感拉满！',
        '嗷呜一口！吃饱饱帮你盯着系统不报错~',
        '好甜！奖励你今天提前清空所有烦恼！'
      ]
    },
    bamboo: {
      label: '嫩竹叶',
      emoji: '🎋',
      anim: 'anim-chew',
      particles: ['🎋', '🍃', '💚'],
      lines: [
        '嚼嚼嚼… 清清爽爽的嫩竹叶，瞬间神清气爽！',
        '嗯哼~ 绿色健康下午茶，你也记得多喝水哦！',
        '咬一口鲜嫩竹叶，今天的 Bug 统统退散！'
      ]
    },
    tea: {
      label: '热奶茶',
      emoji: '🧋',
      anim: 'anim-sip',
      particles: ['🧋', '🫧', '💛'],
      lines: [
        '吸溜吸溜~ 三分糖去冰，打工人续命神水！',
        '暖呼呼的珍珠奶茶下肚，心情立刻丝滑起来~',
        '干杯！敬我们稳如泰山的线上环境！'
      ]
    }
  };

  const ALMANAC_GOOD = [
    '喝杯热咖啡 / 奶茶',
    '伸个懒腰护颈椎',
    '准点打卡下班',
    '把好用的脚本存进库',
    '提前做好数据备份',
    '听一首喜欢的歌',
    '午休小睡 15 分钟',
    '和同事分享一条段子'
  ];

  const ALMANAC_AVOID = [
    '周五临下班动生产',
    '不看日志凭感觉猜',
    '连续久坐不喝水',
    '没备份直接覆盖文件',
    '带着焦虑过完今天',
    '在琐碎细节上内耗'
  ];

  const CORNER_WAKE_LINES = [
    '唔… 被你发现我在角落陪你啦，需要回轻享页歇会儿吗？',
    '呼… 我在角落帮你守着页面呢，忙完来摸摸我呀~',
    '伸个大懒腰！喝口水休息 30 秒吧 ✨',
    '盯——认真工作的你超帅！'
  ];

  const ALL_ANIM_CLASSES = [
    'anim-pet',
    'anim-tickle',
    'anim-apple',
    'anim-chew',
    'anim-sip',
    'anim-roll',
    'anim-jump',
    'anim-stretch',
    'anim-shy',
    'anim-idle-curious',
    'anim-idle-hop',
    'anim-idle-stretch'
  ];

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const obj = JSON.parse(raw);
        return {
          species: obj.species === 'giant' ? 'giant' : 'red',
          placement: ['stage', 'float', 'hidden'].includes(obj.placement) ? obj.placement : 'stage',
          floatPos: obj.floatPos && typeof obj.floatPos.x === 'number' && typeof obj.floatPos.y === 'number'
            ? { x: obj.floatPos.x, y: obj.floatPos.y }
            : null,
          petCount: Number(obj.petCount) || 0
        };
      }
    } catch {}
    return { species: 'red', placement: 'stage', floatPos: null, petCount: 0 };
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({
        species: runtime.species,
        placement: runtime.placement,
        floatPos: runtime.floatPos,
        petCount: runtime.petCount
      }));
    } catch {}
  }

  const initPrefs = loadPrefs();
  const runtime = {
    species: initPrefs.species,
    placement: initPrefs.placement,
    floatPos: initPrefs.floatPos,
    petCount: initPrefs.petCount,
    quoteOffset: 0,
    almanacOffset: 0,
    trickIndex: 0,
    cornerDismissed: false,
    bubbleText: '',
    bubbleTag: '',
    moodTimer: null,
    idleTimer: null,
    tiltMoveHandler: null,
    lastStageContainer: null,
    lastStageCtx: null,
    isDocsMode: false,
    onBackToChill: null,
    onOpenTodos: null
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getDaySeed() {
    const d = new Date();
    return d.getFullYear() * 1000 + (d.getMonth() + 1) * 40 + d.getDate();
  }

  function getTimeMood(prog) {
    const h = new Date().getHours();
    if (prog && prog.pct >= 100) {
      return { key: 'offwork', badge: '收工啦', hint: '背起小书包准备溜', icon: '✨' };
    }
    if (h < 10) {
      return { key: 'morning', badge: '早安元气', hint: '先喝口热咖啡醒醒神', icon: '☕' };
    }
    if (h >= 12 && h < 14) {
      return { key: 'noon', badge: '午休犯困', hint: '眼皮打架中，小憩一会', icon: '💤' };
    }
    if (h >= 17) {
      return { key: 'soon', badge: '快下班啦', hint: '尾巴已经开始摇晃', icon: '🌇' };
    }
    return { key: 'chill', badge: '松弛陪伴', hint: '摸摸头换句心情语录', icon: '🌿' };
  }

  function buildHero3DHtml(species, timeMood) {
    const asset = MASCOT_ASSETS[species] || MASCOT_ASSETS.red;
    return `
      <div class="rp-3d-rig" id="rp-3d-rig">
        <div class="rp-3d-aura" aria-hidden="true"></div>
        <div class="rp-3d-shadow" aria-hidden="true"></div>
        <div class="rp-3d-motion-layer" id="rp-3d-motion-layer">
          <img class="rp-3d-img rp-img-idle" src="${asset.idle}" alt="${asset.name}" draggable="false" />
          ${
            asset.apple
              ? `<img class="rp-3d-img rp-img-apple" src="${asset.apple}" alt="${asset.name}捧苹果" draggable="false" />`
              : ''
          }
          <span class="rp-held-prop" id="rp-held-prop" aria-hidden="true"></span>
        </div>
        <span class="rp-3d-mood-chip" aria-hidden="true">${timeMood.icon}</span>
      </div>
    `;
  }

  function buildCorner3DHtml(species) {
    const asset = MASCOT_ASSETS[species] || MASCOT_ASSETS.red;
    return `
      <div class="rp-corner-3d-wrap">
        <img class="rp-corner-3d-img rp-cimg-idle" src="${asset.idle}" alt="${asset.name}" draggable="false" />
        ${
          asset.apple
            ? `<img class="rp-corner-3d-img rp-cimg-apple" src="${asset.apple}" alt="${asset.name}捧苹果" draggable="false" />`
            : ''
        }
        <span class="rp-corner-prop" id="rp-corner-prop" aria-hidden="true"></span>
      </div>
    `;
  }

  function spawnFloatingParticles(host, symbols) {
    if (!host) return;
    const list = symbols || (runtime.species === 'giant' ? ['🎋', '💚', '✨'] : ['🧡', '✨', '💛']);
    list.forEach((sym, i) => {
      const el = document.createElement('span');
      el.className = 'rp-float-particle';
      el.textContent = sym;
      el.style.left = `${44 + (Math.random() * 30 - 15)}%`;
      el.style.top = `${20 + i * 7}%`;
      el.style.setProperty('--dx', `${Math.round(Math.random() * 56 - 28)}px`);
      host.appendChild(el);
      setTimeout(() => el.remove(), 1000);
    });
  }

  function cleanupStageTrackers() {
    if (runtime.tiltMoveHandler) {
      window.removeEventListener('mousemove', runtime.tiltMoveHandler);
      runtime.tiltMoveHandler = null;
    }
    if (runtime.idleTimer) {
      clearTimeout(runtime.idleTimer);
      runtime.idleTimer = null;
    }
  }

  function clampFloatPos(x, y, width, height) {
    const pad = 12;
    const maxX = Math.max(pad, window.innerWidth - width - pad);
    const maxY = Math.max(pad, window.innerHeight - height - pad);
    return {
      x: Math.round(Math.min(maxX, Math.max(pad, x))),
      y: Math.round(Math.min(maxY, Math.max(pad, y)))
    };
  }

  function applySpeciesAndPlacement(nextSpecies, nextPlacement) {
    if (nextSpecies && (nextSpecies === 'red' || nextSpecies === 'giant')) {
      runtime.species = nextSpecies;
    }
    if (nextPlacement && ['stage', 'float', 'hidden'].includes(nextPlacement)) {
      runtime.placement = nextPlacement;
      if (nextPlacement !== 'hidden') runtime.cornerDismissed = false;
    }
    savePrefs();
    if (runtime.lastStageContainer && runtime.lastStageContainer.isConnected && runtime.lastStageCtx) {
      runtime.lastStageContainer.innerHTML = '';
      renderChillStage(runtime.lastStageContainer, runtime.lastStageCtx);
    }
    syncCornerNap(runtime.isDocsMode, runtime.onBackToChill);
  }

  function renderChillStage(container, ctx) {
    cleanupStageTrackers();
    if (!container) return;
    runtime.lastStageContainer = container;
    runtime.lastStageCtx = ctx || {};
    runtime.onOpenTodos = (ctx && ctx.onOpenTodos) || null;

    const daySeed = getDaySeed();
    const quote = CHILL_QUOTES[(daySeed + runtime.quoteOffset) % CHILL_QUOTES.length];
    const good1 = ALMANAC_GOOD[(daySeed + runtime.almanacOffset) % ALMANAC_GOOD.length];
    const avoid1 = ALMANAC_AVOID[(daySeed + runtime.almanacOffset) % ALMANAC_AVOID.length];
    const prog = (ctx && ctx.prog) || { pct: 30, statusText: '今日搬砖中', remainText: '' };
    const todoCount = Number((ctx && ctx.todoCount) || 0);
    const timeMood = getTimeMood(prog);

    const activeBubbleText = runtime.bubbleText || quote.text;
    const activeBubbleTag = runtime.bubbleTag || quote.tag;
    const isGiant = runtime.species === 'giant';
    const isStageMode = runtime.placement === 'stage';

    const stage = document.createElement('div');
    stage.className = `rp-chill-stage ${isGiant ? 'is-giant' : 'is-red'} ${!isStageMode ? 'is-compact-stage' : ''}`;

    if (!isStageMode) {
      stage.innerHTML = `
        <div class="rp-ambient-blob rp-blob-1" aria-hidden="true"></div>
        <div class="rp-ambient-blob rp-blob-2" aria-hidden="true"></div>

        <div class="rp-bubble-wrap">
          <button type="button" class="rp-speech-bubble" id="rp-bubble-btn" title="点我换一句">
            <span class="rp-bubble-tag" id="rp-bubble-tag">✦ ${esc(activeBubbleTag)}</span>
            <span class="rp-bubble-text" id="rp-bubble-text">${esc(activeBubbleText)}</span>
          </button>
        </div>

        <div class="rp-compact-cards">
          <div class="rp-float-note rp-note-progress">
            <div class="rp-note-head">
              <span class="rp-note-dot"></span>
              <span class="rp-note-title">${esc(prog.pct >= 100 ? '今日收工' : `搬砖 ${prog.pct}%`)}</span>
            </div>
            <div class="rp-mini-track">
              <div class="rp-mini-fill" style="width:${Math.max(4, prog.pct)}%;">
                <span class="rp-paw-dot" aria-hidden="true">🐾</span>
              </div>
            </div>
            <div class="rp-note-sub">${esc(prog.remainText || timeMood.hint)}</div>
          </div>

          <div class="rp-float-note rp-note-almanac" id="rp-almanac-note">
            <div class="rp-note-head">
              <span class="rp-note-title">🌿 今日一签</span>
              <button type="button" class="rp-tiny-reroll" id="rp-reroll-almanac" title="再抽一签">↻</button>
            </div>
            <div class="rp-alm-line"><em class="is-good">宜</em><span id="rp-alm-good">${esc(good1)}</span></div>
            <div class="rp-alm-line"><em class="is-avoid">忌</em><span id="rp-alm-avoid">${esc(avoid1)}</span></div>
            ${
              todoCount > 0
                ? `<button type="button" class="rp-todo-nudge" id="rp-todo-nudge">📌 ${todoCount} 条待办 →</button>`
                : ''
            }
          </div>
        </div>

        <div class="rp-stage-restore-row">
          <button type="button" class="rp-restore-pill" id="rp-btn-recall-stage">
            ${runtime.placement === 'float' ? '🐾 团宠正在全局悬浮陪伴中 · 召回首页舞台' : '🐾 唤出 3D 小熊猫团宠'}
          </button>
        </div>
      `;
      container.appendChild(stage);

      stage.querySelector('#rp-bubble-btn')?.addEventListener('click', () => {
        runtime.quoteOffset += 1;
        const nextQ = CHILL_QUOTES[(daySeed + runtime.quoteOffset) % CHILL_QUOTES.length];
        runtime.bubbleTag = nextQ.tag;
        runtime.bubbleText = nextQ.text;
        const tEl = stage.querySelector('#rp-bubble-tag');
        const txtEl = stage.querySelector('#rp-bubble-text');
        if (tEl) tEl.textContent = `✦ ${nextQ.tag}`;
        if (txtEl) txtEl.textContent = nextQ.text;
      });
      stage.querySelector('#rp-reroll-almanac')?.addEventListener('click', () => {
        runtime.almanacOffset += 1;
        const gEl = stage.querySelector('#rp-alm-good');
        const aEl = stage.querySelector('#rp-alm-avoid');
        if (gEl) gEl.textContent = ALMANAC_GOOD[(daySeed + runtime.almanacOffset) % ALMANAC_GOOD.length];
        if (aEl) aEl.textContent = ALMANAC_AVOID[(daySeed + runtime.almanacOffset) % ALMANAC_AVOID.length];
      });
      stage.querySelector('#rp-todo-nudge')?.addEventListener('click', () => {
        if (typeof runtime.onOpenTodos === 'function') runtime.onOpenTodos();
      });
      stage.querySelector('#rp-btn-recall-stage')?.addEventListener('click', () => {
        applySpeciesAndPlacement(null, 'stage');
      });
      return;
    }

    stage.innerHTML = `
      <div class="rp-ambient-blob rp-blob-1" aria-hidden="true"></div>
      <div class="rp-ambient-blob rp-blob-2" aria-hidden="true"></div>

      <!-- 极简控制胶囊：一键切换品种 & 展示位置 -->
      <div class="rp-stage-controls" aria-label="团宠形态与位置设置">
        <button type="button" class="rp-ctrl-pill ${!isGiant ? 'active' : ''}" data-rp-species="red" title="切换为 3D 小红熊猫">🦊 小红熊猫</button>
        <button type="button" class="rp-ctrl-pill ${isGiant ? 'active' : ''}" data-rp-species="giant" title="切换为 3D 黑白大熊猫">🐼 大熊猫</button>
        <span class="rp-ctrl-sep" aria-hidden="true"></span>
        <button type="button" class="rp-ctrl-pill" data-rp-place="float" title="切换为全局可拖拽悬浮挂件，切到任意网页也能陪伴">📌 全局悬浮</button>
        <button type="button" class="rp-ctrl-pill" data-rp-place="hidden" title="暂时收起团宠">隐藏</button>
      </div>

      <!-- 错落悬浮：团宠对话气泡 -->
      <div class="rp-bubble-wrap">
        <button type="button" class="rp-speech-bubble" id="rp-bubble-btn" title="点我换一句">
          <span class="rp-bubble-tag" id="rp-bubble-tag">✦ ${esc(activeBubbleTag)}</span>
          <span class="rp-bubble-text" id="rp-bubble-text">${esc(activeBubbleText)}</span>
          <span class="rp-bubble-tail" aria-hidden="true"></span>
        </button>
      </div>

      <!-- 居中主舞台：3D 毛绒团宠 + 左侧极简进度 + 右侧今日一签 -->
      <div class="rp-organic-arena">
        <div class="rp-float-note rp-note-progress">
          <div class="rp-note-head">
            <span class="rp-note-dot"></span>
            <span class="rp-note-title">${esc(prog.pct >= 100 ? '今日收工' : `搬砖 ${prog.pct}%`)}</span>
          </div>
          <div class="rp-mini-track">
            <div class="rp-mini-fill" style="width:${Math.max(4, prog.pct)}%;">
              <span class="rp-paw-dot" aria-hidden="true">🐾</span>
            </div>
          </div>
          <div class="rp-note-sub">${esc(prog.remainText || timeMood.hint)}</div>
        </div>

        <div class="rp-hero-center">
          <div class="rp-panda-actor rp-panda-3d" id="rp-panda-actor" role="button" tabindex="0" title="点头部摸摸头 · 点肚皮挠痒痒 · 双击看才艺表演">
            ${buildHero3DHtml(runtime.species, timeMood)}
          </div>
          <div class="rp-action-dock" aria-label="和团宠互动">
            <button type="button" class="rp-act-chip" data-rp-act="pet" title="摸摸头">🖐 摸摸头</button>
            <button type="button" class="rp-act-chip" data-rp-act="feed-apple" title="喂脆苹果">🍎 苹果</button>
            <button type="button" class="rp-act-chip" data-rp-act="feed-bamboo" title="喂嫩竹叶">🎋 竹叶</button>
            <button type="button" class="rp-act-chip" data-rp-act="feed-tea" title="请喝热奶茶">🧋 奶茶</button>
            <button type="button" class="rp-act-chip" data-rp-act="trick" title="随机表演打滚、蹦跳、伸懒腰、害羞卖萌">🎲 卖个萌</button>
          </div>
        </div>

        <div class="rp-float-note rp-note-almanac" id="rp-almanac-note">
          <div class="rp-note-head">
            <span class="rp-note-title">🌿 今日一签</span>
            <button type="button" class="rp-tiny-reroll" id="rp-reroll-almanac" title="再抽一签">↻</button>
          </div>
          <div class="rp-alm-line"><em class="is-good">宜</em><span id="rp-alm-good">${esc(good1)}</span></div>
          <div class="rp-alm-line"><em class="is-avoid">忌</em><span id="rp-alm-avoid">${esc(avoid1)}</span></div>
          ${
            todoCount > 0
              ? `<button type="button" class="rp-todo-nudge" id="rp-todo-nudge">📌 ${todoCount} 条待办 →</button>`
              : ''
          }
        </div>
      </div>
    `;

    container.appendChild(stage);

    const actor = stage.querySelector('#rp-panda-actor');
    const rig = stage.querySelector('#rp-3d-rig');
    const heldPropEl = stage.querySelector('#rp-held-prop');
    const bubbleTagEl = stage.querySelector('#rp-bubble-tag');
    const bubbleTextEl = stage.querySelector('#rp-bubble-text');
    const bubbleBtn = stage.querySelector('#rp-bubble-btn');

    function setBubble(tag, text) {
      runtime.bubbleTag = tag;
      runtime.bubbleText = text;
      if (bubbleTagEl) bubbleTagEl.textContent = `✦ ${tag}`;
      if (bubbleTextEl) bubbleTextEl.textContent = text;
      if (bubbleBtn) {
        bubbleBtn.classList.remove('is-pop');
        void bubbleBtn.offsetWidth;
        bubbleBtn.classList.add('is-pop');
      }
    }

    function playAnim(animClass, opts) {
      if (!actor) return;
      const { durationMs = 2000, useApplePose = false, propEmoji = '' } = opts || {};
      clearTimeout(runtime.moodTimer);
      actor.classList.remove(...ALL_ANIM_CLASSES, 'show-apple-pose');
      if (heldPropEl) {
        heldPropEl.textContent = '';
        heldPropEl.classList.remove('is-visible');
      }
      void actor.offsetWidth;
      if (animClass) actor.classList.add(animClass);
      if (useApplePose) actor.classList.add('show-apple-pose');
      if (propEmoji && heldPropEl) {
        heldPropEl.textContent = propEmoji;
        heldPropEl.classList.add('is-visible');
      }
      runtime.moodTimer = setTimeout(() => {
        actor.classList.remove(...ALL_ANIM_CLASSES, 'show-apple-pose');
        if (heldPropEl) {
          heldPropEl.classList.remove('is-visible');
          heldPropEl.textContent = '';
        }
      }, durationMs);
    }

    function doPet() {
      runtime.petCount += 1;
      savePrefs();
      // 摸头：压扁歪头蹭手 + 呼噜音符（绝不掏苹果）
      playAnim('anim-pet', { durationMs: 1700, useApplePose: false });
      spawnFloatingParticles(actor, runtime.species === 'giant' ? ['💚', '♪', '✨'] : ['🧡', '♪', '💗']);
      if (runtime.petCount % 2 === 1) {
        runtime.quoteOffset += 1;
        const nextQ = CHILL_QUOTES[(daySeed + runtime.quoteOffset) % CHILL_QUOTES.length];
        setBubble(nextQ.tag, nextQ.text);
      } else {
        const pool = PET_LINES[runtime.species] || PET_LINES.red;
        const line = pool[(runtime.petCount - 1) % pool.length];
        setBubble(`亲密度 +${runtime.petCount}`, line);
      }
    }

    function doTickle() {
      playAnim('anim-tickle', { durationMs: 1500, useApplePose: false });
      spawnFloatingParticles(actor, ['😆', '💫', '✨']);
      const line = TICKLE_LINES[Math.floor(Math.random() * TICKLE_LINES.length)];
      setBubble('痒痒警报', line);
    }

    function doTrick() {
      const trick = TRICK_LIST[runtime.trickIndex % TRICK_LIST.length];
      runtime.trickIndex += 1;
      playAnim(trick.anim, { durationMs: 1800, useApplePose: false });
      spawnFloatingParticles(actor, trick.particles);
      const line = trick.lines[Math.floor(Math.random() * trick.lines.length)];
      setBubble(trick.tag, line);
    }

    function doFeed(kind) {
      const cfg = FEED_REACTIONS[kind] || FEED_REACTIONS.apple;
      const isApple = kind === 'apple';
      const hasApplePose = Boolean(MASCOT_ASSETS[runtime.species]?.apple);
      // 仅小红熊猫喂苹果时切换捧红苹果图；其余喂食在嘴边浮现对应食物道具 + 专属吃喝动画
      playAnim(cfg.anim, {
        durationMs: 2400,
        useApplePose: isApple && hasApplePose,
        propEmoji: isApple && hasApplePose ? '' : cfg.emoji
      });
      spawnFloatingParticles(actor, cfg.particles);
      const line = cfg.lines[Math.floor(Math.random() * cfg.lines.length)];
      setBubble(`投喂 · ${cfg.label}`, line);
      runtime.almanacOffset += 1;
      const gEl = stage.querySelector('#rp-alm-good');
      const aEl = stage.querySelector('#rp-alm-avoid');
      if (gEl) gEl.textContent = ALMANAC_GOOD[(daySeed + runtime.almanacOffset) % ALMANAC_GOOD.length];
      if (aEl) aEl.textContent = ALMANAC_AVOID[(daySeed + runtime.almanacOffset) % ALMANAC_AVOID.length];
    }

    // 空闲自主日常微动作（每隔 10~17 秒自己卖个萌）
    function scheduleIdleAntic() {
      if (runtime.idleTimer) clearTimeout(runtime.idleTimer);
      const delay = 10000 + Math.floor(Math.random() * 7000);
      runtime.idleTimer = setTimeout(() => {
        if (!actor || !actor.isConnected) return;
        const isBusy = ALL_ANIM_CLASSES.some((c) => actor.classList.contains(c));
        if (!isBusy) {
          const antics = [
            { anim: 'anim-idle-curious', sym: ['💭'] },
            { anim: 'anim-idle-hop', sym: ['✨'] },
            { anim: 'anim-idle-stretch', sym: ['🎵'] }
          ];
          const pick = antics[Math.floor(Math.random() * antics.length)];
          playAnim(pick.anim, { durationMs: 1400 });
          spawnFloatingParticles(actor, pick.sym);
        }
        scheduleIdleAntic();
      }, delay);
    }
    scheduleIdleAntic();

    stage.querySelectorAll('[data-rp-species]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sp = btn.dataset.rpSpecies;
        if (sp === runtime.species) return;
        runtime.bubbleTag = sp === 'giant' ? '团子登场' : '小橘登场';
        runtime.bubbleText = sp === 'giant'
          ? '滚滚报到！黑白团子来陪你轻松上班啦 🎋'
          : '哈喽~ 蓬松大尾巴小红熊猫来报道啦 🍎';
        applySpeciesAndPlacement(sp, null);
      });
    });

    stage.querySelectorAll('[data-rp-place]').forEach((btn) => {
      btn.addEventListener('click', () => {
        applySpeciesAndPlacement(null, btn.dataset.rpPlace);
      });
    });

    // 点上半身摸头、点下半身戳肚皮挠痒痒、双击表演才艺
    actor?.addEventListener('click', (e) => {
      const rect = actor.getBoundingClientRect();
      const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
      if (relY > 0.6) doTickle();
      else doPet();
    });

    actor?.addEventListener('dblclick', (e) => {
      e.preventDefault();
      doTrick();
    });

    actor?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        doPet();
      }
    });

    bubbleBtn?.addEventListener('click', () => {
      runtime.quoteOffset += 1;
      const nextQ = CHILL_QUOTES[(daySeed + runtime.quoteOffset) % CHILL_QUOTES.length];
      setBubble(nextQ.tag, nextQ.text);
      playAnim('anim-idle-hop', { durationMs: 900 });
    });

    stage.querySelectorAll('[data-rp-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.rpAct;
        if (act === 'pet') doPet();
        else if (act === 'feed-apple') doFeed('apple');
        else if (act === 'feed-bamboo') doFeed('bamboo');
        else if (act === 'feed-tea') doFeed('tea');
        else if (act === 'trick') doTrick();
      });
    });

    stage.querySelector('#rp-reroll-almanac')?.addEventListener('click', () => {
      runtime.almanacOffset += 1;
      const gEl = stage.querySelector('#rp-alm-good');
      const aEl = stage.querySelector('#rp-alm-avoid');
      if (gEl) gEl.textContent = ALMANAC_GOOD[(daySeed + runtime.almanacOffset) % ALMANAC_GOOD.length];
      if (aEl) aEl.textContent = ALMANAC_AVOID[(daySeed + runtime.almanacOffset) % ALMANAC_AVOID.length];
      spawnFloatingParticles(actor, ['🌿', '✨']);
    });

    stage.querySelector('#rp-todo-nudge')?.addEventListener('click', () => {
      if (typeof runtime.onOpenTodos === 'function') runtime.onOpenTodos();
    });

    // 3D 鼠标视差微转头跟随
    if (rig) {
      runtime.tiltMoveHandler = (ev) => {
        if (!actor || !actor.isConnected) {
          cleanupStageTrackers();
          return;
        }
        const rect = actor.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dx = Math.max(-1, Math.min(1, (ev.clientX - cx) / 360));
        const dy = Math.max(-1, Math.min(1, (ev.clientY - cy) / 300));
        const rotY = (dx * 11).toFixed(2);
        const rotX = (-dy * 8).toFixed(2);
        const shiftX = (dx * 4.5).toFixed(2);
        const shiftY = (dy * 3).toFixed(2);
        rig.style.transform = `perspective(680px) rotateX(${rotX}deg) rotateY(${rotY}deg) translate3d(${shiftX}px, ${shiftY}px, 0)`;
      };
      window.addEventListener('mousemove', runtime.tiltMoveHandler, { passive: true });
    }
  }

  // 全局可拖拽悬浮挂件 & 文档页右下角陪伴挂件
  function ensureCornerWidget() {
    let widget = document.getElementById('rp-corner-nap');
    if (widget) return widget;

    widget = document.createElement('div');
    widget.id = 'rp-corner-nap';
    widget.className = 'rp-corner-nap hidden';
    widget.innerHTML = `
      <div class="rp-corner-tip" id="rp-corner-tip"></div>
      <button type="button" class="rp-corner-close" id="rp-corner-close" title="暂时收起">×</button>
      <button type="button" class="rp-corner-body rp-corner-3d-body" id="rp-corner-body" title="点击互动 · 按住可拖动位置"></button>
    `;
    document.body.appendChild(widget);

    const tip = widget.querySelector('#rp-corner-tip');
    const bodyBtn = widget.querySelector('#rp-corner-body');
    const closeBtn = widget.querySelector('#rp-corner-close');
    let tipTimer = null;
    let cornerAnimTimer = null;
    let dragMoved = false;

    function playCornerAction(opts) {
      const { animClass = 'is-awake', useApple = false, propEmoji = '', durationMs = 2000 } = opts || {};
      clearTimeout(cornerAnimTimer);
      widget.classList.remove('is-awake', 'is-corner-roll', 'show-corner-apple');
      const propEl = widget.querySelector('#rp-corner-prop');
      if (propEl) {
        propEl.textContent = '';
        propEl.classList.remove('is-visible');
      }
      void widget.offsetWidth;
      widget.classList.add(animClass);
      if (useApple) widget.classList.add('show-corner-apple');
      if (propEmoji && propEl) {
        propEl.textContent = propEmoji;
        propEl.classList.add('is-visible');
      }
      cornerAnimTimer = setTimeout(() => {
        widget.classList.remove('is-awake', 'is-corner-roll', 'show-corner-apple');
        if (propEl) {
          propEl.classList.remove('is-visible');
          propEl.textContent = '';
        }
      }, durationMs);
    }

    function showCornerTip(msg) {
      if (!tip) return;
      clearTimeout(tipTimer);
      const isFloat = runtime.placement === 'float';
      const otherLabel = runtime.species === 'giant' ? '🦊 小红熊猫' : '🐼 大熊猫';
      tip.innerHTML = `
        <span class="rp-corner-msg">${esc(msg)}</span>
        <div class="rp-corner-actions">
          <button type="button" class="rp-corner-act-btn" data-cact="apple">🍎</button>
          <button type="button" class="rp-corner-act-btn" data-cact="bamboo">🎋</button>
          <button type="button" class="rp-corner-act-btn" data-cact="tea">🧋</button>
          <button type="button" class="rp-corner-act-btn" data-cact="roll">🎲 打滚</button>
          <button type="button" class="rp-corner-act-btn" data-cact="switch">${otherLabel}</button>
          ${
            isFloat
              ? '<button type="button" class="rp-corner-act-btn is-primary" data-cact="stage">🏠 回舞台</button>'
              : '<button type="button" class="rp-corner-act-btn is-primary" data-cact="float">📌 全局悬浮</button>'
          }
          ${
            !isFloat && runtime.isDocsMode
              ? '<button type="button" class="rp-corner-act-btn" data-cact="back">回轻享 →</button>'
              : ''
          }
        </div>
      `;
      tip.classList.add('is-open');

      tip.querySelectorAll('[data-cact]').forEach((b) => {
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          const act = b.dataset.cact;
          if (act === 'apple' || act === 'bamboo' || act === 'tea') {
            const cfg = FEED_REACTIONS[act];
            const isApple = act === 'apple';
            const hasApple = Boolean(MASCOT_ASSETS[runtime.species]?.apple);
            playCornerAction({
              animClass: 'is-awake',
              useApple: isApple && hasApple,
              propEmoji: isApple && hasApple ? '' : cfg.emoji,
              durationMs: 2200
            });
            spawnFloatingParticles(bodyBtn, cfg.particles);
            showCornerTip(cfg.lines[Math.floor(Math.random() * cfg.lines.length)]);
          } else if (act === 'roll') {
            playCornerAction({ animClass: 'is-corner-roll', durationMs: 1400 });
            spawnFloatingParticles(bodyBtn, ['💫', '✨']);
            showCornerTip('咕噜咕噜滚一圈，烦恼全清零！');
          } else if (act === 'switch') {
            const nextSp = runtime.species === 'giant' ? 'red' : 'giant';
            applySpeciesAndPlacement(nextSp, null);
            showCornerTip(nextSp === 'giant' ? '黑白团子切换成功 🐼' : '小红熊猫切换成功 🦊');
          } else if (act === 'stage') {
            tip.classList.remove('is-open');
            applySpeciesAndPlacement(null, 'stage');
          } else if (act === 'float') {
            applySpeciesAndPlacement(null, 'float');
            showCornerTip('已切到全局悬浮！按住我可以拖到屏幕任意角落哦 ✨');
          } else if (act === 'back') {
            tip.classList.remove('is-open');
            if (typeof runtime.onBackToChill === 'function') runtime.onBackToChill();
          }
        });
      });

      tipTimer = setTimeout(() => tip.classList.remove('is-open'), 5400);
    }

    bodyBtn?.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      dragMoved = false;
      const startX = e.clientX;
      const startY = e.clientY;
      const rect = widget.getBoundingClientRect();
      const origLeft = rect.left;
      const origTop = rect.top;

      function onMove(mv) {
        const dx = mv.clientX - startX;
        const dy = mv.clientY - startY;
        if (!dragMoved && Math.hypot(dx, dy) < 6) return;
        dragMoved = true;
        widget.classList.add('is-dragging');
        const clamped = clampFloatPos(origLeft + dx, origTop + dy, rect.width || 96, rect.height || 104);
        widget.style.left = `${clamped.x}px`;
        widget.style.top = `${clamped.y}px`;
        widget.style.right = 'auto';
        widget.style.bottom = 'auto';
        runtime.floatPos = clamped;
      }

      function onUp() {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        widget.classList.remove('is-dragging');
        if (dragMoved) {
          if (runtime.placement !== 'float') runtime.placement = 'float';
          savePrefs();
          if (runtime.lastStageContainer && runtime.lastStageContainer.isConnected && runtime.lastStageCtx) {
            runtime.lastStageContainer.innerHTML = '';
            renderChillStage(runtime.lastStageContainer, runtime.lastStageCtx);
          }
        }
      }

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });

    bodyBtn?.addEventListener('click', () => {
      if (dragMoved) {
        dragMoved = false;
        return;
      }
      playCornerAction({ animClass: 'is-awake', useApple: false, durationMs: 1800 });
      const pool = runtime.placement === 'float'
        ? (PET_LINES[runtime.species] || PET_LINES.red)
        : CORNER_WAKE_LINES;
      const line = pool[Math.floor(Math.random() * pool.length)];
      showCornerTip(line);
      spawnFloatingParticles(bodyBtn);
    });

    bodyBtn?.addEventListener('dblclick', () => {
      if (runtime.placement === 'float') {
        applySpeciesAndPlacement(null, 'stage');
      } else if (typeof runtime.onBackToChill === 'function') {
        runtime.onBackToChill();
      }
    });

    closeBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (runtime.placement === 'float') {
        applySpeciesAndPlacement(null, 'hidden');
      } else {
        runtime.cornerDismissed = true;
        widget.classList.add('hidden');
      }
    });

    window.addEventListener('resize', () => {
      if (runtime.floatPos && !widget.classList.contains('hidden') && widget.style.left && widget.style.left !== 'auto') {
        const clamped = clampFloatPos(runtime.floatPos.x, runtime.floatPos.y, 96, 104);
        runtime.floatPos = clamped;
        widget.style.left = `${clamped.x}px`;
        widget.style.top = `${clamped.y}px`;
      }
    });

    return widget;
  }

  function syncCornerNap(isDocsMode, onBackToChill) {
    runtime.isDocsMode = Boolean(isDocsMode);
    if (typeof onBackToChill === 'function') runtime.onBackToChill = onBackToChill;

    const widget = ensureCornerWidget();
    const bodyBtn = widget.querySelector('#rp-corner-body');

    if (runtime.placement === 'hidden') {
      widget.classList.add('hidden');
      return;
    }

    if (runtime.placement === 'stage' && !runtime.isDocsMode) {
      runtime.cornerDismissed = false;
      widget.classList.add('hidden');
      return;
    }

    if (runtime.placement === 'stage' && runtime.isDocsMode && runtime.cornerDismissed) {
      widget.classList.add('hidden');
      return;
    }

    if (runtime.isDocsMode) cleanupStageTrackers();

    if (bodyBtn && bodyBtn.dataset.species !== runtime.species) {
      bodyBtn.innerHTML = buildCorner3DHtml(runtime.species);
      bodyBtn.dataset.species = runtime.species;
    }

    widget.classList.toggle('is-global-float', runtime.placement === 'float');
    widget.classList.toggle('is-giant', runtime.species === 'giant');

    if (runtime.placement === 'float' && runtime.floatPos) {
      const clamped = clampFloatPos(runtime.floatPos.x, runtime.floatPos.y, 96, 104);
      widget.style.left = `${clamped.x}px`;
      widget.style.top = `${clamped.y}px`;
      widget.style.right = 'auto';
      widget.style.bottom = 'auto';
    } else {
      widget.style.left = 'auto';
      widget.style.top = 'auto';
      widget.style.right = '22px';
      widget.style.bottom = '18px';
    }

    widget.classList.remove('hidden');
  }

  function updateTodoCount(count) {
    const note = document.getElementById('rp-almanac-note');
    if (!note) return;
    const n = Number(count || 0);
    const nudge = note.querySelector('#rp-todo-nudge');
    if (n > 0) {
      if (nudge) {
        nudge.textContent = `📌 ${n} 条待办 →`;
      } else {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rp-todo-nudge';
        btn.id = 'rp-todo-nudge';
        btn.textContent = `📌 ${n} 条待办 →`;
        btn.addEventListener('click', () => {
          if (typeof runtime.onOpenTodos === 'function') runtime.onOpenTodos();
        });
        note.appendChild(btn);
      }
    } else if (nudge) {
      nudge.remove();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      if (runtime.placement === 'float') syncCornerNap(false, null);
    });
  } else if (runtime.placement === 'float') {
    syncCornerNap(false, null);
  }

  window.OrbitPanda = {
    renderChillStage,
    syncCornerNap,
    updateTodoCount,
    setSpecies: (sp) => applySpeciesAndPlacement(sp, null),
    setPlacement: (pl) => applySpeciesAndPlacement(null, pl)
  };
})();
