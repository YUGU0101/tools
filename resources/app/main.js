const { app, BrowserWindow, ipcMain, dialog, Menu, clipboard, session, shell, nativeImage, webContents, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const tls = require('tls');
const { pathToFileURL } = require('url');
const QRCode = require('qrcode');
const jsQR = require('jsqr');
const { VaultStore, generateTotp, parseOtpMigrationUri } = require('./src/vault-store');
const {
  getHardwareDeviceId,
  evaluateOfflineGrace,
  normalizeServerUrl,
  loadBundledTeamConfig
} = require('./src/device-auth');
const {
  compareSemver,
  getCurrentAppVersion,
  buildAppPatchZip,
  applyPatchZipBuffer
} = require('./src/patch-updater');
const os = require('os');
const { execFileSync, execFile } = require('child_process');

// ==================== 单实例锁与外部链接唤起（设为默认浏览器必配） ====================
function extractExternalUrlsFromArgv(argv = []) {
  const urls = [];
  for (let i = 1; i < argv.length; i++) {
    const raw = String(argv[i] || '').trim();
    if (!raw || raw.startsWith('-') || raw === '.') continue;
    if (/^https?:\/\//i.test(raw)) {
      urls.push(raw);
    } else if (/\.(html?|shtml|xhtml|pdf)$/i.test(raw) && fs.existsSync(raw)) {
      try {
        urls.push(pathToFileURL(path.resolve(raw)).href);
      } catch {}
    }
  }
  return urls;
}

const pendingLaunchUrls = extractExternalUrlsFromArgv(process.argv);

function buildDefaultBrowserRegContent(exePath) {
  const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const appDir = path.dirname(exePath);
  const exeEsc = esc(exePath);
  const dirEsc = esc(appDir);
  const iconVal = `\\"${exeEsc}\\",0`;
  const openCmd = `\\"${exeEsc}\\" -- \\"%1\\"`;
  const plainCmd = `\\"${exeEsc}\\"`;

  return [
    'Windows Registry Editor Version 5.00',
    '',
    '[HKEY_CURRENT_USER\\Software\\RegisteredApplications]',
    '"ORBIT 澜舟浏览器"="Software\\\\Clients\\\\StartMenuInternet\\\\ORBIT\\\\Capabilities"',
    '',
    '[HKEY_CURRENT_USER\\Software\\Clients\\StartMenuInternet\\ORBIT]',
    '@="ORBIT 澜舟浏览器"',
    '',
    '[HKEY_CURRENT_USER\\Software\\Clients\\StartMenuInternet\\ORBIT\\DefaultIcon]',
    `@="${iconVal}"`,
    '',
    '[HKEY_CURRENT_USER\\Software\\Clients\\StartMenuInternet\\ORBIT\\shell\\open\\command]',
    `@="${plainCmd}"`,
    '',
    '[HKEY_CURRENT_USER\\Software\\Clients\\StartMenuInternet\\ORBIT\\Capabilities]',
    '"ApplicationName"="ORBIT 澜舟浏览器"',
    '"ApplicationDescription"="ORBIT 团队运维协作浏览器"',
    `"ApplicationIcon"="${iconVal}"`,
    '',
    '[HKEY_CURRENT_USER\\Software\\Clients\\StartMenuInternet\\ORBIT\\Capabilities\\URLAssociations]',
    '"http"="ORBITHTML"',
    '"https"="ORBITHTML"',
    '',
    '[HKEY_CURRENT_USER\\Software\\Clients\\StartMenuInternet\\ORBIT\\Capabilities\\FileAssociations]',
    '".htm"="ORBITHTML"',
    '".html"="ORBITHTML"',
    '".shtml"="ORBITHTML"',
    '".xht"="ORBITHTML"',
    '".xhtml"="ORBITHTML"',
    '',
    '[HKEY_CURRENT_USER\\Software\\Classes\\ORBITHTML]',
    '@="ORBIT 网页文档"',
    '',
    '[HKEY_CURRENT_USER\\Software\\Classes\\ORBITHTML\\DefaultIcon]',
    `@="${iconVal}"`,
    '',
    '[HKEY_CURRENT_USER\\Software\\Classes\\ORBITHTML\\shell\\open\\command]',
    `@="${openCmd}"`,
    '',
    '[HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\ORBIT.exe]',
    `@="${exeEsc}"`,
    `"Path"="${dirEsc}"`,
    ''
  ].join('\r\n');
}

function registerWindowsDefaultBrowserAsync(force = false) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve({ ok: false, error: '仅支持 Windows 系统' });
    const exePath = process.execPath;

    const doImport = () => {
      const tmpReg = path.join(os.tmpdir(), `orbit-default-browser-${process.pid}.reg`);
      try {
        // UTF-16LE with BOM，保证 reg.exe 100% 正确识别中文名称
        const content = buildDefaultBrowserRegContent(exePath);
        const bom = Buffer.from([0xff, 0xfe]);
        fs.writeFileSync(tmpReg, Buffer.concat([bom, Buffer.from(content, 'utf16le')]));
      } catch (err) {
        return resolve({ ok: false, error: err.message });
      }
      execFile('reg.exe', ['import', tmpReg], { windowsHide: true }, (err) => {
        try { fs.unlinkSync(tmpReg); } catch {}
        if (err) return resolve({ ok: false, error: err.message });
        resolve({ ok: true, exePath });
      });
    };

    if (force) return doImport();

    // 非强制（启动静默检查）：已登记当前 exePath 时直接跳过，0 次写入零卡顿
    execFile(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\ORBIT.exe', '/ve'],
      { windowsHide: true, encoding: 'utf8' },
      (err, stdout) => {
        if (!err && stdout && stdout.toLowerCase().includes(exePath.toLowerCase())) {
          return resolve({ ok: true, skipped: true, exePath });
        }
        doImport();
      }
    );
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_, commandLine) => {
    const extUrls = extractExternalUrlsFromArgv(commandLine);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      for (const u of extUrls) {
        mainWindow.webContents.send('browser:open-new-tab', { url: u, background: false });
      }
    }
  });
}

// ==================== CPU 与内存占用优化 ====================
app.commandLine.appendSwitch('enable-features', 'QuickIntensiveWakeUpThrottlingAfterLoading');
app.commandLine.appendSwitch('renderer-process-limit', '12');

let mainWindow = null;
const allWindows = new Set();
let windowSeq = 1;
let vaultStore = null;
const activeDownloads = new Map(); // id -> DownloadItem
let downloadSeq = 1;
let clipboardClearTimer = null;
let lastCopiedSecret = '';

// 主进程统一维护密码库解锁态（防止前端绕过）
let vaultUnlockedUntil = 0;
// 本次运行临时放行的自签名证书域名
const sessionTrustedCertHosts = new Map(); // host -> { error, fingerprint }
const pendingCertPrompts = new Map(); // host -> Promise<boolean>

// ==================== 内置轻量级广告与追踪器拦截引擎 ====================
const AD_TRACKER_DOMAINS = [
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'google-analytics.com',
  'googletagmanager.com', 'adservice.google.com', 'pagead2.googlesyndication.com',
  'pos.baidu.com', 'cpro.baidu.com', 'hm.baidu.com', 'eclick.baidu.com', 'cbjs.baidu.com',
  'tanx.com', 'mmstat.com', 'cnzz.com', 'umeng.com', 'alog.umeng.com',
  'taboola.com', 'outbrain.com', 'criteo.com', 'pubmatic.com', 'adnxs.com',
  'scorecardresearch.com', 'hotjar.com', 'clarity.ms', 'ads.twitter.com',
  'mediav.com', '360yield.com', 'allyes.com', 'miaozhen.com', 'gridsumdissector.com',
  'pangolin-sdk-toutiao.com', 'pangle.io', 'openx.net', 'rubiconproject.com',
  'casalemedia.com', 'moatads.com', 'quantserve.com', 'adsrvr.org', 'advertising.com',
  'zedo.com', 'adform.net', 'mgid.com', 'revcontent.com'
];

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'utm_name', 'utm_reader',
  'fbclid', 'gclid', 'dclid', 'msclkid', 'yclid', 'igshid', 'mc_cid', 'mc_eid', '_hsenc', '_hsmi',
  'spm', 'spm_id_from', 'vd_source', 'from_spmid', 'share_source', 'share_medium', 'share_token',
  'share_from', 'share_plat', 'buvid', 'mid', 'up_id', 'is_story_h5', 'p', 'ref', 'ref_src', 'ref_url',
  's', 't', 'si', 'feature', 'pp', 'ab_channel', 'nsukey', 'scene', 'subscene', 'clicktime', 'enterid'
]);

const adBlockCountByWc = new Map(); // webContentsId -> blocked count

function isAdTrackerUrl(targetUrl) {
  try {
    const u = new URL(targetUrl);
    const host = u.hostname.toLowerCase();
    for (const bad of AD_TRACKER_DOMAINS) {
      if (host === bad || host.endsWith('.' + bad)) return true;
    }
    const p = u.pathname.toLowerCase();
    if (/\/(pagead|adview|adserver|google_ads|doubleclick)\//.test(p)) return true;
    return false;
  } catch {
    return false;
  }
}

function stripTrackingParams(targetUrl) {
  try {
    const u = new URL(targetUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    let changed = false;
    for (const key of [...u.searchParams.keys()]) {
      if (TRACKING_QUERY_PARAMS.has(key.toLowerCase())) {
        u.searchParams.delete(key);
        changed = true;
      }
    }
    return changed ? u.toString() : null;
  } catch {
    return null;
  }
}

function attachAdBlocker(sess) {
  if (!sess || sess.__vaultAdBlockAttached) return;
  sess.__vaultAdBlockAttached = true;

  sess.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    if (!vaultStore) {
      callback({});
      return;
    }
    const cfg = vaultStore.getAdBlockConfig();
    if (!cfg.enabled) {
      callback({});
      return;
    }

    const wcId = details.webContentsId;

    // 1. 主文档导航：重置本页计数，并仅对 GET 请求剥离常见 URL 追踪尾巴（防止影响 POST 表单提交）
    if (details.resourceType === 'mainFrame') {
      if (wcId) adBlockCountByWc.set(wcId, 0);
      if (details.method === 'GET') {
        const cleaned = stripTrackingParams(details.url);
        if (cleaned && cleaned !== details.url) {
          callback({ redirectURL: cleaned });
          return;
        }
      }
      callback({});
      return;
    }

    // 2. 检查当前页面域名是否在用户白名单中
    let pageHost = '';
    try {
      const wc = wcId ? webContents.fromId(wcId) : null;
      if (wc && !wc.isDestroyed()) {
        pageHost = new URL(wc.getURL()).hostname.toLowerCase().replace(/^www\./, '');
      }
    } catch {}
    if (pageHost && cfg.whitelist.includes(pageHost)) {
      callback({});
      return;
    }

    // 3. 拦截广告与追踪子资源
    if (isAdTrackerUrl(details.url)) {
      if (wcId) {
        const nextCount = (adBlockCountByWc.get(wcId) || 0) + 1;
        adBlockCountByWc.set(wcId, nextCount);
        const wc = webContents.fromId(wcId);
        const hostWin = resolveDownloadTargetWindow(wc);
        if (hostWin && !hostWin.isDestroyed()) {
          hostWin.webContents.send('adblock:stats', { wcId, count: nextCount });
        }
      }
      callback({ cancel: true });
      return;
    }

    callback({});
  });
}

function getSenderWindow(event) {
  return BrowserWindow.fromWebContents(event.sender) || mainWindow;
}

function isVaultUnlockedMain() {
  if (!vaultStore || !vaultStore.hasVaultPassword()) return true;
  return vaultUnlockedUntil === Infinity || Date.now() < vaultUnlockedUntil;
}

function grantVaultUnlockMain(timeoutMin) {
  const settings = vaultStore ? vaultStore.getSettings() : {};
  const mins = typeof timeoutMin === 'number' ? timeoutMin : Number(settings.vaultLockTimeoutMin ?? 15);
  vaultUnlockedUntil = mins === 0 ? Infinity : Date.now() + mins * 60 * 1000;
  broadcastVaultLockState();
  return vaultUnlockedUntil;
}

function lockVaultMain() {
  vaultUnlockedUntil = 0;
  broadcastVaultLockState();
}

function broadcastVaultLockState() {
  const payload = {
    hasPassword: Boolean(vaultStore && vaultStore.hasVaultPassword()),
    unlocked: isVaultUnlockedMain(),
    unlockedUntil: vaultUnlockedUntil === Infinity ? -1 : vaultUnlockedUntil
  };
  for (const win of allWindows) {
    if (!win.isDestroyed()) {
      win.webContents.send('vault:lock-changed', payload);
    }
  }
}

// ==================== 异常强制关闭检测与会话恢复状态 ====================
let wasUncleanExitOnBoot = false;
let isForceQuitting = false;

function getSessionStateFile() {
  return path.join(app.getPath('userData'), 'session-state.json');
}

function initSessionExitStateOnBoot() {
  try {
    const file = getSessionStateFile();
    if (fs.existsSync(file)) {
      const prev = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (prev && prev.cleanExit === false) {
        wasUncleanExitOnBoot = true;
      }
    }
    fs.writeFileSync(file, JSON.stringify({ cleanExit: false, startedAt: Date.now() }), 'utf8');
  } catch {}
}

