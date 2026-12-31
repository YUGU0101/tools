const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

let electronApp = null;
let electronSafeStorage = null;
try {
  const electron = require('electron');
  electronApp = electron.app || null;
  electronSafeStorage = electron.safeStorage || null;
} catch {
  // 允许在纯 Node 单元测试环境中加载 VaultStore
}

const MULTI_PART_TLDS = new Set([
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'ac.cn',
  'co.uk', 'org.uk', 'ac.uk', 'co.jp', 'ne.jp', 'or.jp',
  'com.hk', 'com.tw', 'com.au', 'com.sg', 'co.kr', 'com.br'
]);

const GENERIC_ENTRY_SEGMENTS = new Set([
  'login', 'signin', 'sign-in', 'logout', 'signout', 'auth', 'oauth', 'oauth2', 'sso',
  'index', 'home', 'main', 'default', 'portal', 'user', 'users', 'account', 'accounts',
  'session', 'register', 'signup', 'sign-up', 'api', 'static', 'assets', 'public',
  'page', 'pages', 'web', 'app'
]);

function isIpOrLocalHost(host) {
  if (!host) return false;
  return host === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
}

function extractAppPrefix(pathname) {
  const segs = String(pathname || '').split('/').filter(Boolean);
  if (segs.length === 0) return '';
  const first = segs[0].toLowerCase();
  if (!first || first.includes('.') || GENERIC_ENTRY_SEGMENTS.has(first)) return '';
  return `/${first}`;
}

function normalizeMatchScope(scope) {
  return scope === 'app' || scope === 'origin' || scope === 'host' ? scope : '';
}

function parseSiteIdentity(inputUrl, matchScope = '') {
  const scope = normalizeMatchScope(matchScope);
  if (!inputUrl) {
    return { host: '', port: '', hostPort: '', appPrefix: '', isIp: false, scope, effectiveScope: scope || 'origin', siteKey: '' };
  }
  let raw = String(inputUrl).trim();
  if (!raw) {
    return { host: '', port: '', hostPort: '', appPrefix: '', isIp: false, scope, effectiveScope: scope || 'origin', siteKey: '' };
  }
  if (!/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(raw)) {
    raw = 'https://' + raw;
  }
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const isIp = isIpOrLocalHost(host);
    const rawPort = parsed.port || '';
    const isDefaultPort = (parsed.protocol === 'http:' && rawPort === '80') || (parsed.protocol === 'https:' && rawPort === '443');
    const port = isDefaultPort ? '' : rawPort;
    const hostPort = port ? `${host}:${port}` : host;
    const appPrefix = extractAppPrefix(parsed.pathname);
    const effectiveScope = scope || (appPrefix ? 'app' : 'origin');
    const siteKey =
      effectiveScope === 'host' ? host : effectiveScope === 'app' && appPrefix ? `${hostPort}${appPrefix}` : hostPort;
    return { host, port, hostPort, appPrefix, isIp, scope, effectiveScope, siteKey };
  } catch {
    const host = normalizeHost(inputUrl);
    const isIp = isIpOrLocalHost(host);
    return { host, port: '', hostPort: host, appPrefix: '', isIp, scope, effectiveScope: scope || 'origin', siteKey: host };
  }
}

function normalizeHost(inputUrl) {
  if (!inputUrl) return '';
  let raw = String(inputUrl).trim();
  if (!raw) return '';
  if (!/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(raw)) {
    raw = 'https://' + raw;
  }
  try {
    const parsed = new URL(raw);
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return raw.toLowerCase().replace(/^www\./, '').split('/')[0];
  }
}

function getRootDomain(host) {
  if (!host) return '';
  if (host === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    return host;
  }
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join('.');
  if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

let cachedFallbackKey = null;
function getFallbackKey() {
  if (cachedFallbackKey) return cachedFallbackKey;
  const seed = `${os.hostname()}|${os.userInfo().username}|VaultBrowser-LocalKey-v1`;
  cachedFallbackKey = crypto.scryptSync(seed, 'vault-browser-salt-2026', 32);
  return cachedFallbackKey;
}

function encryptText(plainText, safeStorageRef = electronSafeStorage) {
  if (safeStorageRef && safeStorageRef.isEncryptionAvailable()) {
    const encrypted = safeStorageRef.encryptString(plainText);
    return Buffer.concat([Buffer.from('SAFE:'), encrypted]);
  }
  const key = getFallbackKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from('AES1:'), iv, tag, enc]);
}

function decryptBuffer(buf, safeStorageRef = electronSafeStorage) {
  if (!buf || buf.length < 5) {
    throw new Error('Invalid vault file');
  }
  const prefix = buf.subarray(0, 5).toString('utf8');
  const payload = buf.subarray(5);
  if (prefix === 'SAFE:') {
    if (!safeStorageRef) throw new Error('safeStorage unavailable');
    return safeStorageRef.decryptString(payload);
  }
  if (prefix === 'AES1:') {
    const key = getFallbackKey();
    const iv = payload.subarray(0, 12);
    const tag = payload.subarray(12, 28);
    const data = payload.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }
  // 兼容纯 JSON（极少数恢复场景）
  return buf.toString('utf8');
}

function parseCSV(csvText) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function maskAccount(acc) {
  if (!acc) return null;
  const { password, totpSecret, ...rest } = acc;
  return { ...rest, hasPassword: Boolean(password), hasTotp: Boolean(totpSecret) };
}

// ==================== RFC 6238 TOTP / 2FA 离线算法（零依赖） ====================
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function extractTotpSecret(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return '';
  if (/^otpauth:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      return (u.searchParams.get('secret') || '').replace(/[\s-]/g, '').toUpperCase();
    } catch {
      return '';
    }
  }
  return raw.replace(/[\s-]/g, '').toUpperCase();
}

function encodeBase32(buf) {
  let bits = '';
  for (const byte of buf) {
    bits += byte.toString(2).padStart(8, '0');
  }
  let out = '';
  for (let i = 0; i < bits.length; i += 5) {
    const chunk = bits.slice(i, i + 5).padEnd(5, '0');
    out += BASE32_ALPHABET[parseInt(chunk, 2)];
  }
  return out;
}

function readProtobufVarint(buf, offset) {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  while (pos < buf.length) {
    const byte = buf[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: Number(result), bigValue: result, next: pos };
    }
    shift += 7n;
    // Protobuf 规范中负数 int32/int64 固定编码为 10 字节（第 10 字节 shift === 63n）
    if (shift > 63n) throw new Error('Protobuf varint 溢出');
  }
  throw new Error('Protobuf 数据不完整');
}

function skipProtobufField(buf, offset, wireType) {
  if (wireType === 0) return readProtobufVarint(buf, offset).next;
  if (wireType === 1) return offset + 8;
  if (wireType === 2) {
    const len = readProtobufVarint(buf, offset);
    return len.next + len.value;
  }
  if (wireType === 5) return offset + 4;
  throw new Error(`不支持的 Protobuf wireType: ${wireType}`);
}

function parseOtpParametersProto(buf) {
  let pos = 0;
  let secretBuf = null;
  let name = '';
  let issuer = '';
  let algoCode = 1;
  let digitsCode = 1;
  let typeCode = 2;

  while (pos < buf.length) {
    const tag = readProtobufVarint(buf, pos);
    pos = tag.next;
    const fieldNum = tag.value >>> 3;
    const wireType = tag.value & 7;

    if (fieldNum === 1 && wireType === 2) {
      const len = readProtobufVarint(buf, pos);
      secretBuf = buf.subarray(len.next, len.next + len.value);
      pos = len.next + len.value;
    } else if (fieldNum === 2 && wireType === 2) {
      const len = readProtobufVarint(buf, pos);
      name = buf.subarray(len.next, len.next + len.value).toString('utf8');
      pos = len.next + len.value;
    } else if (fieldNum === 3 && wireType === 2) {
      const len = readProtobufVarint(buf, pos);
      issuer = buf.subarray(len.next, len.next + len.value).toString('utf8');
      pos = len.next + len.value;
    } else if (fieldNum === 4 && wireType === 0) {
      const v = readProtobufVarint(buf, pos);
      algoCode = v.value;
      pos = v.next;
    } else if (fieldNum === 5 && wireType === 0) {
      const v = readProtobufVarint(buf, pos);
      digitsCode = v.value;
      pos = v.next;
    } else if (fieldNum === 6 && wireType === 0) {
      const v = readProtobufVarint(buf, pos);
      typeCode = v.value;
      pos = v.next;
    } else {
      pos = skipProtobufField(buf, pos, wireType);
    }
  }

  if (!secretBuf || secretBuf.length === 0) return null;
  const secret = encodeBase32(secretBuf);
  const algoMap = { 1: 'SHA1', 2: 'SHA256', 3: 'SHA512' };
  let cleanIssuer = issuer.trim();
  let cleanUser = name.trim();
  if (cleanUser.includes(':')) {
    const idx = cleanUser.indexOf(':');
    const prefix = cleanUser.slice(0, idx).trim();
    const rest = cleanUser.slice(idx + 1).trim();
    if (!cleanIssuer && prefix) cleanIssuer = prefix;
    if (rest) cleanUser = rest;
  }
  return {
    issuer: cleanIssuer || cleanUser || '2FA 账号',
    name: name.trim(),
    username: cleanUser,
    secret,
    algorithm: algoMap[algoCode] || 'SHA1',
    period: 30,
    digits: digitsCode === 2 ? 8 : 6,
    type: typeCode === 1 ? 'HOTP' : 'TOTP'
  };
}

// 解析 Google Authenticator 导出链接 (otpauth-migration://offline?data=...) 或标准 otpauth://totp/...
function parseOtpMigrationUri(rawUri) {
  const text = String(rawUri || '').trim();
  if (!text) throw new Error('请输入或扫描二维码内容');

  // 1. 支持单条标准 otpauth://totp/...
  if (/^otpauth:\/\/totp\//i.test(text)) {
    const u = new URL(text);
    const secret = extractTotpSecret(text);
    if (!secret) throw new Error('未在链接中找到有效的 secret 参数');
    const rawLabel = decodeURIComponent(u.pathname.replace(/^\/+/, ''));
    let issuer = (u.searchParams.get('issuer') || '').trim();
    let username = rawLabel;
    if (rawLabel.includes(':')) {
      const idx = rawLabel.indexOf(':');
      if (!issuer) issuer = rawLabel.slice(0, idx).trim();
      username = rawLabel.slice(idx + 1).trim();
    }
    const rawAlgo = String(u.searchParams.get('algorithm') || 'SHA1').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const algorithm = ['SHA1', 'SHA256', 'SHA512'].includes(rawAlgo) ? rawAlgo : 'SHA1';
    const rawPeriod = Number(u.searchParams.get('period') || 30);
    const period = Number.isFinite(rawPeriod) && rawPeriod >= 10 && rawPeriod <= 300 ? Math.round(rawPeriod) : 30;
    return [
      {
        issuer: issuer || username || '2FA 账号',
        name: rawLabel,
        username,
        secret,
        algorithm,
        period,
        digits: Number(u.searchParams.get('digits')) === 8 ? 8 : 6,
        type: 'TOTP'
      }
    ];
  }

  // 2. 识别微信小程序「动态密码验证器」私有加密格式，给出清晰指引
  if (/^otpauth-migration:\/\/wxauth-offline/i.test(text)) {
    throw new Error(
      '检测到这是微信小程序「动态密码验证器」的私有 PIN 加密离线码，仅限该小程序内部扫码导入。请在小程序里点开单个账号查看「明文密钥」或导出标准 Google Authenticator 二维码后再导入。'
    );
  }

  // 3. 支持 Google Authenticator 批量导出格式 otpauth-migration://offline?data=...
  if (/^otpauth-migration:\/\//i.test(text)) {
    const u = new URL(text);
    const dataParam = u.searchParams.get('data');
    if (!dataParam) throw new Error('未找到 Google Authenticator 导出的 data 参数');
    // 兼容 URL 中 '+' 被空格替换的情况
    const normalizedB64 = dataParam.replace(/ /g, '+');
    const payloadBuf = Buffer.from(normalizedB64, 'base64');
    if (payloadBuf.length === 0) throw new Error('导出数据 Base64 解码为空');

    const results = [];
    let pos = 0;
    while (pos < payloadBuf.length) {
      const tag = readProtobufVarint(payloadBuf, pos);
      pos = tag.next;
      const fieldNum = tag.value >>> 3;
      const wireType = tag.value & 7;
      if (fieldNum === 1 && wireType === 2) {
        const len = readProtobufVarint(payloadBuf, pos);
        const subBuf = payloadBuf.subarray(len.next, len.next + len.value);
        pos = len.next + len.value;
        const parsed = parseOtpParametersProto(subBuf);
        if (parsed) results.push(parsed);
      } else {
        pos = skipProtobufField(payloadBuf, pos, wireType);
      }
    }
    if (results.length === 0) {
      throw new Error('未在 Google Authenticator 导出数据中解析到任何 2FA 账号');
    }
    return results;
  }

  throw new Error('不支持的格式：请上传 Google Authenticator 导出二维码或 otpauth:// 链接');
}

