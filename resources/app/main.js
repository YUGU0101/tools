const { validateFillTarget, webOrigin, isTrustedUi } = require('./src/security-boundaries');
const { app, BrowserWindow, ipcMain, dialog, Menu, clipboard, session, shell, nativeImage, webContents, webFrameMain, powerMonitor, desktopCapturer, screen, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const tls = require('tls');
const { pathToFileURL } = require('url');
let _qrcodeMod = null;
let _jsqrMod = null;
function getQRCode() {
  if (!_qrcodeMod) _qrcodeMod = require('qrcode');
  return _qrcodeMod;
}
function getJsQR() {
  if (!_jsqrMod) _jsqrMod = require('jsqr');
  return _jsqrMod;
}
const { VaultStore, inspectRecoveryBackup, restoreRecoveryBackup, generateTotp, parseOtpMigrationUri } = require('./src/vault-store');
const {
  getHardwareDeviceId,
  evaluateOfflineGrace,
  normalizeTeamServerUrl,
  loadBundledTeamConfig
} = require('./src/device-auth');
const {
  compareSemver,
  getCurrentAppVersion,
  buildAppPatchZip,
  applyPatchZipBuffer,
  readPatchResponse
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
      sandbox: true,
      nodeIntegration: false,
      webviewTag: true,
      spellcheck: false,
      backgroundThrottling: true
    }
  });

  // 宿主窗口只加载 ORBIT 自带界面，网页在独立 guest 中运行。
  const localUi = pathToFileURL(path.join(__dirname, 'renderer', 'index.html')).href;
  win.webContents.on('will-navigate', (event, url) => {
    if (String(url).split(/[?#]/)[0] !== localUi) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-attach-webview', (event, prefs, params) => {
    // 放行 Chromium 内置 PDF Viewer 等扩展内部 guest，避免强行覆写 preload 导致容器内嵌 PDF 白屏
    const attachSrc = String((params && params.src) || '');
    if (/^chrome-extension:\/\//i.test(attachSrc)) {
      prefs.plugins = true;
      return;
    }
    // 提前初始化容器分区 session，确保新多开容器内嵌 PDF Viewer 与下载/拦截挂钩就绪
    if (params && typeof params.partition === 'string' && params.partition) {
      try {
        const partSess = session.fromPartition(params.partition);
        attachDownloadHandler(partSess);
        attachAdBlocker(partSess);
      } catch {}
    }
    // 永远不信任渲染器指定的 preload 或 Node 权限。
    prefs.preload = path.join(__dirname, 'webview-preload.js');
    prefs.nodeIntegration = false;
    prefs.nodeIntegrationInSubFrames = false;
    prefs.nodeIntegrationInWorker = false;
    prefs.contextIsolation = true;
    prefs.sandbox = true;
    prefs.webSecurity = true;
    prefs.allowRunningInsecureContent = false;
    prefs.plugins = true;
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
  if (!fingerprint) { callback(false); return; }
  const certKey = JSON.stringify([host, fingerprint, error]);

  const hostWin = resolveDownloadTargetWindow(wc);
  const notifyWarning = () => {
    if (hostWin && !hostWin.isDestroyed()) {
      hostWin.webContents.send('security:cert-warning', { host, error, url: targetUrl });
    }
  };

  if (
    (vaultStore && vaultStore.isCertHostTrusted(host, fingerprint)) ||
    sessionTrustedCertHosts.get(host)?.fingerprint === fingerprint &&
    sessionTrustedCertHosts.get(host)?.error === error
  ) {
    notifyWarning();
    callback(true);
    return;
  }

  // 合并同一域名的并发子资源证书请求，避免弹出多个确认框
  if (pendingCertPrompts.has(certKey)) {
    pendingCertPrompts.get(certKey).then((allowed) => {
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
    pendingCertPrompts.delete(certKey);
  });

  pendingCertPrompts.set(certKey, promptPromise);
  promptPromise.then((allowed) => {
    if (allowed) notifyWarning();
    callback(allowed);
  });
});

app.whenReady().then(() => {
  initSessionExitStateOnBoot();
  const attemptedRecovery = new Set();
  while (!vaultStore) {
    try { vaultStore = new VaultStore(); }
    catch (err) {
      const file = err.recoveryFile;
      if (file && !attemptedRecovery.has(file)) {
        attemptedRecovery.add(file);
        try {
          const backup = inspectRecoveryBackup(file);
          const response = dialog.showMessageBoxSync({
            type: 'warning', title: 'ORBIT 数据恢复', message: err.message,
            detail: `已验证最近一次本地备份可解密。\n备份时间：${new Date(backup.modifiedAt).toLocaleString()}\n恢复可能缺少备份之后的修改，原始文件会额外保留。`,
            buttons: ['退出并保留原文件', '恢复已验证备份'], defaultId: 0, cancelId: 0, noLink: true
          });
          if (response === 1) { restoreRecoveryBackup(file); continue; }
        } catch (recoveryErr) { console.error('ORBIT recovery not available:', recoveryErr.message); }
      }
      dialog.showErrorBox('ORBIT 数据保护', `${err.message}\n\n数据目录：${app.getPath('userData')}\n为避免覆盖数据，ORBIT 已停止启动。`);
      app.exit(1);
      return;
    }
  }
  attachDownloadHandler(session.defaultSession);
  attachAdBlocker(session.defaultSession);
  const mainSess = session.fromPartition('persist:vault-browser');
  attachDownloadHandler(mainSess);
  attachAdBlocker(mainSess);

  // 记录上次运行遗留的独立多开容器临时分区目录，启动 2.5 秒后后台静默清理（零冷启动耗时、零磁盘残留）
  let staleTempPartitions = [];
  const partitionsDir = path.join(app.getPath('userData'), 'Partitions');
  try {
    if (fs.existsSync(partitionsDir)) {
      staleTempPartitions = fs.readdirSync(partitionsDir).filter((name) => /^orbit-temp-/i.test(name));
    }
  } catch {}

  createWindow();

  if (staleTempPartitions.length > 0) {
    setTimeout(() => {
      for (const name of staleTempPartitions) {
        try {
          fs.rmSync(path.join(partitionsDir, name), { recursive: true, force: true });
        } catch {}
      }
    }, 2500);
  }

  // 延迟 400ms 注册全局截图快捷键（支持浏览器之外截屏 + 实时冲突检测）
  setTimeout(() => {
    try { registerGlobalScreenshotShortcuts(); } catch {}
  }, 400);

  // 延迟 1.2 秒后台静默预热固定容器会话，不阻塞首屏窗口弹出（同时保障容器内嵌 PDF 正常初始化）
  setTimeout(() => {
    for (const partName of [
      'persist:orbit-container-prod',
      'persist:orbit-container-test',
      'persist:orbit-container-bank'
    ]) {
      try {
        const s = session.fromPartition(partName);
        attachDownloadHandler(s);
        attachAdBlocker(s);
      } catch {}
    }
  }, 1200);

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

function matchesCustomShortcut(input, comboStr) {
  const raw = String(comboStr || '').trim();
  if (!raw) return false;
  const parts = raw.split('+').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (parts.length === 0) return false;
  const needCtrl = parts.includes('ctrl') || parts.includes('control') || parts.includes('cmd') || parts.includes('command');
  const needShift = parts.includes('shift');
  const needAlt = parts.includes('alt') || parts.includes('option');
  const keyPart = parts.find((p) => !['ctrl', 'control', 'cmd', 'command', 'shift', 'alt', 'option'].includes(p)) || '';
  if (!keyPart) return false;
  const ctrl = Boolean(input.control || input.meta);
  const shift = Boolean(input.shift);
  const alt = Boolean(input.alt);
  const key = String(input.key || '').toLowerCase();
  return ctrl === needCtrl && shift === needShift && alt === needAlt && key === keyPart;
}

      // 解决焦点在网页内部时浏览器快捷键被吃掉的问题
      contents.on('before-input-event', (event, input) => {
        const hostWin = getHostWin();
        if (input.type !== 'keyDown' || !hostWin) return;
        const ctrl = input.control || input.meta;
        const shift = input.shift;
        const alt = input.alt;
        const key = (input.key || '').toLowerCase();

        const curSettings = vaultStore && vaultStore.getSettings ? vaultStore.getSettings() : {};
        const ssShortcut = curSettings.screenshotShortcut !== undefined ? curSettings.screenshotShortcut : 'Ctrl+Shift+X';
        const ssLongShortcut = curSettings.screenshotLongShortcut !== undefined ? curSettings.screenshotLongShortcut : 'Ctrl+Shift+Q';
        let action = null;
        if (ssShortcut && matchesCustomShortcut(input, ssShortcut)) action = 'screenshot';
        else if (ssLongShortcut && matchesCustomShortcut(input, ssLongShortcut)) action = 'screenshot-fullpage';
        else if (alt && !ctrl && !shift && key === 'arrowleft') action = 'go-back';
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
        const rawUrl = String(url || '').trim();
        // 放行 window.open('', '_blank') / about:blank 脚本动态弹窗（如网页打印预览、报表导出弹窗），继承当前容器会话
        if (!rawUrl || /^about:blank$/i.test(rawUrl)) {
          return {
            action: 'allow',
            overrideBrowserWindowOptions: {
              width: 1024,
              height: 760,
              autoHideMenuBar: true,
              webPreferences: {
                session: contents.session,
                contextIsolation: true,
                sandbox: true,
                nodeIntegration: false,
                plugins: true
              }
            }
          };
        }
        const hostWin = getHostWin();
        if (rawUrl && hostWin) {
          hostWin.webContents.send('browser:open-new-tab', {
            url: rawUrl,
            background: disposition === 'background-tab',
            sourceWcId: contents.id
          });
        }
        return { action: 'deny' };
      });

      // 主进程级全帧（含主页面与所有同源/子标签 iframe）注入打印桥接，无视页面 CSP 与子帧隔离限制
      const injectPrintBridgeToFrame = (frame) => {
        if (!frame || frame.isDestroyed?.()) return;
        const furl = String(frame.url || '');
        if (furl && !/^(https?:|about:blank)/i.test(furl)) return;
        try {
          frame.executeJavaScript(WEBVIEW_PRINT_BRIDGE_MAIN_WORLD, false).catch(() => {});
        } catch {}
      };
      contents.on('dom-ready', () => {
        try {
          if (contents.mainFrame) {
            for (const f of contents.mainFrame.framesInSubtree) injectPrintBridgeToFrame(f);
          }
        } catch {}
      });
      contents.on('did-frame-finish-load', (_, _isMainFrame, frameProcessId, frameRoutingId) => {
        try {
          const frame = webFrameMain.fromId(frameProcessId, frameRoutingId);
          injectPrintBridgeToFrame(frame);
        } catch {}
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
              click: () => hostWin.webContents.send('browser:open-new-tab', { url: params.linkURL, background: false, sourceWcId: contents.id })
            },
            {
              label: '在后台新标签页中打开链接',
              click: () => hostWin.webContents.send('browser:open-new-tab', { url: params.linkURL, background: true, sourceWcId: contents.id })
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
        const matched = vaultStore ? vaultStore.matchAccountsByUrlMasked(pageUrl).filter((acc) => webOrigin(pageUrl) && webOrigin(pageUrl) === webOrigin(acc.url || acc.domain, true)) : [];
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
                  if (contents.isDestroyed()) return;
                  const origin = webOrigin(contents.getURL());
                  if (full && origin && origin === webOrigin(full.url || full.domain, true) && !contents.isDestroyed() && contents.hostWebContents?.id === hostWin.webContents.id) {
                    vaultStore.touchAccountUsage(full.id);
                    contents.send('vault:fill', {
                      username: full.username,
                      password: full.password,
                      expectedOrigin: origin,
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
  try { globalShortcut.unregisterAll(); } catch {}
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
handleTrusted('window:minimize', (e) => getSenderWindow(e)?.minimize());
handleTrusted('window:maximize-toggle', (e) => {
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
handleTrusted('window:close', (e) => getSenderWindow(e)?.close());
handleTrusted('window:confirm-close-now', (e) => {
  const w = getSenderWindow(e);
  markSessionCleanExit(true);
  if (vaultStore) vaultStore.flush();
  if (w && !w.isDestroyed()) {
    w.__confirmedClose = true;
    w.close();
  }
  return true;
});
handleTrusted('session:get-unclean-exit', () => {
  const flag = wasUncleanExitOnBoot;
  wasUncleanExitOnBoot = false;
  return { wasUncleanExit: flag };
});
handleTrusted('window:is-maximized', (e) => getSenderWindow(e)?.isMaximized() || false);
handleTrusted('window:new-incognito', () => {
  createWindow({ incognito: true });
  return true;
});

handleTrusted('tabs:show-context-menu', (e, tabInfo) => {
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
handleTrusted('app:get-webview-preload', () => {
  return pathToFileURL(path.join(__dirname, 'webview-preload.js')).href;
});

// ==================== 密码库 IPC（主进程强制校验安全锁） ====================
handleTrusted('vault:info', () => vaultStore.getInfo());
handleTrusted('vault:unlock-status', () => ({
  hasPassword: vaultStore.hasVaultPassword(),
  unlocked: isVaultUnlockedMain(),
  unlockedUntil: vaultUnlockedUntil === Infinity ? -1 : vaultUnlockedUntil
}));
handleTrusted('vault:lock', () => {
  lockVaultMain();
  return true;
});
handleTrusted('vault:list', (_, query) => {
  return isVaultUnlockedMain() ? vaultStore.listAccounts(query) : vaultStore.listAccountsMasked(query);
});
handleTrusted('vault:match-url', (_, url) => {
  return isVaultUnlockedMain() ? vaultStore.matchAccountsByUrl(url) : vaultStore.matchAccountsByUrlMasked(url);
});
handleTrusted('vault:check-captured', (_, { url, username, password }) => {
  if (!password || /^[*•●·\u2022\u25CF\u00B7]{4,}$/.test(String(password).trim())) return { action: 'ignore' };
  const cleanUser = String(username || '').trim();
  let matches = vaultStore.findAllMatchingCredentials(url, cleanUser);
  // 若改密弹窗没有用户名输入框导致 username 为空，但当前精准站点已有账号，则自动关联提醒更新
  if (matches.length === 0 && !cleanUser) {
    const siteMatches = vaultStore
      .matchAccountsByUrl(url)
      .filter((a) => a.matchType === 'exact' && a.password);
    if (siteMatches.length > 0) {
      matches = siteMatches;
    }
  }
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
    existing: { id: first.id, title: first.title, url: first.url, username: first.username, category: first.category, notes: first.notes, matchScope: first.matchScope || '' }
  };
});
handleTrusted('vault:save', (_, payload) => {
  // 编辑已有条目（含 id）在安全锁锁定时需要解锁；新登录捕获保存允许直接入库
  if (payload && payload.id && !isVaultUnlockedMain() && !payload._fromCapture) {
    return { needUnlock: true };
  }
  const { _fromCapture, ...cleanPayload } = payload || {};
  return vaultStore.saveAccount(cleanPayload);
});
handleTrusted('vault:touch', (_, id) => vaultStore.touchAccountUsage(id));
handleTrusted('vault:delete', (_, id) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  return { deleted: vaultStore.deleteAccount(id) };
});

// 仅允许本地宿主窗口向自己所属的网页填充，并绑定协议、主机、端口。
function handleTrusted(channel, listener) {
  ipcMain.handle(channel, (event, ...args) => {
    const localUi = pathToFileURL(path.join(__dirname, 'renderer', 'index.html')).href;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || !allWindows.has(win) || !isTrustedUi({ sender: event.sender, frame: event.senderFrame, localUi })) {
      throw new Error('拒绝不受信任的 IPC 请求');
    }
    return listener(event, ...args);
  });
}
function getFillTarget(event, wcId, acc) {
  const wc = webContents.fromId(wcId);
  const sender = event.sender;
  const localUi = pathToFileURL(path.join(__dirname, 'renderer', 'index.html')).href;
  return validateFillTarget({ wc, sender, frame: event.senderFrame, localUi, accountUrl: acc.url || acc.domain });
}
// 由主进程直接执行敏感操作（填充、复制密码），未解锁时返回 needUnlock
handleTrusted('vault:fill-account', (event, { wcId, accountId, autoSubmit = false, fillAllPasswords = false }) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const acc = vaultStore.getAccountById(accountId);
  if (!acc) return { ok: false, message: '账号不存在' };
  const target = getFillTarget(event, wcId, acc);
  if (!target.ok) return target;
  const { wc, origin } = target;
  vaultStore.touchAccountUsage(acc.id);
  wc.send('vault:fill', {
    username: acc.username,
    password: acc.password,
    expectedOrigin: origin,
    autoSubmit: Boolean(autoSubmit),
    fillAllPasswords: Boolean(fillAllPasswords)
  });
  return { ok: true };
});

handleTrusted('vault:copy-password', (_, { accountId, clearAfterSec = 30 }) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const acc = vaultStore.getAccountById(accountId);
  if (!acc) return { ok: false };
  writeSecretToClipboard(acc.password, clearAfterSec);
  return { ok: true };
});

handleTrusted('vault:reveal-password', (_, accountId) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const acc = vaultStore.getAccountById(accountId);
  if (!acc) return { ok: false, password: '' };
  return { ok: true, password: acc.password || '' };
});

handleTrusted('vault:reorder', (_, { sourceId, targetId }) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const ok = vaultStore.reorderAccount(sourceId, targetId);
  return { ok };
});

handleTrusted('vault:delete-batch', (_, ids) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const removed = vaultStore.deleteAccountsBatch(ids);
  return { ok: true, removed };
});

handleTrusted('vault:get-site-aliases', () => vaultStore.getSiteAliases());
handleTrusted('vault:set-site-alias', (_, { siteKey, alias }) => {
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
    const targetUrl = cfg && cfg.serverUrl ? `${normalizeTeamServerUrl(cfg.serverUrl)}/api/health` : '';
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

handleTrusted('vault:get-totp', (_, accountId) => {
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

handleTrusted('vault:copy-totp', (_, accountId) => {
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

handleTrusted('vault:fill-totp', (event, { wcId, accountId }) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const acc = vaultStore.getAccountById(accountId);
  if (!acc || !acc.totpSecret) return { ok: false, message: '未配置 2FA 密钥' };
  const target = getFillTarget(event, wcId, acc);
  if (!target.ok) return target;
  const { wc, origin } = target;
  const res = generateTotp(
    acc.totpSecret,
    getCalibratedNowMs(),
    acc.totpPeriod || 30,
    acc.totpDigits || 6,
    acc.totpAlgorithm || 'SHA1'
  );
  wc.send('vault:fill-totp', { code: res.code, expectedOrigin: origin });
  return { ok: true, ...res };
});

handleTrusted('vault:health', () => {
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
  const jsqrFn = getJsQR();
  const result = jsqrFn(rgba, width, height, { inversionAttempts: 'attemptBoth' });
  if (result && result.data) {
    return result.data;
  }

  // 兜底增强：针对小分辨率高密度二维码（如手机截屏），自动 2 倍放大 + 二值化多阈值重试
  const scale = maxDim < 700 ? 2 : 1;
  const ow = width * scale;
  const oh = height * scale;
  for (const th of [128, 155, 105]) {
    const bin = new Uint8ClampedArray(ow * oh * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const si = (y * width + x) * 4;
        const gray = (rgba[si] * 77 + rgba[si + 1] * 150 + rgba[si + 2] * 29) >> 8;
        const v = gray < th ? 0 : 255;
        if (scale === 1) {
          bin[si] = bin[si + 1] = bin[si + 2] = v;
          bin[si + 3] = 255;
        } else {
          for (let dy = 0; dy < scale; dy++) {
            for (let dx = 0; dx < scale; dx++) {
              const di = ((y * scale + dy) * ow + (x * scale + dx)) * 4;
              bin[di] = bin[di + 1] = bin[di + 2] = v;
              bin[di + 3] = 255;
            }
          }
        }
      }
    }
    const retry = jsqrFn(bin, ow, oh, { inversionAttempts: 'dontInvert' });
    if (retry && retry.data) return retry.data;
  }

  throw new Error('未能在图片中识别出二维码，请确保二维码清晰完整（避免反光或裁剪掉白边）');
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

handleTrusted('totp:parse-uri', (_, rawUri) => {
  const entries = parseOtpMigrationUri(rawUri);
  return { ok: true, entries: attachPreviewCodes(entries) };
});

handleTrusted('totp:scan-image-file', async (e) => {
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

handleTrusted('totp:scan-clipboard-image', () => {
  const img = clipboard.readImage();
  if (!img || img.isEmpty()) {
    throw new Error('剪贴板中没有图片，请先截图或复制二维码图片后再试');
  }
  const qrText = decodeQrFromNativeImage(img);
  const entries = parseOtpMigrationUri(qrText);
  return { ok: true, qrText, entries: attachPreviewCodes(entries) };
});

handleTrusted('totp:import-entries', (_, entries) => {
  if (!isVaultUnlockedMain()) return { needUnlock: true };
  const res = vaultStore.importTotpEntries(entries);
  return { ok: true, ...res };
});

// ==================== 站点偏好记忆（缩放/护眼暗黑） & 广告拦截配置 ====================
handleTrusted('site-prefs:get', () => vaultStore.getSitePrefs());
handleTrusted('site-prefs:set', (_, { host, partial }) => vaultStore.setSitePref(host, partial));
handleTrusted('adblock:get-config', () => vaultStore.getAdBlockConfig());
handleTrusted('adblock:toggle-whitelist', (_, host) => vaultStore.toggleAdBlockWhitelist(host));
handleTrusted('adblock:get-count', (_, wcId) => adBlockCountByWc.get(wcId) || 0);

// ==================== 多工作区、侧边 Web Panel & 网页元素橡皮擦 IPC ====================
handleTrusted('workspaces:list', () => vaultStore.listWorkspaces());
handleTrusted('workspaces:add', (_, payload) => vaultStore.addWorkspace(payload));
handleTrusted('workspaces:delete', (_, id) => vaultStore.deleteWorkspace(id));

handleTrusted('webpanels:list', () => vaultStore.listWebPanels());
handleTrusted('webpanels:save', (_, payload) => vaultStore.saveWebPanel(payload));
handleTrusted('webpanels:delete', (_, id) => vaultStore.deleteWebPanel(id));

handleTrusted('zapper:get', () => vaultStore.getZappedSelectors());
handleTrusted('zapper:add', (_, { host, selector }) => vaultStore.addZappedSelector(host, selector));
handleTrusted('zapper:clear', (_, host) => vaultStore.clearZappedSelectors(host));

// ==================== 运维工作台 (Ops Dashboard) IPC ====================
handleTrusted('ops:get-board', () => vaultStore.getOpsBoard());
handleTrusted('ops:add-group', (_, name) => vaultStore.addOpsGroup(name));
handleTrusted('ops:rename-group', (_, { oldName, newName }) => vaultStore.renameOpsGroup(oldName, newName));
handleTrusted('ops:delete-group', (_, name) => vaultStore.deleteOpsGroup(name));
handleTrusted('ops:save-item', (_, payload) => vaultStore.saveOpsItem(payload));
handleTrusted('ops:delete-item', (_, id) => vaultStore.deleteOpsItem(id));
handleTrusted('ops:bulk-import', (_, { rawText, group }) => vaultStore.bulkImportOpsText(rawText, group));
handleTrusted('ops:add-todo', (_, text) => vaultStore.addOpsTodo(text));
handleTrusted('ops:toggle-todo', (_, id) => vaultStore.toggleOpsTodo(id));
handleTrusted('ops:delete-todo', (_, id) => vaultStore.deleteOpsTodo(id));
handleTrusted('ops:clear-done-todos', () => vaultStore.clearDoneOpsTodos());
handleTrusted('ops:save-snippet', (_, payload) => vaultStore.saveOpsSnippet(payload));
handleTrusted('ops:delete-snippet', (_, id) => vaultStore.deleteOpsSnippet(id));
handleTrusted('ops:add-snippet-cat', (_, name) => vaultStore.addOpsSnippetCategory(name));
handleTrusted('ops:rename-snippet-cat', (_, { oldName, newName }) => vaultStore.renameOpsSnippetCategory(oldName, newName));
handleTrusted('ops:delete-snippet-cat', (_, name) => vaultStore.deleteOpsSnippetCategory(name));
handleTrusted('ops:add-release', (_, payload) => vaultStore.addOpsRelease(payload));
handleTrusted('ops:delete-release', (_, id) => vaultStore.deleteOpsRelease(id));
handleTrusted('ops:save-contact', (_, payload) => vaultStore.saveOpsContact(payload));
handleTrusted('ops:delete-contact', (_, id) => vaultStore.deleteOpsContact(id));
handleTrusted('ops:bulk-contacts', (_, { rawText, group }) => vaultStore.bulkImportOpsContacts(rawText, group));
handleTrusted('ops:save-kb', (_, payload) => vaultStore.saveOpsKb(payload));
handleTrusted('ops:delete-kb', (_, id) => vaultStore.deleteOpsKb(id));
handleTrusted('ops:add-server-sys', (_, name) => vaultStore.addOpsServerSystem(name));
handleTrusted('ops:delete-server-sys', (_, name) => vaultStore.deleteOpsServerSystem(name));
handleTrusted('ops:save-server', (_, payload) => vaultStore.saveOpsServer(payload));
handleTrusted('ops:delete-server', (_, id) => vaultStore.deleteOpsServer(id));
handleTrusted('ops:save-easel', (_, payload) => vaultStore.saveOpsEasel(payload));
handleTrusted('ops:delete-easel', (_, id) => vaultStore.deleteOpsEasel(id));
handleTrusted('vault:open-data-dir', () => {
  if (vaultStore && vaultStore.filePath) {
    shell.showItemInFolder(vaultStore.filePath);
    return true;
  }
  return false;
});
handleTrusted('app:get-runtime-info', () => ({
  appVersion: app.getVersion(),
  electron: process.versions.electron || '',
  chrome: process.versions.chrome || '',
  node: process.versions.node || ''
}));
handleTrusted('ops:export-board', async (event) => {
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
handleTrusted('ops:import-board', async (event) => {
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

handleTrusted('ops:lookup-ip', async (_, rawQuery = '') => {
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
handleTrusted('bookmarks:list', () => vaultStore.listBookmarks());
handleTrusted('bookmarks:add', (_, bm) => vaultStore.addBookmark(bm));
handleTrusted('bookmarks:remove', (_, idOrUrl) => vaultStore.removeBookmark(idOrUrl));
handleTrusted('bookmarks:reorder', (_, { sourceId, targetId, targetFolder }) =>
  vaultStore.reorderBookmark(sourceId, targetId, targetFolder)
);
handleTrusted('bookmarks:list-folders', () => vaultStore.listBookmarkFolders());
handleTrusted('bookmarks:create-folder', (_, name) => vaultStore.createBookmarkFolder(name));
handleTrusted('bookmarks:rename-folder', (_, { oldName, newName }) => vaultStore.renameBookmarkFolder(oldName, newName));
handleTrusted('bookmarks:delete-folder', (_, name) => vaultStore.deleteBookmarkFolder(name));
handleTrusted('settings:get', () => vaultStore.getSettings());
handleTrusted('settings:update', (_, partial) => {
  const updated = vaultStore.updateSettings(partial);
  if (partial && typeof partial.vaultLockTimeoutMin === 'number' && isVaultUnlockedMain() && vaultStore.hasVaultPassword()) {
    grantVaultUnlockMain(partial.vaultLockTimeoutMin);
  }
  return updated;
});

// ==================== 浏览历史、便签与会话恢复 IPC ====================
handleTrusted('history:list', (_, query) => vaultStore.listHistory(query));
handleTrusted('history:add', (_, entry) => vaultStore.addHistory(entry));
handleTrusted('history:delete', (_, id) => vaultStore.deleteHistory(id));
handleTrusted('history:clear', () => vaultStore.clearHistory());
handleTrusted('notes:get', () => vaultStore.getNotes());
handleTrusted('notes:save', (_, text) => vaultStore.saveNotes(text));
handleTrusted('session:get-tabs', () => vaultStore.getLastSessionTabs());
handleTrusted('session:save-tabs', (_, tabs) => vaultStore.saveLastSessionTabs(tabs));

// ==================== 隐私与缓存清理 IPC ====================
handleTrusted('privacy:get-cache-size', async () => {
  try {
    const s1 = await session.fromPartition('persist:vault-browser').getCacheSize();
    const s2 = await session.defaultSession.getCacheSize();
    return (s1 || 0) + (s2 || 0);
  } catch {
    return 0;
  }
});

handleTrusted('privacy:clear-data', async (_, { clearHistory, clearCache, clearCookies }) => {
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

handleTrusted('qr:generate', async (_, text) => {
  return getQRCode().toDataURL(String(text || ''), {
    width: 240,
    margin: 2,
    color: { dark: '#111827', light: '#ffffff' }
  });
});

// ==================== 导入 / 导出 IPC（支持明文 JSON、加密 .vbak、浏览器 CSV） ====================
handleTrusted('vault:export-json', async (e) => {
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

handleTrusted('vault:export-encrypted', async (e, passphrase) => {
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

handleTrusted('vault:import-file', async (e, { passphrase } = {}) => {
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

handleTrusted('vault:import-encrypted-path', async (_, { filePath, passphrase }) => {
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

handleTrusted('clipboard:write', (_, text) => {
  clipboard.writeText(String(text || ''));
  return true;
});

handleTrusted('clipboard:write-secret', (_, { text, clearAfterSec = 30 }) => {
  writeSecretToClipboard(text, clearAfterSec);
  return true;
});

// ==================== 密码库查看密码安全锁 IPC ====================
handleTrusted('vault:has-password', () => vaultStore.hasVaultPassword());
handleTrusted('vault:set-password', (_, { password, timeoutMin }) => {
  if (vaultStore.hasVaultPassword() && !isVaultUnlockedMain()) {
    throw new Error('请先验证当前查看密码后再修改');
  }
  vaultStore.setVaultPassword(password, timeoutMin);
  grantVaultUnlockMain(timeoutMin);
  return true;
});
handleTrusted('vault:verify-password', (_, password) => {
  const res = vaultStore.verifyVaultPasswordDetailed(password);
  if (res.ok) {
    grantVaultUnlockMain();
  }
  return res;
});

// ==================== 网站 HTTPS 数字证书实时解析 IPC ====================
handleTrusted('security:inspect-cert', async (_, targetUrl) => {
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

handleTrusted('security:list-trusted-certs', () => {
  return vaultStore ? vaultStore.listTrustedCertHosts() : [];
});

handleTrusted('security:revoke-cert-trust', (_, host) => {
  const clean = String(host || '').toLowerCase();
  sessionTrustedCertHosts.delete(clean);
  return vaultStore ? vaultStore.removeTrustedCertHost(clean) : false;
});

// ==================== 网页截图（可视区域 + CDP 整页长截图） & 页面打印 ====================
const INTERNAL_SHORTCUT_MAP = {
  'ctrl+t': '新建标签页',
  'ctrl+w': '关闭当前标签页',
  'ctrl+l': '聚焦地址栏',
  'ctrl+r': '刷新当前页',
  'ctrl+f': '页内查找',
  'ctrl+k': '快捷指令中心',
  'ctrl+h': '浏览历史',
  'ctrl+b': '展开/收起书签栏',
  'ctrl+p': '打印当前页',
  'ctrl+\\': '左右分屏浏览',
  'ctrl+shift+c': '复制 Markdown 链接',
  'ctrl+shift+z': '极简沉浸模式',
  'ctrl+shift+e': '网页元素橡皮擦',
  'ctrl+shift+a': '侧边 AI 快捷抽屉',
  'ctrl+shift+t': '恢复刚关闭的标签页',
  'ctrl+shift+n': '新建隐私窗口',
  'ctrl+shift+p': '打开/收起密码库',
  'ctrl+alt+r': '沉浸式阅读模式'
};

function normalizeShortcutKey(comboStr) {
  const raw = String(comboStr || '').trim();
  if (!raw) return '';
  const parts = raw.split('+').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const mods = [];
  if (parts.some((p) => ['ctrl', 'control', 'cmd', 'command', 'commandorcontrol'].includes(p))) mods.push('ctrl');
  if (parts.includes('alt') || parts.includes('option')) mods.push('alt');
  if (parts.includes('shift')) mods.push('shift');
  const key = parts.find((p) => !['ctrl', 'control', 'cmd', 'command', 'commandorcontrol', 'alt', 'option', 'shift'].includes(p)) || '';
  if (!key) return '';
  return [...mods, key].join('+');
}

function toElectronAccelerator(comboStr) {
  const norm = normalizeShortcutKey(comboStr);
  if (!norm) return '';
  const parts = norm.split('+');
  const key = parts.pop();
  const accelMods = parts.map((m) => (m === 'ctrl' ? 'CommandOrControl' : m === 'alt' ? 'Alt' : 'Shift'));
  const keyMap = {
    arrowup: 'Up',
    arrowdown: 'Down',
    arrowleft: 'Left',
    arrowright: 'Right',
    ' ': 'Space'
  };
  const finalKey = keyMap[key] || (key.length === 1 ? key.toUpperCase() : key.toUpperCase());
  return [...accelMods, finalKey].join('+');
}

function getEffectiveScreenshotsDir() {
  const dir = path.join(getEffectiveDownloadDir(), 'ORBIT截图');
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  return dir;
}

let screenshotOverlayWin = null;
let screenshotOverlayRestoreMain = false;

async function captureDesktopDisplay({ hideMainWindow = false, win = null } = {}) {
  const targetWin = win && !win.isDestroyed() ? win : mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  const wasVisible = Boolean(targetWin && targetWin.isVisible() && !targetWin.isMinimized());
  if (hideMainWindow && targetWin && wasVisible) {
    targetWin.hide();
    await new Promise((r) => setTimeout(r, 240));
  }
  const cursorPt = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursorPt) || screen.getPrimaryDisplay();
  const sf = display.scaleFactor || 1;
  const width = Math.max(320, Math.round(display.size.width * sf));
  const height = Math.max(200, Math.round(display.size.height * sf));
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width, height }
  });
  if (!sources || sources.length === 0) {
    if (hideMainWindow && targetWin && !targetWin.isDestroyed()) {
      targetWin.show();
      targetWin.focus();
    }
    throw new Error('未能获取到桌面画面，请检查系统录屏权限');
  }
  const matched =
    sources.find((s) => String(s.display_id) === String(display.id)) ||
    sources[0];
  const dataUrl = matched.thumbnail.toDataURL();
  return { dataUrl, width, height, bounds: display.bounds, restoreMain: Boolean(hideMainWindow && wasVisible) };
}

function closeScreenshotOverlay(restoreMain = true) {
  const shouldRestore = restoreMain && screenshotOverlayRestoreMain;
  screenshotOverlayRestoreMain = false;
  if (screenshotOverlayWin && !screenshotOverlayWin.isDestroyed()) {
    try { screenshotOverlayWin.close(); } catch {}
  }
  screenshotOverlayWin = null;
  if (shouldRestore && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
  }
}

async function openDesktopScreenshotOverlay({ hideMainWindow = false, win = null } = {}) {
  closeScreenshotOverlay(false);
  const shot = await captureDesktopDisplay({ hideMainWindow, win });
  screenshotOverlayRestoreMain = Boolean(shot.restoreMain);
  const b = shot.bounds || { x: 0, y: 0, width: 1920, height: 1080 };
  const ov = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    frame: false,
    transparent: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    fullscreenable: false,
    show: false,
    backgroundColor: '#000000',
    webPreferences: {
      preload: path.join(__dirname, 'src', 'screenshot-overlay-preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  });
  ov.setAlwaysOnTop(true, 'screen-saver');
  ov.setBounds(b);
  screenshotOverlayWin = ov;
  ov.on('closed', () => {
    if (screenshotOverlayWin === ov) screenshotOverlayWin = null;
  });
  ov.webContents.once('did-finish-load', () => {
    if (ov.isDestroyed()) return;
    ov.webContents.send('screenshot-overlay:init', {
      dataUrl: shot.dataUrl,
      width: shot.width,
      height: shot.height
    });
    ov.show();
    ov.focus();
  });
  await ov.loadFile(path.join(__dirname, 'renderer', 'screenshot-overlay.html'));
  return { ok: true, handledByOverlay: true };
}

ipcMain.handle('screenshot-overlay:close', () => {
  closeScreenshotOverlay(true);
  return true;
});

ipcMain.handle('screenshot-overlay:copy-close', (_, { dataUrl, width, height } = {}) => {
  if (dataUrl) {
    const img = nativeImage.createFromDataURL(dataUrl);
    clipboard.writeImage(img);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('screenshot:desktop-captured', { dataUrl, width, height, copiedOnly: true });
    }
  }
  closeScreenshotOverlay(true);
  return true;
});

ipcMain.handle('screenshot-overlay:save-close', async (_, { dataUrl } = {}) => {
  closeScreenshotOverlay(true);
  if (!dataUrl) return { canceled: true };
  const parentWin = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
  const shotsDir = getEffectiveScreenshotsDir();
  const { canceled, filePath } = await dialog.showSaveDialog(parentWin, {
    title: '保存截图',
    defaultPath: path.join(shotsDir, `ORBIT截图-${Date.now()}.png`),
    filters: [{ name: 'PNG 图片', extensions: ['png'] }]
  });
  if (canceled || !filePath) return { canceled: true };
  const img = nativeImage.createFromDataURL(dataUrl);
  fs.writeFileSync(filePath, img.toPNG());
  return { canceled: false, filePath };
});

function registerGlobalScreenshotShortcuts(override = null) {
  const settings = vaultStore && vaultStore.getSettings ? vaultStore.getSettings() : {};
  const regionCombo = String(
    override && override.screenshotShortcut !== undefined
      ? override.screenshotShortcut
      : settings.screenshotShortcut !== undefined
      ? settings.screenshotShortcut
      : 'Ctrl+Shift+X'
  ).trim();
  const longCombo = String(
    override && override.screenshotLongShortcut !== undefined
      ? override.screenshotLongShortcut
      : settings.screenshotLongShortcut !== undefined
      ? settings.screenshotLongShortcut
      : 'Ctrl+Shift+Q'
  ).trim();

  try { globalShortcut.unregisterAll(); } catch {}

  const report = {
    region: { combo: regionCombo, ok: true, conflict: false, reason: '' },
    long: { combo: longCombo, ok: true, conflict: false, reason: '' }
  };

  const normRegion = normalizeShortcutKey(regionCombo);
  const normLong = normalizeShortcutKey(longCombo);
  if (normRegion && normLong && normRegion === normLong) {
    report.long = { combo: longCombo, ok: false, conflict: true, reason: '与桌面区域截图快捷键重复，请换一个组合键' };
  }

  const registerOne = (slot, combo, norm, onTrigger) => {
    if (!combo || !norm) {
      report[slot] = { combo: '', ok: true, conflict: false, reason: '' };
      return;
    }
    if (report[slot].conflict) return;
    if (INTERNAL_SHORTCUT_MAP[norm]) {
      report[slot] = {
        combo,
        ok: false,
        conflict: true,
        reason: `与 ORBIT 内置快捷键「${INTERNAL_SHORTCUT_MAP[norm]}」冲突`
      };
      return;
    }
    const accel = toElectronAccelerator(combo);
    if (!accel) {
      report[slot] = { combo, ok: false, conflict: true, reason: '快捷键格式无效' };
      return;
    }
    let registered = false;
    try {
      registered = globalShortcut.register(accel, onTrigger);
    } catch {
      registered = false;
    }
    if (!registered) {
      report[slot] = {
        combo,
        ok: false,
        conflict: true,
        reason: '已被系统或其他软件（如微信 / QQ / 截图工具）占用，请更换'
      };
    } else {
      report[slot] = { combo, ok: true, conflict: false, reason: '' };
    }
  };

  registerOne('region', regionCombo, normRegion, async () => {
    try {
      const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
      await openDesktopScreenshotOverlay({ hideMainWindow: false, win });
    } catch {}
  });

  registerOne('long', longCombo, normLong, () => {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    win.webContents.send('browser:shortcut', 'screenshot-fullpage');
  });

  return report;
}

handleTrusted('browser:capture-desktop', async (e, options = {}) => {
  const win = getSenderWindow(e);
  return openDesktopScreenshotOverlay({ hideMainWindow: Boolean(options && options.hideMainWindow), win });
});

handleTrusted('settings:sync-screenshot-shortcuts', (_, partial = {}) => {
  const report = registerGlobalScreenshotShortcuts(partial);
  const toSave = {};
  if (partial.screenshotShortcut !== undefined && !report.region.conflict) {
    toSave.screenshotShortcut = report.region.combo;
  }
  if (partial.screenshotLongShortcut !== undefined && !report.long.conflict) {
    toSave.screenshotLongShortcut = report.long.combo;
  }
  const settings = Object.keys(toSave).length > 0 ? vaultStore.updateSettings(toSave) : vaultStore.getSettings();
  return { settings, report };
});

handleTrusted('file:open-screenshots-dir', async () => {
  const dir = getEffectiveScreenshotsDir();
  await shell.openPath(dir);
  return { ok: true, dir };
});

handleTrusted('browser:capture-webview', async (_, wcId) => {
  const wc = webContents.fromId(wcId);
  if (!wc || wc.isDestroyed()) {
    throw new Error('当前页面无法截图');
  }
  const img = await wc.capturePage();
  const dataUrl = img.toDataURL();
  return { dataUrl };
});

handleTrusted('browser:capture-fullpage', async (_, wcId) => {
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

    const display = screen.getPrimaryDisplay();
    const dpiScale = Math.max(1, Math.min(2, (display && display.scaleFactor) || 1));
    const { data } = await wc.debugger.sendCommand('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height, scale: dpiScale }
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

handleTrusted('browser:print-webview', async (_, wcId) => {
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

// 注入到 webview 主帧及所有子 iframe 主世界的打印拦截脚本（幂等、覆盖 PDF blob iframe / print-js / vue-print-nb / execCommand / 嵌套 iframe）
const WEBVIEW_PRINT_BRIDGE_MAIN_WORLD = String.raw`
(function () {
  var topWin = window;
  try { if (window.top && window.top.postMessage) topWin = window.top; } catch (e) {}

  function arrayBufferToBase64(buf) {
    var bytes = new Uint8Array(buf);
    var chunks = [];
    var chunkSize = 0x8000;
    for (var i = 0; i < bytes.length; i += chunkSize) {
      chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
    }
    return btoa(chunks.join(''));
  }

  function resolveFrameSrc(targetWin, targetDoc, allowBlobFallback) {
    var candidates = [];
    try { if (targetWin && targetWin.location && targetWin.location.href) candidates.push(targetWin.location.href); } catch (e) {}
    try { if (targetDoc && targetDoc.URL) candidates.push(targetDoc.URL); } catch (e) {}
    try { if (targetWin && targetWin.frameElement && targetWin.frameElement.src) candidates.push(targetWin.frameElement.src); } catch (e) {}
    try {
      var list = document.querySelectorAll('iframe');
      for (var i = 0; i < list.length; i++) {
        if (list[i].contentWindow === targetWin || list[i].contentDocument === targetDoc) {
          if (list[i].src) candidates.push(list[i].src);
        }
      }
    } catch (e) {}
    try {
      if (topWin && topWin.document && topWin.document !== document) {
        var list2 = topWin.document.querySelectorAll('iframe');
        for (var j = 0; j < list2.length; j++) {
          if (list2[j].contentWindow === targetWin || list2[j].contentDocument === targetDoc) {
            if (list2[j].src) candidates.push(list2[j].src);
          }
        }
      }
    } catch (e) {}
    try {
      var emb = targetDoc && targetDoc.querySelector && targetDoc.querySelector('embed[type="application/pdf"], object[type="application/pdf"]');
      if (emb) {
        var esrc = emb.getAttribute('original-url') || emb.src || emb.getAttribute('src') || emb.getAttribute('data') || '';
        if (esrc) candidates.push(esrc);
      }
    } catch (e) {}
    for (var k = 0; k < candidates.length; k++) {
      var u = String(candidates[k] || '').trim();
      if (u && !/^about:blank$/i.test(u) && !/^javascript:/i.test(u)) return u;
    }
    if (allowBlobFallback) {
      try {
        var allIf = (topWin && topWin.document ? topWin.document : document).querySelectorAll('iframe');
        for (var m = allIf.length - 1; m >= 0; m--) {
          var fs = String(allIf[m].src || '').trim();
          if (/^(blob:|data:application\/pdf)/i.test(fs) || /\.pdf(?:$|[?#])/i.test(fs)) return fs;
        }
      } catch (e) {}
    }
    return '';
  }

  function emitPrint(isIframe, targetDoc, targetWin) {
    try {
      var doc = targetDoc || document;
      var win = targetWin || (doc && doc.defaultView) || window;
      var bUrl = window.location.href;
      if (!/^https?:/i.test(bUrl)) {
        try { if (topWin && /^https?:/i.test(topWin.location.href)) bUrl = topWin.location.href; } catch (e) {}
      }

      var isPdfDom = Boolean(
        (doc && doc.contentType === 'application/pdf') ||
        (doc && doc.querySelector && doc.querySelector('embed[type="application/pdf"], object[type="application/pdf"]'))
      );
      var frameUrl = resolveFrameSrc(win, doc, isPdfDom);

      // 若打印目标是 PDF（如 print-js 的 blob: PDF iframe 或后端 PDF 接口 iframe），在父窗口直接抓取原始 PDF 字节流发给主进程渲染
      if (isPdfDom || /^(blob:|data:application\/pdf)/i.test(frameUrl) || /\.pdf(?:$|[?#])/i.test(frameUrl)) {
        var fetchFn = (topWin && typeof topWin.fetch === 'function') ? topWin.fetch.bind(topWin) : (typeof fetch === 'function' ? fetch : null);
        if (frameUrl && fetchFn) {
          fetchFn(frameUrl, { credentials: 'include' })
            .then(function (resp) { return resp.arrayBuffer(); })
            .then(function (buf) {
              var bytes = new Uint8Array(buf);
              var isPdfMagic = bytes.length > 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
              if (isPdfMagic || isPdfDom) {
                topWin.postMessage({
                  __orbitPrintBridge: true,
                  isPdf: true,
                  pdfBase64: arrayBufferToBase64(buf),
                  pdfUrl: /^https?:/i.test(frameUrl) ? frameUrl : '',
                  baseUrl: bUrl
                }, '*');
              } else {
                var txt = new TextDecoder('utf-8').decode(bytes);
                topWin.postMessage({
                  __orbitPrintBridge: true,
                  isPdf: false,
                  isIframe: true,
                  html: txt,
                  baseUrl: bUrl
                }, '*');
              }
            })
            .catch(function () {
              topWin.postMessage({
                __orbitPrintBridge: true,
                isPdf: true,
                pdfBase64: '',
                pdfUrl: /^https?:/i.test(frameUrl) ? frameUrl : '',
                baseUrl: bUrl
              }, '*');
            });
          return;
        } else if (/^https?:/i.test(frameUrl)) {
          topWin.postMessage({
            __orbitPrintBridge: true,
            isPdf: true,
            pdfBase64: '',
            pdfUrl: frameUrl,
            baseUrl: bUrl
          }, '*');
          return;
        }
      }

      var html = '';
      var asFragment = Boolean(isIframe || win !== topWin);
      if (asFragment && doc && doc.documentElement) {
        html = '<!DOCTYPE html>' + doc.documentElement.outerHTML;
      }
      topWin.postMessage({
        __orbitPrintBridge: true,
        isPdf: false,
        isIframe: asFragment,
        html: html,
        baseUrl: bUrl
      }, '*');
    } catch (e) {}
  }

  function installOnWindow(win, isSubFrame) {
    try {
      if (!win || !win.document) return;
      var doc = win.document;

      // 每次调用都强制刷新 win.print 与 win.prompt（防止 doc.open() 重置内部 DOMWindow 后回退）
      win.print = function () {
        emitPrint(Boolean(isSubFrame || win !== topWin), win.document, win);
      };
      win.prompt = function (message, defaultValue) {
        try {
          var fn = (topWin && typeof topWin.__orbitSyncPrompt === 'function')
            ? topWin.__orbitSyncPrompt
            : (typeof win.__orbitSyncPrompt === 'function' ? win.__orbitSyncPrompt : null);
          if (fn) {
            return fn(
              message === undefined || message === null ? '' : String(message),
              defaultValue === undefined || defaultValue === null ? '' : String(defaultValue)
            );
          }
        } catch (e) {}
        return null;
      };
      if (win.Window && win.Window.prototype && !win.Window.prototype.__orbitProtoPrintPatched) {
        win.Window.prototype.__orbitProtoPrintPatched = true;
        win.Window.prototype.print = function () {
          var w = (this && this.document) ? this : win;
          emitPrint(Boolean(w !== topWin), w.document, w);
        };
        win.Window.prototype.prompt = function (message, defaultValue) {
          try {
            var fn = (topWin && typeof topWin.__orbitSyncPrompt === 'function')
              ? topWin.__orbitSyncPrompt
              : (this && typeof this.__orbitSyncPrompt === 'function' ? this.__orbitSyncPrompt : null);
            if (fn) {
              return fn(
                message === undefined || message === null ? '' : String(message),
                defaultValue === undefined || defaultValue === null ? '' : String(defaultValue)
              );
            }
          } catch (e) {}
          return null;
        };
      }

      if (win.Document && win.Document.prototype && !win.Document.prototype.__orbitDocProtoPatched) {
        win.Document.prototype.__orbitDocProtoPatched = true;
        var dp = win.Document.prototype;
        if (typeof dp.execCommand === 'function') {
          var origExec = dp.execCommand;
          dp.execCommand = function (cmd) {
            if (typeof cmd === 'string' && cmd.toLowerCase() === 'print') {
              emitPrint(Boolean(this !== topWin.document), this, this.defaultView || win);
              return true;
            }
            return origExec.apply(this, arguments);
          };
        }
        if (typeof dp.open === 'function') {
          var origOpen = dp.open;
          dp.open = function () {
            var r = origOpen.apply(this, arguments);
            try { if (this.defaultView) installOnWindow(this.defaultView, this !== topWin.document); } catch (e) {}
            return r;
          };
        }
        if (typeof dp.close === 'function') {
          var origClose = dp.close;
          dp.close = function () {
            var r = origClose.apply(this, arguments);
            try { if (this.defaultView) installOnWindow(this.defaultView, this !== topWin.document); } catch (e) {}
            return r;
          };
        }
      }

      if (doc && typeof doc.execCommand === 'function' && !doc.__orbitOwnExecPatched) {
        doc.__orbitOwnExecPatched = true;
        var ownExec = doc.execCommand.bind(doc);
        doc.execCommand = function (cmd) {
          if (typeof cmd === 'string' && cmd.toLowerCase() === 'print') {
            emitPrint(Boolean(isSubFrame || doc !== topWin.document), doc, win);
            return true;
          }
          return ownExec.apply(doc, arguments);
        };
      }

      if (win.HTMLIFrameElement && win.HTMLIFrameElement.prototype && !win.HTMLIFrameElement.prototype.__orbitIframeGettersPatched) {
        var ip = win.HTMLIFrameElement.prototype;
        ip.__orbitIframeGettersPatched = true;
        var cwDesc = Object.getOwnPropertyDescriptor(ip, 'contentWindow');
        if (cwDesc && typeof cwDesc.get === 'function' && cwDesc.configurable) {
          var origCwGet = cwDesc.get;
          Object.defineProperty(ip, 'contentWindow', {
            configurable: true,
            enumerable: cwDesc.enumerable,
            get: function () {
              var cw = origCwGet.call(this);
              if (cw) installOnWindow(cw, true);
              return cw;
            }
          });
        }
        var cdDesc = Object.getOwnPropertyDescriptor(ip, 'contentDocument');
        if (cdDesc && typeof cdDesc.get === 'function' && cdDesc.configurable) {
          var origCdGet = cdDesc.get;
          Object.defineProperty(ip, 'contentDocument', {
            configurable: true,
            enumerable: cdDesc.enumerable,
            get: function () {
              var cd = origCdGet.call(this);
              try {
                var cw2 = cwDesc && cwDesc.get ? cwDesc.get.call(this) : this.contentWindow;
                if (cw2) installOnWindow(cw2, true);
              } catch (e) {}
              return cd;
            }
          });
        }
      }

      if (!win.__orbitCaptureLoadBound) {
        win.__orbitCaptureLoadBound = true;
        // 捕获阶段先于业务代码 iframe.onload 执行，确保 src 跳转或 doc.open 重建窗口后第一时间覆盖 print
        win.addEventListener('load', function (ev) {
          var t = ev && ev.target;
          if (t && t.tagName === 'IFRAME') {
            try { if (t.contentWindow) installOnWindow(t.contentWindow, true); } catch (e) {}
          }
        }, true);
      }
    } catch (e) {}
  }

  installOnWindow(window, window !== topWin);
  window.__orbitPrintBridgeInstalled = true;

  try {
    var frames = document.querySelectorAll('iframe');
    for (var i = 0; i < frames.length; i++) {
      try { if (frames[i].contentWindow) installOnWindow(frames[i].contentWindow, true); } catch (e) {}
    }
  } catch (e) {}
})();
`;

// 接管网页内 JS 调用的 window.print() 与 iframe.contentWindow.print()（解决 Electron <webview> 内点击打印按钮无反应的问题）
const lastWebviewPrintAt = new Map();
ipcMain.on('webview:print-request', (event, payload) => {
  const wc = event.sender;
  if (!wc || wc.isDestroyed() || wc.getType() !== 'webview') return;

  const now = Date.now();
  const prev = lastWebviewPrintAt.get(wc.id) || 0;
  if (now - prev < 900) return;
  lastWebviewPrintAt.set(wc.id, now);

  const isPdf = Boolean(payload && payload.isPdf);
  const pdfBase64 = payload && typeof payload.pdfBase64 === 'string' ? payload.pdfBase64 : '';
  const pdfUrl = payload && typeof payload.pdfUrl === 'string' ? payload.pdfUrl.trim() : '';
  const isIframe = Boolean(payload && payload.isIframe);
  const rawHtml = payload && typeof payload.html === 'string' ? payload.html : '';
  const rawBase = payload && typeof payload.baseUrl === 'string' ? payload.baseUrl.trim() : '';

  const hostWin = (wc.hostWebContents && BrowserWindow.fromWebContents(wc.hostWebContents)) || (mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined);

  // 1. PDF 打印分支（网页通过 blob: PDF 或后端 PDF iframe 触发打印）：用 Chromium 原生矢量 PDF 阅读器展示并提供一键打印/下载
  if (isPdf && (pdfBase64 || /^https?:\/\//i.test(pdfUrl))) {
    let tmpPdfFile = '';
    if (pdfBase64 && pdfBase64.length <= 60 * 1024 * 1024) {
      try {
        const pdfBuf = Buffer.from(pdfBase64, 'base64');
        if (pdfBuf.length > 5) {
          tmpPdfFile = path.join(os.tmpdir(), `orbit-print-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.pdf`);
          fs.writeFileSync(tmpPdfFile, pdfBuf);
        }
      } catch {
        tmpPdfFile = '';
      }
    }

    if (tmpPdfFile || /^https?:\/\//i.test(pdfUrl)) {
      // 使用持久化分区以 100% 保障 Chromium 内置 PDF Viewer 扩展正常渲染（若需走网络 URL 则沿用来源容器会话携带 Cookie）
      const pdfSession = tmpPdfFile ? session.fromPartition('persist:vault-browser') : wc.session;
      const pdfWin = new BrowserWindow({
        parent: hostWin && !hostWin.isDestroyed() ? hostWin : undefined,
        title: '打印预览 - ORBIT',
        show: true,
        width: 1040,
        height: 820,
        autoHideMenuBar: true,
        backgroundColor: '#323639',
        webPreferences: {
          session: pdfSession,
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          plugins: true
        }
      });

      let pdfCleaned = false;
      const cleanupPdf = () => {
        if (pdfCleaned) return;
        pdfCleaned = true;
        clearTimeout(pdfGuard);
        try { if (!pdfWin.isDestroyed()) pdfWin.close(); } catch {}
        try { if (tmpPdfFile && fs.existsSync(tmpPdfFile)) fs.unlinkSync(tmpPdfFile); } catch {}
      };
      const pdfGuard = setTimeout(cleanupPdf, 600000);

      pdfWin.webContents.on('before-input-event', (ev, input) => {
        if (input.type === 'keyDown' && input.key === 'Escape') {
          ev.preventDefault();
          cleanupPdf();
        }
      });
      pdfWin.on('closed', cleanupPdf);

      if (tmpPdfFile) {
        pdfWin.loadFile(tmpPdfFile).catch(cleanupPdf);
      } else {
        pdfWin.loadURL(pdfUrl).catch(cleanupPdf);
      }
      return;
    }
  }

  if (isIframe && rawHtml && rawHtml.length <= 15 * 1024 * 1024) {
    // 剥离打印 DOM 中冗余的 <script>，避免重复请求 404 脚本或触发副作用；补齐 <base> 保留相对 CSS/图片路径
    let cleanHtml = rawHtml.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    const printHelperStyle = `<style id="__orbit-print-helper-style">@media screen{body{background:#fff;margin:0 auto;padding:18px 24px 36px;}}@media print{#__orbit-print-bar{display:none!important;}}</style>`;
    const baseNoHash = rawBase.split('#')[0];
    if (/^https?:\/\//i.test(baseNoHash) && !/<base\b/i.test(cleanHtml)) {
      const safeBase = baseNoHash.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      if (/<head\b[^>]*>/i.test(cleanHtml)) {
        cleanHtml = cleanHtml.replace(/<head\b[^>]*>/i, (m) => `${m}<base href="${safeBase}">${printHelperStyle}`);
      } else {
        cleanHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><base href="${safeBase}">${printHelperStyle}</head><body>${cleanHtml}</body></html>`;
      }
    } else if (/<head\b[^>]*>/i.test(cleanHtml)) {
      cleanHtml = cleanHtml.replace(/<head\b[^>]*>/i, (m) => `${m}${printHelperStyle}`);
    }

    const tmpFile = path.join(os.tmpdir(), `orbit-print-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.html`);
    try {
      fs.writeFileSync(tmpFile, cleanHtml, 'utf8');
    } catch {
      wc.print({ silent: false, printBackground: true }, () => {});
      return;
    }

    const printWin = new BrowserWindow({
      parent: hostWin && !hostWin.isDestroyed() ? hostWin : undefined,
      title: '打印预览 - ORBIT',
      show: true,
      width: 980,
      height: 760,
      autoHideMenuBar: true,
      backgroundColor: '#ffffff',
      webPreferences: {
        session: wc.session,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        plugins: true
      }
    });

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearTimeout(guardTimer);
      try { if (!printWin.isDestroyed()) printWin.close(); } catch {}
      try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch {}
    };
    const guardTimer = setTimeout(cleanup, 300000);

    printWin.webContents.on('before-input-event', (ev, input) => {
      if (input.type === 'keyDown' && (input.control || input.meta) && !input.shift && !input.alt && String(input.key || '').toLowerCase() === 'p') {
        ev.preventDefault();
        if (!printWin.isDestroyed()) {
          printWin.webContents.print({ silent: false, printBackground: true }, (ok) => { if (ok) cleanup(); });
        }
      } else if (input.type === 'keyDown' && input.key === 'Escape') {
        ev.preventDefault();
        cleanup();
      }
    });

    printWin.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        if (printWin.isDestroyed()) { cleanup(); return; }
        printWin.focus();
        printWin.webContents.print({ silent: false, printBackground: true }, (success) => {
          // 打印完成自动关闭预览窗；若用户点取消则保留预览窗方便检查排版（关窗时自动清理临时文件）
          if (success) cleanup();
        });
      }, 260);
    });
    printWin.webContents.once('did-fail-load', cleanup);
    printWin.on('closed', cleanup);
    printWin.loadFile(tmpFile).catch(cleanup);
    return;
  }

  wc.print({ silent: false, printBackground: true }, () => {});
});

// ==================== 网页原生 window.prompt() 同步模态输入框支持（Electron 内核默认不支持 prompt） ====================
let promptDialogSeq = 0;
const pendingPromptDialogs = new Map();

ipcMain.on('prompt-dialog:resolve', (ev, payload) => {
  const reqId = payload && typeof payload.requestId === 'string' ? payload.requestId : '';
  const entry = pendingPromptDialogs.get(reqId);
  if (!entry || !ev.sender || ev.sender.id !== entry.dialogWcId) return;
  entry.finish(payload.value === null || payload.value === undefined ? null : String(payload.value));
});

ipcMain.on('webview:prompt-sync', (event, payload) => {
  const wc = event.sender;
  if (!wc || wc.isDestroyed() || wc.getType() !== 'webview') {
    event.returnValue = null;
    return;
  }

  const origin = String((payload && payload.origin) || '').trim().slice(0, 120);
  const message = String((payload && payload.message) || '').slice(0, 4000);
  const defaultValue = String((payload && payload.defaultValue) || '').slice(0, 2000);
  const requestId = `prompt-${++promptDialogSeq}-${Date.now()}`;

  const hostWin = (wc.hostWebContents && BrowserWindow.fromWebContents(wc.hostWebContents)) || (mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined);
  const lineEstimate = Math.max(2, message.split('\n').reduce((acc, line) => acc + Math.max(1, Math.ceil(line.length / 26)), 0));
  const dialogHeight = Math.max(210, Math.min(410, 154 + lineEstimate * 22));

  const pWin = new BrowserWindow({
    parent: hostWin && !hostWin.isDestroyed() ? hostWin : undefined,
    modal: Boolean(hostWin && !hostWin.isDestroyed()),
    width: 460,
    height: dialogHeight,
    resizable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    frame: false,
    show: false,
    backgroundColor: '#1f232c',
    webPreferences: {
      preload: path.join(__dirname, 'src', 'prompt-dialog-preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  });

  let settled = false;
  const finish = (val) => {
    if (settled) return;
    settled = true;
    pendingPromptDialogs.delete(requestId);
    event.returnValue = val;
    try { if (!pWin.isDestroyed()) pWin.close(); } catch {}
  };

  pendingPromptDialogs.set(requestId, { finish, dialogWcId: pWin.webContents.id });
  wc.once('destroyed', () => finish(null));

  pWin.webContents.once('did-finish-load', () => {
    if (pWin.isDestroyed() || settled) return;
    pWin.webContents.send('prompt-dialog:init', { requestId, origin, message, defaultValue });
    pWin.show();
    pWin.focus();
  });
  pWin.webContents.once('did-fail-load', () => finish(null));
  pWin.on('closed', () => finish(null));
  pWin.loadFile(path.join(__dirname, 'renderer', 'prompt-dialog.html')).catch(() => finish(null));
});

handleTrusted('clipboard:write-image-dataurl', (_, dataUrl) => {
  const img = nativeImage.createFromDataURL(dataUrl);
  clipboard.writeImage(img);
  return true;
});

handleTrusted('file:save-dataurl-png', async (e, { dataUrl, defaultName }) => {
  const win = getSenderWindow(e);
  const shotsDir = getEffectiveScreenshotsDir();
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: '保存图片',
    defaultPath: path.join(shotsDir, defaultName || `ORBIT截图-${Date.now()}.png`),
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

handleTrusted('image:copy-from-url', async (_, imageUrl) => {
  const { image } = await fetchImageBuffer(imageUrl);
  if (image.isEmpty()) throw new Error('无法解析该图片格式');
  clipboard.writeImage(image);
  return true;
});

handleTrusted('image:save-from-url', async (e, imageUrl) => {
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
handleTrusted('downloads:list', () => (vaultStore ? vaultStore.listDownloads() : []));
handleTrusted('downloads:clear', () => (vaultStore ? vaultStore.clearDownloads() : true));
handleTrusted('downloads:cancel', (_, id) => {
  const item = activeDownloads.get(id);
  if (item) {
    item.cancel();
    return true;
  }
  return false;
});

handleTrusted('downloads:open-file', async (_, filePath) => {
  if (!filePath || !fs.existsSync(filePath)) return false;
  await shell.openPath(filePath);
  return true;
});

handleTrusted('downloads:show-in-folder', (_, filePath) => {
  if (!filePath || !fs.existsSync(filePath)) return false;
  shell.showItemInFolder(filePath);
  return true;
});

handleTrusted('downloads:get-default-dir', () => app.getPath('downloads'));

handleTrusted('downloads:pick-dir', async (e) => {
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

handleTrusted('downloads:open-dir', async () => {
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
  const serverUrl = normalizeTeamServerUrl(saved.serverUrl || (bundled && bundled.serverUrl) || '');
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
  const base = normalizeTeamServerUrl(serverUrl);
  if (!base) throw new Error('尚未配置团队服务器地址');
  const method = String(options.method || 'GET').toUpperCase();
  const timeoutMs = options.timeoutMs || (method === 'GET' ? 12000 : 8000);
  // Retry a transient timeout once for read-only calls, never for mutations.
  const attempts = method === 'GET' ? 2 : 1;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${base}${apiPath}`, {
        method,
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: ctrl.signal
      });
      const text = await res.text();
      let json = {};
      try { json = text ? JSON.parse(text) : {}; }
      catch { json = { ok: false, error: `\u670d\u52a1\u5668\u8fd4\u56de\u975e JSON \u54cd\u5e94 (HTTP ${res.status})` }; }
      return { httpStatus: res.status, data: json };
    } catch (err) {
      const timedOut = ctrl.signal.aborted || err?.name === 'AbortError' || err?.cause?.code === 'UND_ERR_CONNECT_TIMEOUT';
      if (timedOut && attempt + 1 < attempts) continue;
      if (timedOut) throw new Error(`\u56e2\u961f\u670d\u52a1\u5668 ${base} \u8fde\u63a5\u8d85\u65f6\uff0c\u8bf7\u68c0\u67e5\u7f51\u7edc\u548c\u670d\u52a1\u5668\u7aef\u53e3\u662f\u5426\u5f00\u653e`);
      if (err instanceof TypeError) throw new Error(`\u65e0\u6cd5\u8fde\u63a5\u56e2\u961f\u670d\u52a1\u5668 ${base} \uff0c\u8bf7\u68c0\u67e5\u7f51\u7edc\u3001\u7aef\u53e3\u548c HTTPS \u8bc1\u4e66`);
      throw err;
    } finally { clearTimeout(timer); }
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

handleTrusted('team:get-status', () => buildTeamStatusPayload());

handleTrusted('team:save-config', (_, partial = {}) => {
  const cur = vaultStore.getTeamAuth();
  const bundled = loadBundledTeamConfig(__dirname);
  const bundledLocked = Boolean(bundled && bundled.requireAuth && bundled.serverUrl);
  const next = {};
  if (partial.serverUrl !== undefined && !bundledLocked) {
    const raw = String(partial.serverUrl || '').trim();
    next.serverUrl = raw ? normalizeTeamServerUrl(raw) : '';
    if (raw && !next.serverUrl) {
      throw new Error('服务器地址格式不正确（请填写 http:// 或 https:// 域名/IP）');
    }
    if (next.serverUrl !== normalizeTeamServerUrl(cur.serverUrl || bundled?.serverUrl || '')) {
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

handleTrusted('team:request-auth', async (_, { memberName, serverUrl } = {}) => {
  const cfg = getEffectiveTeamConfig();
  const targetUrl = normalizeTeamServerUrl(serverUrl || cfg.serverUrl);
  if (cfg.serverUrl && targetUrl !== cfg.serverUrl) throw new Error('请先在团队设置中确认新的服务器地址，防止令牌发送至其他服务');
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

handleTrusted('team:verify-auth', async () => {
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
        serverUrl: cfg.serverUrl,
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

handleTrusted('team:sync-now', async () => {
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

handleTrusted('team:admin-publish', async (_, { note = '' } = {}) => {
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

handleTrusted('team:admin-devices', async () => {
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

handleTrusted('team:admin-approve', async (_, { deviceId, memberName, note } = {}) => {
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

handleTrusted('team:admin-revoke', async (_, { deviceId, reason } = {}) => {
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

handleTrusted('team:admin-delete', async (_, { deviceId } = {}) => {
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

handleTrusted('team:activate-code', async (_, { code, memberName, serverUrl } = {}) => {
  const cfg = getEffectiveTeamConfig();
  const targetUrl = normalizeTeamServerUrl(serverUrl || cfg.serverUrl);
  if (cfg.serverUrl && targetUrl !== cfg.serverUrl) throw new Error('请先在团队设置中确认新的服务器地址，防止令牌发送至其他服务');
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

handleTrusted('team:admin-codes-list', async () => {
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

handleTrusted('team:admin-codes-create', async (_, { count = 1, note = '' } = {}) => {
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

handleTrusted('team:admin-codes-delete', async (_, { code } = {}) => {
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
handleTrusted('team:contribute', async (_, { note = '' } = {}) => {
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
handleTrusted('team:sync-logs', async () => {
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

handleTrusted('team:review-pending', async () => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) throw new Error('请先配置团队服务器地址');
  const { data } = await teamApiFetch(cfg.serverUrl, '/api/review/pending', {
    method: 'GET',
    headers: buildReviewerHeaders(cfg)
  });
  if (!data || !data.ok) throw new Error((data && data.error) || '获取待审批列表失败');
  return data;
});

handleTrusted('team:review-approve', async (_, { changeId } = {}) => {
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

handleTrusted('team:review-reject', async (_, { changeId, reason = '' } = {}) => {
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
handleTrusted('team:admin-set-role', async (_, { deviceId, role } = {}) => {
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
handleTrusted('team:check-patch', async () => {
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

handleTrusted('team:apply-patch', async () => {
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
  if (!manifest || !manifest.ok || !manifest.fileName || !manifest.sha256 || !/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(manifest.appVersion || '')) {
    throw new Error('云端暂无可用的热更新补丁包');
  }

  const base = normalizeTeamServerUrl(cfg.serverUrl);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  let zipBuffer;
  try {
    const res = await fetch(`${base}/api/patch/download`, {
      method: 'GET',
      redirect: 'error',
      headers: {
        'X-Device-Id': deviceId,
        'X-Device-Token': cfg.deviceToken
      },
      signal: ctrl.signal
    });
    if (!res.ok) throw new Error(`下载补丁失败 (HTTP ${res.status})`);
    zipBuffer = await readPatchResponse(res, manifest.size);
  } finally {
    clearTimeout(timer);
  }

  const backupRootDir = path.join(app.getPath('userData'), 'patch-backups');
  const applied = applyPatchZipBuffer({
    zipBuffer,
    expectedSha256: manifest.sha256,
    expectedVersion: manifest.appVersion,
    trustedKey: fs.readFileSync(path.join(__dirname, 'src', 'patch-public-key.pem')),
    appDir: __dirname,
    backupRootDir
  });
  return {
    ...applied,
    changelog: manifest.changelog || ''
  };
});

handleTrusted('team:relaunch-app', () => {
  isForceQuitting = true;
  markSessionCleanExit(true);
  if (vaultStore) vaultStore.flush();
  app.relaunch();
  app.exit(0);
  return true;
});

handleTrusted('team:admin-publish-patch', async (_, { version, changelog = '' } = {}) => {
  const cfg = getEffectiveTeamConfig();
  if (!cfg.serverUrl) throw new Error('请先配置团队服务器地址');
  if (!cfg.adminToken) throw new Error('请先填写管理员密钥 (Admin Token)');

  const base = normalizeTeamServerUrl(cfg.serverUrl);
  if (!base.startsWith('https://')) throw new Error('为保护管理员令牌，程序发布须使用 HTTPS；当前 HTTP 服务请使用本地 SSH 发布工具。');
  if (compareSemver(version, getCurrentAppVersion(__dirname)) <= 0) throw new Error('发布版本必须高于当前版本');
  const appRealPrefix = fs.realpathSync(__dirname).toLowerCase() + path.sep;
  const defaultKeyDir = path.join(os.homedir(), '.orbit-keys');
  const defaultKeyPath = path.join(defaultKeyDir, 'patch-private-key.pem');
  let keyPath = '';
  let pickedManually = false;

  if (fs.existsSync(defaultKeyPath)) {
    const resolvedDef = fs.realpathSync(defaultKeyPath);
    if (!resolvedDef.toLowerCase().startsWith(appRealPrefix) && fs.statSync(resolvedDef).size <= 16384) {
      keyPath = resolvedDef;
    }
  }

  if (!keyPath) {
    const chosen = await dialog.showOpenDialog({
      title: '首次发布：请选择 ORBIT 发布签名私钥（后续将自动记住免重复选择）',
      properties: ['openFile'],
      filters: [{ name: 'PEM 私钥', extensions: ['pem'] }]
    });
    if (chosen.canceled || chosen.filePaths.length !== 1) throw new Error('已取消签名发布');
    keyPath = fs.realpathSync(chosen.filePaths[0]);
    if (keyPath.toLowerCase().startsWith(appRealPrefix)) throw new Error('签名私钥必须保存在程序目录之外');
    if (fs.statSync(keyPath).size > 16384) throw new Error('私钥文件大小无效');
    pickedManually = true;
  }

  const signingKey = fs.readFileSync(keyPath);
  const trustedKey = fs.readFileSync(path.join(__dirname, 'src', 'patch-public-key.pem'));
  let built;
  try {
    built = buildAppPatchZip(__dirname, version, { signingKey, trustedKey });
    // 首次手动选择并验签通过后，自动归档到用户目录 ~/.orbit-keys/patch-private-key.pem，以后一键直发
    if (pickedManually) {
      try {
        fs.mkdirSync(defaultKeyDir, { recursive: true });
        fs.writeFileSync(defaultKeyPath, signingKey);
      } catch {}
    }
  } finally {
    signingKey.fill(0);
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    const res = await fetch(`${base}/api/admin/patch`, {
      method: 'POST',
      redirect: 'error',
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

handleTrusted('team:get-announcements', async () => {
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

handleTrusted('team:admin-publish-announcement', async (_, { title = '', content = '', level = 'info' } = {}) => {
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

handleTrusted('team:admin-delete-announcement', async (_, { id } = {}) => {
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
handleTrusted('system:is-default-browser', () => {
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

handleTrusted('bookmarks:fetch-favicon', async (_, { pageUrl = '', iconUrl = '' } = {}) => {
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
handleTrusted('system:register-default-browser', async () => {
  const res = await registerWindowsDefaultBrowserAsync(true);
  if (res.ok && process.platform === 'win32') {
    try {
      await shell.openExternal('ms-settings:defaultapps');
    } catch {}
  }
  return res;
});