function markSessionCleanExit(clean = true) {
  try {
    fs.writeFileSync(getSessionStateFile(), JSON.stringify({ cleanExit: Boolean(clean), updatedAt: Date.now() }), 'utf8');
  } catch {}
}

function createWindow({ incognito = false } = {}) {
  const winId = windowSeq++;
  const partition = incognito ? `incognito-${winId}` : 'persist:vault-browser';

  const win = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 980,
    minHeight: 620,
    title: incognito ? 'ORBIT (隐私模式)' : 'ORBIT',
    frame: false,
    titleBarStyle: 'hidden',
    show: false,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    backgroundColor: '#0e1118',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      spellcheck: false,
      backgroundThrottling: true
    }
  });

  win.__incognito = incognito;
  win.__partition = partition;
  win.__confirmedClose = false;
  allWindows.add(win);
  if (!incognito && !mainWindow) mainWindow = win;

  // 非隐私主窗口关闭前拦截，交由渲染进程弹出统一美观的二次确认框
  if (!incognito) {
    win.on('close', (event) => {
      if (isForceQuitting || win.__confirmedClose) return;
      event.preventDefault();
      if (!win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.focus();
        win.webContents.send('window:confirm-close');
      }
    });
  }

  const sess = session.fromPartition(partition);
  attachDownloadHandler(sess);
  attachAdBlocker(sess);

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), {
    query: {
      incognito: incognito ? '1' : '0',
      partition
    }
  });

  // 首帧绘制完成后立即显示，彻底消除冷启动白屏闪烁与视觉卡顿
  let shown = false;
  const showOnce = () => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    win.show();
  };
  win.once('ready-to-show', showOnce);
  setTimeout(showOnce, 1500);

  // 若为强制团队授权分发版，禁止通过 F12 / Ctrl+Shift+I 打开主壳 DevTools 绕过锁屏
  win.webContents.on('before-input-event', (event, input) => {
    const bundled = loadBundledTeamConfig(__dirname);
    if (!bundled || !bundled.requireAuth) return;
    const key = (input.key || '').toLowerCase();
    const isDevToolsKey =
      key === 'f12' ||
      ((input.control || input.meta) && input.shift && (key === 'i' || key === 'j' || key === 'c'));
    if (isDevToolsKey) {
      event.preventDefault();
    }
  });

  win.on('maximize', () => {
    win.webContents.send('window:maximized-changed', true);
  });
  win.on('unmaximize', () => {
    win.webContents.send('window:maximized-changed', false);
  });
  win.on('closed', () => {
    allWindows.delete(win);
    if (mainWindow === win) {
      mainWindow = [...allWindows].find((w) => !w.__incognito) || [...allWindows][0] || null;
    }
    if (incognito) {
      sess.clearCache().catch(() => {});
      sess.clearStorageData().catch(() => {});
    }
  });

  return win;
}

