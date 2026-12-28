const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { VaultStore } = require('../src/vault-store');
const { validateFillTarget, webOrigin } = require('../src/security-boundaries');
const { buildAppPatchZip, applyPatchZipBuffer } = require('../src/patch-updater');
// 仅测试中模拟系统加密接口，生产环境仍使用原有 Windows DPAPI。
const safeStorage = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s), decryptString: b => b.toString() };
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-security-test-'));
const cleanup = dir => fs.rmSync(dir, { recursive: true, force: true });

test('密码库损坏时保留原始文件及现有备份，不创建空库', () => {
  const dir = temp();
  try {
    const file = path.join(dir, 'vault-data.enc');
    fs.writeFileSync(file, 'invalid vault');
    fs.writeFileSync(file + '.bak', 'existing backup');
    assert.throws(() => new VaultStore({ userDataDir: dir, safeStorage }), /密码库无法读取/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'invalid vault');
    assert.equal(fs.readFileSync(file + '.bak', 'utf8'), 'existing backup');
  } finally { cleanup(dir); }
});

test('浏览器状态损坏时保留数据，拒绝初始化覆盖', () => {
  const dir = temp();
  try {
    new VaultStore({ userDataDir: dir, safeStorage });
    const file = path.join(dir, 'browser-state.enc');
    fs.writeFileSync(file, 'invalid state');
    assert.throws(() => new VaultStore({ userDataDir: dir, safeStorage }), /浏览器状态无法读取/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'invalid state');
  } finally { cleanup(dir); }
});

test('滚动备份失败时原始密码库保持不变', () => {
  const dir = temp();
  try {
    const store = new VaultStore({ userDataDir: dir, safeStorage });
    const file = path.join(dir, 'vault-data.enc');
    const before = fs.readFileSync(file);
    fs.mkdirSync(file + '.bak');
    assert.throws(() => store.saveVault());
    assert.deepEqual(fs.readFileSync(file), before);
  } finally { cleanup(dir); }
});

test('密码与 TOTP 填充校验窗口归属、顶层页面及完整来源', () => {
  const localUi = 'file:///D:/ORBIT/resources/app/renderer/index.html';
  const sender = { id: 7, isDestroyed: () => false, getURL: () => localUi + '?incognito=1' };
  const frame = { url: localUi, parent: null };
  const wc = { isDestroyed: () => false, getType: () => 'webview', hostWebContents: sender, getURL: () => 'https://portal.example.com:8443/login' };
  const opts = { localUi, sender, frame, wc, accountUrl: 'https://portal.example.com:8443/auth' };
  assert.equal(validateFillTarget(opts).ok, true);
  for (const accountUrl of ['http://portal.example.com:8443', 'https://portal.example.com', 'https://other.example.com:8443', 'https://www.portal.example.com:8443']) assert.equal(validateFillTarget({...opts, accountUrl}).ok, false);
  assert.equal(validateFillTarget({...opts,wc:{...wc,hostWebContents:{id:8}}}).ok,false);
  assert.equal(validateFillTarget({...opts,frame:{...frame,parent:{}}}).ok,false);
  assert.equal(validateFillTarget({...opts,frame:{url:'https://evil.example'}}).ok,false);
  assert.equal(webOrigin('file:///C:/secret'), '');
});

test('证书白名单不允许旧的无指纹记录放行新证书', () => {
  const dir = temp();
  try {
    const store = new VaultStore({ userDataDir: dir, safeStorage });
    store.trustCertHost('example.com');
    assert.equal(store.isCertHostTrusted('example.com','NEW'),false);
    store.trustCertHost('example.com','AA');
    assert.equal(store.isCertHostTrusted('example.com','AA'),true);
    assert.equal(store.isCertHostTrusted('example.com','BB'),false);
  } finally { cleanup(dir); }
});

