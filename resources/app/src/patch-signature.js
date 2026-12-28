'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const SIGNATURE_FILE = 'orbit-patch-signature.json';
const ROOT_FILES = new Set(['main.js','preload.js','webview-preload.js','package.json','package-lock.json','README.md']);
const ROOT_DIRS = new Set(['assets','renderer','src']);
const MAX_BYTES = 100 * 1024 * 1024;
function inventory(root) {
  const files = [], seen = new Set();
  let total = 0;
  function walk(dir, prefix = '') {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const name = prefix ? `${prefix}/${ent.name}` : ent.name;
      if (!prefix && name === SIGNATURE_FILE) continue;
      if (/[\\:*?"<>|\x00-\x1f]/.test(ent.name) || /[. ]$/.test(ent.name) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(ent.name)) throw new Error('非法补丁文件名');
      if (seen.has(name.toLowerCase())) throw new Error('补丁存在重复文件路径');
      seen.add(name.toLowerCase());
      if (!prefix && !(ent.isDirectory() ? ROOT_DIRS.has(name) : ROOT_FILES.has(name))) throw new Error(`补丁含未授权路径：${name}`);
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full, name);
      else if (ent.isFile()) {
        const bytes = fs.readFileSync(full);
        if ((/\.pem$/i.test(name) && name !== 'src/patch-public-key.pem') || /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(bytes.toString('utf8'))) throw new Error('禁止将私钥打入更新包');
        total += bytes.length;
        if (total > MAX_BYTES || files.length >= 5000) throw new Error('补丁文件超过限制');
        files.push({ path: name, size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
      } else throw new Error('补丁不允许链接或特殊文件');
    }
  }
  walk(root);
  return files.sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}
function canonical(root, version) {
  if (!/^\d{1,9}\.\d{1,9}\.\d{1,9}(?:\.\d{1,9})?$/.test(version)) throw new Error('签名版本无效');
  return Buffer.from(JSON.stringify({ format: 'ORBIT-PATCH-ED25519-v1', version, files: inventory(root) }), 'utf8');
}
function signDirectory(root, version, key, trustedKey) {
  const privateKey = crypto.createPrivateKey(key);
  const trusted = crypto.createPublicKey(trustedKey);
  if (privateKey.asymmetricKeyType !== 'ed25519' || trusted.asymmetricKeyType !== 'ed25519' || !crypto.createPublicKey(privateKey).export({type:'spki',format:'der'}).equals(trusted.export({type:'spki',format:'der'}))) throw new Error('签名私钥与 ORBIT 内置公钥不匹配');
  const signature = crypto.sign(null, canonical(root, version), privateKey).toString('base64');
  fs.writeFileSync(path.join(root,SIGNATURE_FILE), JSON.stringify({format:'ORBIT-PATCH-ED25519-v1',version,signature}), {flag:'wx'});
}
function verifyDirectory(root, version, trustedKey) {
  let record;
  try { record = JSON.parse(fs.readFileSync(path.join(root,SIGNATURE_FILE),'utf8')); } catch { throw new Error('更新包缺少有效数字签名'); }
  if (record.format !== 'ORBIT-PATCH-ED25519-v1' || record.version !== version || !/^[A-Za-z0-9+/]{86}==$/.test(String(record.signature || ''))) throw new Error('更新包签名元数据无效');
  const key=crypto.createPublicKey(trustedKey);
  if (key.asymmetricKeyType !== 'ed25519' || !crypto.verify(null, canonical(root, version), key, Buffer.from(record.signature,'base64'))) throw new Error('更新包数字签名验证失败');
  return true;
}
module.exports={SIGNATURE_FILE,signDirectory,verifyDirectory};