function resolveDownloadTargetWindow(wc) {
  if (wc && !wc.isDestroyed()) {
    const hostWc = wc.hostWebContents || wc;
    const win = BrowserWindow.fromWebContents(hostWc);
    if (win && !win.isDestroyed()) return win;
  }
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

function getEffectiveDownloadDir() {
  const custom = vaultStore && vaultStore.getSettings ? String(vaultStore.getSettings().downloadDir || '').trim() : '';
  if (custom && fs.existsSync(custom)) return custom;
  return app.getPath('downloads');
}

function resolveUniqueSavePath(dir, filename) {
  const safeName = String(filename || 'download').replace(/[<>:"/\\|?*]/g, '_');
  const parsed = path.parse(safeName);
  let candidate = path.join(dir, safeName);
  let idx = 1;
  while (fs.existsSync(candidate) && idx < 500) {
    candidate = path.join(dir, `${parsed.name} (${idx})${parsed.ext}`);
    idx += 1;
  }
  return candidate;
}

function attachDownloadHandler(sess) {
  if (!sess || sess.__vaultDownloadAttached) return;
  sess.__vaultDownloadAttached = true;

  sess.on('will-download', (_, item, wc) => {
    const id = `dl-${downloadSeq++}`;
    const filename = item.getFilename();
    const totalBytes = item.getTotalBytes();
    const startTime = Date.now();
    const targetWin = resolveDownloadTargetWindow(wc);
    activeDownloads.set(id, item);

    // 按用户设置的下载目录与「每次询问保存位置」策略生效
    try {
      const settings = vaultStore && vaultStore.getSettings ? vaultStore.getSettings() : {};
      const targetDir = getEffectiveDownloadDir();
      if (settings.askDownloadLocation) {
        item.setSaveDialogOptions({
          title: '选择文件保存位置',
          defaultPath: path.join(targetDir, filename)
        });
      } else {
        const finalPath = resolveUniqueSavePath(targetDir, filename);
        item.setSavePath(finalPath);
      }
    } catch {}

    const sendUpdate = (state) => {
      const record = {
        id,
        filename,
        url: item.getURL(),
        savePath: item.getSavePath() || '',
        receivedBytes: item.getReceivedBytes(),
        totalBytes: item.getTotalBytes() || totalBytes,
        state,
        startTime
      };
      // 非隐私窗口下载完成/终止后持久化保存，重启仍可追溯
      if (state !== 'progressing' && targetWin && !targetWin.__incognito && vaultStore) {
        vaultStore.upsertDownload(record);
      }
      // 仅向发起下载的源窗口推送，避免隐私窗口下载记录泄露到普通窗口
      if (targetWin && !targetWin.isDestroyed()) {
        targetWin.webContents.send('downloads:updated', record);
      }
    };

    sendUpdate('progressing');

    item.on('updated', (_, state) => {
      sendUpdate(state);
    });

    item.once('done', (_, state) => {
      activeDownloads.delete(id);
      sendUpdate(state);
    });
  });
}

// 默认启用严格 HTTPS 证书校验；遇到自签名/过期证书时按域名弹窗确认或走用户白名单
app.on('certificate-error', (event, wc, targetUrl, error, certificate, callback) => {
  event.preventDefault();
  let host = '';
  try {
    host = new URL(targetUrl).hostname.toLowerCase();
  } catch {
    callback(false);
    return;
  }
  const fingerprint = (certificate && certificate.fingerprint) || '';

  const hostWin = resolveDownloadTargetWindow(wc);
  const notifyWarning = () => {
    if (hostWin && !hostWin.isDestroyed()) {
      hostWin.webContents.send('security:cert-warning', { host, error, url: targetUrl });
    }
  };

  if (
    (vaultStore && vaultStore.isCertHostTrusted(host, fingerprint)) ||
    sessionTrustedCertHosts.has(host)
  ) {
    notifyWarning();
    callback(true);
    return;
  }

  // 合并同一域名的并发子资源证书请求，避免弹出多个确认框
  if (pendingCertPrompts.has(host)) {
    pendingCertPrompts.get(host).then((allowed) => {
      if (allowed) notifyWarning();
      callback(allowed);
    });
    return;
  }

  const promptPromise = (async () => {
    const res = await dialog.showMessageBox(hostWin || undefined, {
      type: 'warning',
      title: '网站安全证书不受信任',
      message: `无法验证 ${host} 的 HTTPS 安全证书`,
      detail:
        `错误原因：${error}\n` +
        `颁发给：${certificate?.subjectName || host}\n` +
        `颁发机构：${certificate?.issuerName || '未知'}\n\n` +
        `如果您正在访问内网系统或自签名堡垒机，可选择放行；否则建议取消访问以防中间人窃取密码。`,
      buttons: ['取消访问（推荐）', '仅本次允许', '永久信任此证书'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    });

    if (res.response === 1) {
      sessionTrustedCertHosts.set(host, { error, fingerprint });
      return true;
    }
    if (res.response === 2) {
      if (vaultStore) vaultStore.trustCertHost(host, fingerprint);
      sessionTrustedCertHosts.set(host, { error, fingerprint });
      return true;
    }
    return false;
  })().finally(() => {
    pendingCertPrompts.delete(host);
  });

  pendingCertPrompts.set(host, promptPromise);
  promptPromise.then((allowed) => {
    if (allowed) notifyWarning();
    callback(allowed);
  });
});

app.whenReady().then(() => {
  initSessionExitStateOnBoot();
  vaultStore = new VaultStore();
  attachDownloadHandler(session.defaultSession);
  attachDownloadHandler(session.fromPartition('persist:vault-browser'));
  attachAdBlocker(session.defaultSession);
  attachAdBlocker(session.fromPartition('persist:vault-browser'));
  createWindow();

  // 冷启动若携带外部 http/https 链接（如作为系统默认浏览器被微信/钉钉唤起），页面就绪后自动在新标签页打开
  if (pendingLaunchUrls.length > 0 && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        for (const u of pendingLaunchUrls) {
          mainWindow.webContents.send('browser:open-new-tab', { url: u, background: false });
        }
      }, 650);
    });
  }

  // 延迟 3 秒后异步检查 Windows 默认浏览器登记（不阻塞主进程冷启动）
  if (process.platform === 'win32') {
    setTimeout(() => {
      registerWindowsDefaultBrowserAsync(false).catch(() => {});
    }, 3000);
  }

  // 延迟 1.5 秒后异步校准 2FA/TOTP 网络时钟偏移
  setTimeout(() => {
    syncTotpClockOffset().catch(() => {});
  }, 1500);

  // 系统锁屏或休眠时立即自动锁定密码库，防止离席泄露
  const autoLockOnSystemSleep = () => {
    if (vaultStore && vaultStore.hasVaultPassword() && isVaultUnlockedMain()) {
      lockVaultMain();
    }
  };
  powerMonitor.on('lock-screen', autoLockOnSystemSleep);
  powerMonitor.on('suspend', autoLockOnSystemSleep);

  // 统一管理所有 webview 的新窗口拦截、快捷键转发与右键菜单
  app.on('web-contents-created', (_, contents) => {
    contents.once('destroyed', () => {
      adBlockCountByWc.delete(contents.id);
    });
    if (contents.getType() === 'webview') {
      // 确保所有隔离容器（Multi-Account Containers）的独立 session 自动挂载下载管理与广告拦截
      try {
        if (contents.session) {
          attachDownloadHandler(contents.session);
          attachAdBlocker(contents.session);
        }
      } catch {}
      const getHostWin = () => {
        const hostWc = contents.hostWebContents;
        if (hostWc) {
          const w = BrowserWindow.fromWebContents(hostWc);
          if (w && !w.isDestroyed()) return w;
        }
        return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
      };

      // 解决焦点在网页内部时浏览器快捷键被吃掉的问题
      contents.on('before-input-event', (event, input) => {
        const hostWin = getHostWin();
        if (input.type !== 'keyDown' || !hostWin) return;
        const ctrl = input.control || input.meta;
        const shift = input.shift;
        const alt = input.alt;
        const key = (input.key || '').toLowerCase();

        let action = null;
        if (alt && !ctrl && !shift && key === 'arrowleft') action = 'go-back';
        else if (alt && !ctrl && !shift && key === 'arrowright') action = 'go-forward';
        else if (ctrl && shift && !alt && key === 'tab') action = 'prev-tab';
        else if (ctrl && !shift && !alt && key === 'tab') action = 'next-tab';
        else if (ctrl && !shift && !alt && key >= '1' && key <= '9') action = `tab-${key}`;
        else if (ctrl && shift && !alt && key === 'c') action = 'copy-md-link';
        else if (ctrl && shift && !alt && key === 'z') action = 'toggle-zen-mode';
        else if (ctrl && shift && !alt && key === 'e') action = 'toggle-zapper';
        else if (ctrl && shift && !alt && key === 'a') action = 'toggle-webpanel';
        else if (ctrl && alt && !shift && key === 'r') action = 'reader-mode';
        else if (ctrl && shift && !alt && key === 't') action = 'reopen-tab';
        else if (ctrl && shift && !alt && key === 'n') action = 'new-incognito';
        else if (ctrl && shift && !alt && key === 'p') action = 'toggle-vault';
        else if (ctrl && shift && !alt && key === 's') action = 'screenshot';
        else if (ctrl && !shift && !alt && key === 'p') action = 'print';
        else if (ctrl && !shift && !alt && key === 't') action = 'new-tab';
        else if (ctrl && !shift && !alt && key === 'w') action = 'close-tab';
        else if (ctrl && !shift && !alt && key === 'l') action = 'focus-address';
        else if (ctrl && !shift && !alt && key === 'r') action = 'reload';
        else if (ctrl && !shift && !alt && key === 'f') action = 'find';
        else if (ctrl && !shift && !alt && key === 'k') action = 'spotlight';
        else if (ctrl && !shift && !alt && key === 'h') action = 'history';
        else if (ctrl && !shift && !alt && key === 'b') action = 'toggle-bookmarks';
        else if (ctrl && !shift && !alt && key === '\\') action = 'toggle-split';
        else if (ctrl && !shift && !alt && (key === '=' || key === '+')) action = 'zoom-in';
        else if (ctrl && !shift && !alt && key === '-') action = 'zoom-out';
        else if (ctrl && !shift && !alt && key === '0') action = 'zoom-reset';
        else if (!ctrl && !shift && !alt && key === 'f5') action = 'reload';

        if (action) {
          event.preventDefault();
          hostWin.webContents.send('browser:shortcut', action);
        }
      });

      contents.setWindowOpenHandler(({ url, disposition }) => {
        const hostWin = getHostWin();
        if (url && hostWin) {
          hostWin.webContents.send('browser:open-new-tab', {
            url,
            background: disposition === 'background-tab'
          });
        }
        return { action: 'deny' };
      });

      contents.on('context-menu', (event, params) => {
        const hostWin = getHostWin();
        if (!hostWin) return;
        const menuTemplate = [];

        if (params.mediaType === 'image' && params.srcURL) {
          menuTemplate.push(
            {
              label: '🔍 在毛玻璃查看器中打开图片',
              click: () => hostWin.webContents.send('browser:open-image-viewer', params.srcURL)
            },
            {
              label: '复制图片地址',
              click: () => clipboard.writeText(params.srcURL)
            },
            { type: 'separator' }
          );
        }

        if (params.linkURL) {
          menuTemplate.push(
            {
              label: '👀 在毛玻璃小窗中预览 (Peek)',
              click: () => hostWin.webContents.send('browser:peek-link', params.linkURL)
            },
            {
              label: '在新标签页中打开链接',
              click: () => hostWin.webContents.send('browser:open-new-tab', { url: params.linkURL, background: false })
            },
            {
              label: '在后台新标签页中打开链接',
              click: () => hostWin.webContents.send('browser:open-new-tab', { url: params.linkURL, background: true })
            },
            {
              label: '复制纯净链接（自动去追踪参数）',
              click: () => {
                const cleaned = stripTrackingParams(params.linkURL) || params.linkURL;
                clipboard.writeText(cleaned);
              }
            },
            { type: 'separator' }
          );
        }

        if (params.selectionText) {
          menuTemplate.push(
            { label: '复制', role: 'copy' },
            {
              label: '📝 摘抄到随手便签',
              click: () =>
                hostWin.webContents.send('browser:clip-to-notes', {
                  text: params.selectionText,
                  url: contents.getURL(),
                  title: contents.getTitle()
                })
            },
            {
              label: `搜索 "${params.selectionText.slice(0, 18)}${params.selectionText.length > 18 ? '...' : ''}"`,
              click: () => hostWin.webContents.send('browser:search-text', params.selectionText)
            },
            { type: 'separator' }
          );
        }

        if (params.isEditable) {
          menuTemplate.push(
            { label: '剪切', role: 'cut' },
            { label: '复制', role: 'copy' },
            { label: '粘贴', role: 'paste' },
            { label: '全选', role: 'selectAll' },
            { type: 'separator' }
          );
        }

        // 如果当前网页有保存的账号，在右键菜单提供快速填充（遵守安全锁校验）
        const pageUrl = contents.getURL();
        const matched = vaultStore ? vaultStore.matchAccountsByUrlMasked(pageUrl) : [];
        if (matched.length > 0) {
          const unlocked = isVaultUnlockedMain();
          menuTemplate.push({
            label: unlocked
              ? `🔑 一键填充此网站账号 (${matched.length})`
              : `🔒 解锁并填充此网站账号 (${matched.length})`,
            submenu: matched.slice(0, 10).map((acc) => ({
              label: `${acc.title} (${acc.username || '无用户名'})`,
              click: () => {
                if (isVaultUnlockedMain()) {
                  const full = vaultStore.getAccountById(acc.id);
                  if (full) {
                    vaultStore.touchAccountUsage(full.id);
                    contents.send('vault:fill', {
                      username: full.username,
                      password: full.password,
                      autoSubmit: false
                    });
                  }
                } else {
                  hostWin.webContents.send('vault:request-unlock-fill', {
                    accountId: acc.id,
                    wcId: contents.id
                  });
                }
              }
            }))
          });
          menuTemplate.push({ type: 'separator' });
        }

        menuTemplate.push(
          {
            label: '后退',
            enabled: contents.canGoBack(),
            click: () => contents.goBack()
          },
          {
            label: '前进',
            enabled: contents.canGoForward(),
            click: () => contents.goForward()
          },
          {
            label: '重新加载',
            click: () => contents.reload()
          },
          {
            label: '📋 复制页面 Markdown 链接',
            click: () => {
              const t = (contents.getTitle() || contents.getURL() || '').replace(/[\[\]]/g, '');
              clipboard.writeText(`[${t}](${contents.getURL()})`);
              hostWin.webContents.send('browser:shortcut', 'notify-copied-md');
            }
          },
          { type: 'separator' },
          {
            label: '检查元素 (DevTools)',
            click: () => contents.inspectElement(params.x, params.y)
          }
        );

        const menu = Menu.buildFromTemplate(menuTemplate);
        menu.popup({ window: hostWin });
      });
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  isForceQuitting = true;
  markSessionCleanExit(true);
  if (vaultStore) {
    vaultStore.flush();
  }
  if (clipboardClearTimer) {
    clearTimeout(clipboardClearTimer);
    clipboardClearTimer = null;
  }
  if (lastCopiedSecret) {
    try {
      if (clipboard.readText() === lastCopiedSecret) {
        clipboard.clear();
      }
    } catch {}
    lastCopiedSecret = '';
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ==================== 窗口控制与标签页右键菜单 IPC ====================
ipcMain.handle('window:minimize', (e) => getSenderWindow(e)?.minimize());
ipcMain.handle('window:maximize-toggle', (e) => {
  const w = getSenderWindow(e);
  if (!w) return false;
  if (w.isMaximized()) {
    w.unmaximize();
    return false;
  } else {
    w.maximize();
    return true;
  }
});
ipcMain.handle('window:close', (e) => getSenderWindow(e)?.close());
ipcMain.handle('window:confirm-close-now', (e) => {
  const w = getSenderWindow(e);
  markSessionCleanExit(true);
  if (vaultStore) vaultStore.flush();
  if (w && !w.isDestroyed()) {
    w.__confirmedClose = true;
    w.close();
  }
  return true;
});
ipcMain.handle('session:get-unclean-exit', () => {
  const flag = wasUncleanExitOnBoot;
  wasUncleanExitOnBoot = false;
  return { wasUncleanExit: flag };
});
ipcMain.handle('window:is-maximized', (e) => getSenderWindow(e)?.isMaximized() || false);
ipcMain.handle('window:new-incognito', () => {
  createWindow({ incognito: true });
  return true;
});

ipcMain.handle('tabs:show-context-menu', (e, tabInfo) => {
  const win = getSenderWindow(e);
  if (!win || !tabInfo) return;
  const sendAction = (action) => {
    if (!win.isDestroyed()) {
      win.webContents.send('tabs:context-action', { tabId: tabInfo.id, action });
    }
  };
  const menu = Menu.buildFromTemplate([
    {
      label: tabInfo.isPinned ? '取消固定标签页' : '📌 固定标签页（防误关/免休眠）',
      enabled: Boolean(tabInfo.hasUrl),
      click: () => sendAction('toggle-pin')
    },
    { label: '重新加载', enabled: Boolean(tabInfo.hasUrl), click: () => sendAction('reload') },
    { label: '复制标签页', enabled: Boolean(tabInfo.hasUrl), click: () => sendAction('duplicate') },
    {
      label: tabInfo.isMuted ? '取消静音' : '静音此标签页',
      enabled: Boolean(tabInfo.hasUrl && !tabInfo.hibernated),
      click: () => sendAction('toggle-mute')
    },
    {
      label: '立即休眠省内存',
      enabled: Boolean(tabInfo.hasUrl && !tabInfo.isActive && !tabInfo.hibernated && !tabInfo.isPinned),
      click: () => sendAction('hibernate')
    },
    { type: 'separator' },
    { label: '关闭其他标签页', enabled: tabInfo.totalTabs > 1, click: () => sendAction('close-others') },
    { label: '关闭右侧标签页', enabled: Boolean(tabInfo.hasRightTabs), click: () => sendAction('close-right') },
    { label: '关闭此标签页', enabled: !tabInfo.isPinned, click: () => sendAction('close') }
  ]);
  menu.popup({ window: win });
});

// 获取 webview preload 路径
ipcMain.handle('app:get-webview-preload', () => {
  return pathToFileURL(path.join(__dirname, 'webview-preload.js')).href;
});

// ==================== 密码库 IPC（主进程强制校验安全锁） ====================
ipcMain.handle('vault:info', () => vaultStore.getInfo());
ipcMain.handle('vault:unlock-status', () => ({
  hasPassword: vaultStore.hasVaultPassword(),
  unlocked: isVaultUnlockedMain(),
  unlockedUntil: vaultUnlockedUntil === Infinity ? -1 : vaultUnlockedUntil
}));
ipcMain.handle('vault:lock', () => {
  lockVaultMain();
  return true;
});
ipcMain.handle('vault:list', (_, query) => {
  return isVaultUnlockedMain() ? vaultStore.listAccounts(query) : vaultStore.listAccountsMasked(query);
});
ipcMain.handle('vault:match-url', (_, url) => {
  return isVaultUnlockedMain() ? vaultStore.matchAccountsByUrl(url) : vaultStore.matchAccountsByUrlMasked(url);
});
ipcMain.handle('vault:check-captured', (_, { url, username, password }) => {
  if (!password || /^[*•●·\u2022\u25CF\u00B7]{4,}$/.test(String(password).trim())) return { action: 'ignore' };
  const matches = vaultStore.findAllMatchingCredentials(url, username);
  if (matches.length === 0) {
    return { action: 'save' };
  }
  const exact = matches.find((m) => m.password === password);
  if (exact) {
    return { action: 'unchanged', existing: { id: exact.id, title: exact.title, username: exact.username } };
  }
  const first = matches[0];
  return {
    action: 'update',
    existing: { id: first.id, title: first.title, url: first.url, username: first.username, category: first.category, notes: first.notes }
  };
});
ipcMain.handle('vault:save', (_, payload) => {
  // 编辑已有条目（含 id）在安全锁锁定时需要解锁；新登录捕获保存允许直接入库
  if (payload && payload.id && !isVaultUnlockedMain() && !payload._fromCapture) {
    return { needUnlock: true };
  }
  const { _fromCapture, ...cleanPayload } = payload || {};
  return vaultStore.saveAccount(cleanPayload);
});
ipcMain.handle('vault:touch', (_, id) => vaultStore.touchAccountUsage(id));
ipcMain.handle('vault:delete', (_, id) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  return { deleted: vaultStore.deleteAccount(id) };
});

// 由主进程直接执行敏感操作（填充、复制密码），未解锁时返回 needUnlock
ipcMain.handle('vault:fill-account', (_, { wcId, accountId, autoSubmit = false, fillAllPasswords = false }) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const acc = vaultStore.getAccountById(accountId);
  if (!acc) return { ok: false, message: '账号不存在' };
  const wc = webContents.fromId(wcId);
  if (!wc || wc.isDestroyed()) return { ok: false, message: '目标页面不可用' };
  vaultStore.touchAccountUsage(acc.id);
  wc.send('vault:fill', {
    username: acc.username,
    password: acc.password,
    autoSubmit: Boolean(autoSubmit),
    fillAllPasswords: Boolean(fillAllPasswords)
  });
  return { ok: true };
});

ipcMain.handle('vault:copy-password', (_, { accountId, clearAfterSec = 30 }) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const acc = vaultStore.getAccountById(accountId);
  if (!acc) return { ok: false };
  writeSecretToClipboard(acc.password, clearAfterSec);
  return { ok: true };
});

ipcMain.handle('vault:reveal-password', (_, accountId) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const acc = vaultStore.getAccountById(accountId);
  if (!acc) return { ok: false, password: '' };
  return { ok: true, password: acc.password || '' };
});

ipcMain.handle('vault:reorder', (_, { sourceId, targetId }) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const ok = vaultStore.reorderAccount(sourceId, targetId);
  return { ok };
});

ipcMain.handle('vault:delete-batch', (_, ids) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const removed = vaultStore.deleteAccountsBatch(ids);
  return { ok: true, removed };
});

ipcMain.handle('vault:get-site-aliases', () => vaultStore.getSiteAliases());
ipcMain.handle('vault:set-site-alias', (_, { siteKey, alias }) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const aliases = vaultStore.setSiteAlias(siteKey, alias);
  return { ok: true, aliases };
});

// ==================== 2FA / TOTP 动态口令自动网络校时 & 密码健康体检 IPC ====================
let totpClockOffsetMs = 0;

function getCalibratedNowMs() {
  return Date.now() + totpClockOffsetMs;
}