test('热更新拒绝版本不匹配和降级，模拟覆盖失败恢复旧文件并删除新增文件', () => {
  const src = temp(), dst = temp(), backups = temp();
  const copy = fs.copyFileSync;
  try {
    for (const dir of [src,dst]) fs.mkdirSync(path.join(dir,'renderer'));
    fs.writeFileSync(path.join(src,'package.json'),JSON.stringify({version:'1.0.1'}));
    fs.writeFileSync(path.join(src,'main.js'),'NEW');
    fs.writeFileSync(path.join(src,'a-new.js'),'NEW FILE');
    fs.writeFileSync(path.join(src,'renderer','index.html'),'NEW PAGE');
    fs.writeFileSync(path.join(dst,'package.json'),JSON.stringify({version:'1.0.0'}));
    fs.writeFileSync(path.join(dst,'main.js'),'OLD');
    fs.writeFileSync(path.join(dst,'renderer','index.html'),'OLD PAGE');
    const built=buildAppPatchZip(src,'1.0.1');
    const opts={zipBuffer:built.zipBuffer,expectedSha256:built.sha256,appDir:dst,backupRootDir:backups};
    assert.throws(()=>applyPatchZipBuffer({...opts,expectedVersion:'1.0.2'}),/版本/);
    fs.copyFileSync = (from,to,...args) => {
      if (to === path.join(dst,'main.js') && from.includes('extracted')) {
        fs.writeFileSync(to,'PARTIAL'); throw new Error('simulated write failure');
      }
      return copy(from,to,...args);
    };
    assert.throws(()=>applyPatchZipBuffer({...opts,expectedVersion:'1.0.1'}),/simulated write failure/);
    fs.copyFileSync=copy;
    assert.equal(fs.readFileSync(path.join(dst,'main.js'),'utf8'),'OLD');
    assert.equal(fs.existsSync(path.join(dst,'a-new.js')),false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dst,'package.json'),'utf8')).version,'1.0.0');
    assert.equal(applyPatchZipBuffer({...opts,expectedVersion:'1.0.1'}).ok,true);
    assert.throws(()=>applyPatchZipBuffer(opts),/版本/);
  } finally { fs.copyFileSync=copy; cleanup(src); cleanup(dst); cleanup(backups); }
});

test('更新下载流不能超过清单大小，截断包也被拒绝', async () => {
  const { readPatchResponse } = require('../src/patch-updater');
  assert.equal((await readPatchResponse(new Response(Buffer.alloc(64)),64)).length,64);
  await assert.rejects(readPatchResponse(new Response(Buffer.alloc(65)),64),/超过/);
  await assert.rejects(readPatchResponse(new Response(Buffer.alloc(63)),64),/不一致/);
  await assert.rejects(readPatchResponse(new Response(Buffer.alloc(64)),99*1024*1024),/无效/);
});

test('签名更新必须由正确密钥签发，修改和额外文件即使重新计算哈希仍被拦截', () => {
  const crypto = require('node:crypto');
  const {signDirectory,verifyDirectory,SIGNATURE_FILE}=require('../src/patch-signature');
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
  const trustedKey=publicKey.export({type:'spki',format:'pem'});
  const signingKey=privateKey.export({type:'pkcs8',format:'pem'});
  const otherKey=crypto.generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'});
  const src=temp(), dst=temp(), backups=temp();
  try {
    for(const dir of [src,dst]) fs.mkdirSync(path.join(dir,'renderer'));
    fs.writeFileSync(path.join(src,'package.json'),JSON.stringify({version:'1.0.1'}));
    fs.writeFileSync(path.join(src,'main.js'),'NEW');
    fs.writeFileSync(path.join(src,'renderer','index.html'),'NEW PAGE');
    fs.writeFileSync(path.join(dst,'package.json'),JSON.stringify({version:'1.0.0'}));
    fs.writeFileSync(path.join(dst,'main.js'),'OLD');
    fs.writeFileSync(path.join(dst,'renderer','index.html'),'OLD PAGE');
    assert.throws(()=>signDirectory(src,'1.0.1',signingKey,otherKey),/不匹配/);
    const signed=buildAppPatchZip(src,'1.0.1',{signingKey,trustedKey});
    const unsigned=buildAppPatchZip(src,'1.0.1');
    const opts={expectedVersion:'1.0.1',appDir:dst,backupRootDir:backups,trustedKey};
    assert.throws(()=>applyPatchZipBuffer({...opts,zipBuffer:unsigned.zipBuffer,expectedSha256:unsigned.sha256}),/签名/);
    assert.throws(()=>applyPatchZipBuffer({...opts,zipBuffer:signed.zipBuffer,expectedSha256:signed.sha256,trustedKey:otherKey}),/签名/);
    signDirectory(src,'1.0.1',signingKey,trustedKey);
    assert.equal(verifyDirectory(src,'1.0.1',trustedKey),true);
    fs.writeFileSync(path.join(src,'main.js'),'CHANGED');
    assert.throws(()=>verifyDirectory(src,'1.0.1',trustedKey),/签名/);
    fs.writeFileSync(path.join(src,'main.js'),'NEW');
    fs.writeFileSync(path.join(src,'renderer','extra.js'),'EXTRA');
    assert.throws(()=>verifyDirectory(src,'1.0.1',trustedKey),/签名/);
    fs.unlinkSync(path.join(src,'renderer','extra.js'));
    assert.equal(applyPatchZipBuffer({...opts,zipBuffer:signed.zipBuffer,expectedSha256:signed.sha256}).ok,true);
    assert.equal(fs.existsSync(path.join(dst,SIGNATURE_FILE)),false);
  } finally {cleanup(src);cleanup(dst);cleanup(backups);}
});