function decodeBase32(base32Str) {
  const clean = String(base32Str || '').replace(/=+$/g, '').replace(/[\s-]/g, '').toUpperCase();
  let bits = '';
  for (const ch of clean) {
    const val = BASE32_ALPHABET.indexOf(ch);
    if (val === -1) throw new Error('无效的 Base32 2FA 密钥');
    bits += val.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function normalizeTotpParams(rawSecret, period, digits, algorithm) {
  let p = Number(period) || 30;
  let d = Number(digits) === 8 ? 8 : 6;
  let a = String(algorithm || 'SHA1').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!['SHA1', 'SHA256', 'SHA512'].includes(a)) a = 'SHA1';

  const raw = String(rawSecret || '').trim();
  if (/^otpauth:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      const up = Number(u.searchParams.get('period'));
      if (Number.isFinite(up) && up >= 10 && up <= 300) p = Math.round(up);
      if (Number(u.searchParams.get('digits')) === 8) d = 8;
      const ua = String(u.searchParams.get('algorithm') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (['SHA1', 'SHA256', 'SHA512'].includes(ua)) a = ua;
    } catch {}
  }
  if (!Number.isFinite(p) || p < 10 || p > 300) p = 30;
  return { period: p, digits: d, algorithm: a };
}

function generateTotp(rawSecret, nowMs = Date.now(), period = 30, digits = 6, algorithm = 'SHA1') {
  const secret = extractTotpSecret(rawSecret);
  if (!secret) throw new Error('未配置 2FA 密钥');
  const key = decodeBase32(secret);
  if (key.length === 0) throw new Error('2FA 密钥格式无效');
  const params = normalizeTotpParams(rawSecret, period, digits, algorithm);
  const counter = Math.floor(nowMs / 1000 / params.period);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const hmacAlgo = params.algorithm.toLowerCase();
  const hmac = crypto.createHmac(hmacAlgo, key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binCode =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const mod = 10 ** params.digits;
  const code = String(binCode % mod).padStart(params.digits, '0');
  const remainingSec = params.period - (Math.floor(nowMs / 1000) % params.period);
  return { code, remainingSec, period: params.period, digits: params.digits, algorithm: params.algorithm };
}

const COMMON_WEAK_PASSWORDS = new Set([
  '123456', '12345678', '123456789', '1234567890', 'password', 'qwerty', 'abc123',
  '111111', '000000', 'admin', 'admin123', 'root', 'root123', '888888', '666666', 'iloveyou'
]);

function evaluatePasswordStrength(pw) {
  const s = String(pw || '');
  if (!s) return { weak: true, reason: '空密码' };
  if (COMMON_WEAK_PASSWORDS.has(s.toLowerCase())) return { weak: true, reason: '常见弱口令' };
  if (s.length < 8) return { weak: true, reason: `长度仅 ${s.length} 位（建议至少 8 位）` };
  let kinds = 0;
  if (/[a-z]/.test(s)) kinds++;
  if (/[A-Z]/.test(s)) kinds++;
  if (/\d/.test(s)) kinds++;
  if (/[^a-zA-Z0-9]/.test(s)) kinds++;
  if (kinds <= 1) return { weak: true, reason: '仅包含单一字符类型（纯数字或纯字母）' };
  return { weak: false, reason: '' };
}

function writeRollingBackup(file) {
  if (!fs.existsSync(file)) return;
  const target = file + '.bak';
  const staged = `${target}.tmp-${crypto.randomBytes(6).toString('hex')}`;
  try {
    fs.copyFileSync(file, staged, fs.constants.COPYFILE_EXCL);
    fs.renameSync(staged, target);
  } finally { if (fs.existsSync(staged)) fs.unlinkSync(staged); }
}

// 恢复仅针对指定的 ORBIT 数据文件，必须先解密并校验备份内容。
function recoveryError(message, filePath, cause) {
  const err = new Error(message, { cause });
  err.recoveryFile = filePath;
  return err;
}
function validateRecoveryBytes(bytes, filePath, safeStorageRef = electronSafeStorage) {
  const data = JSON.parse(decryptBuffer(bytes, safeStorageRef));
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('备份内容结构无效');
  if (path.basename(filePath) === 'vault-data.enc') {
    if (!Array.isArray(data.accounts) || !Array.isArray(data.bookmarks)) throw new Error('密码库备份内容结构无效');
  } else if (path.basename(filePath) === 'browser-state.enc') {
    if (!Array.isArray(data.history) || !data.settings || typeof data.settings !== 'object') throw new Error('浏览器状态备份内容结构无效');
  } else throw new Error('未知 ORBIT 数据文件');
  return bytes;
}
function inspectRecoveryBackup(filePath, safeStorageRef = electronSafeStorage) {
  const backup = filePath + '.bak';
  const bytes = validateRecoveryBytes(fs.readFileSync(backup), filePath, safeStorageRef);
  return { size: bytes.length, modifiedAt: fs.statSync(backup).mtime.toISOString() };
}
function restoreRecoveryBackup(filePath, safeStorageRef = electronSafeStorage) {
  const bytes = validateRecoveryBytes(fs.readFileSync(filePath + '.bak'), filePath, safeStorageRef);
  const suffix = crypto.randomBytes(6).toString('hex');
  const preserved = `${filePath}.recovery-${Date.now()}-${suffix}`;
  const tmp = `${filePath}.restore-${suffix}`;
  if (fs.existsSync(filePath)) fs.copyFileSync(filePath, preserved, fs.constants.COPYFILE_EXCL);
  try {
    fs.writeFileSync(tmp, bytes, {flag:'wx'});
    fs.renameSync(tmp, filePath);
  } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
  return { preserved };
}

class VaultStore {
  constructor(options = {}) {
    const baseDir = options.userDataDir || (electronApp ? electronApp.getPath('userData') : os.tmpdir());
    this.safeStorageRef = options.safeStorage !== undefined ? options.safeStorage : electronSafeStorage;
    this.filePath = path.join(baseDir, 'vault-data.enc');
    this.stateFilePath = path.join(baseDir, 'browser-state.enc');

    this.data = this._defaultVaultData();
    this.stateData = this._defaultStateData();
    this.encryptionMode = 'unknown';

    this._stateSaveTimer = null;
    this._stateWriteChain = Promise.resolve();
    this._stateDirty = false;
    this._stateRevision = 0;
    this._statePending = false;
    this._pwFailCount = 0;
    this._pwLockUntil = 0;

    this.load();
  }

  _defaultVaultData() {
    return {
      version: 2,
      bookmarksPresetVersion: 2,
      accounts: [],
      bookmarks: [
        { id: 'bm-google', title: 'Google 谷歌', url: 'https://www.google.com', folder: '常用' },
        { id: 'bm-baidu', title: '百度', url: 'https://www.baidu.com', folder: '常用' },
        { id: 'bm-github', title: 'GitHub', url: 'https://github.com', folder: '常用' }
      ],
      bookmarkFolders: [],
      siteAliases: {}, // siteKey(host) -> 自定义网站分组备注名
      trustedCertHosts: {}, // host -> { fingerprint, addedAt }
      vaultSecurity: {
        passHash: '',
        passSalt: ''
      }
    };
  }

  _defaultStateData() {
    return {
      version: 1,
      history: [],
      notes: '',
      lastSessionTabs: [],
      sitePrefs: {}, // host -> { zoomFactor?: number, darkReader?: boolean }
      downloads: [],
      adBlockWhitelist: [],
      workspaces: [
        { id: 'ws-default', name: '工作空间', icon: '✦', pinned: true },
        { id: 'ws-work', name: '工作', icon: '💼' },
        { id: 'ws-dev', name: '开发', icon: '💻' }
      ],
      webPanels: [
        { id: 'wp-deepseek', title: 'DeepSeek', url: 'https://chat.deepseek.com', icon: '🤖' },
        { id: 'wp-workbuddy', title: 'WorkBuddy', url: 'https://www.codebuddy.cn/work', icon: '✨' },
        { id: 'wp-translate', title: '必应翻译', url: 'https://www.bing.com/translator', icon: '🌐' },
        { id: 'wp-wxfile', title: '微信传文件', url: 'https://filehelper.weixin.qq.com', icon: '📁' }
      ],
      zappedSelectors: {}, // host -> string[]
      opsBoard: {
        groups: ['常用在线文档', '业务与堡垒机', '排查手册'],
        items: [],
        todos: [],
        snippets: [
          {
            id: 'sn-port',
            title: '查看端口占用进程',
            category: 'Linux',
            content: 'ss -tulnp | grep :8080',
            note: '替换端口号快速定位占用服务'
          },
          {
            id: 'sn-disk',
            title: '查看磁盘与大目录占用',
            category: 'Linux',
            content: 'df -h && du -sh /* 2>/dev/null | sort -hr | head -n 10',
            note: '排查磁盘满告警'
          },
          {
            id: 'sn-log',
            title: '实时追踪错误日志',
            category: 'Linux',
            content: 'tail -n 200 -f app.log | grep -i --color=auto "error\\|exception"',
            note: '高亮过滤异常栈'
          }
        ]
      },
      settings: {
        searchEngine: 'bing',
        autoSavePrompt: true,
        vaultLockTimeoutMin: 15,
        restoreSession: false,
        hibernateIdleMin: 0,
        lazyRestoreTabs: false,
        hibernateUserCustomized: false,
        adBlockEnabled: true,
        mouseGesturesEnabled: true,
        screenshotShortcut: 'Ctrl+Shift+X',
        screenshotLongShortcut: 'Ctrl+Shift+Q',
        screenshotDefaultAction: 'desktop',
        offWorkEnabled: true,
        offWorkTime: '18:00',
        offWorkWeekends: true,
        workspaceNickname: '运维工作台',
        punchReminderEnabled: true,
        punchReminderLeadMin: 30,
        punchReminderUrl: 'http://192.0.0.48:8018/Frame.aspx',
        defaultZoom: 1,
        newTabMode: 'blank',
        newTabCustomUrl: '',
        clipboardClearSec: 30
      },
      teamAuth: {
        serverUrl: '',
        requireAuth: false,
        memberName: '',
        deviceToken: '',
        status: 'standalone', // standalone | pending | approved | revoked
        lastVerifiedAt: 0,
        lastSyncAt: 0,
        lastDataVersion: 0,
        adminToken: ''
      }
    };
  }

  load() {
    this.encryptionMode =
      this.safeStorageRef && this.safeStorageRef.isEncryptionAvailable()
        ? 'Windows DPAPI (safeStorage)'
        : 'AES-256-GCM (本地密钥)';

    let legacyStateFromVault = null;

    // 1. 加载核心加密密码库
    if (!fs.existsSync(this.filePath)) {
      this.saveVault();
    } else {
      try {
        const raw = fs.readFileSync(this.filePath);
        const text = decryptBuffer(raw, this.safeStorageRef);
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid vault data');
        const def = this._defaultVaultData();
        this.data = {
          ...def,
          ...parsed,
          accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
          bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : def.bookmarks,
          bookmarkFolders: Array.isArray(parsed.bookmarkFolders) ? parsed.bookmarkFolders : [],
          siteAliases:
            parsed.siteAliases && typeof parsed.siteAliases === 'object' ? parsed.siteAliases : {},
          trustedCertHosts:
            parsed.trustedCertHosts && typeof parsed.trustedCertHosts === 'object' ? parsed.trustedCertHosts : {},
          vaultSecurity: {
            ...def.vaultSecurity,
            ...(parsed.vaultSecurity || {})
          }
        };

        // 兼容旧版：如果 vault-data.enc 中含历史/便签/设置，留待迁入独立状态文件
        if (parsed.history || parsed.notes || parsed.settings) {
          legacyStateFromVault = {
            history: Array.isArray(parsed.history) ? parsed.history : [],
            notes: typeof parsed.notes === 'string' ? parsed.notes : '',
            settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {}
          };
        }

        // 无损合并预设书签：保留老用户原有自定义书签，仅补齐缺失的预设
        if ((parsed.bookmarksPresetVersion || 1) < 2) {
          const existingUrls = new Set(this.data.bookmarks.map((b) => b.url));
          for (const preset of def.bookmarks) {
            if (!existingUrls.has(preset.url)) {
              this.data.bookmarks.push(preset);
            }
          }
          this.data.bookmarksPresetVersion = 2;
          this.saveVault();
        }
      } catch (err) {
        console.error('Failed to load vault:', err);
        // 不自动覆盖无法解密的原文件或滚动备份，等待用户恢复。
        throw recoveryError('密码库无法读取，原始文件已保留。请检查 Windows 用户及加密备份后恢复。', this.filePath, err);
      }
    }

    // 2. 加载独立的高频浏览状态文件（历史、便签、设置、上次会话）
    const defState = this._defaultStateData();
    if (fs.existsSync(this.stateFilePath)) {
      try {
        const raw = fs.readFileSync(this.stateFilePath);
        const text = decryptBuffer(raw, this.safeStorageRef);
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid browser state');
        this.stateData = {
          ...defState,
          ...parsed,
          history: Array.isArray(parsed.history) ? parsed.history : [],
          notes: typeof parsed.notes === 'string' ? parsed.notes : '',
          lastSessionTabs: Array.isArray(parsed.lastSessionTabs) ? parsed.lastSessionTabs : [],
          sitePrefs: parsed.sitePrefs && typeof parsed.sitePrefs === 'object' ? parsed.sitePrefs : {},
          downloads: Array.isArray(parsed.downloads) ? parsed.downloads : [],
          adBlockWhitelist: Array.isArray(parsed.adBlockWhitelist) ? parsed.adBlockWhitelist : [],
          workspaces:
            Array.isArray(parsed.workspaces) && parsed.workspaces.length > 0
              ? parsed.workspaces
              : defState.workspaces,
          webPanels: (() => {
            const existing =
              Array.isArray(parsed.webPanels) && parsed.webPanels.length > 0
                ? [...parsed.webPanels]
                : [...defState.webPanels];
            const hasWb = existing.some(
              (p) => p && (p.id === 'wp-workbuddy' || /workbuddy|codebuddy\.cn\/work/i.test(`${p.title || ''} ${p.url || ''}`))
            );
            if (!parsed.workbuddyPanelMigrated && !hasWb) {
              existing.splice(Math.min(1, existing.length), 0, {
                id: 'wp-workbuddy',
                title: 'WorkBuddy',
                url: 'https://www.codebuddy.cn/work',
                icon: '✨'
              });
            }
            return existing;
          })(),
          workbuddyPanelMigrated: true,
          zappedSelectors:
            parsed.zappedSelectors && typeof parsed.zappedSelectors === 'object' ? parsed.zappedSelectors : {},
          opsBoard:
            parsed.opsBoard && typeof parsed.opsBoard === 'object'
              ? {
                  groups:
                    Array.isArray(parsed.opsBoard.groups) && parsed.opsBoard.groups.length > 0
                      ? parsed.opsBoard.groups
                      : defState.opsBoard.groups,
                  items: Array.isArray(parsed.opsBoard.items) ? parsed.opsBoard.items : [],
                  todos: Array.isArray(parsed.opsBoard.todos) ? parsed.opsBoard.todos : [],
                  snippets: Array.isArray(parsed.opsBoard.snippets)
                    ? parsed.opsBoard.snippets
                    : defState.opsBoard.snippets,
                  snippetCategories:
                    Array.isArray(parsed.opsBoard.snippetCategories) && parsed.opsBoard.snippetCategories.length > 0
                      ? parsed.opsBoard.snippetCategories
                      : ['Linux', 'SQL', 'Docker', '网络排查', '常用话术'],
                  releases: Array.isArray(parsed.opsBoard.releases) ? parsed.opsBoard.releases : [],
                  contacts: Array.isArray(parsed.opsBoard.contacts) ? parsed.opsBoard.contacts : [],
                  kbEntries: Array.isArray(parsed.opsBoard.kbEntries) ? parsed.opsBoard.kbEntries : null,
                  serverSystems:
                    Array.isArray(parsed.opsBoard.serverSystems) && parsed.opsBoard.serverSystems.length > 0
                      ? parsed.opsBoard.serverSystems
                      : ['维修资金系统', '监管平台', '数据库/中间件', '前置机/堡垒机', '其他系统'],
                  servers: Array.isArray(parsed.opsBoard.servers) ? parsed.opsBoard.servers : [],
                  easels: Array.isArray(parsed.opsBoard.easels) ? parsed.opsBoard.easels : []
                }
              : defState.opsBoard,
          settings: (() => {
            const merged = {
              ...defState.settings,
              ...(parsed.settings || {})
            };
            // 一次性将历史默认 15 分钟自动休眠迁移为“不自动休眠”，用户手动调整过则完全保留
            if (!parsed.hibernateDefaultOffMigrated && !merged.hibernateUserCustomized && Number(merged.hibernateIdleMin) === 15) {
              merged.hibernateIdleMin = 0;
            }
            return merged;
          })(),
          hibernateDefaultOffMigrated: true,
          teamAuth: {
            ...defState.teamAuth,
            ...(parsed.teamAuth && typeof parsed.teamAuth === 'object' ? parsed.teamAuth : {})
          }
        };
      } catch (err) {
        console.error('Failed to load browser state:', err);
        throw recoveryError('浏览器状态无法读取，原始文件已保留。请检查 Windows 用户及工作空间备份后恢复。', this.stateFilePath, err);
      }
    } else if (legacyStateFromVault) {
      this.stateData = {
        ...defState,
        history: legacyStateFromVault.history,
        notes: legacyStateFromVault.notes,
        settings: {
          ...defState.settings,
          ...legacyStateFromVault.settings
        }
      };
      this.saveStateSync();
      // 清理旧字段以瘦身核心密码库（保留原 .bak 备份）
      delete this.data.history;
      delete this.data.notes;
      delete this.data.settings;
      this.data.version = 2;
      this.saveVault();
    } else {
      this.saveStateSync();
    }
  }

  // 核心密码库同步原子写入（保留 .bak 滚动备份）
  saveVault() {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const json = JSON.stringify(this.data, null, 2);
    const encrypted = encryptText(json, this.safeStorageRef);
    if (fs.existsSync(this.filePath)) {
      // 备份失败则停止写入，避免丢失最后一份可用数据。
      writeRollingBackup(this.filePath);
    }
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, encrypted);
    fs.renameSync(tmpPath, this.filePath);
  }

  // 兼容旧调用名
  save() {
    this.saveVault();
  }

  // 高频浏览状态防抖异步写入（不阻塞主进程，也不覆盖密码库 .bak）
  scheduleSaveState() {
    this._stateDirty = true;
    if (this._stateSaveTimer) clearTimeout(this._stateSaveTimer);
    this._stateSaveTimer = setTimeout(() => {
      this._stateSaveTimer = null;
      this._flushStateAsync();
    }, 300);
  }

  _flushStateAsync() {
    if (!this._stateDirty) return this._stateWriteChain;
    this._stateDirty = false;
    const snapshot = JSON.stringify(this.stateData);
    const encrypted = encryptText(snapshot, this.safeStorageRef);
    const revision = ++this._stateRevision;
    this._statePending = true;
    this._stateWriteChain = this._stateWriteChain.then(() => {
      if (revision !== this._stateRevision) return;
      this._writeStateBytes(encrypted);
      this._statePending = false;
    }).catch((err) => {
      if (revision === this._stateRevision) { this._stateDirty = true; this._statePending = false; }
      console.error('Failed to save browser state:', err);
    });
    return this._stateWriteChain;
  }

  _writeStateBytes(encrypted) {
    const dir = path.dirname(this.stateFilePath);
    fs.mkdirSync(dir, { recursive: true });
    // 备份和最终替换均在同一个同步提交内，避免退出时旧快照覆盖新快照。
    writeRollingBackup(this.stateFilePath);
    const tmpPath = `${this.stateFilePath}.tmp`;
    fs.writeFileSync(tmpPath, encrypted);
    fs.renameSync(tmpPath, this.stateFilePath);
  }

  saveStateSync() {
    if (this._stateSaveTimer) { clearTimeout(this._stateSaveTimer); this._stateSaveTimer = null; }
    ++this._stateRevision;
    this._writeStateBytes(encryptText(JSON.stringify(this.stateData), this.safeStorageRef));
    this._stateDirty = false;
    this._statePending = false;
  }

  // 应用退出前调用，确保挂起的状态变更落盘
  flush() {
    if (this._stateDirty || this._stateSaveTimer || this._statePending) {
      try {
        this.saveStateSync();
      } catch {}
    }
  }

  getInfo() {
    return {
      filePath: this.filePath,
      stateFilePath: this.stateFilePath,
      encryptionMode: this.encryptionMode,
      accountCount: this.data.accounts.length,
      bookmarkCount: this.data.bookmarks.length
    };
  }

  getAccountById(id) {
    return this.data.accounts.find((a) => a.id === id) || null;
  }

  _compareAccountOrder(a, b) {
    const aHas = typeof a.sortOrder === 'number' && Number.isFinite(a.sortOrder);
    const bHas = typeof b.sortOrder === 'number' && Number.isFinite(b.sortOrder);
    if (aHas && bHas && a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    if (aHas !== bHas) return aHas ? -1 : 1;
    return (b.lastUsedAt || b.updatedAt || 0) - (a.lastUsedAt || a.updatedAt || 0);
  }

  getSiteAliases() {
    return { ...(this.data.siteAliases || {}) };
  }

  setSiteAlias(siteKey, alias) {
    const key = String(siteKey || '').trim().toLowerCase();
    if (!key) return this.getSiteAliases();
    if (!this.data.siteAliases || typeof this.data.siteAliases !== 'object') {
      this.data.siteAliases = {};
    }
    const clean = String(alias || '').trim().slice(0, 40);
    if (clean) {
      this.data.siteAliases[key] = clean;
    } else {
      delete this.data.siteAliases[key];
    }
    this.saveVault();
    return this.getSiteAliases();
  }

  listAccounts(query = '') {
    const q = String(query || '').trim().toLowerCase();
    let list = [...this.data.accounts];
    if (q) {
      const aliases = this.data.siteAliases || {};
      list = list.filter((item) => {
        const hostKey = normalizeHost(item.url || item.domain);
        const siteAlias = hostKey && aliases[hostKey] ? String(aliases[hostKey]).toLowerCase() : '';
        return (
          (item.title && item.title.toLowerCase().includes(q)) ||
          (item.domain && item.domain.toLowerCase().includes(q)) ||
          (item.url && item.url.toLowerCase().includes(q)) ||
          (item.username && item.username.toLowerCase().includes(q)) ||
          (item.category && item.category.toLowerCase().includes(q)) ||
          (item.notes && item.notes.toLowerCase().includes(q)) ||
          (siteAlias && siteAlias.includes(q))
        );
      });
    }
    list.sort((a, b) => this._compareAccountOrder(a, b));
    return list;
  }

  listAccountsMasked(query = '') {
    return this.listAccounts(query).map(maskAccount);
  }

  matchAccountsByUrl(targetUrl) {
    const target = parseSiteIdentity(targetUrl);
    if (!target.host) return [];
    const root = getRootDomain(target.host);

    const exact = [];
    const sameOrigin = [];
    const relatedDomain = [];
    const sameHostOtherPort = [];

    for (const acc of this.data.accounts) {
      const accId = parseSiteIdentity(acc.url || acc.domain, acc.matchScope);
      if (!accId.host) continue;

      if (accId.scope === 'host') {
        if (accId.host === target.host) {
          exact.push({ ...acc, matchType: 'exact', siteKey: accId.siteKey });
        }
        continue;
      }

      if (accId.hostPort === target.hostPort) {
        if (
          accId.scope === 'origin' ||
          !accId.appPrefix ||
          !target.appPrefix ||
          accId.appPrefix === target.appPrefix
        ) {
          exact.push({ ...acc, matchType: 'exact', siteKey: accId.siteKey });
        } else {
          sameOrigin.push({ ...acc, matchType: 'origin', siteKey: accId.siteKey });
        }
      } else if (accId.host === target.host) {
        sameHostOtherPort.push({ ...acc, matchType: 'same-host', siteKey: accId.siteKey });
      } else if (!target.isIp && !accId.isIp && getRootDomain(accId.host) === root) {
        relatedDomain.push({ ...acc, matchType: 'domain', siteKey: accId.siteKey });
      }
    }

    exact.sort((a, b) => this._compareAccountOrder(a, b));
    sameOrigin.sort((a, b) => this._compareAccountOrder(a, b));
    relatedDomain.sort((a, b) => this._compareAccountOrder(a, b));
    sameHostOtherPort.sort((a, b) => this._compareAccountOrder(a, b));
    return [...exact, ...sameOrigin, ...relatedDomain, ...sameHostOtherPort];
  }

  reorderAccount(sourceId, targetId) {
    if (!sourceId || !targetId || sourceId === targetId) return false;
    const src = this.data.accounts.find((a) => a.id === sourceId);
    const dst = this.data.accounts.find((a) => a.id === targetId);
    if (!src || !dst) return false;

    const srcSite = parseSiteIdentity(src.url || src.domain, src.matchScope).siteKey;
    const dstSite = parseSiteIdentity(dst.url || dst.domain, dst.matchScope).siteKey;
    const sameSite = Boolean(srcSite && srcSite === dstSite);

    // 优先在同精细站点分组内重排，确保组内顺序精准持久化且不影响其他站点/端口
    const group = sameSite
      ? this.data.accounts.filter((a) => parseSiteIdentity(a.url || a.domain, a.matchScope).siteKey === srcSite)
      : [...this.data.accounts];
    group.sort((a, b) => this._compareAccountOrder(a, b));

    const fromIdx = group.findIndex((a) => a.id === sourceId);
    const toIdx = group.findIndex((a) => a.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return false;

    const [moved] = group.splice(fromIdx, 1);
    group.splice(toIdx, 0, moved);

    group.forEach((acc, idx) => {
      acc.sortOrder = idx;
    });
    this.saveVault();
    return true;
  }

  matchAccountsByUrlMasked(targetUrl) {
    return this.matchAccountsByUrl(targetUrl).map(maskAccount);
  }

  findAllMatchingCredentials(targetUrl, username) {
    const target = parseSiteIdentity(targetUrl);
    const root = getRootDomain(target.host);
    const user = String(username || '').trim().toLowerCase();
    if (!target.host) return [];
    return this.data.accounts.filter((acc) => {
      if (String(acc.username || '').trim().toLowerCase() !== user) return false;
      const accId = parseSiteIdentity(acc.url || acc.domain, acc.matchScope);
      if (!accId.host) return false;
      if (accId.scope === 'host') return accId.host === target.host;
      if (accId.hostPort === target.hostPort) {
        if (accId.scope === 'origin' || !accId.appPrefix || !target.appPrefix) return true;
        return accId.appPrefix === target.appPrefix;
      }
      // 同 IP / 同主机不同端口严格隔离，不视为同一账号
      if (accId.host === target.host) return false;
      // 公网无自定义端口的同主域保持兼容
      return !target.isIp && !accId.isIp && !target.port && !accId.port && getRootDomain(accId.host) === root;
    });
  }

  findExistingCredential(targetUrl, username) {
    const list = this.findAllMatchingCredentials(targetUrl, username);
    return list[0] || null;
  }

  saveAccount(payload) {
    const now = Date.now();
    let url = String(payload.url || '').trim();
    if (url && !/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(url)) {
      url = 'https://' + url;
    }
    const domain = normalizeHost(url || payload.domain);
    const title = String(payload.title || '').trim() || domain || '未命名网站';
    const username = String(payload.username || '').trim();
    const password = String(payload.password || '');
    const category = String(payload.category || '默认').trim() || '默认';
    const notes = String(payload.notes || '').trim();
    const hasMatchScope = payload.matchScope !== undefined;
    const matchScope = normalizeMatchScope(payload.matchScope);
    const hasTotpInput = payload.totpSecret !== undefined;
    const totpSecret = hasTotpInput ? extractTotpSecret(payload.totpSecret) : undefined;
    const totpMeta = normalizeTotpParams(
      hasTotpInput ? payload.totpSecret : '',
      payload.totpPeriod,
      payload.totpDigits,
      payload.totpAlgorithm
    );
    const hasTotpMetaInput =
      payload.totpPeriod !== undefined ||
      payload.totpDigits !== undefined ||
      payload.totpAlgorithm !== undefined ||
      (hasTotpInput && /^otpauth:\/\//i.test(String(payload.totpSecret || '').trim()));

    if (payload.id) {
      const idx = this.data.accounts.findIndex((a) => a.id === payload.id);
      if (idx !== -1) {
        this.data.accounts[idx] = {
          ...this.data.accounts[idx],
          title,
          url: url || (domain ? `https://${domain}` : ''),
          domain,
          username,
          password,
          category,
          notes,
          ...(hasMatchScope ? { matchScope } : {}),
          ...(hasTotpInput ? { totpSecret } : {}),
          ...(hasTotpMetaInput
            ? {
                totpPeriod: totpMeta.period,
                totpDigits: totpMeta.digits,
                totpAlgorithm: totpMeta.algorithm
              }
            : {}),
          updatedAt: now
        };
        this.saveVault();
        return this.data.accounts[idx];
      }
    }

    // 仅当域名+用户名+密码三者完全一致时才视为重复条目（允许同堡垒机域名保存多台不同密码的 root 服务器）
    if (domain && username) {
      const exactSame = this.findAllMatchingCredentials(url || domain, username).find((a) => a.password === password);
      if (exactSame) {
        exactSame.title = title || exactSame.title;
        exactSame.url = url || exactSame.url;
        exactSame.category = category || exactSame.category;
        exactSame.notes = notes || exactSame.notes;
        if (hasMatchScope) exactSame.matchScope = matchScope;
        if (hasTotpInput && totpSecret) exactSame.totpSecret = totpSecret;
        if (hasTotpMetaInput) {
          exactSame.totpPeriod = totpMeta.period;
          exactSame.totpDigits = totpMeta.digits;
          exactSame.totpAlgorithm = totpMeta.algorithm;
        }
        exactSame.updatedAt = now;
        exactSame.lastUsedAt = now;
        this.saveVault();
        return exactSame;
      }
    }

    const newAccount = {
      id: crypto.randomUUID(),
      title,
      url: url || (domain ? `https://${domain}` : ''),
      domain,
      username,
      password,
      category,
      notes,
      matchScope,
      totpSecret: totpSecret || '',
      totpPeriod: totpMeta.period,
      totpDigits: totpMeta.digits,
      totpAlgorithm: totpMeta.algorithm,
      createdAt: now,
      updatedAt: now,
      lastUsedAt: now
    };
    this.data.accounts.unshift(newAccount);
    this.saveVault();
    return newAccount;
  }

  touchAccountUsage(id) {
    const acc = this.data.accounts.find((a) => a.id === id);
    if (acc) {
      acc.lastUsedAt = Date.now();
      this.saveVault();
    }
    return acc || null;
  }

  deleteAccount(id) {
    const before = this.data.accounts.length;
    this.data.accounts = this.data.accounts.filter((a) => a.id !== id);
    if (this.data.accounts.length !== before) {
      this.saveVault();
      return true;
    }
    return false;
  }

  deleteAccountsBatch(ids) {
    const idSet = new Set(Array.isArray(ids) ? ids.filter(Boolean) : []);
    if (idSet.size === 0) return 0;
    const before = this.data.accounts.length;
    this.data.accounts = this.data.accounts.filter((a) => !idSet.has(a.id));
    const removed = before - this.data.accounts.length;
    if (removed > 0) {
      this.saveVault();
    }
    return removed;
  }

  // ==================== 书签管理 ====================
  listBookmarks() {
    return this.data.bookmarks.map((b) => ({
      ...b,
      folder: b.folder || '常用'
    }));
  }

  addBookmark({ id, title, url, folder, openInContainer }) {
    let cleanUrl = String(url || '').trim();
    if (!cleanUrl) return null;
    if (!/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(cleanUrl)) {
      cleanUrl = 'https://' + cleanUrl;
    }
    const cleanFolder = String(folder || '常用').trim() || '常用';
    const cleanTitle = String(title || normalizeHost(cleanUrl) || cleanUrl).trim();
    const hasContainerFlag = openInContainer !== undefined;
    const containerFlag = Boolean(openInContainer);

    if (id) {
      const idx = this.data.bookmarks.findIndex((b) => b.id === id);
      if (idx !== -1) {
        this.data.bookmarks[idx] = {
          ...this.data.bookmarks[idx],
          title: cleanTitle,
          url: cleanUrl,
          folder: cleanFolder,
          ...(hasContainerFlag ? { openInContainer: containerFlag } : {})
        };
        this.saveVault();
        return this.data.bookmarks[idx];
      }
    }

    const existing = this.data.bookmarks.find((b) => b.url === cleanUrl);
    if (existing) {
      existing.title = cleanTitle || existing.title;
      existing.folder = cleanFolder;
      if (hasContainerFlag) existing.openInContainer = containerFlag;
      this.saveVault();
      return existing;
    }
    const bm = {
      id: crypto.randomUUID(),
      title: cleanTitle,
      url: cleanUrl,
      folder: cleanFolder,
      openInContainer: containerFlag
    };
    this.data.bookmarks.push(bm);
    this.saveVault();
    return bm;
  }

  removeBookmark(idOrUrl) {
    const before = this.data.bookmarks.length;
    this.data.bookmarks = this.data.bookmarks.filter((b) => b.id !== idOrUrl && b.url !== idOrUrl);
    if (this.data.bookmarks.length !== before) {
      this.saveVault();
      return true;
    }
    return false;
  }

  reorderBookmark(sourceId, targetId, targetFolder) {
    const srcIdx = this.data.bookmarks.findIndex((b) => b.id === sourceId);
    if (srcIdx === -1) return false;
    const [item] = this.data.bookmarks.splice(srcIdx, 1);
    if (targetFolder) {
      item.folder = String(targetFolder).trim() || '常用';
    }
    if (targetId) {
      const tgtIdx = this.data.bookmarks.findIndex((b) => b.id === targetId);
      if (tgtIdx !== -1) {
        this.data.bookmarks.splice(tgtIdx, 0, item);
      } else {
        this.data.bookmarks.push(item);
      }
    } else {
      this.data.bookmarks.push(item);
    }
    this.saveVault();
    return true;
  }

  listBookmarkFolders() {
    const set = new Set(Array.isArray(this.data.bookmarkFolders) ? this.data.bookmarkFolders : []);
    for (const b of this.data.bookmarks) {
      const f = (b.folder || '常用').trim();
      if (f && f !== '常用') set.add(f);
    }
    return [...set];
  }

  createBookmarkFolder(name) {
    const clean = String(name || '').trim();
    if (!clean || clean === '常用') return false;
    if (!Array.isArray(this.data.bookmarkFolders)) this.data.bookmarkFolders = [];
    if (!this.data.bookmarkFolders.includes(clean)) {
      this.data.bookmarkFolders.push(clean);
      this.saveVault();
    }
    return true;
  }

  renameBookmarkFolder(oldName, newName) {
    const from = String(oldName || '').trim();
    const to = String(newName || '').trim();
    if (!from || !to || from === to) return false;
    let changed = false;
    for (const b of this.data.bookmarks) {
      if ((b.folder || '常用') === from) {
        b.folder = to;
        changed = true;
      }
    }
    if (Array.isArray(this.data.bookmarkFolders)) {
      const idx = this.data.bookmarkFolders.indexOf(from);
      if (idx !== -1) {
        if (to === '常用' || this.data.bookmarkFolders.includes(to)) {
          this.data.bookmarkFolders.splice(idx, 1);
        } else {
          this.data.bookmarkFolders[idx] = to;
        }
        changed = true;
      }
    }
    if (changed) this.saveVault();
    return changed;
  }

  deleteBookmarkFolder(name) {
    const target = String(name || '').trim();
    if (!target || target === '常用') return false;
    let moved = 0;
    for (const b of this.data.bookmarks) {
      if ((b.folder || '常用') === target) {
        b.folder = '常用';
        moved++;
      }
    }
    if (Array.isArray(this.data.bookmarkFolders)) {
      this.data.bookmarkFolders = this.data.bookmarkFolders.filter((f) => f !== target);
    }
    this.saveVault();
    return { deleted: true, moved };
  }

  // ==================== 自签名证书白名单 ====================
  isCertHostTrusted(host, fingerprint = '') {
    const clean = String(host || '').toLowerCase();
    if (!clean) return false;
    const rec = this.data.trustedCertHosts && this.data.trustedCertHosts[clean];
    if (!rec) return false;
    // 不传指纹仅用于 UI 展示白名单状态；实际 TLS 放行必须传入有效指纹。
    if (!fingerprint) return true;
    return Boolean(rec.fingerprint && rec.fingerprint === fingerprint);
  }

  trustCertHost(host, fingerprint = '') {
    const clean = String(host || '').toLowerCase();
    if (!clean) return false;
    if (!this.data.trustedCertHosts || typeof this.data.trustedCertHosts !== 'object') {
      this.data.trustedCertHosts = {};
    }
    this.data.trustedCertHosts[clean] = {
      fingerprint: String(fingerprint || ''),
      addedAt: Date.now()
    };
    this.saveVault();
    return true;
  }

  removeTrustedCertHost(host) {
    const clean = String(host || '').toLowerCase();
    if (this.data.trustedCertHosts && this.data.trustedCertHosts[clean]) {
      delete this.data.trustedCertHosts[clean];
      this.saveVault();
      return true;
    }
    return false;
  }

  listTrustedCertHosts() {
    const map = this.data.trustedCertHosts || {};
    return Object.entries(map)
      .map(([host, info]) => ({
        host,
        fingerprint: (info && info.fingerprint) || '',
        addedAt: (info && info.addedAt) || 0
      }))
      .sort((a, b) => b.addedAt - a.addedAt);
  }

  // ==================== 密码健康体检（纯本地离线） ====================
  getPasswordHealth() {
    const accounts = this.data.accounts || [];
    const weak = [];
    const byPassword = new Map();

    for (const acc of accounts) {
      const evalRes = evaluatePasswordStrength(acc.password);
      if (evalRes.weak) {
        weak.push({
          id: acc.id,
          title: acc.title,
          domain: acc.domain,
          username: acc.username,
          reason: evalRes.reason
        });
      }
      if (acc.password) {
        if (!byPassword.has(acc.password)) byPassword.set(acc.password, []);
        byPassword.get(acc.password).push({
          id: acc.id,
          title: acc.title,
          domain: acc.domain,
          username: acc.username
        });
      }
    }

    const reusedGroups = [];
    let reusedAccountCount = 0;
    for (const group of byPassword.values()) {
      if (group.length >= 2) {
        reusedGroups.push(group);
        reusedAccountCount += group.length;
      }
    }

    const total = accounts.length;
    let score = 100;
    if (total > 0) {
      const weakPenalty = Math.min(55, Math.round((weak.length / total) * 60));
      const reusePenalty = Math.min(40, Math.round((reusedAccountCount / total) * 45));
      score = Math.max(5, 100 - weakPenalty - reusePenalty);
    }

    return {
      total,
      score,
      weak,
      reusedGroups,
      reusedAccountCount,
      totpCount: accounts.filter((a) => Boolean(a.totpSecret)).length
    };
  }

  // ==================== 批量导入 Google Authenticator / TOTP 账号 ====================
  importTotpEntries(entries) {
    if (!Array.isArray(entries) || entries.length === 0) {
      return { bound: 0, created: 0, skipped: 0 };
    }
    const now = Date.now();
    let bound = 0;
    let created = 0;
    let skipped = 0;

    for (const item of entries) {
      const secret = extractTotpSecret(item && item.secret);
      if (!secret) {
        skipped++;
        continue;
      }
      const issuer = String(item.issuer || '').trim();
      const username = String(item.username || '').trim();
      const bindAccountId = item.bindAccountId || '';

      // 1. 若明确指定绑定到某个已有账号
      let target = bindAccountId ? this.data.accounts.find((a) => a.id === bindAccountId) : null;

      // 2. 否则尝试自动匹配已有账号（按站点名/域名 + 用户名）
      if (!target && item.autoMatch !== false) {
        const issLower = issuer.toLowerCase();
        const userLower = username.toLowerCase();
        target = this.data.accounts.find((a) => {
          const hostText = `${a.title || ''} ${a.domain || ''} ${a.url || ''}`.toLowerCase();
          const aUser = String(a.username || '').trim().toLowerCase();
          const siteHit = issLower && (hostText.includes(issLower) || (a.domain && issLower.includes(a.domain.split('.')[0])));
          const userHit = !userLower || !aUser || aUser === userLower;
          return siteHit && userHit;
        });
      }

      if (target) {
        target.totpSecret = secret;
        target.totpPeriod = Number(item.period) || 30;
        target.totpDigits = Number(item.digits) === 8 ? 8 : 6;
        target.totpAlgorithm = item.algorithm || 'SHA1';
        target.updatedAt = now;
        bound++;
      } else {
        // 避免完全相同的 2FA 密钥重复新建
        const dup = this.data.accounts.find((a) => a.totpSecret === secret);
        if (dup) {
          skipped++;
          continue;
        }
        const newAcc = {
          id: crypto.randomUUID(),
          title: issuer || username || '2FA 动态验证',
          url: '',
          domain: '',
          username,
          password: '',
          category: '2FA',
          notes: '从 2FA 验证器导入',
          totpSecret: secret,
          totpPeriod: Number(item.period) || 30,
          totpDigits: Number(item.digits) === 8 ? 8 : 6,
          totpAlgorithm: item.algorithm || 'SHA1',
          createdAt: now,
          updatedAt: now,
          lastUsedAt: now
        };
        this.data.accounts.unshift(newAcc);
        created++;
      }
    }

    if (bound > 0 || created > 0) {
      this.saveVault();
    }
    return { bound, created, skipped };
  }

  // ==================== 站点偏好记忆（缩放 / 护眼暗黑） & 持久化下载记录 ====================
  getSitePrefs() {
    return { ...(this.stateData.sitePrefs || {}) };
  }

  setSitePref(host, partial) {
    const clean = normalizeHost(host);
    if (!clean) return null;
    if (!this.stateData.sitePrefs || typeof this.stateData.sitePrefs !== 'object') {
      this.stateData.sitePrefs = {};
    }
    const next = { ...(this.stateData.sitePrefs[clean] || {}), ...partial };
    if (next.zoomFactor === 1) delete next.zoomFactor;
    if (!next.darkReader) delete next.darkReader;
    if (Object.keys(next).length === 0) {
      delete this.stateData.sitePrefs[clean];
    } else {
      this.stateData.sitePrefs[clean] = next;
    }
    this.scheduleSaveState();
    return this.stateData.sitePrefs[clean] || null;
  }

  listDownloads() {
    return Array.isArray(this.stateData.downloads) ? [...this.stateData.downloads] : [];
  }

  upsertDownload(item) {
    if (!item || !item.id) return;
    if (!Array.isArray(this.stateData.downloads)) this.stateData.downloads = [];
    const idx = this.stateData.downloads.findIndex((d) => d.id === item.id);
    if (idx !== -1) this.stateData.downloads[idx] = { ...item };
    else this.stateData.downloads.unshift({ ...item });
    if (this.stateData.downloads.length > 100) {
      this.stateData.downloads = this.stateData.downloads.slice(0, 100);
    }
    this.scheduleSaveState();
  }

  clearDownloads() {
    this.stateData.downloads = [];
    this.scheduleSaveState();
    return true;
  }

  // ==================== 广告拦截白名单配置 ====================
  getAdBlockConfig() {
    return {
      enabled: this.stateData.settings.adBlockEnabled !== false,
      whitelist: Array.isArray(this.stateData.adBlockWhitelist) ? [...this.stateData.adBlockWhitelist] : []
    };
  }

  toggleAdBlockWhitelist(host) {
    const clean = normalizeHost(host);
    if (!clean) return this.getAdBlockConfig();
    if (!Array.isArray(this.stateData.adBlockWhitelist)) this.stateData.adBlockWhitelist = [];
    const idx = this.stateData.adBlockWhitelist.indexOf(clean);
    if (idx !== -1) {
      this.stateData.adBlockWhitelist.splice(idx, 1);
    } else {
      this.stateData.adBlockWhitelist.push(clean);
    }
    this.scheduleSaveState();
    return this.getAdBlockConfig();
  }

  // ==================== 多工作区 (Workspaces) ====================
  listWorkspaces() {
    let list = Array.isArray(this.stateData.workspaces) ? [...this.stateData.workspaces] : [];
    if (list.length === 0) return this._defaultStateData().workspaces;
    // 确保 ws-default 固定在第一位，且自动将旧版「🌊 默认」升级为「✦ 工作空间」
    const defIdx = list.findIndex((w) => w && w.id === 'ws-default');
    if (defIdx === -1) {
      list.unshift({ id: 'ws-default', name: '工作空间', icon: '✦', pinned: true });
    } else {
      const defWs = { ...list[defIdx], pinned: true };
      if (!defWs.name || defWs.name === '默认') defWs.name = '工作空间';
      if (!defWs.icon || defWs.icon === '🌊') defWs.icon = '✦';
      list.splice(defIdx, 1);
      list.unshift(defWs);
    }
    return list;
  }

  addWorkspace({ name, icon = '✨' }) {
    const clean = String(name || '').trim().slice(0, 12);
    if (!clean) return null;
    if (!Array.isArray(this.stateData.workspaces)) {
      this.stateData.workspaces = this._defaultStateData().workspaces;
    }
    const ws = {
      id: `ws-${crypto.randomUUID().slice(0, 8)}`,
      name: clean,
      icon: String(icon || '✨').trim().slice(0, 4) || '✨'
    };
    this.stateData.workspaces.push(ws);
    this.scheduleSaveState();
    return ws;
  }

  deleteWorkspace(id) {
    if (!id || id === 'ws-default') return false;
    const before = (this.stateData.workspaces || []).length;
    this.stateData.workspaces = (this.stateData.workspaces || []).filter((w) => w.id !== id);
    if (this.stateData.workspaces.length !== before) {
      this.scheduleSaveState();
      return true;
    }
    return false;
  }

  // ==================== 侧边 Web Panel 快捷抽屉 ====================
  listWebPanels() {
    const list = Array.isArray(this.stateData.webPanels) ? this.stateData.webPanels : [];
    return list.length > 0 ? [...list] : this._defaultStateData().webPanels;
  }

  saveWebPanel({ id, title, url, icon = '🌐' }) {
    let cleanUrl = String(url || '').trim();
    if (!cleanUrl) return null;
    if (!/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(cleanUrl)) cleanUrl = 'https://' + cleanUrl;
    const cleanTitle = String(title || normalizeHost(cleanUrl) || '面板').trim().slice(0, 16);
    const cleanIcon = String(icon || '🌐').trim().slice(0, 4) || '🌐';
    if (!Array.isArray(this.stateData.webPanels)) {
      this.stateData.webPanels = this._defaultStateData().webPanels;
    }
    if (id) {
      const idx = this.stateData.webPanels.findIndex((p) => p.id === id);
      if (idx !== -1) {
        this.stateData.webPanels[idx] = { ...this.stateData.webPanels[idx], title: cleanTitle, url: cleanUrl, icon: cleanIcon };
        this.scheduleSaveState();
        return this.stateData.webPanels[idx];
      }
    }
    const panel = {
      id: `wp-${crypto.randomUUID().slice(0, 8)}`,
      title: cleanTitle,
      url: cleanUrl,
      icon: cleanIcon
    };
    this.stateData.webPanels.push(panel);
    this.scheduleSaveState();
    return panel;
  }

  deleteWebPanel(id) {
    const before = (this.stateData.webPanels || []).length;
    this.stateData.webPanels = (this.stateData.webPanels || []).filter((p) => p.id !== id);
    if (this.stateData.webPanels.length !== before) {
      this.scheduleSaveState();
      return true;
    }
    return false;
  }

  // ==================== 网页元素橡皮擦 (Web Zap / Boost) ====================
  getZappedSelectors() {
    return { ...(this.stateData.zappedSelectors || {}) };
  }

  addZappedSelector(host, selector) {
    const cleanHost = normalizeHost(host);
    const cleanSel = String(selector || '').trim();
    if (!cleanHost || !cleanSel || cleanSel.length > 260) return [];
    if (!this.stateData.zappedSelectors || typeof this.stateData.zappedSelectors !== 'object') {
      this.stateData.zappedSelectors = {};
    }
    const list = Array.isArray(this.stateData.zappedSelectors[cleanHost])
      ? this.stateData.zappedSelectors[cleanHost]
      : [];
    if (!list.includes(cleanSel)) {
      list.push(cleanSel);
      if (list.length > 60) list.shift();
      this.stateData.zappedSelectors[cleanHost] = list;
      this.scheduleSaveState();
    }
    return [...list];
  }

  clearZappedSelectors(host) {
    const cleanHost = normalizeHost(host);
    if (this.stateData.zappedSelectors && this.stateData.zappedSelectors[cleanHost]) {
      delete this.stateData.zappedSelectors[cleanHost];
      this.scheduleSaveState();
      return true;
    }
    return false;
  }

  // ==================== 运维工作台 (Ops Dashboard：文档分组 / 批量导入 / 待办 / 常用脚本库) ====================
  _ensureOpsBoard() {
    if (!this.stateData.opsBoard || typeof this.stateData.opsBoard !== 'object') {
      this.stateData.opsBoard = this._defaultStateData().opsBoard;
    }
    const ob = this.stateData.opsBoard;
    if (!Array.isArray(ob.groups) || ob.groups.length === 0) ob.groups = ['常用在线文档', '业务与堡垒机', '排查手册'];
    if (!Array.isArray(ob.items)) ob.items = [];
    if (!Array.isArray(ob.todos)) ob.todos = [];
    if (!Array.isArray(ob.snippets)) ob.snippets = [];
    if (!Array.isArray(ob.releases)) ob.releases = [];
    if (!Array.isArray(ob.contacts)) ob.contacts = [];
    if (!Array.isArray(ob.kbEntries)) {
      ob.kbEntries = [
        {
          id: 'kb-sample-faq',
          type: 'faq',
          category: '维修资金业务',
          title: '示例：区县银行余额核对出现差异如何排查？',
          content:
            '1. 核对当月银行回单入账日期与系统记账日期是否跨月。\n2. 检查是否存在未确认或已冲正的特殊业务单。\n3. 导出系统明细与银行流水按金额排序比对差额。\n4. 确认原因后在「特殊单子处理记录」登记并同步经办人。',
          updatedAt: Date.now()
        },
        {
          id: 'kb-sample-manual',
          type: 'manual',
          category: '服务器/中间件',
          title: '示例：服务发版更新标准操作手册',
          content:
            '一、发版前准备\n1. 备份当前运行包与配置文件（保留最近 3 个版本）。\n2. 确认数据库连接与磁盘剩余空间（df -h）。\n\n二、更新与验证\n1. 停止旧进程并替换新版本包。\n2. 启动服务后使用 tail -n 200 -f app.log 观察启动日志无报错。\n3. 回归验证核心业务接口，并在首页「维修资金系统版本」中登记新版本号与时间。',
          updatedAt: Date.now()
        }
      ];
    }
    if (!Array.isArray(ob.snippetCategories) || ob.snippetCategories.length === 0) {
      ob.snippetCategories = ['Linux', 'SQL', 'Docker', '网络排查', '常用话术'];
    }
    if (!Array.isArray(ob.serverSystems) || ob.serverSystems.length === 0) {
      ob.serverSystems = ['维修资金系统', '监管平台', '数据库/中间件', '前置机/堡垒机', '其他系统'];
    }
    if (!Array.isArray(ob.servers)) ob.servers = [];
    if (!Array.isArray(ob.easels)) ob.easels = [];
    for (const sn of ob.snippets) {
      const cat = String(sn.category || '').trim();
      if (cat && !ob.snippetCategories.includes(cat)) ob.snippetCategories.push(cat);
    }
    return ob;
  }

  getOpsBoard() {
    const ob = this._ensureOpsBoard();
    return {
      groups: [...ob.groups],
      items: [...ob.items],
      todos: [...ob.todos],
      snippets: [...ob.snippets],
      snippetCategories: [...ob.snippetCategories],
      releases: [...ob.releases],
      contacts: [...ob.contacts],
      kbEntries: [...ob.kbEntries],
      serverSystems: [...ob.serverSystems],
      servers: [...ob.servers],
      easels: [...ob.easels]
    };
  }

  addOpsSnippetCategory(name) {
    const clean = String(name || '').trim().slice(0, 20);
    if (!clean) return false;
    const ob = this._ensureOpsBoard();
    if (!ob.snippetCategories.includes(clean)) {
      ob.snippetCategories.push(clean);
      this.scheduleSaveState();
    }
    return true;
  }

  renameOpsSnippetCategory(oldName, newName) {
    const from = String(oldName || '').trim();
    const to = String(newName || '').trim().slice(0, 20);
    if (!from || !to || from === to) return false;
    const ob = this._ensureOpsBoard();
    const idx = ob.snippetCategories.indexOf(from);
    if (idx !== -1) {
      if (ob.snippetCategories.includes(to)) ob.snippetCategories.splice(idx, 1);
      else ob.snippetCategories[idx] = to;
    }
    for (const sn of ob.snippets) {
      if ((sn.category || 'Linux') === from) sn.category = to;
    }
    this.scheduleSaveState();
    return true;
  }

  deleteOpsSnippetCategory(name) {
    const target = String(name || '').trim();
    const ob = this._ensureOpsBoard();
    if (!target || ob.snippetCategories.length <= 1) return false;
    ob.snippetCategories = ob.snippetCategories.filter((c) => c !== target);
    const fallback = ob.snippetCategories[0];
    for (const sn of ob.snippets) {
      if ((sn.category || 'Linux') === target) sn.category = fallback;
    }
    this.scheduleSaveState();
    return true;
  }

  addOpsGroup(name) {
    const clean = String(name || '').trim().slice(0, 20);
    if (!clean) return false;
    const ob = this._ensureOpsBoard();
    if (!ob.groups.includes(clean)) {
      ob.groups.push(clean);
      this.scheduleSaveState();
    }
    return true;
  }

  renameOpsGroup(oldName, newName) {
    const from = String(oldName || '').trim();
    const to = String(newName || '').trim().slice(0, 20);
    if (!from || !to || from === to) return false;
    const ob = this._ensureOpsBoard();
    const idx = ob.groups.indexOf(from);
    if (idx !== -1) {
      if (ob.groups.includes(to)) ob.groups.splice(idx, 1);
      else ob.groups[idx] = to;
    }
    for (const item of ob.items) {
      if (item.group === from) item.group = to;
    }
    this.scheduleSaveState();
    return true;
  }

  deleteOpsGroup(name) {
    const target = String(name || '').trim();
    const ob = this._ensureOpsBoard();
    if (!target || ob.groups.length <= 1) return false;
    ob.groups = ob.groups.filter((g) => g !== target);
    const fallback = ob.groups[0];
    for (const item of ob.items) {
      if (item.group === target) item.group = fallback;
    }
    this.scheduleSaveState();
    return true;
  }

  saveOpsItem({ id, title, url, group, note }) {
    let cleanUrl = String(url || '').trim();
    if (!cleanUrl) return null;
    if (!/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(cleanUrl)) cleanUrl = 'https://' + cleanUrl;
    const ob = this._ensureOpsBoard();
    const cleanGroup = String(group || ob.groups[0] || '常用在线文档').trim();
    if (!ob.groups.includes(cleanGroup)) ob.groups.push(cleanGroup);
    const cleanTitle = String(title || normalizeHost(cleanUrl) || cleanUrl).trim();
    const cleanNote = String(note || '').trim();
    const now = Date.now();

    if (id) {
      const idx = ob.items.findIndex((i) => i.id === id);
      if (idx !== -1) {
        ob.items[idx] = { ...ob.items[idx], title: cleanTitle, url: cleanUrl, group: cleanGroup, note: cleanNote, updatedAt: now };
        this.scheduleSaveState();
        return ob.items[idx];
      }
    }

    const existing = ob.items.find((i) => i.url === cleanUrl);
    if (existing) {
      existing.title = cleanTitle;
      existing.group = cleanGroup;
      if (cleanNote) existing.note = cleanNote;
      existing.updatedAt = now;
      this.scheduleSaveState();
      return existing;
    }

    const item = {
      id: `ops-${crypto.randomUUID().slice(0, 8)}`,
      title: cleanTitle,
      url: cleanUrl,
      group: cleanGroup,
      note: cleanNote,
      createdAt: now,
      updatedAt: now
    };
    ob.items.push(item);
    this.scheduleSaveState();
    return item;
  }

  deleteOpsItem(id) {
    const ob = this._ensureOpsBoard();
    const before = ob.items.length;
    ob.items = ob.items.filter((i) => i.id !== id);
    if (ob.items.length !== before) {
      this.scheduleSaveState();
      return true;
    }
    return false;
  }

  // 智能解析微信群公告（支持“一行标题 + 下一行链接”、“标题：链接”、以及纯链接）
  bulkImportOpsText(rawText, group) {
    const lines = String(rawText || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const ob = this._ensureOpsBoard();
    const targetGroup = String(group || ob.groups[0] || '常用在线文档').trim();
    let pendingTitle = '';
    let added = 0;
    let updated = 0;

    for (const line of lines) {
      const urlMatch = line.match(/https?:\/\/[^\s]+/i);
      if (urlMatch) {
        const url = urlMatch[0].replace(/[，。,.;；)）\]】]+$/, '');
        const inlineTitle = line.replace(urlMatch[0], '').replace(/[:：\-—\s]+$/, '').trim();
        const title = inlineTitle || pendingTitle || normalizeHost(url) || url;
        pendingTitle = '';
        const existed = ob.items.some((i) => i.url === url);
        this.saveOpsItem({ title, url, group: targetGroup });
        if (existed) updated++;
        else added++;
      } else {
        pendingTitle = line.replace(/^[\d.\-•、\s]+/, '').trim() || line;
      }
    }
    return { added, updated };
  }

  addOpsTodo(text) {
    const clean = String(text || '').trim();
    if (!clean) return null;
    const ob = this._ensureOpsBoard();
    const todo = {
      id: `td-${crypto.randomUUID().slice(0, 8)}`,
      text: clean,
      done: false,
      createdAt: Date.now()
    };
    ob.todos.unshift(todo);
    if (ob.todos.length > 80) ob.todos = ob.todos.slice(0, 80);
    this.scheduleSaveState();
    return todo;
  }

  toggleOpsTodo(id) {
    const ob = this._ensureOpsBoard();
    const item = ob.todos.find((t) => t.id === id);
    if (!item) return null;
    item.done = !item.done;
    this.scheduleSaveState();
    return item;
  }

  deleteOpsTodo(id) {
    const ob = this._ensureOpsBoard();
    const before = ob.todos.length;
    ob.todos = ob.todos.filter((t) => t.id !== id);
    if (ob.todos.length !== before) {
      this.scheduleSaveState();
      return true;
    }
    return false;
  }

  clearDoneOpsTodos() {
    const ob = this._ensureOpsBoard();
    ob.todos = ob.todos.filter((t) => !t.done);
    this.scheduleSaveState();
    return true;
  }

  saveOpsSnippet({ id, title, category, content, note }) {
    const cleanTitle = String(title || '').trim();
    const cleanContent = String(content || '').trim();
    if (!cleanTitle || !cleanContent) return null;
    const cleanCat = String(category || 'Linux').trim() || 'Linux';
    const cleanNote = String(note || '').trim();
    const ob = this._ensureOpsBoard();
    if (!ob.snippetCategories.includes(cleanCat)) ob.snippetCategories.push(cleanCat);
    const now = Date.now();

    if (id) {
      const idx = ob.snippets.findIndex((s) => s.id === id);
      if (idx !== -1) {
        ob.snippets[idx] = {
          ...ob.snippets[idx],
          title: cleanTitle,
          category: cleanCat,
          content: cleanContent,
          note: cleanNote,
          updatedAt: now
        };
        this.scheduleSaveState();
        return ob.snippets[idx];
      }
    }

    const snippet = {
      id: `sn-${crypto.randomUUID().slice(0, 8)}`,
      title: cleanTitle,
      category: cleanCat,
      content: cleanContent,
      note: cleanNote,
      createdAt: now,
      updatedAt: now
    };
    ob.snippets.unshift(snippet);
    this.scheduleSaveState();
    return snippet;
  }

  deleteOpsSnippet(id) {
    const ob = this._ensureOpsBoard();
    const before = ob.snippets.length;
    ob.snippets = ob.snippets.filter((s) => s.id !== id);
    if (ob.snippets.length !== before) {
      this.scheduleSaveState();
      return true;
    }
    return false;
  }

  addOpsRelease({ version, env = '生产环境', updatedAt = '', note = '' } = {}) {
    const cleanVer = String(version || '').trim().slice(0, 40);
    if (!cleanVer) return null;
    const cleanEnv = String(env || '生产环境').trim().slice(0, 20) || '生产环境';
    const cleanNote = String(note || '').trim().slice(0, 200);
    const bjNow = new Date(Date.now() + 8 * 3600 * 1000);
    const fallbackTime = `${bjNow.getUTCFullYear()}-${String(bjNow.getUTCMonth() + 1).padStart(2, '0')}-${String(bjNow.getUTCDate()).padStart(2, '0')} ${String(bjNow.getUTCHours()).padStart(2, '0')}:${String(bjNow.getUTCMinutes()).padStart(2, '0')}`;
    const cleanTime = String(updatedAt || '').trim() || fallbackTime;
    const ob = this._ensureOpsBoard();
    const entry = {
      id: `rel-${crypto.randomUUID().slice(0, 8)}`,
      version: cleanVer,
      env: cleanEnv,
      updatedAt: cleanTime,
      note: cleanNote,
      createdAt: Date.now()
    };
    ob.releases.unshift(entry);
    if (ob.releases.length > 100) ob.releases = ob.releases.slice(0, 100);
    this.scheduleSaveState();
    return entry;
  }

  deleteOpsRelease(id) {
    const ob = this._ensureOpsBoard();
    const before = ob.releases.length;
    ob.releases = ob.releases.filter((r) => r.id !== id);
    if (ob.releases.length !== before) {
      this.scheduleSaveState();
      return true;
    }
    return false;
  }

  saveOpsContact({ id, org, name = '', phone, group = '住建/区县', note = '' } = {}) {
    const cleanOrg = String(org || '').trim().slice(0, 60);
    const cleanPhone = String(phone || '').trim().slice(0, 40);
    if (!cleanOrg || !cleanPhone) return null;
    const cleanName = String(name || '').trim().slice(0, 30);
    const cleanGroup = String(group || '住建/区县').trim().slice(0, 20) || '住建/区县';
    const cleanNote = String(note || '').trim().slice(0, 120);
    const ob = this._ensureOpsBoard();
    const now = Date.now();

    if (id) {
      const idx = ob.contacts.findIndex((c) => c.id === id);
      if (idx !== -1) {
        ob.contacts[idx] = {
          ...ob.contacts[idx],
          org: cleanOrg,
          name: cleanName,
          phone: cleanPhone,
          group: cleanGroup,
          note: cleanNote,
          updatedAt: now
        };
        this.scheduleSaveState();
        return ob.contacts[idx];
      }
    }

    const entry = {
      id: `ct-${crypto.randomUUID().slice(0, 8)}`,
      org: cleanOrg,
      name: cleanName,
      phone: cleanPhone,
      group: cleanGroup,
      note: cleanNote,
      createdAt: now,
      updatedAt: now
    };
    ob.contacts.unshift(entry);
    if (ob.contacts.length > 500) ob.contacts = ob.contacts.slice(0, 500);
    this.scheduleSaveState();
    return entry;
  }

  deleteOpsContact(id) {
    const ob = this._ensureOpsBoard();
    const before = ob.contacts.length;
    ob.contacts = ob.contacts.filter((c) => c.id !== id);
    if (ob.contacts.length !== before) {
      this.scheduleSaveState();
      return true;
    }
    return false;
  }

  bulkImportOpsContacts(rawText, defaultGroup = '住建/区县') {
    const lines = String(rawText || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    let added = 0;
    for (const line of lines) {
      // 匹配电话号码（座机 0752-xxxxxxx / 手机号 / 短号 5 位以上数字）
      const phoneMatch = line.match(/(?:\d{3,4}[-\s]?\d{7,8}|1[3-9]\d{9}|\d{5,12})/);
      if (!phoneMatch) continue;
      const phone = phoneMatch[0].trim();
      const rest = line.replace(phoneMatch[0], ' ').replace(/[：:，,]/g, ' ').trim();
      const parts = rest.split(/\s+/).filter(Boolean);
      const org = parts[0] || '未命名单位';
      const name = parts.length >= 2 ? parts[1] : '';
      const note = parts.length >= 3 ? parts.slice(2).join(' ') : '';
      if (this.saveOpsContact({ org, name, phone, group: defaultGroup, note })) {
        added++;
      }
    }
    return { added };
  }

  saveOpsKb({ id, type = 'faq', category = '维修资金业务', title, url = '', content = '' } = {}) {
    const cleanTitle = String(title || '').trim().slice(0, 100);
    let cleanUrl = String(url || '').trim();
    if (cleanUrl && !/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(cleanUrl)) {
      cleanUrl = 'https://' + cleanUrl;
    }
    const cleanContent = String(content || '').trim();
    if (!cleanTitle || (!cleanContent && !cleanUrl)) return null;
    const cleanType = type === 'manual' ? 'manual' : 'faq';
    const cleanCat = String(category || '维修资金业务').trim().slice(0, 24) || '维修资金业务';
    const ob = this._ensureOpsBoard();
    const now = Date.now();

    if (id) {
      const idx = ob.kbEntries.findIndex((k) => k.id === id);
      if (idx !== -1) {
        ob.kbEntries[idx] = {
          ...ob.kbEntries[idx],
          type: cleanType,
          category: cleanCat,
          title: cleanTitle,
          url: cleanUrl,
          content: cleanContent,
          updatedAt: now
        };
        this.scheduleSaveState();
        return ob.kbEntries[idx];
      }
    }

    const entry = {
      id: `kb-${crypto.randomUUID().slice(0, 8)}`,
      type: cleanType,
      category: cleanCat,
      title: cleanTitle,
      url: cleanUrl,
      content: cleanContent,
      createdAt: now,
      updatedAt: now
    };
    ob.kbEntries.unshift(entry);
    if (ob.kbEntries.length > 300) ob.kbEntries = ob.kbEntries.slice(0, 300);
    this.scheduleSaveState();
    return entry;
  }

  deleteOpsKb(id) {
    const ob = this._ensureOpsBoard();
    const before = ob.kbEntries.length;
    ob.kbEntries = ob.kbEntries.filter((k) => k.id !== id);
    if (ob.kbEntries.length !== before) {
      this.scheduleSaveState();
      return true;
    }
    return false;
  }

  // ==================== 服务器资源配置台账（分系统管理） ====================
  addOpsServerSystem(name) {
    const clean = String(name || '').trim().slice(0, 24);
    if (!clean) return false;
    const ob = this._ensureOpsBoard();
    if (!ob.serverSystems.includes(clean)) {
      ob.serverSystems.push(clean);
      this.scheduleSaveState();
    }
    return true;
  }

  deleteOpsServerSystem(name) {
    const target = String(name || '').trim();
    const ob = this._ensureOpsBoard();
    if (!target || ob.serverSystems.length <= 1) return false;
    ob.serverSystems = ob.serverSystems.filter((s) => s !== target);
    const fallback = ob.serverSystems[0];
    for (const srv of ob.servers) {
      if ((srv.system || '') === target) srv.system = fallback;
    }
    this.scheduleSaveState();
    return true;
  }

  saveOpsServer({
    id,
    system = '维修资金系统',
    name = '',
    env = '生产',
    privateIp = '',
    publicIp = '',
    cpu = '',
    memory = '',
    disk = '',
    os = '',
    ports = '',
    note = ''
  } = {}) {
    const cleanName = String(name || '').trim().slice(0, 60);
    const cleanPrivate = String(privateIp || '').trim().slice(0, 64);
    const cleanPublic = String(publicIp || '').trim().slice(0, 64);
    if (!cleanName && !cleanPrivate && !cleanPublic) return null;
    const cleanSys = String(system || '维修资金系统').trim().slice(0, 24) || '维修资金系统';
    const ob = this._ensureOpsBoard();
    if (!ob.serverSystems.includes(cleanSys)) ob.serverSystems.push(cleanSys);
    const now = Date.now();
    const record = {
      system: cleanSys,
      name: cleanName || cleanPrivate || cleanPublic,
      env: String(env || '生产').trim().slice(0, 12) || '生产',
      privateIp: cleanPrivate,
      publicIp: cleanPublic,
      cpu: String(cpu || '').trim().slice(0, 24),
      memory: String(memory || '').trim().slice(0, 24),
      disk: String(disk || '').trim().slice(0, 32),
      os: String(os || '').trim().slice(0, 40),
      ports: String(ports || '').trim().slice(0, 80),
      note: String(note || '').trim().slice(0, 200),
      updatedAt: now
    };

    if (id) {
      const idx = ob.servers.findIndex((s) => s.id === id);
      if (idx !== -1) {
        ob.servers[idx] = { ...ob.servers[idx], ...record };
        this.scheduleSaveState();
        return ob.servers[idx];
      }
    }

    const entry = {
      id: `srv-${crypto.randomUUID().slice(0, 8)}`,
      ...record,
      createdAt: now
    };
    ob.servers.unshift(entry);
    if (ob.servers.length > 500) ob.servers = ob.servers.slice(0, 500);
    this.scheduleSaveState();
    return entry;
  }

  deleteOpsServer(id) {
    const ob = this._ensureOpsBoard();
    const before = ob.servers.length;
    ob.servers = ob.servers.filter((s) => s.id !== id);
    if (ob.servers.length !== before) {
      this.scheduleSaveState();
      return true;
    }
    return false;
  }

  // ==================== 内置故障复盘画板 (Easel) ====================
  saveOpsEasel({ id, title = '', imageDataUrl = '', notes = '' } = {}) {
    const cleanTitle = String(title || '').trim().slice(0, 60) || `故障复盘 ${new Date().toLocaleDateString('zh-CN')}`;
    const cleanImg = typeof imageDataUrl === 'string' && imageDataUrl.length < 6 * 1024 * 1024 ? imageDataUrl : '';
    const cleanNotes = String(notes || '').slice(0, 20000);
    const ob = this._ensureOpsBoard();
    const now = Date.now();
    if (id) {
      const idx = ob.easels.findIndex((e) => e.id === id);
      if (idx !== -1) {
        ob.easels[idx] = {
          ...ob.easels[idx],
          title: cleanTitle,
          imageDataUrl: cleanImg,
          notes: cleanNotes,
          updatedAt: now
        };
        this.scheduleSaveState();
        return ob.easels[idx];
      }
    }
    const entry = {
      id: `es-${crypto.randomUUID().slice(0, 8)}`,
      title: cleanTitle,
      imageDataUrl: cleanImg,
      notes: cleanNotes,
      createdAt: now,
      updatedAt: now
    };
    ob.easels.unshift(entry);
    if (ob.easels.length > 30) ob.easels = ob.easels.slice(0, 30);
    this.scheduleSaveState();
    return entry;
  }

  deleteOpsEasel(id) {
    const ob = this._ensureOpsBoard();
    const before = ob.easels.length;
    ob.easels = ob.easels.filter((e) => e.id !== id);
    if (ob.easels.length !== before) {
      this.scheduleSaveState();
      return true;
    }
    return false;
  }

  exportOpsBoardBackup() {
    const ob = this.getOpsBoard();
    return {
      format: 'orbit-workspace-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      opsBoard: ob,
      notes: this.getNotes()
    };
  }

  importOpsBoardBackup(payload) {
    if (!payload || typeof payload !== 'object' || !payload.opsBoard || typeof payload.opsBoard !== 'object') {
      throw new Error('无效的 ORBIT 工作空间备份文件');
    }
    const src = payload.opsBoard;
    const ob = this._ensureOpsBoard();
    if (Array.isArray(src.groups) && src.groups.length > 0) ob.groups = src.groups.map((g) => String(g).trim()).filter(Boolean);
    if (Array.isArray(src.items)) ob.items = src.items;
    if (Array.isArray(src.todos)) ob.todos = src.todos;
    if (Array.isArray(src.snippets)) ob.snippets = src.snippets;
    if (Array.isArray(src.snippetCategories) && src.snippetCategories.length > 0) ob.snippetCategories = src.snippetCategories;
    if (Array.isArray(src.releases)) ob.releases = src.releases;
    if (Array.isArray(src.contacts)) ob.contacts = src.contacts;
    if (Array.isArray(src.kbEntries)) ob.kbEntries = src.kbEntries;
    if (Array.isArray(src.serverSystems) && src.serverSystems.length > 0) ob.serverSystems = src.serverSystems;
    if (Array.isArray(src.servers)) ob.servers = src.servers;
    if (Array.isArray(src.easels)) ob.easels = src.easels;
    if (typeof payload.notes === 'string') {
      this.stateData.notes = payload.notes;
    }
    this.scheduleSaveState();
    return {
      items: ob.items.length,
      snippets: ob.snippets.length,
      contacts: ob.contacts.length,
      kbEntries: ob.kbEntries.length,
      releases: ob.releases.length
    };
  }

  // ==================== 团队协作与共享数据安全合并 ====================
  getTeamAuth() {
    const def = this._defaultStateData().teamAuth;
    return {
      ...def,
      ...(this.stateData.teamAuth && typeof this.stateData.teamAuth === 'object' ? this.stateData.teamAuth : {})
    };
  }

  updateTeamAuth(partial) {
    const cur = this.getTeamAuth();
    this.stateData.teamAuth = {
      ...cur,
      ...(partial && typeof partial === 'object' ? partial : {})
    };
    this.scheduleSaveState();
    return this.getTeamAuth();
  }

  /**
   * 打包当前工作空间的可共享板块（绝不包含密码库、书签、历史、待办、个人便签与个人设置）
   */
  getTeamSharePayload() {
    const ob = this.getOpsBoard();
    const tagTeam = (list) =>
      (Array.isArray(list) ? list : []).map((item) => ({
        ...item,
        source: 'team'
      }));
    return {
      groups: [...ob.groups],
      items: tagTeam(ob.items),
      snippets: tagTeam(ob.snippets),
      snippetCategories: [...ob.snippetCategories],
      releases: tagTeam(ob.releases),
      contacts: tagTeam(ob.contacts),
      kbEntries: tagTeam(ob.kbEntries),
      serverSystems: [...ob.serverSystems],
      servers: tagTeam(ob.servers)
    };
  }

  /**
   * 合并团队推送的共享工作空间数据：
   * - 仅替换 source === 'team' 的条目
   * - 100% 保留成员本机自建（source !== 'team'）的条目、待办、便签、书签与密码库
   */
  mergeTeamOpsBoard(remoteOpsBoard) {
    if (!remoteOpsBoard || typeof remoteOpsBoard !== 'object') {
      throw new Error('无效的团队共享数据包');
    }
    const ob = this._ensureOpsBoard();

    const mergeList = (localList, remoteList) => {
      const remoteArr = Array.isArray(remoteList)
        ? remoteList
            .filter((x) => x && typeof x === 'object')
            .map((x) => ({ ...x, source: 'team' }))
        : [];
      const remoteIds = new Set(remoteArr.map((x) => x.id).filter(Boolean));
      const localOnly = (Array.isArray(localList) ? localList : []).filter(
        (x) => x && x.source !== 'team' && (!x.id || !remoteIds.has(x.id))
      );
      return [...remoteArr, ...localOnly];
    };

    const mergeUniqueStrings = (remoteStrings, localStrings) => {
      const seen = new Set();
      const out = [];
      for (const s of [...(Array.isArray(remoteStrings) ? remoteStrings : []), ...(Array.isArray(localStrings) ? localStrings : [])]) {
        const clean = String(s || '').trim();
        if (clean && !seen.has(clean)) {
          seen.add(clean);
          out.push(clean);
        }
      }
      return out;
    };

    if (Array.isArray(remoteOpsBoard.groups) && remoteOpsBoard.groups.length > 0) {
      ob.groups = mergeUniqueStrings(remoteOpsBoard.groups, ob.groups);
    }
    if (Array.isArray(remoteOpsBoard.snippetCategories) && remoteOpsBoard.snippetCategories.length > 0) {
      ob.snippetCategories = mergeUniqueStrings(remoteOpsBoard.snippetCategories, ob.snippetCategories);
    }
    if (Array.isArray(remoteOpsBoard.items)) {
      ob.items = mergeList(ob.items, remoteOpsBoard.items);
    }
    if (Array.isArray(remoteOpsBoard.snippets)) {
      ob.snippets = mergeList(ob.snippets, remoteOpsBoard.snippets);
    }
    if (Array.isArray(remoteOpsBoard.releases)) {
      ob.releases = mergeList(ob.releases, remoteOpsBoard.releases);
    }
    if (Array.isArray(remoteOpsBoard.contacts)) {
      ob.contacts = mergeList(ob.contacts, remoteOpsBoard.contacts);
    }
    if (Array.isArray(remoteOpsBoard.kbEntries)) {
      ob.kbEntries = mergeList(ob.kbEntries, remoteOpsBoard.kbEntries);
    }
    if (Array.isArray(remoteOpsBoard.serverSystems) && remoteOpsBoard.serverSystems.length > 0) {
      ob.serverSystems = mergeUniqueStrings(remoteOpsBoard.serverSystems, ob.serverSystems);
    }
    if (Array.isArray(remoteOpsBoard.servers)) {
      ob.servers = mergeList(ob.servers, remoteOpsBoard.servers);
    }

    this.scheduleSaveState();
    return {
      items: Array.isArray(remoteOpsBoard.items) ? remoteOpsBoard.items.length : 0,
      snippets: Array.isArray(remoteOpsBoard.snippets) ? remoteOpsBoard.snippets.length : 0,
      releases: Array.isArray(remoteOpsBoard.releases) ? remoteOpsBoard.releases.length : 0,
      contacts: Array.isArray(remoteOpsBoard.contacts) ? remoteOpsBoard.contacts.length : 0,
      kbEntries: Array.isArray(remoteOpsBoard.kbEntries) ? remoteOpsBoard.kbEntries.length : 0,
      servers: Array.isArray(remoteOpsBoard.servers) ? remoteOpsBoard.servers.length : 0
    };
  }

  /**
   * 当设备被管理员吊销授权时，仅擦除本机缓存的团队共享条目（保留个人数据与个人密码库）
   */
  wipeTeamOpsBoard() {
    const ob = this._ensureOpsBoard();
    const keepLocal = (arr) => (Array.isArray(arr) ? arr.filter((x) => x && x.source !== 'team') : []);
    ob.items = keepLocal(ob.items);
    ob.snippets = keepLocal(ob.snippets);
    ob.releases = keepLocal(ob.releases);
    ob.contacts = keepLocal(ob.contacts);
    ob.kbEntries = keepLocal(ob.kbEntries);
    ob.servers = keepLocal(ob.servers);
    this.scheduleSaveState();
    return true;
  }

  // ==================== 密码库查看密码安全锁 ====================
  hasVaultPassword() {
    return Boolean(this.data.vaultSecurity && this.data.vaultSecurity.passHash && this.data.vaultSecurity.passSalt);
  }

  setVaultPassword(plainPassword, timeoutMin) {
    const pw = String(plainPassword || '');
    if (pw.length < 4) {
      throw new Error('查看密码长度至少需要 4 位');
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(pw, salt, 32).toString('hex');
    this.data.vaultSecurity = { passHash: hash, passSalt: salt };
    this.saveVault();
    if (typeof timeoutMin === 'number') {
      this.stateData.settings.vaultLockTimeoutMin = timeoutMin;
      this.scheduleSaveState();
    }
    return true;
  }

  verifyVaultPasswordDetailed(plainPassword, nowMs = Date.now()) {
    if (!this.hasVaultPassword()) {
      return { ok: true, lockedSeconds: 0, failCount: 0, remainingAttempts: 5, message: '' };
    }
    if (this._pwLockUntil > nowMs) {
      const lockedSeconds = Math.max(1, Math.ceil((this._pwLockUntil - nowMs) / 1000));
      return {
        ok: false,
        lockedSeconds,
        failCount: this._pwFailCount,
        remainingAttempts: 0,
        message: `尝试次数过多，密码库已临时锁定，请 ${lockedSeconds} 秒后再试`
      };
    }

    const { passHash, passSalt } = this.data.vaultSecurity;
    const derived = crypto.scryptSync(String(plainPassword || ''), passSalt, 32);
    const stored = Buffer.from(passHash, 'hex');
    const matched = derived.length === stored.length && crypto.timingSafeEqual(derived, stored);

    if (matched) {
      this._pwFailCount = 0;
      this._pwLockUntil = 0;
      return { ok: true, lockedSeconds: 0, failCount: 0, remainingAttempts: 5, message: '' };
    }

    this._pwFailCount += 1;
    let lockedSeconds = 0;
    if (this._pwFailCount === 5) lockedSeconds = 30;
    else if (this._pwFailCount === 6) lockedSeconds = 120;
    else if (this._pwFailCount >= 7) lockedSeconds = 600;

    if (lockedSeconds > 0) {
      this._pwLockUntil = nowMs + lockedSeconds * 1000;
      return {
        ok: false,
        lockedSeconds,
        failCount: this._pwFailCount,
        remainingAttempts: 0,
        message: `查看密码连续错误 ${this._pwFailCount} 次，已锁定 ${lockedSeconds} 秒`
      };
    }

    const remainingAttempts = Math.max(0, 5 - this._pwFailCount);
    return {
      ok: false,
      lockedSeconds: 0,
      failCount: this._pwFailCount,
      remainingAttempts,
      message: `查看密码不正确（连续错误 5 次将触发保护锁定，还可尝试 ${remainingAttempts} 次）`
    };
  }

  verifyVaultPassword(plainPassword, nowMs = Date.now()) {
    return this.verifyVaultPasswordDetailed(plainPassword, nowMs).ok;
  }

  // ==================== 设置 / 历史 / 便签 / 会话（独立状态文件） ====================
  getSettings() {
    return { ...this.stateData.settings };
  }

  updateSettings(partial) {
    this.stateData.settings = { ...this.stateData.settings, ...partial };
    this.scheduleSaveState();
    return this.getSettings();
  }

  listHistory(query = '') {
    const q = String(query || '').trim().toLowerCase();
    let list = Array.isArray(this.stateData.history) ? [...this.stateData.history] : [];
    if (q) {
      list = list.filter(
        (h) =>
          (h.title && h.title.toLowerCase().includes(q)) ||
          (h.url && h.url.toLowerCase().includes(q))
      );
    }
    return list.slice(0, 150);
  }

  addHistory({ title, url }) {
    const cleanUrl = String(url || '').trim();
    if (!cleanUrl || cleanUrl.startsWith('about:') || cleanUrl.startsWith('file:')) return null;
    const now = Date.now();
    this.stateData.history = (this.stateData.history || []).filter((h) => h.url !== cleanUrl);
    const entry = {
      id: crypto.randomUUID(),
      title: String(title || normalizeHost(cleanUrl) || cleanUrl).trim(),
      url: cleanUrl,
      visitedAt: now
    };
    this.stateData.history.unshift(entry);
    if (this.stateData.history.length > 300) {
      this.stateData.history = this.stateData.history.slice(0, 300);
    }
    this.scheduleSaveState();
    return entry;
  }

  clearHistory() {
    this.stateData.history = [];
    this.scheduleSaveState();
    return true;
  }

  deleteHistory(id) {
    const before = (this.stateData.history || []).length;
    this.stateData.history = (this.stateData.history || []).filter((h) => h.id !== id);
    if (this.stateData.history.length !== before) {
      this.scheduleSaveState();
      return true;
    }
    return false;
  }

  getNotes() {
    return typeof this.stateData.notes === 'string' ? this.stateData.notes : '';
  }

  saveNotes(text) {
    this.stateData.notes = String(text || '');
    this.scheduleSaveState();
    return this.stateData.notes;
  }

  getLastSessionTabs() {
    return Array.isArray(this.stateData.lastSessionTabs) ? [...this.stateData.lastSessionTabs] : [];
  }

  saveLastSessionTabs(tabs) {
    const clean = Array.isArray(tabs)
      ? tabs
          .filter((t) => t && typeof t.url === 'string' && /^https?:\/\//i.test(t.url))
          .slice(0, 30)
          .map((t) => ({
            url: t.url,
            title: String(t.title || ''),
            pinned: Boolean(t.pinned),
            workspaceId: String(t.workspaceId || 'ws-default'),
            containerId: String(t.containerId || ''),
            customLabel: t.containerId ? String(t.customLabel || '').trim().slice(0, 16) : ''
          }))
      : [];
    this.stateData.lastSessionTabs = clean;
    this.scheduleSaveState();
    this.flush();
    return clean;
  }

  // ==================== 导出 / 导入（支持明文 JSON、加密 .vbak、浏览器 CSV） ====================
  exportJson() {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        app: 'VaultBrowser',
        version: 2,
        accounts: this.data.accounts,
        bookmarks: this.data.bookmarks,
        bookmarkFolders: this.data.bookmarkFolders
      },
      null,
      2
    );
  }

  exportEncryptedBackup(passphrase) {
    const pw = String(passphrase || '');
    if (pw.length < 4) {
      throw new Error('备份口令长度至少需要 4 位');
    }
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(pw, salt, 32);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const plaintext = this.exportJson();
    const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return JSON.stringify(
      {
        format: 'VBE1',
        app: 'VaultBrowser',
        exportedAt: new Date().toISOString(),
        kdf: 'scrypt',
        cipher: 'aes-256-gcm',
        salt: salt.toString('base64'),
        iv: iv.toString('base64'),
        tag: tag.toString('base64'),
        ciphertext: enc.toString('base64')
      },
      null,
      2
    );
  }

  importEncryptedBackup(contentText, passphrase) {
    const envelope = JSON.parse(contentText);
    if (!envelope || envelope.format !== 'VBE1' || !envelope.ciphertext) {
      throw new Error('不是有效的 ORBIT 加密备份文件 (.vbak)');
    }
    const pw = String(passphrase || '');
    if (!pw) {
      throw new Error('请输入备份解密口令');
    }
    const salt = Buffer.from(envelope.salt, 'base64');
    const iv = Buffer.from(envelope.iv, 'base64');
    const tag = Buffer.from(envelope.tag, 'base64');
    const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
    const key = crypto.scryptSync(pw, salt, 32);
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      return this.importJson(plain);
    } catch {
      throw new Error('备份解密口令错误或文件已损坏');
    }
  }

  importJson(jsonText) {
    const parsed = JSON.parse(jsonText);
    const incoming = Array.isArray(parsed) ? parsed : parsed.accounts;
    if (!Array.isArray(incoming)) {
      throw new Error('JSON 格式不正确，未找到 accounts 数组');
    }
    let added = 0;
    let updated = 0;
    for (const item of incoming) {
      if (!item || (!item.url && !item.domain) || !item.password) continue;
      const matches = this.findAllMatchingCredentials(item.url || item.domain, item.username || '');
      // 仅当域名+用户名+密码三者完全一致时视为重复，避免覆盖堡垒机同域名同用户名不同密码的多台服务器
      const exactSame = matches.find((m) => m.password === item.password);
      if (exactSame) {
        if ((item.notes && !exactSame.notes) || (item.title && item.title !== exactSame.title && !exactSame.title)) {
          this.saveAccount({
            ...exactSame,
            title: exactSame.title || item.title,
            category: exactSame.category || item.category,
            notes: exactSame.notes || item.notes
          });
          updated++;
        }
      } else {
        this.saveAccount({
          title: item.title,
          url: item.url || item.domain,
          domain: item.domain,
          username: item.username || '',
          password: item.password,
          category: item.category || '导入',
          notes: item.notes || ''
        });
        added++;
      }
    }
    return { added, updated };
  }

  importChromeCsv(csvText) {
    const rows = parseCSV(csvText.replace(/^\uFEFF/, ''));
    if (rows.length < 2) {
      throw new Error('CSV 内容为空或格式不正确');
    }
    const headers = rows[0].map((h) => h.trim().toLowerCase());
    const idxName = headers.findIndex((h) => ['name', 'title', '名称', '标题', '网站名', '网站名称'].includes(h));
    const idxUrl = headers.findIndex((h) => ['url', 'origin_url', 'website', '网址', '网站', '链接', '地址'].includes(h));
    const idxUser = headers.findIndex((h) => ['username', 'login', 'user', 'account', '用户名', '账号', '登录名'].includes(h));
    const idxPass = headers.findIndex((h) => ['password', 'pass', 'pwd', '密码'].includes(h));
    const idxNote = headers.findIndex((h) => ['note', 'notes', 'remark', '备注', '说明'].includes(h));

    if (idxUrl === -1 || idxPass === -1) {
      throw new Error('未检测到标准浏览器密码 CSV 列头（需包含 网址/url 和 密码/password 列）');
    }

    let added = 0;
    let updated = 0;
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const url = (r[idxUrl] || '').trim();
      const password = r[idxPass] || '';
      const username = idxUser !== -1 ? (r[idxUser] || '').trim() : '';
      const title = idxName !== -1 ? (r[idxName] || '').trim() : '';
      const notes = idxNote !== -1 ? (r[idxNote] || '').trim() : '';

      if (!url || !password) continue;
      const matches = this.findAllMatchingCredentials(url, username);
      const exactSame = matches.find((m) => m.password === password);
      if (exactSame) {
        if (notes && !exactSame.notes) {
          this.saveAccount({ ...exactSame, notes });
          updated++;
        }
      } else {
        this.saveAccount({
          title: title || normalizeHost(url),
          url,
          username,
          password,
          category: '导入',
          notes
        });
        added++;
      }
    }
    return { added, updated };
  }
}

module.exports = {
  VaultStore,
  inspectRecoveryBackup,
  restoreRecoveryBackup,
  normalizeHost,
  getRootDomain,
  parseSiteIdentity,
  extractAppPrefix,
  maskAccount,
  generateTotp,
  extractTotpSecret,
  encodeBase32,
  parseOtpMigrationUri,
  evaluatePasswordStrength
};