async function syncTotpClockOffset() {
  try {
    const cfg = getEffectiveTeamConfig();
    const targetUrl = cfg && cfg.serverUrl ? `${normalizeServerUrl(cfg.serverUrl)}/api/health` : '';
    if (!targetUrl) return 0;
    const t0 = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch(targetUrl, { method: 'GET', signal: ctrl.signal });
      const t1 = Date.now();
      const rtt = Math.max(0, t1 - t0);
      let serverMs = 0;
      const data = await res.json().catch(() => null);
      if (data && typeof data.serverTime === 'number' && data.serverTime > 1700000000000) {
        serverMs = data.serverTime;
      } else {
        const dateHeader = res.headers.get('date');
        if (dateHeader) {
          const parsed = Date.parse(dateHeader);
          if (Number.isFinite(parsed)) serverMs = parsed;
        }
      }
      if (serverMs > 0) {
        const estimatedNow = serverMs + Math.round(rtt / 2);
        const offset = estimatedNow - t1;
        // 偏差在 3 秒以内视为本机时钟准确，归零；超出则自动补偿，彻底解决电脑时间跑偏导致 2FA 失败
        totpClockOffsetMs = Math.abs(offset) > 3000 ? offset : 0;
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {}
  return totpClockOffsetMs;
}

ipcMain.handle('vault:get-totp', (_, accountId) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const acc = vaultStore.getAccountById(accountId);
  if (!acc || !acc.totpSecret) return { ok: false };
  try {
    return {
      ok: true,
      ...generateTotp(
        acc.totpSecret,
        getCalibratedNowMs(),
        acc.totpPeriod || 30,
        acc.totpDigits || 6,
        acc.totpAlgorithm || 'SHA1'
      ),
      clockOffsetSec: Math.round(totpClockOffsetMs / 1000)
    };
  } catch (err) {
    return { ok: false, message: err.message };
  }
});

ipcMain.handle('vault:copy-totp', (_, accountId) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const acc = vaultStore.getAccountById(accountId);
  if (!acc || !acc.totpSecret) return { ok: false, message: '未配置 2FA 密钥' };
  const res = generateTotp(
    acc.totpSecret,
    getCalibratedNowMs(),
    acc.totpPeriod || 30,
    acc.totpDigits || 6,
    acc.totpAlgorithm || 'SHA1'
  );
  writeSecretToClipboard(res.code, 30);
  return { ok: true, ...res };
});

ipcMain.handle('vault:fill-totp', (_, { wcId, accountId }) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const acc = vaultStore.getAccountById(accountId);
  if (!acc || !acc.totpSecret) return { ok: false, message: '未配置 2FA 密钥' };
  const wc = webContents.fromId(wcId);
  if (!wc || wc.isDestroyed()) return { ok: false, message: '目标页面不可用' };
  const res = generateTotp(
    acc.totpSecret,
    getCalibratedNowMs(),
    acc.totpPeriod || 30,
    acc.totpDigits || 6,
    acc.totpAlgorithm || 'SHA1'
  );
  wc.send('vault:fill-totp', { code: res.code });
  return { ok: true, ...res };
});

ipcMain.handle('vault:health', () => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  return { ok: true, ...vaultStore.getPasswordHealth() };
});

// ==================== Google Authenticator 二维码离线解码与批量导入 IPC ====================
function decodeQrFromNativeImage(img) {
  if (!img || img.isEmpty()) {
    throw new Error('未检测到有效图片');
  }
  // 过大的手机照片等比缩放至最长边 1400px 以内，提升识别速度与准确率
  let targetImg = img;
  const origSize = img.getSize();
  const maxDim = Math.max(origSize.width, origSize.height);
  if (maxDim > 1400) {
    const scale = 1400 / maxDim;
    targetImg = img.resize({
      width: Math.max(1, Math.round(origSize.width * scale)),
      height: Math.max(1, Math.round(origSize.height * scale)),
      quality: 'good'
    });
  }
  const { width, height } = targetImg.getSize();
  const bgra = targetImg.toBitmap();
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height * 4; i += 4) {
    rgba[i] = bgra[i + 2];     // R
    rgba[i + 1] = bgra[i + 1]; // G
    rgba[i + 2] = bgra[i];     // B
    rgba[i + 3] = bgra[i + 3]; // A
  }
  const result = jsQR(rgba, width, height, { inversionAttempts: 'attemptBoth' });
  if (!result || !result.data) {
    throw new Error('未能在图片中识别出二维码，请确保二维码清晰完整（避免反光或裁剪掉白边）');
  }
  return result.data;
}

function attachPreviewCodes(entries) {
  return entries.map((item) => {
    let previewCode = '------';
    try {
      previewCode = generateTotp(
        item.secret,
        getCalibratedNowMs(),
        item.period || 30,
        item.digits || 6,
        item.algorithm || 'SHA1'
      ).code;
    } catch {}
    return { ...item, previewCode };
  });
}

ipcMain.handle('totp:parse-uri', (_, rawUri) => {
  const entries = parseOtpMigrationUri(rawUri);
  return { ok: true, entries: attachPreviewCodes(entries) };
});

ipcMain.handle('totp:scan-image-file', async (e) => {
  const win = getSenderWindow(e);
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: '选择 Google Authenticator 导出二维码图片',
    properties: ['openFile'],
    filters: [{ name: '图片文件 (PNG / JPG / WEBP / BMP)', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }]
  });
  if (canceled || !filePaths || filePaths.length === 0) return { canceled: true };
  const img = nativeImage.createFromPath(filePaths[0]);
  const qrText = decodeQrFromNativeImage(img);
  const entries = parseOtpMigrationUri(qrText);
  return { canceled: false, ok: true, qrText, entries: attachPreviewCodes(entries) };
});

ipcMain.handle('totp:scan-clipboard-image', () => {
  const img = clipboard.readImage();
  if (!img || img.isEmpty()) {
    throw new Error('剪贴板中没有图片，请先截图或复制二维码图片后再试');
  }
  const qrText = decodeQrFromNativeImage(img);
  const entries = parseOtpMigrationUri(qrText);
  return { ok: true, qrText, entries: attachPreviewCodes(entries) };
});

ipcMain.handle('totp:import-entries', (_, entries) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const res = vaultStore.importTotpEntries(entries);
  return { ok: true, ...res };
});

// ==================== 站点偏好记忆（缩放/护眼暗黑） & 广告拦截配置 ====================
ipcMain.handle('site-prefs:get', () => vaultStore.getSitePrefs());
ipcMain.handle('site-prefs:set', (_, { host, partial }) => vaultStore.setSitePref(host, partial));
ipcMain.handle('adblock:get-config', () => vaultStore.getAdBlockConfig());
ipcMain.handle('adblock:toggle-whitelist', (_, host) => vaultStore.toggleAdBlockWhitelist(host));
ipcMain.handle('adblock:get-count', (_, wcId) => adBlockCountByWc.get(wcId) || 0);

// ==================== 多工作区、侧边 Web Panel & 网页元素橡皮擦 IPC ====================
ipcMain.handle('workspaces:list', () => vaultStore.listWorkspaces());
ipcMain.handle('workspaces:add', (_, payload) => vaultStore.addWorkspace(payload));
ipcMain.handle('workspaces:delete', (_, id) => vaultStore.deleteWorkspace(id));

ipcMain.handle('webpanels:list', () => vaultStore.listWebPanels());
ipcMain.handle('webpanels:save', (_, payload) => vaultStore.saveWebPanel(payload));
ipcMain.handle('webpanels:delete', (_, id) => vaultStore.deleteWebPanel(id));

ipcMain.handle('zapper:get', () => vaultStore.getZappedSelectors());
ipcMain.handle('zapper:add', (_, { host, selector }) => vaultStore.addZappedSelector(host, selector));
ipcMain.handle('zapper:clear', (_, host) => vaultStore.clearZappedSelectors(host));

// ==================== 运维工作台 (Ops Dashboard) IPC ====================
ipcMain.handle('ops:get-board', () => vaultStore.getOpsBoard());
ipcMain.handle('ops:add-group', (_, name) => vaultStore.addOpsGroup(name));
ipcMain.handle('ops:rename-group', (_, { oldName, newName }) => vaultStore.renameOpsGroup(oldName, newName));
ipcMain.handle('ops:delete-group', (_, name) => vaultStore.deleteOpsGroup(name));
ipcMain.handle('ops:save-item', (_, payload) => vaultStore.saveOpsItem(payload));
ipcMain.handle('ops:delete-item', (_, id) => vaultStore.deleteOpsItem(id));
ipcMain.handle('ops:bulk-import', (_, { rawText, group }) => vaultStore.bulkImportOpsText(rawText, group));
ipcMain.handle('ops:add-todo', (_, text) => vaultStore.addOpsTodo(text));
ipcMain.handle('ops:toggle-todo', (_, id) => vaultStore.toggleOpsTodo(id));
ipcMain.handle('ops:delete-todo', (_, id) => vaultStore.deleteOpsTodo(id));
ipcMain.handle('ops:clear-done-todos', () => vaultStore.clearDoneOpsTodos());
ipcMain.handle('ops:save-snippet', (_, payload) => vaultStore.saveOpsSnippet(payload));
ipcMain.handle('ops:delete-snippet', (_, id) => vaultStore.deleteOpsSnippet(id));
ipcMain.handle('ops:add-snippet-cat', (_, name) => vaultStore.addOpsSnippetCategory(name));
ipcMain.handle('ops:rename-snippet-cat', (_, { oldName, newName }) => vaultStore.renameOpsSnippetCategory(oldName, newName));
ipcMain.handle('ops:delete-snippet-cat', (_, name) => vaultStore.deleteOpsSnippetCategory(name));
ipcMain.handle('ops:add-release', (_, payload) => vaultStore.addOpsRelease(payload));
ipcMain.handle('ops:delete-release', (_, id) => vaultStore.deleteOpsRelease(id));
ipcMain.handle('ops:save-contact', (_, payload) => vaultStore.saveOpsContact(payload));
ipcMain.handle('ops:delete-contact', (_, id) => vaultStore.deleteOpsContact(id));
ipcMain.handle('ops:bulk-contacts', (_, { rawText, group }) => vaultStore.bulkImportOpsContacts(rawText, group));
ipcMain.handle('ops:save-kb', (_, payload) => vaultStore.saveOpsKb(payload));
ipcMain.handle('ops:delete-kb', (_, id) => vaultStore.deleteOpsKb(id));
ipcMain.handle('ops:add-server-sys', (_, name) => vaultStore.addOpsServerSystem(name));
ipcMain.handle('ops:delete-server-sys', (_, name) => vaultStore.deleteOpsServerSystem(name));
ipcMain.handle('ops:save-server', (_, payload) => vaultStore.saveOpsServer(payload));
ipcMain.handle('ops:delete-server', (_, id) => vaultStore.deleteOpsServer(id));
ipcMain.handle('ops:save-easel', (_, payload) => vaultStore.saveOpsEasel(payload));
ipcMain.handle('ops:delete-easel', (_, id) => vaultStore.deleteOpsEasel(id));
ipcMain.handle('vault:open-data-dir', () => {
  if (vaultStore && vaultStore.filePath) {
    shell.showItemInFolder(vaultStore.filePath);
    return true;
  }
  return false;
});
ipcMain.handle('app:get-runtime-info', () => ({
  appVersion: app.getVersion(),
  electron: process.versions.electron || '',
  chrome: process.versions.chrome || '',
  node: process.versions.node || ''
}));
ipcMain.handle('ops:export-board', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: '导出 ORBIT 工作空间全量备份',
    defaultPath: `orbit-workspace-${dateTag}.json`,
    filters: [{ name: 'ORBIT 工作空间备份 (*.json)', extensions: ['json'] }]
  });
  if (canceled || !filePath) return { canceled: true };
  const data = vaultStore.exportOpsBoardBackup();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  return { canceled: false, filePath };
});
ipcMain.handle('ops:import-board', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: '导入 ORBIT 工作空间备份',
    properties: ['openFile'],
    filters: [{ name: 'ORBIT 工作空间备份 (*.json)', extensions: ['json'] }]
  });
  if (canceled || !filePaths || filePaths.length === 0) return { canceled: true };
  const raw = fs.readFileSync(filePaths[0], 'utf8');
  const parsed = JSON.parse(raw);
  const stats = vaultStore.importOpsBoardBackup(parsed);
  return { canceled: false, stats };
});

// 权威 IP 归属地 / 运营商 / ASN 查询（主进程直连无 CORS，支持本机公网 IP、任意 IPv4/IPv6 与域名解析）
function isPrivateOrReservedIp(ip) {
  const m = String(ip || '').match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 10) return 'RFC 1918 A类内网地址 (10.0.0.0/8)';
  if (a === 172 && b >= 16 && b <= 31) return 'RFC 1918 B类内网地址 (172.16.0.0/12)';
  if (a === 192 && b === 168) return 'RFC 1918 C类内网地址 (192.168.0.0/16)';
  if (a === 127) return '本机回环地址 (127.0.0.0/8)';
  if (a === 100 && b >= 64 && b <= 127) return '运营商级 NAT 地址 (CGNAT 100.64.0.0/10)';
  if (a === 169 && b === 254) return '链路本地地址 (169.254.0.0/16)';
  return false;
}

async function fetchJsonWithTimeout(url, timeoutMs = 5000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'ORBIT-Browser/1.0' }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