test('已验证备份恢复后原始损坏文件与备份仍完整', () => {
  const {inspectRecoveryBackup,restoreRecoveryBackup}=require('../src/vault-store');
  const dir=temp();
  try {
    const store=new VaultStore({userDataDir:dir,safeStorage});
    store.saveAccount({url:'https://test.example',username:'test',password:'dummy',title:'test'});
    store.saveVault();
    const file=path.join(dir,'vault-data.enc');
    const backup=fs.readFileSync(file+'.bak');
    fs.writeFileSync(file,'broken');
    assert.ok(inspectRecoveryBackup(file,safeStorage).size>0);
    const result=restoreRecoveryBackup(file,safeStorage);
    assert.equal(fs.readFileSync(result.preserved,'utf8'),'broken');
    assert.deepEqual(fs.readFileSync(file+'.bak'),backup);
    assert.equal(new VaultStore({userDataDir:dir,safeStorage}).listAccounts().length,1);
    fs.writeFileSync(file+'.bak','broken backup');
    const original=fs.readFileSync(file);
    assert.throws(()=>restoreRecoveryBackup(file,safeStorage));
    assert.deepEqual(fs.readFileSync(file),original);
  } finally {cleanup(dir);}
});

test('状态退出同步保存不被旧队列覆盖，并保留上一次状态备份', async () => {
  const dir=temp();
  try {
    const store=new VaultStore({userDataDir:dir,safeStorage});
    store.stateData.notes='old';store.saveStateSync();
    store.stateData.notes='queued';store._stateDirty=true;
    const pending=store._flushStateAsync();
    store.stateData.notes='latest';store.saveStateSync();
    await pending;
    assert.equal(new VaultStore({userDataDir:dir,safeStorage}).stateData.notes,'latest');
    assert.ok(fs.existsSync(path.join(dir,'browser-state.enc.bak')));
  } finally {cleanup(dir);}
});

test('已确认的 ORBIT HTTP 地址只迁移到同一服务 HTTPS，其他服务器不变', () => {
  const {normalizeTeamServerUrl}=require('../src/device-auth');
  assert.equal(normalizeTeamServerUrl('http://81.71.126.110:8390/'),'https://81.71.126.110');
  assert.equal(normalizeTeamServerUrl('http://orbit.ygyzn.cn'),'https://81.71.126.110');
  assert.equal(normalizeTeamServerUrl('https://81.71.126.110'),'https://81.71.126.110');
  assert.equal(normalizeTeamServerUrl('http://81.71.126.110:8390/other'),'http://81.71.126.110:8390/other');
  assert.equal(normalizeTeamServerUrl('http://example.com:8390'),'http://example.com:8390');
});
