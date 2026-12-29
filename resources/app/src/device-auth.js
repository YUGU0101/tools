const crypto = require('crypto');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

let cachedDeviceId = '';

function readWindowsMachineGuid() {
  if (process.platform !== 'win32') return '';
  try {
    const out = execSync(
      'reg query "HKLM\\SOFTWARE\\Microsoft\\Cryptography" /v MachineGuid',
      { encoding: 'utf8', timeout: 2000, windowsHide: true }
    );
    const m = out.match(/MachineGuid\s+REG_SZ\s+([^\r\n]+)/i);
    return m && m[1] ? m[1].trim() : '';
  } catch {
    return '';
  }
}

/**
 * 获取与当前电脑硬件/系统绑定的唯一设备码（格式：ORB-XXXX-XXXX-XXXX）
 * 直接复制绿色版文件夹到他人电脑时，设备码会自动变化，无法绕过授权。
 */
function getHardwareDeviceId() {
  if (cachedDeviceId) return cachedDeviceId;
  const guid = readWindowsMachineGuid();
  const cpuModel = (os.cpus() && os.cpus()[0] && os.cpus()[0].model) || '';
  const username = (() => {
    try {
      return os.userInfo().username || '';
    } catch {
      return '';
    }
  })();
  const rawSeed = guid
    ? `WIN-GUID:${guid}|USER:${username}`
    : `FALLBACK:${os.hostname()}|${username}|${cpuModel}|${os.platform()}|${os.arch()}`;
  const hash = crypto
    .createHash('sha256')
    .update(`ORBIT-DEVICE-V1::${rawSeed}`)
    .digest('hex')
    .toUpperCase();
  cachedDeviceId = `ORB-${hash.slice(0, 4)}-${hash.slice(4, 8)}-${hash.slice(8, 12)}`;
  return cachedDeviceId;
}

/**
 * 评估已授权设备的 7 天离线宽限期（带系统时钟回拨检测）
 */
function evaluateOfflineGrace(teamAuth, nowMs = Date.now(), graceDays = 7) {
  if (!teamAuth || teamAuth.status !== 'approved' || !teamAuth.deviceToken) {
    return {
      allowed: false,
      reason: 'not-approved',
      remainingMs: 0,
      remainingDays: 0
    };
  }
  const lastVerifiedAt = Number(teamAuth.lastVerifiedAt || 0);
  if (!Number.isFinite(lastVerifiedAt) || lastVerifiedAt <= 0) {
    return {
      allowed: false,
      reason: 'never-verified',
      remainingMs: 0,
      remainingDays: 0
    };
  }
  // 允许最多 1 小时时钟误差，防止通过将系统日期往回拨无限续命
  if (nowMs < lastVerifiedAt - 3600 * 1000) {
    return {
      allowed: false,
      reason: 'clock-rollback',
      remainingMs: 0,
      remainingDays: 0
    };
  }
  const graceMs = Math.max(1, Number(graceDays || 7)) * 24 * 3600 * 1000;
  const elapsed = Math.max(0, nowMs - lastVerifiedAt);
  if (elapsed <= graceMs) {
    const remainingMs = graceMs - elapsed;
    const remainingDays = Math.max(1, Math.ceil(remainingMs / (24 * 3600 * 1000)));
    return {
      allowed: true,
      reason: 'offline-grace',
      remainingMs,
      remainingDays
    };
  }
  return {
    allowed: false,
    reason: 'grace-expired',
    remainingMs: 0,
    remainingDays: 0
  };
}

function normalizeServerUrl(rawUrl) {
  let u = String(rawUrl || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) {
    u = 'https://' + u;
  }
  try {
    const parsed = new URL(u);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

// ORBIT 当前团队服务从已确认的旧 HTTP 入口迁移至同一公网 IP 的 HTTPS。
// 不重写其他团队的地址，不依赖远程重定向，不把令牌转交其他服务器。
function normalizeTeamServerUrl(rawUrl) {
  const base = normalizeServerUrl(rawUrl);
  if (
    base === 'http://81.71.126.110:8390' ||
    base === 'https://81.71.126.110:8390' ||
    base === 'http://orbit.ygyzn.cn:8390' ||
    base === 'http://orbit.ygyzn.cn'
  ) {
    return 'https://81.71.126.110';
  }
  return base;
}

/**
 * 读取随安装包预置的可选 team-config.json（管理员分发给 8 人团队时可内置服务器地址与强制授权开关）
 */
function loadBundledTeamConfig(appRootDir) {
  try {
    const cfgPath = path.join(appRootDir, 'team-config.json');
    if (!fs.existsSync(cfgPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      serverUrl: normalizeServerUrl(parsed.serverUrl || ''),
      requireAuth: Boolean(parsed.requireAuth),
      teamName: String(parsed.teamName || 'ORBIT 运维团队').trim()
    };
  } catch {
    return null;
  }
}

module.exports = {
  getHardwareDeviceId,
  evaluateOfflineGrace,
  normalizeServerUrl,
  normalizeTeamServerUrl,
  loadBundledTeamConfig
};