ipcMain.handle('ops:lookup-ip', async (_, rawQuery = '') => {
  const dns = require('dns').promises;
  let query = String(rawQuery || '').trim();
  // 剥离协议与路径（方便用户直接粘贴网址）
  if (/^https?:\/\//i.test(query)) {
    try {
      query = new URL(query).hostname;
    } catch {}
  }
  query = query.replace(/:\d+$/, '').trim();

  let resolvedFrom = '';
  let targetIp = query;

  // 若输入了域名，先用 DNS 解析出 IP
  const isIpv4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(query);
  const isIpv6 = query.includes(':');
  if (query && !isIpv4 && !isIpv6) {
    try {
      const rec = await dns.lookup(query);
      if (rec && rec.address) {
        resolvedFrom = query;
        targetIp = rec.address;
      }
    } catch {
      return { ok: false, error: `无法解析域名「${query}」，请检查输入是否正确` };
    }
  }

  // 内网/保留 IP 直接本地返回
  if (targetIp) {
    const privDesc = isPrivateOrReservedIp(targetIp);
    if (privDesc) {
      return {
        ok: true,
        ip: targetIp,
        resolvedFrom,
        location: '局域网 / 内网保留段',
        isp: privDesc,
        asn: 'Private Network',
        source: '本地 RFC 规范识别'
      };
    }
  }

  // 源 1：ip-api.com（权威中文归属地 + 运营商 + ASN）
  try {
    const ep = targetIp
      ? `http://ip-api.com/json/${encodeURIComponent(targetIp)}?lang=zh-CN&fields=status,message,country,regionName,city,isp,org,as,query`
      : 'http://ip-api.com/json/?lang=zh-CN&fields=status,message,country,regionName,city,isp,org,as,query';
    const d = await fetchJsonWithTimeout(ep, 5000);
    if (d && d.status === 'success') {
      const loc = [d.country, d.regionName, d.city].filter(Boolean).join(' ');
      return {
        ok: true,
        ip: d.query || targetIp,
        resolvedFrom,
        location: loc || '未知地区',
        isp: d.isp || d.org || '未知运营商',
        asn: d.as || '',
        source: 'ip-api.com'
      };
    }
  } catch {}

  // 源 2：ipwho.is（HTTPS 国际权威备援）
  try {
    const ep = targetIp ? `https://ipwho.is/${encodeURIComponent(targetIp)}` : 'https://ipwho.is/';
    const d = await fetchJsonWithTimeout(ep, 5000);
    if (d && d.success !== false && d.ip) {
      const loc = [d.country, d.region, d.city].filter(Boolean).join(' ');
      const conn = d.connection || {};
      return {
        ok: true,
        ip: d.ip,
        resolvedFrom,
        location: loc || '未知地区',
        isp: conn.isp || conn.org || '未知运营商',
        asn: conn.asn ? `AS${conn.asn} ${conn.org || ''}`.trim() : '',
        source: 'ipwho.is'
      };
    }
  } catch {}

  // 源 3：ipinfo.io（权威 ASN / 运营商兜底）
  try {
    const ep = targetIp ? `https://ipinfo.io/${encodeURIComponent(targetIp)}/json` : 'https://ipinfo.io/json';
    const d = await fetchJsonWithTimeout(ep, 5000);
    if (d && d.ip) {
      const loc = [d.country, d.region, d.city].filter(Boolean).join(' ');
      return {
        ok: true,
        ip: d.ip,
        resolvedFrom,
        location: loc || '未知地区',
        isp: d.org || '未知运营商',
        asn: d.org || '',
        source: 'ipinfo.io'
      };
    }
  } catch {}

  return { ok: false, error: '权威 IP 查询接口暂时无法连接（请检查外网或代理网络）' };
});

// ==================== 书签 & 设置 IPC ====================
ipcMain.handle('bookmarks:list', () => vaultStore.listBookmarks());
ipcMain.handle('bookmarks:add', (_, bm) => vaultStore.addBookmark(bm));
ipcMain.handle('bookmarks:remove', (_, idOrUrl) => vaultStore.removeBookmark(idOrUrl));
ipcMain.handle('bookmarks:reorder', (_, { sourceId, targetId, targetFolder }) =>
  vaultStore.reorderBookmark(sourceId, targetId, targetFolder)
);
ipcMain.handle('bookmarks:list-folders', () => vaultStore.listBookmarkFolders());
ipcMain.handle('bookmarks:create-folder', (_, name) => vaultStore.createBookmarkFolder(name));
ipcMain.handle('bookmarks:rename-folder', (_, { oldName, newName }) => vaultStore.renameBookmarkFolder(oldName, newName));
ipcMain.handle('bookmarks:delete-folder', (_, name) => vaultStore.deleteBookmarkFolder(name));
ipcMain.handle('settings:get', () => vaultStore.getSettings());
ipcMain.handle('settings:update', (_, partial) => {
  const updated = vaultStore.updateSettings(partial);
  if (partial && typeof partial.vaultLockTimeoutMin === 'number' && isVaultUnlockedMain() && vaultStore.hasVaultPassword()) {
    grantVaultUnlockMain(partial.vaultLockTimeoutMin);
  }
  return updated;
});

// ==================== 浏览历史、便签与会话恢复 IPC ====================
ipcMain.handle('history:list', (_, query) => vaultStore.listHistory(query));
ipcMain.handle('history:add', (_, entry) => vaultStore.addHistory(entry));
ipcMain.handle('history:delete', (_, id) => vaultStore.deleteHistory(id));
ipcMain.handle('history:clear', () => vaultStore.clearHistory());
ipcMain.handle('notes:get', () => vaultStore.getNotes());
ipcMain.handle('notes:save', (_, text) => vaultStore.saveNotes(text));
ipcMain.handle('session:get-tabs', () => vaultStore.getLastSessionTabs());
ipcMain.handle('session:save-tabs', (_, tabs) => vaultStore.saveLastSessionTabs(tabs));

// ==================== 隐私与缓存清理 IPC ====================
ipcMain.handle('privacy:get-cache-size', async () => {
  try {
    const s1 = await session.fromPartition('persist:vault-browser').getCacheSize();
    const s2 = await session.defaultSession.getCacheSize();
    return (s1 || 0) + (s2 || 0);
  } catch {
    return 0;
  }
});

ipcMain.handle('privacy:clear-data', async (_, { clearHistory, clearCache, clearCookies }) => {
  const sessions = [session.fromPartition('persist:vault-browser'), session.defaultSession];
  const cleared = [];

  if (clearHistory) {
    vaultStore.clearHistory();
    cleared.push('浏览历史');
  }
  if (clearCache) {
    for (const sess of sessions) {
      try {
        await sess.clearCache();
      } catch {}
    }
    cleared.push('网页缓存');
  }
  if (clearCookies) {
    for (const sess of sessions) {
      try {
        await sess.clearStorageData({
          storages: ['cookies', 'localstorage', 'indexdb', 'websql', 'serviceworkers', 'cachestorage']
        });
      } catch {}
    }
    cleared.push('Cookie 与站点数据');
  }
  return { cleared };
});

ipcMain.handle('qr:generate', async (_, text) => {
  return QRCode.toDataURL(String(text || ''), {
    width: 240,
    margin: 2,
    color: { dark: '#111827', light: '#ffffff' }
  });
});

// ==================== 导入 / 导出 IPC（支持明文 JSON、加密 .vbak、浏览器 CSV） ====================
ipcMain.handle('vault:export-json', async (e) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const win = getSenderWindow(e);
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: '导出密码库明文备份 (JSON)',
    defaultPath: `vault-backup-${new Date().toISOString().slice(0, 10)}.json`,
    filters: [{ name: 'JSON 文件', extensions: ['json'] }]
  });
  if (canceled || !filePath) return { canceled: true };
  fs.writeFileSync(filePath, vaultStore.exportJson(), 'utf8');
  return { canceled: false, filePath };
});

ipcMain.handle('vault:export-encrypted', async (e, passphrase) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const win = getSenderWindow(e);
  const encryptedPayload = vaultStore.exportEncryptedBackup(passphrase);
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: '导出加密密码库备份 (.vbak)',
    defaultPath: `vault-backup-${new Date().toISOString().slice(0, 10)}.vbak`,
    filters: [{ name: 'ORBIT 加密备份 (.vbak)', extensions: ['vbak'] }]
  });
  if (canceled || !filePath) return { canceled: true };
  fs.writeFileSync(filePath, encryptedPayload, 'utf8');
  return { canceled: false, filePath };
});

ipcMain.handle('vault:import-file', async (e, { passphrase } = {}) => {
  const win = getSenderWindow(e);
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: '导入账号密码 (支持 .vbak 加密备份、QQ/Chrome/Edge CSV 或 JSON)',
    properties: ['openFile'],
    filters: [
      { name: '密码文件 (VBAK / CSV / JSON)', extensions: ['vbak', 'csv', 'json'] },
      { name: '所有文件', extensions: ['*'] }
    ]
  });
  if (canceled || !filePaths || filePaths.length === 0) return { canceled: true };
  const filePath = filePaths[0];
  const rawBuf = fs.readFileSync(filePath);
  let content = '';
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(rawBuf);
  } catch {
    content = new TextDecoder('gb18030').decode(rawBuf);
  }
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.vbak')) {
    if (!passphrase) {
      return { canceled: false, needPassphrase: true, filePath };
    }
    const result = vaultStore.importEncryptedBackup(content, passphrase);
    return { canceled: false, format: 'vbak', ...result };
  }
  if (lower.endsWith('.csv')) {
    const result = vaultStore.importChromeCsv(content);
    return { canceled: false, format: 'csv', ...result };
  }
  // 若 JSON 文件本身是 VBE1 加密格式也自动识别
  try {
    const peek = JSON.parse(content);
    if (peek && peek.format === 'VBE1') {
      if (!passphrase) return { canceled: false, needPassphrase: true, filePath };
      const result = vaultStore.importEncryptedBackup(content, passphrase);
      return { canceled: false, format: 'vbak', ...result };
    }
  } catch {}
  const result = vaultStore.importJson(content);
  return { canceled: false, format: 'json', ...result };
});

ipcMain.handle('vault:import-encrypted-path', async (_, { filePath, passphrase }) => {
  if (!filePath || !fs.existsSync(filePath)) throw new Error('备份文件不存在');
  const content = fs.readFileSync(filePath, 'utf8');
  const result = vaultStore.importEncryptedBackup(content, passphrase);
  return { canceled: false, format: 'vbak', ...result };
});

// ==================== 剪贴板（敏感密码自动清空） ====================
function writeSecretToClipboard(text, clearAfterSec = 30) {
  const secret = String(text || '');
  clipboard.writeText(secret);
  lastCopiedSecret = secret;
  if (clipboardClearTimer) clearTimeout(clipboardClearTimer);
  if (secret && clearAfterSec > 0) {
    clipboardClearTimer = setTimeout(() => {
      try {
        if (clipboard.readText() === lastCopiedSecret) {
          clipboard.clear();
        }
      } catch {}
      lastCopiedSecret = '';
      clipboardClearTimer = null;
    }, clearAfterSec * 1000);
  }
}

ipcMain.handle('clipboard:write', (_, text) => {
  clipboard.writeText(String(text || ''));
  return true;
});

ipcMain.handle('clipboard:write-secret', (_, { text, clearAfterSec = 30 }) => {
  writeSecretToClipboard(text, clearAfterSec);
  return true;
});

// ==================== 密码库查看密码安全锁 IPC ====================
ipcMain.handle('vault:has-password', () => vaultStore.hasVaultPassword());
ipcMain.handle('vault:set-password', (_, { password, timeoutMin }) => {
  if (vaultStore.hasVaultPassword() && !isVaultUnlockedMain()) {
    throw new Error('请先验证当前查看密码后再修改');
  }
  vaultStore.setVaultPassword(password, timeoutMin);
  grantVaultUnlockMain(timeoutMin);
  return true;
});
ipcMain.handle('vault:verify-password', (_, password) => {
  const res = vaultStore.verifyVaultPasswordDetailed(password);
  if (res.ok) {
    grantVaultUnlockMain();
  }
  return res;
});

