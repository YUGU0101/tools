/**
 * ORBIT 团队协作与设备授权轻量服务端（零第三方依赖 · 纯 Node.js）
 * 适用于 宝塔 Linux 面板 (OpenCloudOS / CentOS / Ubuntu) · 2C4G 占用 < 30MB 内存
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.ORBIT_PORT || 3890);
const HOST = process.env.ORBIT_HOST || '127.0.0.1';
const DATA_DIR = path.join(__dirname, 'data');
const SNAPSHOT_DIR = path.join(DATA_DIR, 'snapshots');
const PATCH_DIR = path.join(DATA_DIR, 'patches');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const DEVICES_FILE = path.join(DATA_DIR, 'devices.json');
const CODES_FILE = path.join(DATA_DIR, 'activation-codes.json');
const PENDING_FILE = path.join(DATA_DIR, 'pending-changes.json');
const SYNC_LOGS_FILE = path.join(DATA_DIR, 'sync-logs.json');
const TEAM_DATA_FILE = path.join(DATA_DIR, 'team-data.json');
const PATCH_META_FILE = path.join(DATA_DIR, 'patch-meta.json');
const PATCH_HISTORY_FILE = path.join(DATA_DIR, 'patch-history.json');
const ANNOUNCEMENTS_FILE = path.join(DATA_DIR, 'announcements.json');

fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
fs.mkdirSync(PATCH_DIR, { recursive: true });

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // 32 字符，去掉易混淆的 0/O/1/I
function generateActivationCode() {
  const bytes = crypto.randomBytes(16);
  let raw = '';
  for (let i = 0; i < 16; i++) {
    raw += CODE_ALPHABET[bytes[i] & 31];
  }
  return `ORBIT-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
}

function normalizeActivationCode(input) {
  return String(input || '').trim().toUpperCase().replace(/\s+/g, '');
}

function sleepMs(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function readJsonSafe(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, obj) {
  const tmp = `${file}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

// 初始化服务端配置（首次运行自动生成高强度 Admin Token）
let config = readJsonSafe(CONFIG_FILE, null);
if (!config || !config.adminToken) {
  config = {
    adminToken: process.env.ORBIT_ADMIN_TOKEN || `ORB-ADM-${crypto.randomBytes(20).toString('hex')}`,
    maxDevices: 20,
    createdAt: new Date().toISOString()
  };
  writeJsonAtomic(CONFIG_FILE, config);
  console.log('============================================================');
  console.log('[ORBIT Server] 首次启动已生成管理员密钥 (Admin Token):');
  console.log(`  ${config.adminToken}`);
  console.log(`  已保存至: ${CONFIG_FILE}`);
  console.log('============================================================');
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// 分维度防爆破限流：
// - 管理员接口按 admin:<ip>（连续失败 8 次锁定 15 分钟）
// - 成员接口按 dev:<ip>:<deviceId>（连续失败 15 次锁定 5 分钟，避免同办公室公网 IP 互相连累）
const failCounter = new Map();
const MAX_RATE_KEYS = 10000;
const AUTH_WINDOW_MS = 15 * 60 * 1000;
function getClientIp(req) {
  const remote = req.socket.remoteAddress || 'unknown';
  // Enable only when a local trusted reverse proxy overwrites X-Real-IP.
  if (process.env.ORBIT_TRUST_LOCAL_PROXY === '1' && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) {
    const realIp = String(req.headers['x-real-ip'] || '').trim();
    if (require('net').isIP(realIp)) return realIp;
  }
  return remote;
}
function pruneAuthFailures() {
  const now = Date.now();
  for (const [key, rec] of failCounter) if (now >= rec.expiresAt) failCounter.delete(key);
}
setInterval(pruneAuthFailures, 60000).unref();
function isRateLimited(key) {
  const now = Date.now();
  const rec = failCounter.get(key);
  if (!rec) {
    if (failCounter.size >= MAX_RATE_KEYS) { pruneAuthFailures(); return failCounter.size >= MAX_RATE_KEYS; }
    return false;
  }
  if (now >= rec.expiresAt) { failCounter.delete(key); return false; }
  return Boolean(rec.lockUntil && now < rec.lockUntil);
}
function recordAuthFail(key, maxFails = 8, lockMin = 15) {
  const now = Date.now();
  let rec = failCounter.get(key);
  if (!rec || now >= rec.expiresAt) {
    if (failCounter.size >= MAX_RATE_KEYS) pruneAuthFailures();
    if (!failCounter.has(key) && failCounter.size >= MAX_RATE_KEYS) return;
    rec = { count: 0, lockUntil: 0, expiresAt: now + AUTH_WINDOW_MS };
  }
  rec.count++;
  if (rec.count >= maxFails) {
    rec.lockUntil = now + lockMin * 60 * 1000;
    rec.expiresAt = rec.lockUntil;
    rec.count = 0;
  }
  failCounter.set(key, rec);
}
function clearAuthFail(key) {
  failCounter.delete(key);
}

async function readJsonBody(req, maxBytes = 64 * 1024) {
  const raw = await readBody(req, maxBytes);
  const str = raw.toString('utf8').trim();
  if (!str) return {};
  try {
    return JSON.parse(str);
  } catch {
    const err = new Error('INVALID_JSON');
    err.statusCode = 400;
    throw err;
  }
}

function readBody(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function loadDevices() {
  return readJsonSafe(DEVICES_FILE, []);
}
function saveDevices(list) {
  writeJsonAtomic(DEVICES_FILE, list);
}
function loadCodes() {
  return readJsonSafe(CODES_FILE, []);
}
function saveCodes(list) {
  writeJsonAtomic(CODES_FILE, list);
}
function loadPendingChanges() {
  return readJsonSafe(PENDING_FILE, []);
}
function savePendingChanges(list) {
  writeJsonAtomic(PENDING_FILE, list);
}
function loadSyncLogs() {
  return readJsonSafe(SYNC_LOGS_FILE, []);
}
function appendSyncLog(entry) {
  const logs = loadSyncLogs();
  logs.unshift({
    id: `log-${crypto.randomBytes(4).toString('hex')}`,
    time: new Date().toISOString(),
    ...entry
  });
  writeJsonAtomic(SYNC_LOGS_FILE, logs.slice(0, 100));
}

// 合并成员贡献的增量数据进正式团队 opsBoard（只增/改，不误删其他同事已有条目）
function mergeContributedOpsBoard(baseBoard, contribBoard) {
  const base = baseBoard && typeof baseBoard === 'object' ? baseBoard : {};
  const contrib = contribBoard && typeof contribBoard === 'object' ? contribBoard : {};

  const mergeUniqueStrings = (a, b) => {
    const out = [];
    const seen = new Set();
    for (const s of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
      const c = String(s || '').trim();
      if (c && !seen.has(c)) {
        seen.add(c);
        out.push(c);
      }
    }
    return out;
  };

  const mergeItemsById = (existingArr, incomingArr) => {
    const map = new Map();
    const order = [];
    for (const item of Array.isArray(existingArr) ? existingArr : []) {
      if (item && item.id) {
        map.set(item.id, item);
        order.push(item.id);
      }
    }
    let added = 0;
    let modified = 0;
    for (const item of Array.isArray(incomingArr) ? incomingArr : []) {
      if (!item || !item.id) continue;
      const tagged = { ...item, source: 'team' };
      if (!map.has(item.id)) {
        map.set(item.id, tagged);
        order.unshift(item.id);
        added++;
      } else {
        const prev = map.get(item.id);
        if (JSON.stringify({ ...prev, source: 'team' }) !== JSON.stringify(tagged)) {
          map.set(item.id, tagged);
          modified++;
        }
      }
    }
    return { list: order.map((id) => map.get(id)), added, modified };
  };

  const rItems = mergeItemsById(base.items, contrib.items);
  const rSnippets = mergeItemsById(base.snippets, contrib.snippets);
  const rReleases = mergeItemsById(base.releases, contrib.releases);
  const rContacts = mergeItemsById(base.contacts, contrib.contacts);
  const rKb = mergeItemsById(base.kbEntries, contrib.kbEntries);
  const rServers = mergeItemsById(base.servers, contrib.servers);

  return {
    merged: {
      groups: mergeUniqueStrings(base.groups, contrib.groups),
      items: rItems.list,
      snippets: rSnippets.list,
      snippetCategories: mergeUniqueStrings(base.snippetCategories, contrib.snippetCategories),
      releases: rReleases.list,
      contacts: rContacts.list,
      kbEntries: rKb.list,
      serverSystems: mergeUniqueStrings(base.serverSystems, contrib.serverSystems),
      servers: rServers.list
    },
    diff: {
      items: { added: rItems.added, modified: rItems.modified },
      snippets: { added: rSnippets.added, modified: rSnippets.modified },
      releases: { added: rReleases.added, modified: rReleases.modified },
      contacts: { added: rContacts.added, modified: rContacts.modified },
      kbEntries: { added: rKb.added, modified: rKb.modified },
      servers: { added: rServers.added, modified: rServers.modified }
    }
  };
}

function summarizeDiff(diff) {
  const names = {
    items: '文档',
    snippets: '脚本',
    releases: '版本',
    contacts: '电话',
    kbEntries: '手册',
    servers: '服务器'
  };
  const parts = [];
  for (const [k, label] of Object.entries(names)) {
    const d = diff[k];
    if (!d) continue;
    if (d.added > 0) parts.push(`+${d.added}${label}`);
    if (d.modified > 0) parts.push(`改${d.modified}${label}`);
  }
  return parts.length > 0 ? parts.join(' · ') : '无实质内容变更';
}

function verifyReviewer(req, ip) {
  // 超级管理员（持有 X-Admin-Token）
  if (req.headers['x-admin-token']) {
    const adm = verifyAdmin(req, ip);
    if (adm.ok) return { ok: true, role: 'admin', actorName: '超级管理员' };
    if (adm.limited) return { ok: false, limited: true, error: '管理员密钥尝试次数过多，请 30 分钟后再试' };
    return { ok: false, error: '管理员密钥无效' };
  }
  // 二级管理员（已授权设备且 role === 'subadmin'）
  const auth = verifyAuthorizedDevice(req, ip);
  if (!auth.ok) return { ok: false, error: '设备未授权' };
  if (auth.device.role === 'subadmin') {
    return { ok: true, role: 'subadmin', actorName: auth.device.memberName || '二级管理员', deviceId: auth.device.deviceId };
  }
  return { ok: false, error: '权限不足：仅超级管理员或二级管理员可执行审批操作' };
}
function loadTeamData() {
  return readJsonSafe(TEAM_DATA_FILE, {
    dataVersion: 0,
    updatedAt: '',
    updatedBy: '',
    opsBoard: {
      groups: ['常用在线文档', '业务与堡垒机', '排查手册'],
      items: [],
      snippets: [],
      snippetCategories: ['Linux', 'SQL', 'Docker', '网络排查', '常用话术'],
      releases: [],
      contacts: [],
      kbEntries: []
    }
  });
}
function loadPatchMeta() {
  return readJsonSafe(PATCH_META_FILE, {
    appVersion: '1.0.0',
    changelog: '',
    sha256: '',
    fileName: '',
    size: 0,
    updatedAt: ''
  });
}

function verifyAdmin(req, ip) {
  const key = `admin:${ip}`;
  if (isRateLimited(key)) return { ok: false, limited: true };
  const token = req.headers['x-admin-token'] || '';
  if (safeEqual(token, config.adminToken)) {
    clearAuthFail(key);
    return { ok: true };
  }
  // 管理员密钥严防硬爆破：连续失败 5 次即锁 30 分钟
  recordAuthFail(key, 5, 30);
  return { ok: false, limited: false };
}

function verifyAuthorizedDevice(req, ip) {
  const deviceId = String(req.headers['x-device-id'] || '').trim();
  const deviceToken = String(req.headers['x-device-token'] || '').trim();
  const rateKey = `dev:${ip}:${deviceId || 'anon'}`;
  if (isRateLimited(rateKey)) {
    return { ok: false, status: 'rate_limited', error: '尝试次数过多，请 5 分钟后再试' };
  }
  if (!deviceId || !deviceToken) {
    recordAuthFail(rateKey, 15, 5);
    return { ok: false, status: 'unregistered' };
  }
  const devices = loadDevices();
  const dev = devices.find((d) => d.deviceId === deviceId);
  if (!dev) {
    recordAuthFail(rateKey, 15, 5);
    return { ok: false, status: 'unregistered' };
  }
  if (dev.status === 'revoked') {
    return { ok: false, status: 'revoked', wipeTeamData: Boolean(dev.wipeTeamData) };
  }
  if (dev.status !== 'approved' || !safeEqual(deviceToken, dev.deviceToken)) {
    recordAuthFail(rateKey, 15, 5);
    return { ok: false, status: dev.status || 'pending' };
  }
  clearAuthFail(rateKey);
  dev.lastSeenAt = new Date().toISOString();
  dev.lastIp = ip;
  saveDevices(devices);
  return { ok: true, device: dev };
}

const DEVICE_ID_RE = /^ORB-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/i;

const server = http.createServer(async (req, res) => {
  const ip = getClientIp(req);
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  try {
    // 健康检查（附带标准服务器毫秒时间戳，供客户端自动校准 2FA/TOTP 时钟偏差）
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, service: 'ORBIT-Team-Server', serverTime: Date.now() });
    }

    // 1. 新设备申请授权（无需 token，但只写 pending 状态，等管理员审批）
    if (req.method === 'POST' && pathname === '/api/auth/request') {
      const body = await readJsonBody(req, 64 * 1024);
      const deviceId = String(body.deviceId || '').trim().toUpperCase();
      const memberName = String(body.memberName || '').trim().slice(0, 30);
      const hostname = String(body.hostname || '').trim().slice(0, 64);
      if (!DEVICE_ID_RE.test(deviceId) || !memberName) {
        return sendJson(res, 400, { ok: false, error: '请提供合法的设备码 (ORB-XXXX-XXXX-XXXX) 与成员姓名' });
      }
      const devices = loadDevices();
      let dev = devices.find((d) => d.deviceId === deviceId);
      if (dev) {
        if (dev.status === 'approved') {
          // 仅允许首次领取令牌；一旦被领取过，绝不再重复下发，防止 deviceId 泄露导致令牌被冒领
          if (!dev.tokenClaimed && dev.deviceToken) {
            dev.tokenClaimed = true;
            dev.lastSeenAt = new Date().toISOString();
            dev.lastIp = ip;
            saveDevices(devices);
            return sendJson(res, 200, {
              ok: true,
              status: 'approved',
              deviceToken: dev.deviceToken,
              memberName: dev.memberName
            });
          }
          return sendJson(res, 200, {
            ok: true,
            status: 'approved',
            memberName: dev.memberName,
            message: '设备已授权（如更换本地配置，请联系管理员重新点击批准以重置令牌）'
          });
        }
        if (dev.status === 'revoked') {
          return sendJson(res, 403, { ok: false, status: 'revoked', error: '该设备已被管理员吊销授权' });
        }
        dev.memberName = memberName;
        dev.hostname = hostname || dev.hostname;
        dev.lastSeenAt = new Date().toISOString();
        dev.lastIp = ip;
        saveDevices(devices);
        return sendJson(res, 200, { ok: true, status: 'pending', message: '申请已提交，请等待管理员批准' });
      }
      const registrationKey = `register:${ip}`;
      if (isRateLimited(registrationKey)) return sendJson(res, 429, { ok: false, error: '设备登记请求过于频繁，请稍后再试' });
      recordAuthFail(registrationKey, 10, 15);
      if (devices.length >= (config.maxDevices || 20)) {
        return sendJson(res, 403, { ok: false, error: '已达到最大设备登记上限，请联系管理员清理' });
      }
      devices.unshift({
        deviceId,
        memberName,
        hostname,
        status: 'pending',
        deviceToken: '',
        tokenClaimed: false,
        wipeTeamData: false,
        requestedAt: new Date().toISOString(),
        approvedAt: '',
        lastSeenAt: new Date().toISOString(),
        lastIp: ip
      });
      saveDevices(devices);
      return sendJson(res, 200, { ok: true, status: 'pending', message: '申请已提交，请将设备码发给管理员审批' });
    }

    // 1.5. 一次性激活码激活（一码一机绑定硬件，双重防爆破 + 失败强制延迟 500ms）
    if (req.method === 'POST' && pathname === '/api/auth/activate') {
      const body = await readJsonBody(req, 32 * 1024);
      const deviceId = String(body.deviceId || '').trim().toUpperCase();
      const inputCode = normalizeActivationCode(body.code);
      const memberNameInput = String(body.memberName || '').trim().slice(0, 30);
      const hostname = String(body.hostname || '').trim().slice(0, 64);

      const ipKey = `act-ip:${ip}`;
      const devKey = `act-dev:${ip}:${deviceId || 'anon'}`;
      if (isRateLimited(ipKey) || isRateLimited(devKey)) {
        return sendJson(res, 429, {
          ok: false,
          error: '激活码尝试失败次数过多，已触发防爆破保护，请 15~30 分钟后再试'
        });
      }
      if (!DEVICE_ID_RE.test(deviceId) || !inputCode) {
        recordAuthFail(devKey, 5, 15);
        recordAuthFail(ipKey, 10, 30);
        await sleepMs(500);
        return sendJson(res, 400, { ok: false, error: '请输入正确的激活码' });
      }

      const codes = loadCodes();
      // 使用常量时间逐条比对，杜绝时序侧信道泄露
      let matched = null;
      for (const c of codes) {
        if (safeEqual(inputCode, c.code)) {
          matched = c;
        }
      }

      if (!matched || matched.status === 'revoked') {
        recordAuthFail(devKey, 5, 15);
        recordAuthFail(ipKey, 10, 30);
        await sleepMs(500);
        return sendJson(res, 403, { ok: false, error: '激活码无效或已作废，请核对后重试' });
      }
      if (matched.status === 'used' && matched.usedByDeviceId !== deviceId) {
        recordAuthFail(devKey, 5, 15);
        recordAuthFail(ipKey, 10, 30);
        await sleepMs(500);
        return sendJson(res, 403, { ok: false, error: '该激活码已被其他设备绑定使用，无法重复激活' });
      }
      if (matched.status === 'used' && matched.usedByDeviceId === deviceId) {
        // 同一设备重复提交已被自身消耗的码：拒绝重领 token，避免泄露已发令牌
        await sleepMs(300);
        return sendJson(res, 403, { ok: false, error: '该激活码已在本机使用过；如重装系统请联系管理员发放新激活码' });
      }

      const devices = loadDevices();
      let dev = devices.find((d) => d.deviceId === deviceId);
      if (dev && dev.status === 'revoked') {
        await sleepMs(400);
        return sendJson(res, 403, { ok: false, status: 'revoked', error: '该设备已被管理员吊销授权，请联系管理员解除' });
      }

      const finalName = memberNameInput || matched.note || (dev && dev.memberName) || '团队成员';
      const newToken = crypto.randomBytes(24).toString('hex');
      const nowIso = new Date().toISOString();

      if (dev) {
        dev.memberName = finalName;
        dev.hostname = hostname || dev.hostname;
        dev.status = 'approved';
        dev.deviceToken = newToken;
        dev.tokenClaimed = true;
        dev.wipeTeamData = false;
        dev.approvedAt = nowIso;
        dev.activatedCode = matched.code;
        dev.lastSeenAt = nowIso;
        dev.lastIp = ip;
      } else {
        if (devices.length >= (config.maxDevices || 20)) {
          return sendJson(res, 403, { ok: false, error: '已达到团队最大设备数量上限，请联系管理员清理' });
        }
        devices.unshift({
          deviceId,
          memberName: finalName,
          hostname,
          status: 'approved',
          deviceToken: newToken,
          tokenClaimed: true,
          wipeTeamData: false,
          activatedCode: matched.code,
          requestedAt: nowIso,
          approvedAt: nowIso,
          lastSeenAt: nowIso,
          lastIp: ip
        });
      }

      // 立即标记该激活码已消耗并永久绑定本机硬件设备码
      matched.status = 'used';
      matched.usedByDeviceId = deviceId;
      matched.usedByName = finalName;
      matched.usedAt = nowIso;

      saveCodes(codes);
      saveDevices(devices);
      clearAuthFail(devKey);
      clearAuthFail(ipKey);

      const td = loadTeamData();
      return sendJson(res, 200, {
        ok: true,
        status: 'approved',
        deviceToken: newToken,
        memberName: finalName,
        dataVersion: td.dataVersion || 0,
        message: '激活成功，欢迎加入 ORBIT 运维团队！'
      });
    }

    // 2. 设备状态与版本核验（用于启动校验、轮询审批结果、检查新数据/新热更包）
    if (req.method === 'POST' && pathname === '/api/auth/verify') {
      const body = await readJsonBody(req, 32 * 1024);
      const deviceId = String(body.deviceId || '').trim().toUpperCase();
      const deviceToken = String(body.deviceToken || '').trim();
      const rateKey = `dev:${ip}:${deviceId || 'anon'}`;
      if (isRateLimited(rateKey)) {
        return sendJson(res, 429, { ok: false, error: '校验失败次数过多，请 5 分钟后再试' });
      }
      const devices = loadDevices();
      const dev = devices.find((d) => d.deviceId === deviceId);
      if (!dev) {
        return sendJson(res, 200, { ok: false, status: 'unregistered' });
      }
      if (dev.status === 'revoked') {
        return sendJson(res, 200, { ok: false, status: 'revoked', wipeTeamData: Boolean(dev.wipeTeamData) });
      }
      if (dev.status === 'pending') {
        return sendJson(res, 200, { ok: false, status: 'pending', memberName: dev.memberName });
      }
      // 已审批设备：
      // - 首次领取：未领取过 (!dev.tokenClaimed) 且客户端暂无 token 时下发一次并标记已领取
      // - 后续校验：必须携带与服务端一致的 deviceToken
      const isFirstClaim = !deviceToken && !dev.tokenClaimed && Boolean(dev.deviceToken);
      const isTokenValid = Boolean(deviceToken) && safeEqual(deviceToken, dev.deviceToken);
      if (dev.status === 'approved' && (isFirstClaim || isTokenValid)) {
        clearAuthFail(rateKey);
        if (isFirstClaim) dev.tokenClaimed = true;
        dev.lastSeenAt = new Date().toISOString();
        dev.lastIp = ip;
        saveDevices(devices);
        const td = loadTeamData();
        const pm = loadPatchMeta();
        const isSuperAdmin = Boolean(req.headers['x-admin-token'] && safeEqual(req.headers['x-admin-token'], config.adminToken));
        const isReviewer = isSuperAdmin || dev.role === 'subadmin';
        const pendingCount = isReviewer
          ? loadPendingChanges().filter((c) => c.status === 'pending').length
          : 0;
        return sendJson(res, 200, {
          ok: true,
          status: 'approved',
          role: isSuperAdmin ? 'admin' : (dev.role || 'member'),
          memberName: dev.memberName,
          deviceToken: isFirstClaim ? dev.deviceToken : undefined,
          dataVersion: td.dataVersion || 0,
          dataUpdatedAt: td.updatedAt || '',
          dataUpdatedBy: td.updatedBy || '',
          pendingChangeCount: pendingCount,
          appVersion: pm.appVersion || '1.0.0',
          appChangelog: pm.changelog || '',
          serverTime: Date.now()
        });
      }
      recordAuthFail(rateKey, 15, 5);
      return sendJson(res, 403, {
        ok: false,
        status: 'invalid_token',
        error: '设备凭证无效或已在其他环境领取，请联系管理员重新批准以重置凭证'
      });
    }

    // 3. 成员拉取最新团队共享数据
    if (req.method === 'GET' && pathname === '/api/team-data') {
      const auth = verifyAuthorizedDevice(req, ip);
      if (!auth.ok) return sendJson(res, 403, auth);
      return sendJson(res, 200, { ok: true, ...loadTeamData() });
    }

    // 3.1. 只读同步审计日志（所有已授权成员可见，绝不提供编辑/删除接口）
    if (req.method === 'GET' && pathname === '/api/sync-logs') {
      let authorized = false;
      if (req.headers['x-admin-token']) {
        const adm = verifyAdmin(req, ip);
        if (adm.ok) authorized = true;
      } else {
        const auth = verifyAuthorizedDevice(req, ip);
        if (auth.ok) authorized = true;
      }
      if (!authorized) return sendJson(res, 403, { ok: false, error: '仅已授权团队成员可查看同步记录' });
      return sendJson(res, 200, { ok: true, logs: loadSyncLogs() });
    }

    // 3.2. 普通成员提交共享变更（自动计算与云端差异，进入管理员/二级管理员待审批队列）
    if (req.method === 'POST' && pathname === '/api/team-data/contribute') {
      const auth = verifyAuthorizedDevice(req, ip);
      if (!auth.ok) return sendJson(res, 403, auth);
      const rateKey = `contrib:${auth.device.deviceId}`;
      if (isRateLimited(rateKey)) {
        return sendJson(res, 429, { ok: false, error: '提交过于频繁，请稍后再试' });
      }
      const body = await readJsonBody(req, 5 * 1024 * 1024);
      const opsBoard = body.opsBoard;
      if (!opsBoard || typeof opsBoard !== 'object') {
        return sendJson(res, 400, { ok: false, error: '缺少提交的工作空间数据' });
      }
      const td = loadTeamData();
      const { diff } = mergeContributedOpsBoard(td.opsBoard, opsBoard);
      const summary = summarizeDiff(diff);
      if (summary === '无实质内容变更') {
        return sendJson(res, 200, { ok: true, unchanged: true, message: '您本地与云端团队资料一致，暂无需要提交的新增或修改项' });
      }
      const pending = loadPendingChanges();
      const entry = {
        id: `chg-${crypto.randomBytes(5).toString('hex')}`,
        status: 'pending',
        submittedBy: auth.device.memberName || '团队成员',
        submittedDeviceId: auth.device.deviceId,
        submittedAt: new Date().toISOString(),
        note: String(body.note || '').trim().slice(0, 120),
        summary,
        diff,
        opsBoard
      };
      pending.unshift(entry);
      savePendingChanges(pending.slice(0, 50));
      appendSyncLog({
        action: 'submit',
        actor: entry.submittedBy,
        role: auth.device.role || 'member',
        dataVersion: td.dataVersion || 0,
        summary: `提交变更待审批：${summary}`,
        note: entry.note
      });
      return sendJson(res, 200, {
        ok: true,
        changeId: entry.id,
        summary,
        message: `已提交变更（${summary}），等待管理员审批通过后将同步给全员`
      });
    }

    // 3.3. 管理员 & 二级管理员：查看待审批变更队列、批准合并、驳回
    if (req.method === 'GET' && pathname === '/api/review/pending') {
      const rev = verifyReviewer(req, ip);
      if (!rev.ok) return sendJson(res, rev.limited ? 429 : 403, { ok: false, error: rev.error });
      const list = loadPendingChanges()
        .filter((c) => c.status === 'pending')
        .map(({ opsBoard, ...meta }) => meta);
      return sendJson(res, 200, { ok: true, role: rev.role, changes: list });
    }

    if (req.method === 'POST' && pathname === '/api/review/approve') {
      const rev = verifyReviewer(req, ip);
      if (!rev.ok) return sendJson(res, rev.limited ? 429 : 403, { ok: false, error: rev.error });
      const body = await readJsonBody(req, 32 * 1024);
      const changeId = String(body.changeId || '').trim();
      const pending = loadPendingChanges();
      const item = pending.find((c) => c.id === changeId && c.status === 'pending');
      if (!item) return sendJson(res, 404, { ok: false, error: '该待审批记录不存在或已被处理' });

      const prev = loadTeamData();
      const { merged, diff } = mergeContributedOpsBoard(prev.opsBoard, item.opsBoard);
      const nextVersion = (Number(prev.dataVersion) || 0) + 1;
      const actualSummary = summarizeDiff(diff);
      const nextData = {
        dataVersion: nextVersion,
        updatedAt: new Date().toISOString(),
        updatedBy: `${item.submittedBy}（${rev.actorName}审批）`,
        note: item.note || actualSummary,
        opsBoard: merged
      };
      writeJsonAtomic(TEAM_DATA_FILE, nextData);
      writeJsonAtomic(path.join(SNAPSHOT_DIR, `team-v${nextVersion}.json`), nextData);
      item.status = 'approved';
      item.reviewedBy = rev.actorName;
      item.reviewedAt = nextData.updatedAt;
      savePendingChanges(pending);

      appendSyncLog({
        action: 'approve',
        actor: rev.actorName,
        role: rev.role,
        submitter: item.submittedBy,
        dataVersion: nextVersion,
        summary: `批准「${item.submittedBy}」变更并发布 v${nextVersion}（${actualSummary}）`,
        note: item.note
      });
      return sendJson(res, 200, {
        ok: true,
        dataVersion: nextVersion,
        summary: actualSummary,
        message: `已批准并合并发布至 v${nextVersion}，全员将自动同步`
      });
    }

    if (req.method === 'POST' && pathname === '/api/review/reject') {
      const rev = verifyReviewer(req, ip);
      if (!rev.ok) return sendJson(res, rev.limited ? 429 : 403, { ok: false, error: rev.error });
      const body = await readJsonBody(req, 32 * 1024);
      const changeId = String(body.changeId || '').trim();
      const reason = String(body.reason || '').trim().slice(0, 120);
      const pending = loadPendingChanges();
      const item = pending.find((c) => c.id === changeId && c.status === 'pending');
      if (!item) return sendJson(res, 404, { ok: false, error: '该待审批记录不存在或已被处理' });

      item.status = 'rejected';
      item.reviewedBy = rev.actorName;
      item.rejectReason = reason;
      item.reviewedAt = new Date().toISOString();
      savePendingChanges(pending);

      appendSyncLog({
        action: 'reject',
        actor: rev.actorName,
        role: rev.role,
        submitter: item.submittedBy,
        dataVersion: loadTeamData().dataVersion || 0,
        summary: `驳回「${item.submittedBy}」变更（${item.summary}）`,
        note: reason || '未通过审核'
      });
      return sendJson(res, 200, { ok: true, message: '已驳回该变更申请' });
    }

    // 4. 成员拉取团队公告通知（只读）
    if (req.method === 'GET' && pathname === '/api/announcements') {
      const hasAdminHeader = Boolean(req.headers['x-admin-token']);
      if (hasAdminHeader) {
        const adm = verifyAdmin(req, ip);
        if (!adm.ok) return sendJson(res, adm.limited ? 429 : 403, { ok: false, error: '管理员密钥无效' });
      } else {
        const auth = verifyAuthorizedDevice(req, ip);
        if (!auth.ok) return sendJson(res, 403, auth);
      }
      const list = readJsonSafe(ANNOUNCEMENTS_FILE, []);
      return sendJson(res, 200, { ok: true, announcements: Array.isArray(list) ? list.slice(0, 30) : [] });
    }

    // 5. 成员或管理员拉取增量热更清单与发版历史
    if (req.method === 'GET' && pathname === '/api/patch/manifest') {
      const hasAdminHeader = Boolean(req.headers['x-admin-token']);
      if (hasAdminHeader) {
        const adm = verifyAdmin(req, ip);
        if (!adm.ok) return sendJson(res, adm.limited ? 429 : 403, { ok: false, error: '管理员密钥无效' });
      } else {
        const auth = verifyAuthorizedDevice(req, ip);
        if (!auth.ok) return sendJson(res, 403, auth);
      }
      const pm = loadPatchMeta();
      let history = readJsonSafe(PATCH_HISTORY_FILE, []);
      if (!Array.isArray(history)) history = [];
      if (history.length === 0 && pm && pm.appVersion && pm.fileName) {
        history = [
          {
            version: pm.appVersion,
            changelog: pm.changelog || '',
            size: Number(pm.size || 0),
            sha256: pm.sha256 || '',
            publishedAt: pm.updatedAt || ''
          }
        ];
      }
      return sendJson(res, 200, { ok: true, ...pm, history: history.slice(0, 30) });
    }
    if (req.method === 'GET' && pathname === '/api/patch/download') {
      const auth = verifyAuthorizedDevice(req, ip);
      if (!auth.ok) return sendJson(res, 403, auth);
      const pm = loadPatchMeta();
      const filePath = pm.fileName ? path.join(PATCH_DIR, path.basename(pm.fileName)) : '';
      if (!filePath || !fs.existsSync(filePath)) {
        return sendJson(res, 404, { ok: false, error: '暂无可用的热更新包' });
      }
      const stat = fs.statSync(filePath);
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': stat.size,
        'X-Patch-Sha256': pm.sha256 || ''
      });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    // ==================== 管理员专用接口 (X-Admin-Token) ====================
    if (pathname.startsWith('/api/admin/')) {
      const adm = verifyAdmin(req, ip);
      if (!adm.ok) {
        if (adm.limited) {
          return sendJson(res, 429, { ok: false, error: '管理员密钥尝试次数过多，请 15 分钟后再试' });
        }
        return sendJson(res, 403, { ok: false, error: '管理员密钥无效' });
      }

      if (req.method === 'GET' && pathname === '/api/admin/devices') {
        const list = loadDevices().map(({ deviceToken, ...safe }) => safe);
        return sendJson(res, 200, { ok: true, devices: list });
      }

      if (req.method === 'POST' && pathname === '/api/admin/devices/approve') {
        const body = await readJsonBody(req, 32 * 1024);
        const deviceId = String(body.deviceId || '').trim();
        const devices = loadDevices();
        const dev = devices.find((d) => d.deviceId === deviceId);
        if (!dev) return sendJson(res, 404, { ok: false, error: '设备不存在' });
        dev.status = 'approved';
        dev.wipeTeamData = false;
        dev.deviceToken = crypto.randomBytes(24).toString('hex');
        dev.tokenClaimed = false;
        dev.approvedAt = new Date().toISOString();
        saveDevices(devices);
        return sendJson(res, 200, { ok: true, message: `已批准「${dev.memberName}」授权` });
      }

      if (req.method === 'POST' && pathname === '/api/admin/devices/revoke') {
        const body = await readJsonBody(req, 32 * 1024);
        const deviceId = String(body.deviceId || '').trim();
        const wipeTeamData = body.wipeTeamData !== false;
        const devices = loadDevices();
        const dev = devices.find((d) => d.deviceId === deviceId);
        if (!dev) return sendJson(res, 404, { ok: false, error: '设备不存在' });
        dev.status = 'revoked';
        dev.deviceToken = '';
        dev.wipeTeamData = wipeTeamData;
        saveDevices(devices);
        return sendJson(res, 200, { ok: true, message: `已吊销「${dev.memberName}」授权` });
      }

      if (req.method === 'POST' && pathname === '/api/admin/devices/delete') {
        const body = await readJsonBody(req, 32 * 1024);
        const deviceId = String(body.deviceId || '').trim();
        const devices = loadDevices().filter((d) => d.deviceId !== deviceId);
        saveDevices(devices);
        return sendJson(res, 200, { ok: true });
      }

      // 超级管理员专属：设置或取消二级管理员（二级管理员无权访问 /api/admin/*）
      if (req.method === 'POST' && pathname === '/api/admin/devices/role') {
        const body = await readJsonBody(req, 32 * 1024);
        const deviceId = String(body.deviceId || '').trim();
        const role = body.role === 'subadmin' ? 'subadmin' : 'member';
        const devices = loadDevices();
        const dev = devices.find((d) => d.deviceId === deviceId);
        if (!dev) return sendJson(res, 404, { ok: false, error: '设备不存在' });
        if (dev.status !== 'approved') {
          return sendJson(res, 400, { ok: false, error: '仅已授权设备可设为二级管理员' });
        }
        dev.role = role;
        saveDevices(devices);
        appendSyncLog({
          action: 'role',
          actor: '超级管理员',
          role: 'admin',
          dataVersion: loadTeamData().dataVersion || 0,
          summary: role === 'subadmin' ? `将「${dev.memberName}」设为二级管理员` : `取消「${dev.memberName}」的二级管理员权限`,
          note: dev.deviceId
        });
        return sendJson(res, 200, { ok: true, role, message: role === 'subadmin' ? `已将「${dev.memberName}」设为二级管理员` : `已取消「${dev.memberName}」二级管理员权限` });
      }

      // 管理员激活码管理（仅 X-Admin-Token 可访问）
      if (req.method === 'GET' && pathname === '/api/admin/codes') {
        return sendJson(res, 200, { ok: true, codes: loadCodes() });
      }

      if (req.method === 'POST' && pathname === '/api/admin/codes/create') {
        const body = await readJsonBody(req, 32 * 1024);
        const count = Math.max(1, Math.min(20, parseInt(body.count, 10) || 1));
        const note = String(body.note || '').trim().slice(0, 30);
        const codes = loadCodes();
        const created = [];
        const nowIso = new Date().toISOString();
        for (let i = 0; i < count; i++) {
          const code = generateActivationCode();
          const item = {
            code,
            note: count > 1 && note ? `${note}-${i + 1}` : note,
            status: 'unused', // unused | used | revoked
            createdAt: nowIso,
            usedByDeviceId: '',
            usedByName: '',
            usedAt: ''
          };
          codes.unshift(item);
          created.push(item);
        }
        saveCodes(codes);
        return sendJson(res, 200, { ok: true, created, total: codes.length });
      }

      if (req.method === 'POST' && pathname === '/api/admin/codes/delete') {
        const body = await readJsonBody(req, 32 * 1024);
        const target = normalizeActivationCode(body.code);
        const codes = loadCodes().filter((c) => c.code !== target);
        saveCodes(codes);
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && pathname === '/api/admin/team-data') {
        const body = await readJsonBody(req, 5 * 1024 * 1024);
        const opsBoard = body.opsBoard || (body.payload && body.payload.opsBoard);
        if (!opsBoard || typeof opsBoard !== 'object') {
          return sendJson(res, 400, { ok: false, error: '缺少 opsBoard 数据' });
        }
        const prev = loadTeamData();
        const nextVersion = (Number(prev.dataVersion) || 0) + 1;
        const nextData = {
          dataVersion: nextVersion,
          updatedAt: new Date().toISOString(),
          updatedBy: String(body.updatedBy || '管理员').slice(0, 30),
          note: String(body.note || '').slice(0, 120),
          opsBoard
        };
        writeJsonAtomic(TEAM_DATA_FILE, nextData);
        appendSyncLog({
          action: 'publish',
          actor: nextData.updatedBy || '超级管理员',
          role: 'admin',
          dataVersion: nextVersion,
          summary: `管理员全量发布工作空间 v${nextVersion}`,
          note: nextData.note
        });
        // 保留最近 10 份历史快照防误发（按版本号数字排序，避免 v10 排在 v2 前）
        writeJsonAtomic(path.join(SNAPSHOT_DIR, `team-v${nextVersion}.json`), nextData);
        const parseSnapVer = (f) => {
          const m = f.match(/team-v(\d+)\.json$/);
          return m ? Number(m[1]) : 0;
        };
        const snaps = fs
          .readdirSync(SNAPSHOT_DIR)
          .filter((f) => f.endsWith('.json'))
          .sort((a, b) => parseSnapVer(a) - parseSnapVer(b));
        while (snaps.length > 10) {
          try {
            fs.unlinkSync(path.join(SNAPSHOT_DIR, snaps.shift()));
          } catch {}
        }
        return sendJson(res, 200, { ok: true, dataVersion: nextVersion, updatedAt: nextData.updatedAt });
      }

      if (req.method === 'POST' && pathname === '/api/admin/announcements') {
        const body = await readJsonBody(req, 32 * 1024);
        const title = String(body.title || '').trim().slice(0, 80);
        const content = String(body.content || '').trim().slice(0, 500);
        const level = ['info', 'important', 'urgent'].includes(body.level) ? body.level : 'info';
        const author = String(body.author || '超级管理员').trim().slice(0, 30);
        if (!title) return sendJson(res, 400, { ok: false, error: '请填写公告标题' });
        const list = readJsonSafe(ANNOUNCEMENTS_FILE, []);
        const item = {
          id: `ann_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          title,
          content,
          level,
          author,
          createdAt: new Date().toISOString()
        };
        const next = [item, ...(Array.isArray(list) ? list : [])].slice(0, 30);
        writeJsonAtomic(ANNOUNCEMENTS_FILE, next);
        appendSyncLog({
          action: 'announcement',
          actor: author,
          role: 'admin',
          dataVersion: loadTeamData().dataVersion || 0,
          summary: `发布团队公告：${title}`,
          note: content.slice(0, 80)
        });
        return sendJson(res, 200, { ok: true, announcement: item });
      }

      if (req.method === 'POST' && pathname === '/api/admin/announcements/delete') {
        const body = await readJsonBody(req, 16 * 1024);
        const id = String(body.id || '').trim();
        const list = readJsonSafe(ANNOUNCEMENTS_FILE, []);
        const next = (Array.isArray(list) ? list : []).filter((a) => a.id !== id);
        writeJsonAtomic(ANNOUNCEMENTS_FILE, next);
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && pathname === '/api/admin/patch') {
        const appVersion = String(req.headers['x-patch-version'] || '').trim();
        const changelog = decodeURIComponent(String(req.headers['x-patch-changelog'] || ''));
        if (!/^\d{1,9}\.\d{1,9}\.\d{1,9}(?:\.\d{1,9})?$/.test(appVersion)) return sendJson(res, 400, { ok: false, error: '更新版本号无效' });
        const zipBuf = await readBody(req, 20 * 1024 * 1024);
        if (zipBuf.length < 64 || zipBuf.readUInt32LE(0) !== 0x04034b50) return sendJson(res, 400, { ok: false, error: '更新包不是 ZIP 文件' });
        const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');
        const safeVer = appVersion;
        const fileName = `orbit-patch-${safeVer}.zip`;
        const previous = readJsonSafe(PATCH_META_FILE, null);
        if (previous?.appVersion) {
          const a = safeVer.split('.').map(Number), b = String(previous.appVersion).split('.').map(Number);
          let cmp = 0;
          for (let i = 0; i < Math.max(a.length, b.length); i++) {
            cmp = (a[i] || 0) - (b[i] || 0); if (cmp !== 0) break;
          }
          if (cmp <= 0) return sendJson(res, 409, { ok: false, error: '更新版本必须高于当前版本' });
        }
        const patchPath = path.join(PATCH_DIR, fileName);
        if (fs.existsSync(patchPath)) return sendJson(res, 409, { ok: false, error: '该版本文件已存在，不允许覆盖' });
        const uploadTemp = `${patchPath}.tmp-${crypto.randomBytes(8).toString('hex')}`;
        fs.writeFileSync(uploadTemp, zipBuf, { flag: 'wx' });
        fs.renameSync(uploadTemp, patchPath);
        const meta = {
          appVersion: safeVer,
          changelog,
          sha256,
          fileName,
          size: zipBuf.length,
          updatedAt: new Date().toISOString()
        };
        writeJsonAtomic(PATCH_META_FILE, meta);
        let history = readJsonSafe(PATCH_HISTORY_FILE, []);
        if (!Array.isArray(history)) history = [];
        history = history.filter((h) => h && h.version !== safeVer);
        history.unshift({
          version: safeVer,
          changelog,
          size: zipBuf.length,
          sha256,
          publishedAt: meta.updatedAt
        });
        writeJsonAtomic(PATCH_HISTORY_FILE, history.slice(0, 30));
        appendSyncLog({
          action: 'patch',
          actor: '超级管理员',
          role: 'admin',
          dataVersion: loadTeamData().dataVersion || 0,
          summary: `发布程序热更新 v${safeVer}（${Math.max(1, Math.round(zipBuf.length / 1024))} KB）`,
          note: changelog
        });
        return sendJson(res, 200, { ok: true, ...meta, history: history.slice(0, 30) });
      }
    }

    return sendJson(res, 404, { ok: false, error: 'Not Found' });
  } catch (err) {
    if (err && err.statusCode === 400) {
      return sendJson(res, 400, { ok: false, error: '请求体 JSON 格式不正确' });
    }
    if (err && err.message === 'PAYLOAD_TOO_LARGE') {
      return sendJson(res, 413, { ok: false, error: '上传数据包体积超出限制' });
    }
    console.error('[ORBIT Server Error]', err);
    return sendJson(res, 500, { ok: false, error: err.message || 'Internal Server Error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[ORBIT Team Server] Listening on http://${HOST}:${PORT}`);
});