// ==================== 网站 HTTPS 数字证书实时解析 IPC ====================
ipcMain.handle('security:inspect-cert', async (_, targetUrl) => {
  try {
    const parsed = new URL(targetUrl);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol === 'http:') {
      const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
      return {
        status: isLocal ? 'local' : 'insecure',
        protocol: 'HTTP',
        host: parsed.hostname
      };
    }
    if (protocol !== 'https:') {
      return { status: 'local', protocol: protocol.replace(':', '').toUpperCase(), host: parsed.hostname };
    }

    const port = parsed.port ? Number(parsed.port) : 443;
    const host = parsed.hostname;
    const hostLower = host.toLowerCase();
    const userTrusted = Boolean(
      (vaultStore && vaultStore.isCertHostTrusted(hostLower)) || sessionTrustedCertHosts.has(hostLower)
    );

    return await new Promise((resolve) => {
      let settled = false;
      const done = (res) => {
        if (settled) return;
        settled = true;
        resolve(res);
      };

      const socket = tls.connect(
        {
          host,
          port,
          servername: host,
          rejectUnauthorized: false,
          timeout: 4500
        },
        () => {
          try {
            const cert = socket.getPeerCertificate(false);
            const authorized = socket.authorized;
            const authError = socket.authorizationError || '';
            const tlsProtocol = socket.getProtocol ? socket.getProtocol() : 'TLS';
            socket.end();

            if (!cert || !Object.keys(cert).length) {
              done({ status: 'error', protocol: 'HTTPS', host, message: '未获取到服务器数字证书' });
              return;
            }
            const validToTs = Date.parse(cert.valid_to);
            const daysRemaining = Number.isFinite(validToTs)
              ? Math.floor((validToTs - Date.now()) / (24 * 3600 * 1000))
              : null;

            done({
              status: authorized ? 'secure' : 'warning',
              protocol: tlsProtocol || 'HTTPS',
              host,
              authorized,
              userTrusted,
              authError: authError ? String(authError) : '',
              subjectCN: cert.subject?.CN || host,
              subjectO: cert.subject?.O || '',
              issuerCN: cert.issuer?.CN || '',
              issuerO: cert.issuer?.O || '',
              validFrom: cert.valid_from || '',
              validTo: cert.valid_to || '',
              daysRemaining,
              serialNumber: cert.serialNumber || '',
              fingerprint256: cert.fingerprint256 || ''
            });
          } catch (err) {
            socket.destroy();
            done({ status: 'error', protocol: 'HTTPS', host, message: err.message });
          }
        }
      );

      socket.on('error', (err) => {
        done({ status: 'error', protocol: 'HTTPS', host, message: err.message || '连接证书服务器失败' });
      });
      socket.on('timeout', () => {
        socket.destroy();
        done({ status: 'error', protocol: 'HTTPS', host, message: '获取证书超时（可能使用了代理或网络较慢）' });
      });
    });
  } catch (err) {
    return { status: 'local', protocol: '', host: '', message: err.message };
  }
});

ipcMain.handle('security:list-trusted-certs', () => {
  return vaultStore ? vaultStore.listTrustedCertHosts() : [];
});

ipcMain.handle('security:revoke-cert-trust', (_, host) => {
  const clean = String(host || '').toLowerCase();
  sessionTrustedCertHosts.delete(clean);
  return vaultStore ? vaultStore.removeTrustedCertHost(clean) : false;
});

// ==================== 网页截图（可视区域 + CDP 整页长截图） & 页面打印 ====================
ipcMain.handle('browser:capture-webview', async (_, wcId) => {
  const wc = webContents.fromId(wcId);
  if (!wc || wc.isDestroyed()) {
    throw new Error('当前页面无法截图');
  }
  const img = await wc.capturePage();
  const dataUrl = img.toDataURL();
  return { dataUrl };
});

ipcMain.handle('browser:capture-fullpage', async (_, wcId) => {
  const wc = webContents.fromId(wcId);
  if (!wc || wc.isDestroyed()) {
    throw new Error('当前页面无法长截图');
  }
  let attachedByUs = false;
  try {
    if (!wc.debugger.isAttached()) {
      wc.debugger.attach('1.3');
      attachedByUs = true;
    }
    const metrics = await wc.debugger.sendCommand('Page.getLayoutMetrics');
    const contentSize = metrics.cssContentSize || metrics.contentSize || { width: 1280, height: 1080 };
    const width = Math.max(320, Math.min(2600, Math.ceil(contentSize.width)));
    const height = Math.max(200, Math.min(16000, Math.ceil(contentSize.height)));

    const { data } = await wc.debugger.sendCommand('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height, scale: 1 }
    });
    return { dataUrl: `data:image/png;base64,${data}`, width, height };
  } finally {
    if (attachedByUs && !wc.isDestroyed() && wc.debugger.isAttached()) {
      try {
        wc.debugger.detach();
      } catch {}
    }
  }
});

ipcMain.handle('browser:print-webview', async (_, wcId) => {
  const wc = webContents.fromId(wcId);
  if (!wc || wc.isDestroyed()) {
    throw new Error('当前页面无法打印');
  }
  return await new Promise((resolve) => {
    wc.print({ silent: false, printBackground: true }, (success, failureReason) => {
      resolve({ success, failureReason: failureReason || '' });
    });
  });
});

ipcMain.handle('clipboard:write-image-dataurl', (_, dataUrl) => {
  const img = nativeImage.createFromDataURL(dataUrl);
  clipboard.writeImage(img);
  return true;
});

ipcMain.handle('file:save-dataurl-png', async (e, { dataUrl, defaultName }) => {
  const win = getSenderWindow(e);
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: '保存图片',
    defaultPath: defaultName || `ORBIT截图-${Date.now()}.png`,
    filters: [{ name: 'PNG 图片', extensions: ['png'] }]
  });
  if (canceled || !filePath) return { canceled: true };
  const img = nativeImage.createFromDataURL(dataUrl);
  fs.writeFileSync(filePath, img.toPNG());
  return { canceled: false, filePath };
});

// ==================== 图片查看器：安全下载与复制远程图片 ====================
const MAX_IMAGE_BYTES = 25 * 1024 * 1024; // 25MB 上限，防止 OOM

async function fetchImageBuffer(imageUrl) {
  const rawUrl = String(imageUrl || '').trim();
  if (!rawUrl) throw new Error('无效的图片地址');

  if (rawUrl.startsWith('data:image/')) {
    const img = nativeImage.createFromDataURL(rawUrl);
    return { buffer: img.toPNG(), ext: 'png', image: img };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('不支持的图片地址格式');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`不允许读取该协议的图片：${parsed.protocol}`);
  }

  const referer = parsed.origin + '/';
  const res = await fetch(rawUrl, {
    signal: AbortSignal.timeout(15000),
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
      Referer: referer
    }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const contentLen = Number(res.headers.get('content-length') || 0);
  if (contentLen > MAX_IMAGE_BYTES) {
    throw new Error('图片体积超过 25MB 限制');
  }

  const chunks = [];
  let total = 0;
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_IMAGE_BYTES) {
        reader.cancel().catch(() => {});
        throw new Error('图片体积超过 25MB 限制');
      }
      chunks.push(Buffer.from(value));
    }
  } else {
    const arrBuf = await res.arrayBuffer();
    if (arrBuf.byteLength > MAX_IMAGE_BYTES) throw new Error('图片体积超过 25MB 限制');
    chunks.push(Buffer.from(arrBuf));
  }

  const buffer = Buffer.concat(chunks);
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  let ext = 'png';
  if (contentType.includes('jpeg') || contentType.includes('jpg')) ext = 'jpg';
  else if (contentType.includes('webp')) ext = 'webp';
  else if (contentType.includes('gif')) ext = 'gif';
  return { buffer, ext, image: nativeImage.createFromBuffer(buffer) };
}

ipcMain.handle('image:copy-from-url', async (_, imageUrl) => {
  const { image } = await fetchImageBuffer(imageUrl);
  if (image.isEmpty()) throw new Error('无法解析该图片格式');
  clipboard.writeImage(image);
  return true;
});

ipcMain.handle('image:save-from-url', async (e, imageUrl) => {
  const win = getSenderWindow(e);
  const { buffer, ext } = await fetchImageBuffer(imageUrl);
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: '保存图片',
    defaultPath: `image-${Date.now()}.${ext}`,
    filters: [{ name: '图片文件', extensions: [ext, 'png', 'jpg', 'webp'] }]
  });
  if (canceled || !filePath) return { canceled: true };
  fs.writeFileSync(filePath, buffer);
  return { canceled: false, filePath };
});

// ==================== 下载管理 ====================
ipcMain.handle('downloads:list', () => (vaultStore ? vaultStore.listDownloads() : []));
ipcMain.handle('downloads:clear', () => (vaultStore ? vaultStore.clearDownloads() : true));
ipcMain.handle('downloads:cancel', (_, id) => {
  const item = activeDownloads.get(id);
  if (item) {
    item.cancel();
    return true;
  }
  return false;
});

ipcMain.handle('downloads:open-file', async (_, filePath) => {
  if (!filePath || !fs.existsSync(filePath)) return false;
  await shell.openPath(filePath);
  return true;
});

ipcMain.handle('downloads:show-in-folder', (_, filePath) => {
  if (!filePath || !fs.existsSync(filePath)) return false;
  shell.showItemInFolder(filePath);
  return true;
});

ipcMain.handle('downloads:get-default-dir', () => app.getPath('downloads'));

ipcMain.handle('downloads:pick-dir', async (e) => {
  const win = getSenderWindow(e);
  const res = await dialog.showOpenDialog(win, {
    title: '选择默认文件下载文件夹',
    defaultPath: getEffectiveDownloadDir(),
    properties: ['openDirectory', 'createDirectory']
  });
  if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
    return { canceled: true, dir: '' };
  }
  const picked = res.filePaths[0];
  if (vaultStore) {
    vaultStore.updateSettings({ downloadDir: picked });
  }
  return { canceled: false, dir: picked };
});

ipcMain.handle('downloads:open-dir', async () => {
  const dir = getEffectiveDownloadDir();
  try {
    await shell.openPath(dir);
    return { ok: true, dir };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// ==================== 团队协作、硬件设备授权与 7 天离线宽限 IPC ====================
function getEffectiveTeamConfig() {
  const saved = vaultStore ? vaultStore.getTeamAuth() : {};
  const bundled = loadBundledTeamConfig(__dirname);
  const serverUrl = normalizeServerUrl(saved.serverUrl || (bundled && bundled.serverUrl) || '');
  const requireAuth = Boolean(saved.requireAuth || (bundled && bundled.requireAuth));
  return {
    ...saved,
    serverUrl,
    requireAuth,
    teamName: (bundled && bundled.teamName) || 'ORBIT 运维团队',
    bundledLocked: Boolean(bundled && bundled.requireAuth)
  };
}

async function teamApiFetch(serverUrl, apiPath, options = {}) {
  const base = normalizeServerUrl(serverUrl);
  if (!base) throw new Error('尚未配置团队服务器地址');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), options.timeoutMs || 8000);
  try {
    const res = await fetch(`${base}${apiPath}`, {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: ctrl.signal
    });
    const text = await res.text();
    let json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { ok: false, error: `服务器返回非 JSON 响应 (HTTP ${res.status})` };
    }
    return { httpStatus: res.status, data: json };
  } finally {
    clearTimeout(timer);
  }
}

function buildTeamStatusPayload() {
  const cfg = getEffectiveTeamConfig();
  const deviceId = getHardwareDeviceId();
  const hostname = os.hostname();
  const offlineGrace = evaluateOfflineGrace(cfg, Date.now(), 7);
  const isLocked = Boolean(cfg.requireAuth && cfg.serverUrl && !offlineGrace.allowed && cfg.status !== 'approved');
  // 绝不向渲染进程回传明文 adminToken 与 deviceToken，仅返回布尔状态
  const { adminToken, deviceToken, ...safeCfg } = cfg;
  return {
    deviceId,
    hostname,
    appVersion: getCurrentAppVersion(__dirname),
    teamAuth: {
      ...safeCfg,
      hasAdminToken: Boolean(adminToken),
      hasDeviceToken: Boolean(deviceToken)
    },
    offlineGrace,
    isLocked
  };
}

ipcMain.handle('team:get-status', () => buildTeamStatusPayload());

ipcMain.handle('team:save-config', (_, partial = {}) => {
  const cur = vaultStore.getTeamAuth();
  const bundled = loadBundledTeamConfig(__dirname);
  const bundledLocked = Boolean(bundled && bundled.requireAuth && bundled.serverUrl);
  const next = {};
  if (partial.serverUrl !== undefined && !bundledLocked) {
    const raw = String(partial.serverUrl || '').trim();
    next.serverUrl = raw ? normalizeServerUrl(raw) : '';
    if (raw && !next.serverUrl) {
      throw new Error('服务器地址格式不正确（请填写 http:// 或 https:// 域名/IP）');
    }
    if (next.serverUrl !== cur.serverUrl) {
      next.status = next.serverUrl ? 'pending' : 'standalone';
      next.deviceToken = '';
      next.lastVerifiedAt = 0;
    }
  }
  if (partial.memberName !== undefined) {
    next.memberName = String(partial.memberName || '').trim().slice(0, 40);
  }
  if (partial.requireAuth !== undefined && !bundledLocked) {
    next.requireAuth = Boolean(partial.requireAuth);
  }
  if (partial.adminToken !== undefined) {
    const trimmedAdm = String(partial.adminToken || '').trim();
    // 留空不覆盖已保存的管理员密钥，避免渲染层未回显明文导致误清空
    if (trimmedAdm) {
      next.adminToken = trimmedAdm;
    }
  }
  vaultStore.updateTeamAuth(next);
  return buildTeamStatusPayload();
});

ipcMain.handle('team:request-auth', async (_, { memberName, serverUrl } = {}) => {
  const cfg = getEffectiveTeamConfig();
  const targetUrl = normalizeServerUrl(serverUrl || cfg.serverUrl);
  if (!targetUrl) throw new Error('请先填写团队服务器地址');
  const cleanName = String(memberName || cfg.memberName || os.userInfo().username || '团队成员').trim().slice(0, 40);
  const deviceId = getHardwareDeviceId();
  const { data } = await teamApiFetch(targetUrl, '/api/auth/request', {
    method: 'POST',
    body: {
      deviceId,
      memberName: cleanName,
      hostname: os.hostname(),
      appVersion: app.getVersion()
    }
  });
  if (!data || !data.ok) {
    throw new Error((data && data.error) || '提交授权申请失败');
  }
  const update = {
    serverUrl: targetUrl,
    memberName: cleanName,
    status: data.status || 'pending'
  };
  if (data.status === 'approved' && data.deviceToken) {
    update.deviceToken = data.deviceToken;
    update.lastVerifiedAt = Date.now();
  }
  vaultStore.updateTeamAuth(update);
  return { ...buildTeamStatusPayload(), message: data.message || '授权申请已提交' };
});

ipcMain.handle('team:verify-auth', async () => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) {
    return { ...buildTeamStatusPayload(), mode: 'standalone', ok: true };
  }
  const deviceId = getHardwareDeviceId();
  try {
    const verifyHeaders = cfg.adminToken ? { 'X-Admin-Token': cfg.adminToken } : {};
    const { data } = await teamApiFetch(cfg.serverUrl, '/api/auth/verify', {
      method: 'POST',
      headers: verifyHeaders,
      body: {
        deviceId,
        deviceToken: cfg.deviceToken || '',
        appVersion: app.getVersion()
      }
    });
    if (data && data.ok && data.status === 'approved') {
      const effectiveToken = data.deviceToken || cfg.deviceToken || '';
      if (!effectiveToken) {
        return {
          ...buildTeamStatusPayload(),
          ok: false,
          mode: 'invalid_token',
          isLocked: Boolean(cfg.requireAuth),
          error: '本地缺少设备令牌，请联系管理员重新点击「批准」以重置令牌'
        };
      }
      vaultStore.updateTeamAuth({
        status: 'approved',
        role: data.role || 'member',
        deviceToken: effectiveToken,
        memberName: data.memberName || cfg.memberName,
        lastVerifiedAt: Date.now()
      });
      const remoteDataVersion = Number(data.dataVersion || 0);
      const hasNewData = remoteDataVersion > Number(cfg.lastDataVersion || 0);
      return {
        ...buildTeamStatusPayload(),
        ok: true,
        mode: 'online',
        remoteDataVersion,
        hasNewData,
        pendingChangeCount: Number(data.pendingChangeCount || 0),
        patchVersion: data.appVersion || ''
      };
    }
    if (data && data.status === 'revoked') {
      vaultStore.updateTeamAuth({
        status: 'revoked',
        deviceToken: '',
        lastVerifiedAt: 0
      });
      vaultStore.wipeTeamOpsBoard();
      return {
        ...buildTeamStatusPayload(),
        ok: false,
        mode: 'revoked',
        error: data.error || '该设备授权已被管理员吊销，本机团队共享资料已自动擦除'
      };
    }
    const nextStatus = (data && data.status) || 'pending';
    vaultStore.updateTeamAuth({ status: nextStatus, deviceToken: '' });
    return {
      ...buildTeamStatusPayload(),
      ok: false,
      mode: nextStatus,
      error: (data && data.error) || '设备尚未获得管理员批准'
    };
  } catch (err) {
    // 离线或服务器暂不可达时，走 7 天离线宽限核验
    const grace = evaluateOfflineGrace(cfg, Date.now(), 7);
    if (grace.allowed) {
      return {
        ...buildTeamStatusPayload(),
        ok: true,
        mode: 'offline-grace',
        isLocked: false,
        message: `当前处于离线宽限模式（剩余 ${grace.remainingDays} 天内免联网复验）`
      };
    }
    return {
      ...buildTeamStatusPayload(),
      ok: false,
      mode: grace.reason === 'clock-rollback' ? 'clock-rollback' : 'offline-expired',
      isLocked: Boolean(cfg.requireAuth),
      error:
        grace.reason === 'clock-rollback'
          ? '检测到系统时间异常回拨，请校准时间并联网重新核验授权'
          : '离线已超过 7 天或尚未联网授权，请连接网络后重新校验授权'
    };
  }
});

ipcMain.handle('team:sync-now', async () => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) throw new Error('尚未配置团队服务器地址');
  if (cfg.status !== 'approved' || !cfg.deviceToken) {
    throw new Error('当前设备尚未通过管理员授权，无法同步团队资料');
  }
  const deviceId = getHardwareDeviceId();
  const { httpStatus, data } = await teamApiFetch(cfg.serverUrl, '/api/team-data', {
    method: 'GET',
    headers: {
      'X-Device-Id': deviceId,
      'X-Device-Token': cfg.deviceToken
    }
  });
  if (httpStatus === 403 || httpStatus === 401) {
    vaultStore.updateTeamAuth({ status: 'revoked', deviceToken: '', lastVerifiedAt: 0 });
    vaultStore.wipeTeamOpsBoard();
    throw new Error((data && data.error) || '授权已失效或被吊销');
  }
  if (!data || !data.ok) {
    throw new Error((data && data.error) || '拉取团队资料失败');
  }
  const remoteOpsBoard = data.opsBoard || (data.payload && data.payload.opsBoard);
  const remoteVer = Number(data.dataVersion ?? data.version ?? 0);
  if (!remoteOpsBoard || remoteVer === 0) {
    return { ok: true, version: remoteVer, empty: true, message: '云端暂无已发布的团队资料' };
  }
  const stats = vaultStore.mergeTeamOpsBoard(remoteOpsBoard);
  vaultStore.updateTeamAuth({
    lastDataVersion: remoteVer,
    lastSyncAt: Date.now(),
    lastVerifiedAt: Date.now()
  });
  return {
    ok: true,
    version: remoteVer,
    updatedAt: data.updatedAt || '',
    note: data.note || '',
    stats,
    status: buildTeamStatusPayload()
  };
});

ipcMain.handle('team:admin-publish', async (_, { note = '' } = {}) => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) throw new Error('请先配置团队服务器地址');
  if (!cfg.adminToken) throw new Error('请先填写管理员密钥 (Admin Token)');
  const opsBoard = vaultStore.getTeamSharePayload();
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/admin/team-data', {
    method: 'POST',
    headers: { 'X-Admin-Token': cfg.adminToken },
    body: {
      updatedBy: cfg.memberName || '管理员',
      note: String(note || '').trim().slice(0, 120),
      opsBoard
    }
  });
  if (!data || !data.ok) {
    throw new Error((data && data.error) || '发布失败，请检查管理员密钥');
  }
  const publishedVer = Number(data.dataVersion ?? data.version ?? 0);
  vaultStore.updateTeamAuth({
    lastDataVersion: publishedVer,
    lastSyncAt: Date.now()
  });
  return {
    ok: true,
    version: publishedVer,
    updatedAt: data.updatedAt,
    counts: {
      items: opsBoard.items.length,
      snippets: opsBoard.snippets.length,
      contacts: opsBoard.contacts.length,
      kbEntries: opsBoard.kbEntries.length,
      releases: opsBoard.releases.length
    }
  };
});

ipcMain.handle('team:admin-devices', async () => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) throw new Error('请先配置团队服务器地址');
  if (!cfg.adminToken) throw new Error('请先填写管理员密钥 (Admin Token)');
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/admin/devices', {
    method: 'GET',
    headers: { 'X-Admin-Token': cfg.adminToken }
  });
  if (!data || !data.ok) {
    throw new Error((data && data.error) || '获取设备列表失败');
  }
  return data;
});

ipcMain.handle('team:admin-approve', async (_, { deviceId, memberName, note } = {}) => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl || !cfg.adminToken) throw new Error('请先配置服务器地址与管理员密钥');
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/admin/devices/approve', {
    method: 'POST',
    headers: { 'X-Admin-Token': cfg.adminToken },
    body: { deviceId, memberName, note }
  });
  if (!data || !data.ok) throw new Error((data && data.error) || '批准失败');
  return data;
});

ipcMain.handle('team:admin-revoke', async (_, { deviceId, reason } = {}) => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl || !cfg.adminToken) throw new Error('请先配置服务器地址与管理员密钥');
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/admin/devices/revoke', {
    method: 'POST',
    headers: { 'X-Admin-Token': cfg.adminToken },
    body: { deviceId, reason }
  });
  if (!data || !data.ok) throw new Error((data && data.error) || '吊销失败');
  return data;
});

ipcMain.handle('team:admin-delete', async (_, { deviceId } = {}) => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl || !cfg.adminToken) throw new Error('请先配置服务器地址与管理员密钥');
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/admin/devices/delete', {
    method: 'POST',
    headers: { 'X-Admin-Token': cfg.adminToken },
    body: { deviceId }
  });
  if (!data || !data.ok) throw new Error((data && data.error) || '删除失败');
  return data;
});

ipcMain.handle('team:activate-code', async (_, { code, memberName, serverUrl } = {}) => {
  const cfg = getEffectiveTeamConfig();
  const targetUrl = normalizeServerUrl(serverUrl || cfg.serverUrl);
  if (!targetUrl) throw new Error('请先配置团队服务器地址');
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode) throw new Error('请输入管理员发放的激活码');
  const cleanName = String(memberName || cfg.memberName || '').trim().slice(0, 30);
  const deviceId = getHardwareDeviceId();
  const { data } = await teamApiFetch(targetUrl, '/api/auth/activate', {
    method: 'POST',
    body: {
      deviceId,
      code: cleanCode,
      memberName: cleanName,
      hostname: os.hostname()
    }
  });
  if (!data || !data.ok || !data.deviceToken) {
    throw new Error((data && data.error) || '激活失败，请核对激活码');
  }
  vaultStore.updateTeamAuth({
    serverUrl: targetUrl,
    memberName: data.memberName || cleanName,
    status: 'approved',
    deviceToken: data.deviceToken,
    lastVerifiedAt: Date.now()
  });
  return {
    ...buildTeamStatusPayload(),
    ok: true,
    remoteDataVersion: Number(data.dataVersion || 0),
    message: data.message || '激活成功！'
  };
});

ipcMain.handle('team:admin-codes-list', async () => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) throw new Error('请先配置团队服务器地址');
  if (!cfg.adminToken) throw new Error('请先填写管理员密钥 (Admin Token)');
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/admin/codes', {
    method: 'GET',
    headers: { 'X-Admin-Token': cfg.adminToken }
  });
  if (!data || !data.ok) throw new Error((data && data.error) || '获取激活码列表失败');
  return data;
});

ipcMain.handle('team:admin-codes-create', async (_, { count = 1, note = '' } = {}) => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) throw new Error('请先配置团队服务器地址');
  if (!cfg.adminToken) throw new Error('请先填写管理员密钥 (Admin Token)');
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/admin/codes/create', {
    method: 'POST',
    headers: { 'X-Admin-Token': cfg.adminToken },
    body: { count, note }
  });
  if (!data || !data.ok) throw new Error((data && data.error) || '生成激活码失败');
  return data;
});

ipcMain.handle('team:admin-codes-delete', async (_, { code } = {}) => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl || !cfg.adminToken) throw new Error('请先配置服务器地址与管理员密钥');
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/admin/codes/delete', {
    method: 'POST',
    headers: { 'X-Admin-Token': cfg.adminToken },
    body: { code }
  });
  if (!data || !data.ok) throw new Error((data && data.error) || '作废删除失败');
  return data;
});

// 成员提交共享变更（进入管理员/二级管理员审批队列）
ipcMain.handle('team:contribute', async (_, { note = '' } = {}) => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) throw new Error('尚未配置团队服务器地址');
  if (cfg.status !== 'approved' || !cfg.deviceToken) {
    throw new Error('当前设备尚未完成激活授权');
  }
  const opsBoard = vaultStore.getTeamSharePayload();
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/team-data/contribute', {
    method: 'POST',
    headers: {
      'X-Device-Id': getHardwareDeviceId(),
      'X-Device-Token': cfg.deviceToken
    },
    body: {
      note: String(note || '').trim().slice(0, 120),
      opsBoard
    }
  });
  if (!data || !data.ok) throw new Error((data && data.error) || '提交审批失败');
  return data;
});

// 只读同步记录（所有已授权成员和管理员均可查看，不可编辑/删除）
ipcMain.handle('team:sync-logs', async () => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) throw new Error('尚未配置团队服务器地址');
  const headers = {};
  if (cfg.adminToken) {
    headers['X-Admin-Token'] = cfg.adminToken;
  } else if (cfg.status === 'approved' && cfg.deviceToken) {
    headers['X-Device-Id'] = getHardwareDeviceId();
    headers['X-Device-Token'] = cfg.deviceToken;
  } else {
    throw new Error('请先激活授权或配置管理员密钥');
  }
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/sync-logs', { method: 'GET', headers });
  if (!data || !data.ok) throw new Error((data && data.error) || '获取同步记录失败');
  return data;
});

// 超级管理员 & 二级管理员：获取待审批变更队列 / 批准 / 驳回
function buildReviewerHeaders(cfg) {
  if (cfg.adminToken) return { 'X-Admin-Token': cfg.adminToken };
  if (cfg.status === 'approved' && cfg.deviceToken) {
    return { 'X-Device-Id': getHardwareDeviceId(), 'X-Device-Token': cfg.deviceToken };
  }
  throw new Error('权限不足：仅超级管理员或二级管理员可操作');
}

ipcMain.handle('team:review-pending', async () => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) throw new Error('请先配置团队服务器地址');
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/review/pending', {
    method: 'GET',
    headers: buildReviewerHeaders(cfg)
  });
  if (!data || !data.ok) throw new Error((data && data.error) || '获取待审批列表失败');
  return data;
});

ipcMain.handle('team:review-approve', async (_, { changeId } = {}) => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) throw new Error('请先配置团队服务器地址');
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/review/approve', {
    method: 'POST',
    headers: buildReviewerHeaders(cfg),
    body: { changeId }
  });
  if (!data || !data.ok) throw new Error((data && data.error) || '批准失败');
  return data;
});

ipcMain.handle('team:review-reject', async (_, { changeId, reason = '' } = {}) => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) throw new Error('请先配置团队服务器地址');
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/review/reject', {
    method: 'POST',
    headers: buildReviewerHeaders(cfg),
    body: { changeId, reason }
  });
  if (!data || !data.ok) throw new Error((data && data.error) || '驳回失败');
  return data;
});

// 超级管理员专属：设置或取消二级管理员
ipcMain.handle('team:admin-set-role', async (_, { deviceId, role } = {}) => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl || !cfg.adminToken) throw new Error('仅超级管理员可设置二级管理员');
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/admin/devices/role', {
    method: 'POST',
    headers: { 'X-Admin-Token': cfg.adminToken },
    body: { deviceId, role }
  });
  if (!data || !data.ok) throw new Error((data && data.error) || '设置角色失败');
  return data;
});

// ==================== 增量代码热更新 IPC（仅下载 ~300KB 补丁，不重下整包） ====================
ipcMain.handle('team:check-patch', async () => {
  const cfg = getEffectiveTeamConfig();
  const currentVersion = getCurrentAppVersion(__dirname);
  if (!cfg.serverUrl) {
    return { ok: true, currentVersion, hasUpdate: false, message: '未连接团队服务器' };
  }
  const headers = {};
  if (cfg.status === 'approved' && cfg.deviceToken) {
    headers['X-Device-Id'] = getHardwareDeviceId();
    headers['X-Device-Token'] = cfg.deviceToken;
  } else if (cfg.adminToken) {
    headers['X-Admin-Token'] = cfg.adminToken;
  } else {
    return { ok: false, currentVersion, hasUpdate: false, error: '设备尚未通过管理员授权' };
  }
  const { httpStatus, data } = await teamApiFetch(cfg.serverUrl, '/api/patch/manifest', {
    method: 'GET',
    headers
  });
  if (httpStatus === 403 || httpStatus === 401) {
    throw new Error((data && data.error) || '设备授权已失效');
  }
  if (!data || !data.ok) {
    throw new Error((data && data.error) || '检查更新失败');
  }
  const remoteVersion = String(data.appVersion || '1.0.0');
  const hasUpdate = Boolean(data.fileName && data.sha256 && compareSemver(remoteVersion, currentVersion) > 0);
  return {
    ok: true,
    currentVersion,
    remoteVersion,
    hasUpdate,
    changelog: data.changelog || '',
    size: Number(data.size || 0),
    sha256: data.sha256 || '',
    updatedAt: data.updatedAt || '',
    history: Array.isArray(data.history) ? data.history : []
  };
});

ipcMain.handle('team:apply-patch', async () => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) throw new Error('尚未配置团队服务器地址');
  if (cfg.status !== 'approved' || !cfg.deviceToken) {
    throw new Error('当前设备尚未通过管理员授权，无法下载更新');
  }
  const deviceId = getHardwareDeviceId();
  const { data: manifest } = await teamApiFetch(cfg.serverUrl, '/api/patch/manifest', {
    method: 'GET',
    headers: {
      'X-Device-Id': deviceId,
      'X-Device-Token': cfg.deviceToken
    }
  });
  if (!manifest || !manifest.ok || !manifest.fileName || !manifest.sha256) {
    throw new Error('云端暂无可用的热更新补丁包');
  }

  const base = normalizeServerUrl(cfg.serverUrl);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  let zipBuffer;
  try {
    const res = await fetch(`${base}/api/patch/download`, {
      method: 'GET',
      headers: {
        'X-Device-Id': deviceId,
        'X-Device-Token': cfg.deviceToken
      },
      signal: ctrl.signal
    });
    if (!res.ok) throw new Error(`下载补丁失败 (HTTP ${res.status})`);
    zipBuffer = Buffer.from(await res.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }

  const backupRootDir = path.join(app.getPath('userData'), 'patch-backups');
  const applied = applyPatchZipBuffer({
    zipBuffer,
    expectedSha256: manifest.sha256,
    appDir: __dirname,
    backupRootDir
  });
  return {
    ...applied,
    changelog: manifest.changelog || ''
  };
});

ipcMain.handle('team:relaunch-app', () => {
  isForceQuitting = true;
  markSessionCleanExit(true);
  if (vaultStore) vaultStore.flush();
  app.relaunch();
  app.exit(0);
  return true;
});

ipcMain.handle('team:admin-publish-patch', async (_, { version, changelog = '' } = {}) => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) throw new Error('请先配置团队服务器地址');
  if (!cfg.adminToken) throw new Error('请先填写管理员密钥 (Admin Token)');

  const built = buildAppPatchZip(__dirname, version);
  const base = normalizeServerUrl(cfg.serverUrl);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    const res = await fetch(`${base}/api/admin/patch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/zip',
        'X-Admin-Token': cfg.adminToken,
        'X-Patch-Version': built.version,
        'X-Patch-Changelog': encodeURIComponent(String(changelog || '').trim().slice(0, 300))
      },
      body: built.zipBuffer,
      signal: ctrl.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error((data && data.error) || `上传热更新包失败 (HTTP ${res.status})`);
    }
    // 同步更新管理员本机 package.json 的版本号，保持版本一致
    try {
      const pkgPath = path.join(__dirname, 'package.json');
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      pkg.version = built.version;
      fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
    } catch {}
    return {
      ok: true,
      appVersion: data.appVersion || built.version,
      size: built.size,
      fileCount: built.fileCount,
      sha256: built.sha256
    };
  } finally {
    clearTimeout(timer);
  }
});

ipcMain.handle('team:get-announcements', async () => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) return { ok: true, announcements: [] };
  const headers = {};
  if (cfg.adminToken) {
    headers['X-Admin-Token'] = cfg.adminToken;
  } else {
    if (cfg.status !== 'approved' || !cfg.deviceToken) {
      return { ok: true, announcements: [] };
    }
    headers['X-Device-Id'] = getHardwareDeviceId();
    headers['X-Device-Token'] = cfg.deviceToken;
  }
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/announcements', {
    method: 'GET',
    headers
  });
  if (!data || !data.ok) {
    throw new Error((data && data.error) || '获取团队公告失败');
  }
  return data;
});

ipcMain.handle('team:admin-publish-announcement', async (_, { title = '', content = '', level = 'info' } = {}) => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) throw new Error('请先配置团队服务器地址');
  if (!cfg.adminToken) throw new Error('请先填写管理员密钥 (Admin Token)');
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/admin/announcements', {
    method: 'POST',
    headers: { 'X-Admin-Token': cfg.adminToken },
    body: {
      title: String(title || '').trim(),
      content: String(content || '').trim(),
      level,
      author: cfg.memberName || '超级管理员'
    }
  });
  if (!data || !data.ok) {
    throw new Error((data && data.error) || '发布团队公告失败');
  }
  return data;
});

ipcMain.handle('team:admin-delete-announcement', async (_, { id } = {}) => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl || !cfg.adminToken) throw new Error('请先配置服务器地址与管理员密钥');
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/admin/announcements/delete', {
    method: 'POST',
    headers: { 'X-Admin-Token': cfg.adminToken },
    body: { id }
  });
  if (!data || !data.ok) {
    throw new Error((data && data.error) || '删除团队公告失败');
  }
  return data;
});

// 查询当前是否已设为 Windows 系统默认浏览器
ipcMain.handle('system:is-default-browser', () => {
  if (process.platform !== 'win32') return false;
  try {
    const out = execFileSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', '/v', 'ProgId'],
      { windowsHide: true, encoding: 'utf8' }
    );
    return /ORBITHTML/i.test(out);
  } catch {
    return false;
  }
});

// 抓取网站真实图标（解析 HTML <link rel="icon"> + /favicon.ico，兼容内网自签证书，返回 Base64 Data URL）
function fetchRawUrlBuffer(targetUrl, maxBytes = 128 * 1024, depth = 0) {
  return new Promise((resolve, reject) => {
    if (depth > 3) return reject(new Error('too many redirects'));
    let u;
    try {
      u = new URL(targetUrl);
    } catch {
      return reject(new Error('invalid url'));
    }
    const mod = u.protocol === 'https:' ? require('https') : require('http');
    const req = mod.request(
      targetUrl,
      {
        method: 'GET',
        timeout: 4000,
        rejectUnauthorized: false,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
          Accept: 'image/*,text/html;q=0.9,*/*;q=0.5'
        }
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          try {
            const nextUrl = new URL(res.headers.location, targetUrl).href;
            return fetchRawUrlBuffer(nextUrl, maxBytes, depth + 1).then(resolve, reject);
          } catch (err) {
            return reject(err);
          }
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode}`));
        }
        const chunks = [];
        let total = 0;
        res.on('data', (c) => {
          total += c.length;
          if (total <= maxBytes) chunks.push(c);
          else res.destroy();
        });
        res.on('end', () => {
          resolve({
            buffer: Buffer.concat(chunks),
            contentType: String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase()
          });
        });
        res.on('error', reject);
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('timeout'));
    });
    req.on('error', reject);
    req.end();
  });
}

function bufferToFaviconDataUrl(buf, contentType, urlStr) {
  if (!buf || buf.length < 16 || buf.length > 96 * 1024) return '';
  let mime = contentType;
  if (!mime || !mime.startsWith('image/')) {
    if (buf[0] === 0x89 && buf[1] === 0x50) mime = 'image/png';
    else if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) mime = 'image/x-icon';
    else if (buf[0] === 0xff && buf[1] === 0xd8) mime = 'image/jpeg';
    else if (buf.subarray(0, 64).toString('utf8').includes('<svg')) mime = 'image/svg+xml';
    else if (/\.ico(\?|$)/i.test(urlStr)) mime = 'image/x-icon';
    else if (/\.png(\?|$)/i.test(urlStr)) mime = 'image/png';
    else return '';
  }
  return `data:${mime};base64,${buf.toString('base64')}`;
}

ipcMain.handle('bookmarks:fetch-favicon', async (_, { pageUrl = '', iconUrl = '' } = {}) => {
  const candidates = [];
  if (iconUrl && /^https?:\/\//i.test(iconUrl)) candidates.push(iconUrl);
  let origin = '';
  try {
    origin = new URL(pageUrl).origin;
  } catch {}

  // 1. 先尝试直接传入的 iconUrl（来自 webview page-favicon-updated）
  for (const cand of candidates) {
    try {
      const { buffer, contentType } = await fetchRawUrlBuffer(cand, 96 * 1024);
      const dataUrl = bufferToFaviconDataUrl(buffer, contentType, cand);
      if (dataUrl) return { ok: true, dataUrl };
    } catch {}
  }

  // 2. 解析页面 HTML 中的 <link rel="icon" ...> / <link rel="shortcut icon" ...>
  if (pageUrl && /^https?:\/\//i.test(pageUrl)) {
    try {
      const { buffer, contentType } = await fetchRawUrlBuffer(pageUrl, 128 * 1024);
      if (!contentType || contentType.includes('html') || contentType.includes('text')) {
        const html = buffer.toString('utf8');
        const linkRe = /<link\b[^>]*rel=["'][^"']*icon[^"']*["'][^>]*>/gi;
        let m;
        while ((m = linkRe.exec(html)) !== null) {
          const hrefMatch = m[0].match(/href=["']([^"']+)["']/i);
          if (hrefMatch && hrefMatch[1]) {
            try {
              const abs = new URL(hrefMatch[1].trim(), pageUrl).href;
              if (abs.startsWith('data:image/')) return { ok: true, dataUrl: abs };
              const imgRes = await fetchRawUrlBuffer(abs, 96 * 1024);
              const dataUrl = bufferToFaviconDataUrl(imgRes.buffer, imgRes.contentType, abs);
              if (dataUrl) return { ok: true, dataUrl };
            } catch {}
          }
        }
      }
    } catch {}
  }

  // 3. 兜底尝试站点根路径 /favicon.ico
  if (origin) {
    try {
      const icoUrl = `${origin}/favicon.ico`;
      const { buffer, contentType } = await fetchRawUrlBuffer(icoUrl, 96 * 1024);
      const dataUrl = bufferToFaviconDataUrl(buffer, contentType, icoUrl);
      if (dataUrl) return { ok: true, dataUrl };
    } catch {}
  }
  return { ok: false, dataUrl: '' };
});

// 注册并打开 Windows「设置 -> 默认应用」以设为默认浏览器
ipcMain.handle('system:register-default-browser', async () => {
  const res = await registerWindowsDefaultBrowserAsync(true);
  if (res.ok && process.platform === 'win32') {
    try {
      await shell.openExternal('ms-settings:defaultapps');
    } catch {}
  }
  return res;
});
