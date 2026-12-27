const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  VaultStore,
  normalizeHost,
  getRootDomain,
  generateTotp,
  extractTotpSecret,
  encodeBase32,
  parseOtpMigrationUri
} = require('../src/vault-store');
const { getBeijingCalendarInfo } = require('../renderer/calendar-widget');

function createTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lanzhou-browser-test-'));
}

test('VaultStore 双文件分离存储与脱敏列表', () => {
  const dir = createTempDir();
  try {
    const store = new VaultStore({ userDataDir: dir, safeStorage: null });
    const saved = store.saveAccount({
      title: '测试站点',
      url: 'https://login.example.com.cn/auth',
      username: 'alice',
      password: 'SecretPassword!123',
      category: '工作'
    });
    assert.equal(saved.domain, 'login.example.com.cn');
    assert.equal(getRootDomain(saved.domain), 'example.com.cn');

    const masked = store.listAccountsMasked();
    assert.equal(masked.length, 1);
    assert.equal(masked[0].password, undefined);
    assert.equal(masked[0].hasPassword, true);

    store.addHistory({ title: '百度', url: 'https://www.baidu.com' });
    store.saveNotes('测试便签内容');
    store.saveLastSessionTabs([{ url: 'https://github.com', title: 'GitHub' }]);
    store.flush();

    assert.equal(fs.existsSync(path.join(dir, 'vault-data.enc')), true);
    assert.equal(fs.existsSync(path.join(dir, 'browser-state.enc')), true);

    const reloaded = new VaultStore({ userDataDir: dir, safeStorage: null });
    assert.equal(reloaded.listAccounts().length, 1);
    assert.equal(reloaded.listAccounts()[0].password, 'SecretPassword!123');
    assert.equal(reloaded.listHistory().length, 1);
    assert.equal(reloaded.getNotes(), '测试便签内容');
    assert.equal(reloaded.getLastSessionTabs().length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('旧版书签预设迁移无损合并（不覆盖用户自定义书签）', () => {
  const dir = createTempDir();
  try {
    const legacy = {
      version: 1,
      bookmarksPresetVersion: 1,
      accounts: [],
      bookmarks: [{ id: 'custom-1', title: '我的内网', url: 'https://intranet.local', folder: '工作' }],
      history: [{ id: 'h1', title: '旧历史', url: 'https://old.example.com', visitedAt: 1000 }],
      notes: '旧便签',
      settings: { searchEngine: 'google' }
    };
    fs.writeFileSync(path.join(dir, 'vault-data.enc'), JSON.stringify(legacy), 'utf8');

    const store = new VaultStore({ userDataDir: dir, safeStorage: null });
    const urls = store.listBookmarks().map((b) => b.url);
    assert.ok(urls.includes('https://intranet.local'), '用户自定义书签应被保留');
    assert.ok(urls.includes('https://github.com'), '缺失的预设书签应被合并补齐');
    assert.equal(store.getNotes(), '旧便签');
    assert.equal(store.getSettings().searchEngine, 'google');
    assert.equal(store.listHistory().length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CSV 与 JSON 导入同域名同用户名不同密码不互相覆盖（堡垒机多服务器场景）', () => {
  const dir = createTempDir();
  try {
    const store = new VaultStore({ userDataDir: dir, safeStorage: null });
    const csv = [
      'name,url,username,password,note',
      '服务器A,https://jump.corp.local,root,PassAAA111,Web01',
      '服务器B,https://jump.corp.local,root,PassBBB222,DB01',
      '服务器A重复,https://jump.corp.local,root,PassAAA111,Web01'
    ].join('\n');

    const res = store.importChromeCsv(csv);
    assert.equal(res.added, 2);
    const list = store.matchAccountsByUrl('https://jump.corp.local');
    assert.equal(list.length, 2);
    const passwords = new Set(list.map((a) => a.password));
    assert.ok(passwords.has('PassAAA111'));
    assert.ok(passwords.has('PassBBB222'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('加密备份 (.vbak) 导出、解密导入与错误口令拦截', () => {
  const dir1 = createTempDir();
  const dir2 = createTempDir();
  try {
    const store1 = new VaultStore({ userDataDir: dir1, safeStorage: null });
    store1.saveAccount({
      title: 'GitHub',
      url: 'https://github.com/login',
      username: 'dev',
      password: 'UltraStrong#Password99'
    });

    const vbak = store1.exportEncryptedBackup('MyBackupPass2026');
    const parsed = JSON.parse(vbak);
    assert.equal(parsed.format, 'VBE1');
    assert.equal(vbak.includes('UltraStrong#Password99'), false, '加密备份中不得包含明文密码');

    const store2 = new VaultStore({ userDataDir: dir2, safeStorage: null });
    assert.throws(() => store2.importEncryptedBackup(vbak, 'WrongPass'), /口令错误/);

    const imported = store2.importEncryptedBackup(vbak, 'MyBackupPass2026');
    assert.equal(imported.added, 1);
    assert.equal(store2.listAccounts()[0].password, 'UltraStrong#Password99');
  } finally {
    fs.rmSync(dir1, { recursive: true, force: true });
    fs.rmSync(dir2, { recursive: true, force: true });
  }
});

test('书签拖拽重排、证书白名单与查看密码校验', () => {
  const dir = createTempDir();
  try {
    const store = new VaultStore({ userDataDir: dir, safeStorage: null });
    store.createBookmarkFolder('工具');
    const bms = store.listBookmarks();
    const firstId = bms[0].id;
    const lastId = bms[bms.length - 1].id;
    assert.equal(store.reorderBookmark(lastId, firstId, '常用'), true);
    assert.equal(store.listBookmarks()[0].id, lastId);

    assert.equal(store.reorderBookmark(firstId, null, '工具'), true);
    const moved = store.listBookmarks().find((b) => b.id === firstId);
    assert.equal(moved.folder, '工具');

    store.trustCertHost('10.0.0.8', 'AA:BB:CC');
    assert.equal(store.isCertHostTrusted('10.0.0.8', 'AA:BB:CC'), true);
    assert.equal(store.isCertHostTrusted('10.0.0.8', 'DD:EE:FF'), false);
    assert.equal(store.removeTrustedCertHost('10.0.0.8'), true);
    assert.equal(store.isCertHostTrusted('10.0.0.8', 'AA:BB:CC'), false);

    assert.equal(store.hasVaultPassword(), false);
    store.setVaultPassword('8888', 15);
    assert.equal(store.hasVaultPassword(), true);
    assert.equal(store.verifyVaultPassword('8888'), true);
    assert.equal(store.verifyVaultPassword('9999'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('日历节气与按天缓存一致性', () => {
  const t1 = new Date('2026-12-25T10:00:00+08:00');
  const t2 = new Date('2026-12-25T23:59:59+08:00');
  const info1 = getBeijingCalendarInfo(t1);
  const info2 = getBeijingCalendarInfo(t2);
  assert.equal(info1.time24, '10:00:00');
  assert.equal(info2.time24, '23:59:59');
  assert.equal(info1.dateFull, info2.dateFull);
  assert.match(info1.festivalText, /圣诞节/);
});


test('RFC 6238 TOTP / 2FA 离线算法与 otpauth URI 解析', () => {
  // RFC 6238 标准测试向量：ASCII "12345678901234567890" 的 Base32 为 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
  // 在 t = 59000ms (step = 1) 时，6 位 SHA1 TOTP 标准输出为 287082
  const res = generateTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59000);
  assert.equal(res.code, '287082');
  assert.equal(res.remainingSec, 1);

  const uri = 'otpauth://totp/GitHub:dev?secret=JBSW-Y3DP-EHPK-3PXP&issuer=GitHub';
  assert.equal(extractTotpSecret(uri), 'JBSWY3DPEHPK3PXP');
  const res2 = generateTotp(uri, 1700000000000);
  assert.match(res2.code, /^\d{6}$/);
});

test('密码健康体检、站点偏好记忆与持久化下载记录', () => {
  const dir = createTempDir();
  try {
    const store = new VaultStore({ userDataDir: dir, safeStorage: null });
    store.saveAccount({ title: '弱密码站', url: 'https://a.example.com', username: 'u1', password: '123456' });
    store.saveAccount({ title: '复用站1', url: 'https://b.example.com', username: 'u2', password: 'SharedStrong#2026', totpSecret: 'JBSWY3DPEHPK3PXP' });
    store.saveAccount({ title: '复用站2', url: 'https://c.example.com', username: 'u3', password: 'SharedStrong#2026' });

    const health = store.getPasswordHealth();
    assert.equal(health.total, 3);
    assert.equal(health.weak.length, 1);
    assert.equal(health.reusedGroups.length, 1);
    assert.equal(health.reusedGroups[0].length, 2);
    assert.equal(health.totpCount, 1);
    assert.ok(health.score < 100);

    // 脱敏列表不暴露 totpSecret 原文，但标记 hasTotp
    const masked = store.listAccountsMasked();
    const withTotp = masked.find((a) => a.title === '复用站1');
    assert.equal(withTotp.totpSecret, undefined);
    assert.equal(withTotp.hasTotp, true);

    // 站点偏好记忆与默认值清理
    store.setSitePref('docs.example.com', { zoomFactor: 1.2, darkReader: true });
    assert.deepEqual(store.getSitePrefs()['docs.example.com'], { zoomFactor: 1.2, darkReader: true });
    store.setSitePref('docs.example.com', { zoomFactor: 1, darkReader: false });
    assert.equal(store.getSitePrefs()['docs.example.com'], undefined);

    // 持久化下载记录与证书白名单列表
    store.upsertDownload({ id: 'dl-1', filename: 'report.pdf', state: 'completed', savePath: 'C:\\report.pdf' });
    store.trustCertHost('10.10.1.5', '11:22:33');
    store.flush();

    const reloaded = new VaultStore({ userDataDir: dir, safeStorage: null });
    assert.equal(reloaded.listDownloads().length, 1);
    assert.equal(reloaded.listDownloads()[0].filename, 'report.pdf');
    assert.equal(reloaded.listTrustedCertHosts().length, 1);
    assert.equal(reloaded.listTrustedCertHosts()[0].host, '10.10.1.5');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('Google Authenticator otpauth-migration Protobuf 解析与批量导入自动匹配', () => {
  const jsQR = require('jsqr');
  assert.equal(typeof jsQR, 'function');

  // 手动构造合法的 Google Authenticator MigrationPayload Protobuf（含 2 个账号）
  const encodeVarint = (n) => {
    const out = [];
    let v = n;
    while (v > 0x7f) {
      out.push((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    out.push(v);
    return Buffer.from(out);
  };
  const encodeBytesField = (fieldNum, buf) =>
    Buffer.concat([encodeVarint((fieldNum << 3) | 2), encodeVarint(buf.length), buf]);
  const encodeVarintField = (fieldNum, val) =>
    Buffer.concat([encodeVarint((fieldNum << 3) | 0), encodeVarint(val)]);

  const secret1 = Buffer.from('12345678901234567890', 'ascii');
  const otp1 = Buffer.concat([
    encodeBytesField(1, secret1),
    encodeBytesField(2, Buffer.from('GitHub:alice@example.com', 'utf8')),
    encodeBytesField(3, Buffer.from('GitHub', 'utf8')),
    encodeVarintField(5, 1),
    encodeVarintField(6, 2)
  ]);

  const secret2 = Buffer.from('Hello!DeadBeef', 'ascii');
  const otp2 = Buffer.concat([
    encodeBytesField(1, secret2),
    encodeBytesField(2, Buffer.from('Aliyun:ops-admin', 'utf8')),
    encodeBytesField(3, Buffer.from('Aliyun', 'utf8')),
    encodeVarintField(5, 1),
    encodeVarintField(6, 2)
  ]);

  const payload = Buffer.concat([encodeBytesField(1, otp1), encodeBytesField(1, otp2)]);
  const migrationUri = `otpauth-migration://offline?data=${encodeURIComponent(payload.toString('base64'))}`;

  const parsed = parseOtpMigrationUri(migrationUri);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].issuer, 'GitHub');
  assert.equal(parsed[0].username, 'alice@example.com');
  assert.equal(parsed[0].secret, encodeBase32(secret1));
  assert.equal(generateTotp(parsed[0].secret, 59000).code, '287082');

  assert.equal(parsed[1].issuer, 'Aliyun');
  assert.equal(parsed[1].username, 'ops-admin');

  // 测试批量导入：GitHub 自动匹配到已有账号，Aliyun 自动新建独立 2FA 条目
  const dir = createTempDir();
  try {
    const store = new VaultStore({ userDataDir: dir, safeStorage: null });
    store.saveAccount({
      title: 'GitHub',
      url: 'https://github.com/login',
      username: 'alice@example.com',
      password: 'MyStrongPassword#99'
    });

    const importRes = store.importTotpEntries(parsed);
    assert.equal(importRes.bound, 1);
    assert.equal(importRes.created, 1);
    const list = store.listAccounts();
    const gh = list.find((a) => a.title === 'GitHub');
    assert.equal(gh.password, 'MyStrongPassword#99', '绑定 2FA 不得覆盖原密码');
    assert.equal(gh.totpSecret, parsed[0].secret);
    const ali = list.find((a) => a.title === 'Aliyun');
    assert.equal(ali.category, '2FA');
    assert.equal(ali.totpSecret, parsed[1].secret);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('广告拦截开关与域名白名单持久化', () => {
  const dir = createTempDir();
  try {
    const store = new VaultStore({ userDataDir: dir, safeStorage: null });
    assert.equal(store.getAdBlockConfig().enabled, true);
    assert.deepEqual(store.getAdBlockConfig().whitelist, []);

    const cfg1 = store.toggleAdBlockWhitelist('https://www.example.com/news');
    assert.ok(cfg1.whitelist.includes('example.com'));
    store.updateSettings({ adBlockEnabled: false, mouseGesturesEnabled: false });
    store.flush();

    const reloaded = new VaultStore({ userDataDir: dir, safeStorage: null });
    assert.equal(reloaded.getAdBlockConfig().enabled, false);
    assert.ok(reloaded.getAdBlockConfig().whitelist.includes('example.com'));
    assert.equal(reloaded.getSettings().mouseGesturesEnabled, false);

    const cfg2 = reloaded.toggleAdBlockWhitelist('example.com');
    assert.equal(cfg2.whitelist.includes('example.com'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('智能即时工具：无 eval 计算器、时间戳、UUID、单位换算与 Base64', () => {
  const { evaluateInstantQuery, safeEvalMath } = require('../renderer/instant-tools');
  assert.equal(safeEvalMath('(1280 + 20) * 0.85 - 5'), '1100');
  assert.equal(safeEvalMath('2 ^ 10'), '1024');
  assert.equal(safeEvalMath('10 / 0'), null);
  assert.equal(safeEvalMath('alert(1)'), null);

  const tsRes = evaluateInstantQuery('1700000000');
  assert.equal(tsRes[0].badge, '时间转换');
  assert.match(tsRes[0].title, /^2023-11-15/);

  const uuidRes = evaluateInstantQuery('uuid');
  assert.match(uuidRes[0].copyValue, /^[0-9a-f-]{36}$/i);

  const unitRes = evaluateInstantQuery('32px to rem');
  assert.equal(unitRes[0].copyValue, '2rem');

  const b64Res = evaluateInstantQuery('b64 hello');
  assert.equal(b64Res[0].copyValue, 'aGVsbG8=');
  const unb64Res = evaluateInstantQuery('unb64 aGVsbG8=');
  assert.equal(unb64Res[0].copyValue, 'hello');
});

test('多工作区、侧边 Web Panel 与网页元素橡皮擦持久化', () => {
  const dir = createTempDir();
  try {
    const store = new VaultStore({ userDataDir: dir, safeStorage: null });
    assert.ok(store.listWorkspaces().length >= 3);
    const ws = store.addWorkspace({ name: '调研', icon: '🔬' });
    assert.equal(ws.name, '调研');

    const wp = store.saveWebPanel({ title: 'Kimi', url: 'kimi.moonshot.cn', icon: '🌙' });
    assert.equal(wp.url, 'https://kimi.moonshot.cn');

    store.addZappedSelector('https://news.example.com/a', '.annoying-popup');
    store.flush();

    const reloaded = new VaultStore({ userDataDir: dir, safeStorage: null });
    assert.ok(reloaded.listWorkspaces().some((w) => w.name === '调研'));
    assert.ok(reloaded.listWebPanels().some((p) => p.title === 'Kimi'));
    assert.deepEqual(reloaded.getZappedSelectors()['news.example.com'], ['.annoying-popup']);

    assert.equal(reloaded.clearZappedSelectors('news.example.com'), true);
    assert.equal(reloaded.deleteWorkspace('ws-default'), false);
    assert.equal(reloaded.deleteWorkspace(ws.id), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('运维工作台：微信群公告批量粘贴解析、分组、待办与脚本库持久化', () => {
  const dir = createTempDir();
  try {
    const store = new VaultStore({ userDataDir: dir, safeStorage: null });
    const rawNotice = [
      '惠州运维值班表',
      'https://kdocs.cn/l/clqVTkMpISoQ',
      '服务器端口用途',
      'https://docs.qq.com/sheet/DTEVVZ1FPUE5JbUxh?tab=BB08J2',
      'V5-2751问题合集：https://docs.qq.com/doc/DV0xITmZYWWRRemIv'
    ].join('\n');

    const importRes = store.bulkImportOpsText(rawNotice, '常用在线文档');
    assert.equal(importRes.added, 3);
    assert.equal(store.getOpsBoard().items.length, 3);
    assert.equal(store.getOpsBoard().items[0].title, '惠州运维值班表');
    assert.equal(store.getOpsBoard().items[2].title, 'V5-2751问题合集');

    store.addOpsGroup('巡检表');
    const todo = store.addOpsTodo('核对 12 月银行余额');
    store.toggleOpsTodo(todo.id);
    const sn = store.saveOpsSnippet({
      title: '查 MySQL 慢查询',
      category: 'SQL',
      content: 'SHOW FULL PROCESSLIST;',
      note: '排查卡顿'
    });
    const rel = store.addOpsRelease({
      version: 'V5.2.18',
      env: '生产环境',
      updatedAt: '2026-12-25 23:25',
      note: '修复区县银行余额统计'
    });
    const bulkCt = store.bulkImportOpsContacts('惠城区住建局 张工 0752-2898123\n建行惠州分行 李经理 13800138000 对账对接', '住建/区县');
    assert.equal(bulkCt.added, 2);
    const kbEntry = store.saveOpsKb({
      type: 'manual',
      category: '服务器/中间件',
      title: 'Nginx 证书替换操作手册',
      url: 'https://kdocs.cn/l/manual-nginx',
      content: ''
    });
    store.flush();

    const reloaded = new VaultStore({ userDataDir: dir, safeStorage: null });
    const board = reloaded.getOpsBoard();
    assert.ok(board.groups.includes('巡检表'));
    assert.equal(board.items.length, 3);
    assert.equal(board.todos[0].done, true);
    assert.ok(board.snippets.some((s) => s.id === sn.id && s.category === 'SQL'));
    assert.ok(board.releases.some((r) => r.id === rel.id && r.version === 'V5.2.18' && r.updatedAt === '2026-12-25 23:25'));
    assert.equal(board.contacts.length, 2);
    assert.ok(board.contacts.some((c) => c.org === '惠城区住建局' && c.phone === '0752-2898123'));
    assert.ok(board.kbEntries.some((k) => k.id === kbEntry.id && k.type === 'manual' && k.url === 'https://kdocs.cn/l/manual-nginx'));

    // 测试工作空间全量导出与恢复
    const exported = reloaded.exportOpsBoardBackup();
    const dir2 = createTempDir();
    try {
      const fresh = new VaultStore({ userDataDir: dir2, safeStorage: null });
      const stats = fresh.importOpsBoardBackup(exported);
      assert.equal(stats.items, 3);
      assert.equal(stats.contacts, 2);
      assert.ok(stats.releases >= 1);
      assert.ok(stats.kbEntries >= 1);
    } finally {
      fs.rmSync(dir2, { recursive: true, force: true });
    }

    reloaded.clearDoneOpsTodos();
    assert.equal(reloaded.getOpsBoard().todos.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ORBIT 运维百宝箱：笔记式智能计算器、JSON、文本 Diff、JWT 与 chmod 权限', () => {
  const tb = require('../renderer/ops-toolbox');

  // 1. 笔记式智能计算器（中文变量、千分位、Unicode 符号、百分比、单位换算、sum）
  const pad = tb.evaluateCalcPad([
    '惠城区 = 125,400.50 + 38,200',
    '仲恺区 = 89,600 - 4,500',
    '合计 = 惠城区 + 仲恺区',
    '8600 的 15%',
    '256 GB to MB',
    '100 Mbps to MB/s',
    '12 × 5 ÷ 3',
    '100 + 100000 =',
    '¥1.5万 + 3千元'
  ].join('\n'));
  assert.equal(pad.rows[0].value, 163600.5);
  assert.equal(pad.rows[1].value, 85100);
  assert.equal(pad.rows[2].value, 248700.5);
  assert.equal(pad.rows[3].value, 1290);
  assert.equal(pad.rows[4].value, 262144);
  assert.equal(pad.rows[5].value, 12.5);
  assert.equal(pad.rows[6].value, 20);
  assert.equal(pad.rows[7].value, 100100);
  assert.equal(pad.rows[8].value, 18000);

  // 2. JSON 格式化与错误校验
  const okJson = tb.formatJsonTool('{"a":1,"b":[2,3]}', 'pretty', 2);
  assert.equal(okJson.ok, true);
  assert.ok(okJson.output.includes('\n  "a": 1'));
  assert.equal(tb.formatJsonTool('{bad json}', 'pretty').ok, false);

  // 3. 逐行 Diff
  const diff = tb.computeLineDiff('port=80\nhost=a\ntimeout=30', 'port=443\nhost=a\ntimeout=30\ntls=true');
  assert.equal(diff.added, 2);
  assert.equal(diff.removed, 1);
  assert.equal(diff.same, 2);

  // 4. UTF-8 Base64 与 JWT 离线解码
  const b64 = tb.base64EncodeUtf8('惠州运维 ORBIT');
  assert.equal(tb.base64DecodeUtf8(b64), '惠州运维 ORBIT');
  const h = tb.base64EncodeUtf8(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).replace(/=/g, '');
  const p = tb.base64EncodeUtf8(JSON.stringify({ sub: 'ops-admin', exp: 4102444800 })).replace(/=/g, '');
  const jwt = tb.decodeJwtOffline(`${h}.${p}.sig`);
  assert.equal(jwt.ok, true);
  assert.equal(jwt.payload.sub, 'ops-admin');
  assert.equal(jwt.isExpired, false);

  // 5. Linux chmod 权限互转
  const c755 = tb.chmodFromOctal('755');
  assert.equal(c755.symbolic, 'rwxr-xr-x');
  assert.equal(c755.command, 'chmod 755 <file>');
  assert.equal(tb.chmodFromOctal('600').symbolic, 'rw-------');

  // 6. 中国大陆居民身份证 一代(15位)转二代(18位) & 18位校验 (GB 11643-1999)
  const idConv = tb.convertOrVerifyChinaId('110105491231002');
  assert.equal(idConv.ok, true);
  assert.equal(idConv.id18, '11010519491231002X');
  assert.equal(idConv.birth, '1949-12-31');
  assert.equal(idConv.gender, '女');
  assert.equal(tb.convertOrVerifyChinaId('11010519491231002X').valid, true);
  assert.equal(tb.convertOrVerifyChinaId('110105194912310021').valid, false);
  assert.equal(tb.convertOrVerifyChinaId('441302880230123').ok, false);
});

test('本地密码库主密码防暴力破解指数退避锁定', () => {
  const dir = createTempDir();
  try {
    const store = new VaultStore({ userDataDir: dir, safeStorage: null });
    store.setVaultPassword('Orbit@2026', 15);
    const t0 = 1700000000000;

    for (let i = 1; i <= 4; i++) {
      const r = store.verifyVaultPasswordDetailed('wrong-pw', t0 + i * 1000);
      assert.equal(r.ok, false);
      assert.equal(r.lockedSeconds, 0);
      assert.equal(r.remainingAttempts, 5 - i);
    }

    // 第 5 次错误触发 30 秒锁定
    const r5 = store.verifyVaultPasswordDetailed('wrong-pw', t0 + 5000);
    assert.equal(r5.ok, false);
    assert.equal(r5.lockedSeconds, 30);

    // 锁定期间即使输入正确密码也必须拒绝
    const duringLock = store.verifyVaultPasswordDetailed('Orbit@2026', t0 + 10000);
    assert.equal(duringLock.ok, false);
    assert.ok(duringLock.lockedSeconds > 0);

    // 超过 30 秒锁定期后，输入正确密码成功解锁并清零失败计数
    const afterLock = store.verifyVaultPasswordDetailed('Orbit@2026', t0 + 36000);
    assert.equal(afterLock.ok, true);
    assert.equal(afterLock.failCount, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('硬件设备码与 7 天离线宽限期及防时钟回拨校验', () => {
  const { getHardwareDeviceId, evaluateOfflineGrace, normalizeServerUrl } = require('../src/device-auth');
  const devId = getHardwareDeviceId();
  assert.match(devId, /^ORB-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
  assert.equal(getHardwareDeviceId(), devId, '同一台电脑多次获取应保持稳定');

  assert.equal(normalizeServerUrl('orbit.ygyzn.cn/'), 'https://orbit.ygyzn.cn');
  assert.equal(normalizeServerUrl('http://127.0.0.1:3890///'), 'http://127.0.0.1:3890');

  const now = 1750000000000;
  const approvedAuth = {
    status: 'approved',
    deviceToken: 'tok-abc',
    lastVerifiedAt: now
  };

  // 第 3 天离线：允许使用，剩余约 4 天
  const day3 = evaluateOfflineGrace(approvedAuth, now + 3 * 86400000, 7);
  assert.equal(day3.allowed, true);
  assert.equal(day3.remainingDays, 4);

  // 第 8 天离线：超时拒绝
  const day8 = evaluateOfflineGrace(approvedAuth, now + 8 * 86400000, 7);
  assert.equal(day8.allowed, false);
  assert.equal(day8.reason, 'grace-expired');

  // 将系统时钟往回拨 3 天：防作弊拒绝
  const rollback = evaluateOfflineGrace(approvedAuth, now - 3 * 86400000, 7);
  assert.equal(rollback.allowed, false);
  assert.equal(rollback.reason, 'clock-rollback');

  // 未批准设备：拒绝
  const pending = evaluateOfflineGrace({ status: 'pending', deviceToken: '', lastVerifiedAt: now }, now, 7);
  assert.equal(pending.allowed, false);
});

test('团队共享数据无损合并（保留本地条目与个人密码库）及吊销擦除', () => {
  const dir = createTempDir();
  try {
    const store = new VaultStore({ userDataDir: dir, safeStorage: null });
    // 成员本地自建数据 + 个人密码库账号
    store.saveAccount({
      title: '个人邮箱',
      url: 'https://mail.qq.com',
      username: 'me@qq.com',
      password: 'PersonalSecret!123'
    });
    const localItem = store.saveOpsItem({
      title: '我的个人笔记文档',
      url: 'https://kdocs.cn/l/my-private-doc',
      group: '个人常用'
    });
    const localContact = store.saveOpsContact({
      org: '个人常用快递',
      phone: '13800138000',
      group: '其他单位'
    });
    store.addOpsTodo('我自己的今日待办');

    // 管理员推送的团队共享数据
    const stats = store.mergeTeamOpsBoard({
      groups: ['常用在线文档', '业务与堡垒机'],
      items: [
        { id: 'team-doc-1', title: '团队值班表', url: 'https://kdocs.cn/l/team-duty', group: '常用在线文档' }
      ],
      snippets: [
        { id: 'team-sn-1', title: '团队巡检脚本', category: 'Linux', content: 'uptime', note: '团队统一下发' }
      ],
      contacts: [
        { id: 'team-ct-1', org: '住建局总机', phone: '0752-1111111', group: '住建/区县' }
      ],
      kbEntries: [
        { id: 'team-kb-1', type: 'manual', category: '维修资金业务', title: '团队操作手册', url: 'https://kdocs.cn/l/manual', content: '' }
      ]
    });
    assert.equal(stats.items, 1);
    assert.equal(stats.contacts, 1);

    const board = store.getOpsBoard();
    // 团队条目和个人本地条目必须共存
    assert.ok(board.items.some((i) => i.id === 'team-doc-1' && i.source === 'team'));
    assert.ok(board.items.some((i) => i.id === localItem.id && i.source !== 'team'));
    assert.ok(board.contacts.some((c) => c.id === 'team-ct-1' && c.source === 'team'));
    assert.ok(board.contacts.some((c) => c.id === localContact.id && c.source !== 'team'));
    assert.equal(board.todos.length, 1, '个人待办不得被团队同步清空');
    assert.equal(store.listAccounts().length, 1, '个人密码库绝对不受团队同步影响');

    // 校验分享打包函数绝不携带密码库或个人待办
    const sharePayload = store.getTeamSharePayload();
    assert.equal(sharePayload.accounts, undefined);
    assert.equal(sharePayload.todos, undefined);

    // 模拟管理员吊销设备授权：仅擦除 source === 'team'，个人数据与个人密码库完整保留
    store.wipeTeamOpsBoard();
    const afterWipe = store.getOpsBoard();
    assert.equal(afterWipe.items.some((i) => i.source === 'team'), false);
    assert.ok(afterWipe.items.some((i) => i.id === localItem.id));
    assert.equal(afterWipe.contacts.some((c) => c.source === 'team'), false);
    assert.ok(afterWipe.contacts.some((c) => c.id === localContact.id));
    assert.equal(store.listAccounts().length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('端到端联调：orbit-server 申请→审批→首次领令牌→防冒领→二次复验→推送→拉取→吊销', async () => {
  const { spawn } = require('child_process');
  const serverDir = path.resolve(__dirname, '..', '..', '..', 'orbit-server');
  const serverScript = path.join(serverDir, 'server.js');
  const tmpWork = createTempDir();
  const port = 39100 + Math.floor(Math.random() * 500);
  const adminToken = 'ORB-ADM-TEST-SECRET-123456';

  // 复制 server.js 到临时目录以隔离 data/
  const tmpServerScript = path.join(tmpWork, 'server.js');
  fs.copyFileSync(serverScript, tmpServerScript);

  const proc = spawn(process.execPath, [tmpServerScript], {
    cwd: tmpWork,
    env: { ...process.env, ORBIT_PORT: String(port), ORBIT_HOST: '127.0.0.1', ORBIT_ADMIN_TOKEN: adminToken },
    stdio: 'pipe'
  });

  const base = `http://127.0.0.1:${port}`;
  const reqJson = async (p, opts = {}) => {
    const r = await fetch(`${base}${p}`, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    return { status: r.status, data: await r.json() };
  };

  try {
    // 等待服务就绪
    for (let i = 0; i < 30; i++) {
      try {
        const h = await reqJson('/api/health');
        if (h.status === 200) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }

    const devId = 'ORB-AAAA-BBBB-CCCC';

    // 1. 成员提交授权申请 -> pending
    const r1 = await reqJson('/api/auth/request', {
      method: 'POST',
      body: { deviceId: devId, memberName: '运维小王', hostname: 'PC-WANG' }
    });
    assert.equal(r1.data.ok, true);
    assert.equal(r1.data.status, 'pending');

    // 2. 管理员批准
    const r2 = await reqJson('/api/admin/devices/approve', {
      method: 'POST',
      headers: { 'X-Admin-Token': adminToken },
      body: { deviceId: devId }
    });
    assert.equal(r2.data.ok, true);

    // 3. 成员首次校验并领取一次性 deviceToken
    const r3 = await reqJson('/api/auth/verify', {
      method: 'POST',
      body: { deviceId: devId, deviceToken: '' }
    });
    assert.equal(r3.data.ok, true);
    assert.equal(r3.data.status, 'approved');
    assert.ok(r3.data.deviceToken && r3.data.deviceToken.length >= 32);
    const claimedToken = r3.data.deviceToken;

    // 4. 安全防冒领测试：攻击者知道 devId 但没有 token，再次不带 token 请求 verify 必须被 403 拒绝！
    const hijack = await reqJson('/api/auth/verify', {
      method: 'POST',
      body: { deviceId: devId, deviceToken: '' }
    });
    assert.equal(hijack.status, 403);
    assert.equal(hijack.data.ok, false);

    // 5. 合法成员携带已领取的 deviceToken 二次复验 -> 必须通过！
    const r5 = await reqJson('/api/auth/verify', {
      method: 'POST',
      body: { deviceId: devId, deviceToken: claimedToken }
    });
    assert.equal(r5.status, 200);
    assert.equal(r5.data.ok, true);
    assert.equal(r5.data.status, 'approved');

    // 6. 管理员推送工作空间数据
    const pub = await reqJson('/api/admin/team-data', {
      method: 'POST',
      headers: { 'X-Admin-Token': adminToken },
      body: {
        updatedBy: '管理员',
        note: '首次发布',
        opsBoard: {
          groups: ['常用在线文档'],
          items: [{ id: 'doc-1', title: '值班表', url: 'https://kdocs.cn/l/1', group: '常用在线文档' }],
          snippets: [],
          contacts: [],
          kbEntries: [],
          releases: []
        }
      }
    });
    assert.equal(pub.status, 200);
    assert.equal(pub.data.ok, true);
    assert.equal(pub.data.dataVersion, 1);

    // 7. 成员拉取团队共享数据
    const pull = await reqJson('/api/team-data', {
      headers: { 'X-Device-Id': devId, 'X-Device-Token': claimedToken }
    });
    assert.equal(pull.status, 200);
    assert.equal(pull.data.ok, true);
    assert.equal(pull.data.dataVersion, 1);
    assert.equal(pull.data.opsBoard.items.length, 1);

    // 8. 管理员吊销授权 -> 成员再次拉取必须 403 revoked
    const rev = await reqJson('/api/admin/devices/revoke', {
      method: 'POST',
      headers: { 'X-Admin-Token': adminToken },
      body: { deviceId: devId, wipeTeamData: true }
    });
    assert.equal(rev.data.ok, true);

    const pullAfterRevoke = await reqJson('/api/team-data', {
      headers: { 'X-Device-Id': devId, 'X-Device-Token': claimedToken }
    });
    assert.equal(pullAfterRevoke.status, 403);
    assert.equal(pullAfterRevoke.data.status, 'revoked');
  } finally {
    proc.kill();
    await new Promise((r) => setTimeout(r, 150));
    fs.rmSync(tmpWork, { recursive: true, force: true });
  }
});

test('增量代码热更新：打包排除敏感文件、SHA-256 防篡改、安全覆盖且保留 team-config.json', () => {
  const {
    compareSemver,
    buildAppPatchZip,
    applyPatchZipBuffer,
    getCurrentAppVersion
  } = require('../src/patch-updater');

  assert.equal(compareSemver('1.0.1', '1.0.0'), 1);
  assert.equal(compareSemver('1.2.10', '1.2.2'), 1);
  assert.equal(compareSemver('1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('1.0.0', '1.0.1'), -1);

  const srcApp = createTempDir();
  const dstApp = createTempDir();
  const backupRoot = createTempDir();

  try {
    // 准备管理员端源码目录（含应被排除的 team-config.json 与 node_modules）
    fs.mkdirSync(path.join(srcApp, 'renderer'), { recursive: true });
    fs.mkdirSync(path.join(srcApp, 'node_modules', 'dummy'), { recursive: true });
    fs.writeFileSync(path.join(srcApp, 'package.json'), JSON.stringify({ name: 'orbit', version: '1.0.0' }));
    fs.writeFileSync(path.join(srcApp, 'main.js'), '// main v1.0.1');
    fs.writeFileSync(path.join(srcApp, 'renderer', 'index.html'), '<h1>v1.0.1</h1>');
    fs.writeFileSync(path.join(srcApp, 'team-config.json'), JSON.stringify({ serverUrl: 'https://admin-only' }));
    fs.writeFileSync(path.join(srcApp, 'node_modules', 'dummy', 'index.js'), 'module.exports = 1;');

    const built = buildAppPatchZip(srcApp, '1.0.1');
    assert.equal(built.version, '1.0.1');
    assert.ok(built.zipBuffer.length > 64);
    assert.equal(built.fileCount, 3, '应仅打包 package.json / main.js / renderer/index.html，排除 node_modules 和 team-config.json');

    // 准备成员端旧版本目录（含成员本机 team-config.json）
    fs.mkdirSync(path.join(dstApp, 'renderer'), { recursive: true });
    fs.writeFileSync(path.join(dstApp, 'package.json'), JSON.stringify({ name: 'orbit', version: '1.0.0' }));
    fs.writeFileSync(path.join(dstApp, 'main.js'), '// main v1.0.0');
    fs.writeFileSync(path.join(dstApp, 'renderer', 'index.html'), '<h1>v1.0.0</h1>');
    fs.writeFileSync(path.join(dstApp, 'team-config.json'), JSON.stringify({ serverUrl: 'https://orbit.ygyzn.cn', requireAuth: true }));

    // 1. 错误 SHA-256 必须被拦截
    assert.throws(() => {
      applyPatchZipBuffer({
        zipBuffer: built.zipBuffer,
        expectedSha256: '0000000000000000000000000000000000000000000000000000000000000000',
        appDir: dstApp,
        backupRootDir: backupRoot
      });
    }, /SHA-256/);

    // 2. 正确 SHA-256 应用补丁：更新代码、保留 team-config.json、生成旧版备份
    const applied = applyPatchZipBuffer({
      zipBuffer: built.zipBuffer,
      expectedSha256: built.sha256,
      appDir: dstApp,
      backupRootDir: backupRoot
    });
    assert.equal(applied.ok, true);
    assert.equal(applied.newVersion, '1.0.1');
    assert.equal(getCurrentAppVersion(dstApp), '1.0.1');
    assert.equal(fs.readFileSync(path.join(dstApp, 'main.js'), 'utf8'), '// main v1.0.1');
    // 成员的 team-config.json 必须毫发无损
    const keptCfg = JSON.parse(fs.readFileSync(path.join(dstApp, 'team-config.json'), 'utf8'));
    assert.equal(keptCfg.serverUrl, 'https://orbit.ygyzn.cn');
    assert.equal(keptCfg.requireAuth, true);
    // 备份目录中应保留旧版 main.js
    assert.equal(fs.readFileSync(path.join(applied.backupDir, 'main.js'), 'utf8'), '// main v1.0.0');
  } finally {
    fs.rmSync(srcApp, { recursive: true, force: true });
    fs.rmSync(dstApp, { recursive: true, force: true });
    fs.rmSync(backupRoot, { recursive: true, force: true });
  }
});

test('一次性激活码全链路安全：一码一机防重放 + 防激活码爆破 429 + 防管理员密钥爆破 429', async () => {
  const { spawn } = require('child_process');
  const serverScript = path.resolve(__dirname, '..', '..', '..', 'orbit-server', 'server.js');
  const tmpWork = createTempDir();
  const port = 39600 + Math.floor(Math.random() * 300);
  const adminToken = 'ORB-ADM-SEC-TEST-999999';

  const tmpServerScript = path.join(tmpWork, 'server.js');
  fs.copyFileSync(serverScript, tmpServerScript);

  const proc = spawn(process.execPath, [tmpServerScript], {
    cwd: tmpWork,
    env: { ...process.env, ORBIT_PORT: String(port), ORBIT_HOST: '127.0.0.1', ORBIT_ADMIN_TOKEN: adminToken },
    stdio: 'pipe'
  });

  const base = `http://127.0.0.1:${port}`;
  const reqJson = async (p, opts = {}) => {
    const r = await fetch(`${base}${p}`, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    return { status: r.status, data: await r.json() };
  };

  try {
    for (let i = 0; i < 30; i++) {
      try {
        const h = await reqJson('/api/health');
        if (h.status === 200) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }

    // 1. 管理员生成 1 个一次性激活码
    const gen = await reqJson('/api/admin/codes/create', {
      method: 'POST',
      headers: { 'X-Admin-Token': adminToken },
      body: { count: 1, note: '张三' }
    });
    assert.equal(gen.status, 200);
    assert.equal(gen.data.ok, true);
    const code = gen.data.created[0].code;
    assert.match(code, /^ORBIT-[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/);

    // 2. 张三电脑 A 激活成功，获得普通成员 deviceToken（不含 adminToken）
    const devA = 'ORB-1111-2222-3333';
    const actA = await reqJson('/api/auth/activate', {
      method: 'POST',
      body: { deviceId: devA, code, memberName: '张三', hostname: 'PC-ZHANG' }
    });
    assert.equal(actA.status, 200);
    assert.equal(actA.data.ok, true);
    assert.ok(actA.data.deviceToken && actA.data.deviceToken.length >= 32);
    assert.equal(actA.data.adminToken, undefined, '激活接口绝不可返回管理员密钥');

    // 3. 外人电脑 B 拿到同一个激活码尝试激活 -> 必须被 403 拦截
    const devB = 'ORB-4444-5555-6666';
    const actB = await reqJson('/api/auth/activate', {
      method: 'POST',
      body: { deviceId: devB, code, memberName: '冒充者', hostname: 'PC-HACK' }
    });
    assert.equal(actB.status, 403);
    assert.equal(actB.data.ok, false);

    // 4. 防激活码硬爆破：同一设备再连续输错 4 次（累计第 5 次），第 6 次必须触发 429 锁定
    for (let i = 0; i < 4; i++) {
      const bad = await reqJson('/api/auth/activate', {
        method: 'POST',
        body: { deviceId: devB, code: 'ORBIT-AAAA-BBBB-CCCC-DDDD' }
      });
      assert.equal(bad.status, 403);
    }
    const locked = await reqJson('/api/auth/activate', {
      method: 'POST',
      body: { deviceId: devB, code: 'ORBIT-AAAA-BBBB-CCCC-DDDD' }
    });
    assert.equal(locked.status, 429, '连续输错 5 次激活码必须触发 429 锁定');

    // 5. 防突破管理员权限：用普通成员 token 或错误密钥尝试访问 /api/admin/codes，连续 5 次后触发 429 锁定
    for (let i = 0; i < 5; i++) {
      const badAdm = await reqJson('/api/admin/codes', {
        headers: { 'X-Admin-Token': actA.data.deviceToken }
      });
      assert.equal(badAdm.status, 403);
    }
    const admLocked = await reqJson('/api/admin/codes', {
      headers: { 'X-Admin-Token': adminToken }
    });
    assert.equal(admLocked.status, 429, '管理员接口连续 5 次认证失败必须触发 429 防爆破锁定');
  } finally {
    proc.kill();
    await new Promise((r) => setTimeout(r, 150));
    fs.rmSync(tmpWork, { recursive: true, force: true });
  }
});

test('密码库同网站账号拖拽排序持久化并同步到当前网站匹配顺序', () => {
  const dir = createTempDir();
  try {
    const store = new VaultStore({ userDataDir: dir, safeStorage: null });
    const a1 = store.saveAccount({ title: '农商行', url: 'https://113.96.111.148:9086/', username: 'bank1', password: 'pw1' });
    const a2 = store.saveAccount({ title: '农行', url: 'https://113.96.111.148:9086/', username: 'bank2', password: 'pw2' });
    const a3 = store.saveAccount({ title: '建行', url: 'https://113.96.111.148:9086/', username: 'bank3', password: 'pw3' });

    // 获取当前顺序（unshift 后 a3 在最前，a1 在最后），将最后一个拖到第一个位置
    const before = store.matchAccountsByUrl('https://113.96.111.148:9086/login');
    const lastId = before[before.length - 1].id;
    const firstId = before[0].id;
    assert.notEqual(lastId, firstId);

    assert.equal(store.reorderAccount(lastId, firstId), true);
    const matched1 = store.matchAccountsByUrl('https://113.96.111.148:9086/login');
    assert.equal(matched1[0].id, lastId, '重排后被拖到顶部的账号应排在第一位');

    // 重新加载后顺序仍需严格保持
    const reloaded = new VaultStore({ userDataDir: dir, safeStorage: null });
    const matched2 = reloaded.matchAccountsByUrl('https://113.96.111.148:9086/login');
    assert.deepEqual(
      matched2.map((x) => x.id),
      matched1.map((x) => x.id)
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('服务器资源配置台账（分系统管理+团队同步）与故障复盘画板持久化', () => {
  const dir = createTempDir();
  try {
    const store = new VaultStore({ userDataDir: dir, safeStorage: null });
    store.addOpsServerSystem('物业监管平台');
    const srv = store.saveOpsServer({
      system: '物业监管平台',
      name: '核心应用节点-01',
      env: '生产',
      privateIp: '10.253.234.101',
      publicIp: '81.71.126.110',
      cpu: '8C',
      memory: '16G',
      disk: '500G SSD',
      os: 'OpenCloudOS 9',
      ports: '8080, 3306',
      note: '主节点'
    });
    assert.ok(srv && srv.id);

    const easel = store.saveOpsEasel({
      title: '12月26日堡垒机登录异常复盘',
      imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      notes: '根因：前端双框切换未触发 blur'
    });
    assert.ok(easel && easel.id);
    store.flush();

    // 重新加载验证持久化
    const reloaded = new VaultStore({ userDataDir: dir, safeStorage: null });
    const ob = reloaded.getOpsBoard();
    assert.ok(ob.serverSystems.includes('物业监管平台'));
    assert.equal(ob.servers.length, 1);
    assert.equal(ob.servers[0].privateIp, '10.253.234.101');
    assert.equal(ob.easels.length, 1);
    assert.equal(ob.easels[0].title, '12月26日堡垒机登录异常复盘');

    // 验证团队共享打包包含服务器台账，且合并到另一成员本机时保留其本地自建服务器
    const share = reloaded.getTeamSharePayload();
    assert.equal(share.servers.length, 1);
    assert.equal(share.servers[0].source, 'team');

    const dir2 = createTempDir();
    try {
      const member = new VaultStore({ userDataDir: dir2, safeStorage: null });
      const localSrv = member.saveOpsServer({ system: '其他系统', name: '我自己的测试机', privateIp: '192.168.1.99' });
      const stats = member.mergeTeamOpsBoard(share);
      assert.equal(stats.servers, 1);
      const mob = member.getOpsBoard();
      assert.equal(mob.servers.length, 2);
      assert.ok(mob.servers.some((s) => s.id === localSrv.id && s.source !== 'team'));
    } finally {
      fs.rmSync(dir2, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('团队协同治理：成员提交审批 + 二级管理员审批发布 + 越权拦截 + 全员只读同步日志', async () => {
  const { spawn } = require('child_process');
  const serverScript = path.resolve(__dirname, '..', '..', '..', 'orbit-server', 'server.js');
  const tmpWork = createTempDir();
  const port = 39900 + Math.floor(Math.random() * 100);
  const adminToken = 'ORB-ADM-GOV-TEST-888888';

  const tmpServerScript = path.join(tmpWork, 'server.js');
  fs.copyFileSync(serverScript, tmpServerScript);

  const proc = spawn(process.execPath, [tmpServerScript], {
    cwd: tmpWork,
    env: { ...process.env, ORBIT_PORT: String(port), ORBIT_HOST: '127.0.0.1', ORBIT_ADMIN_TOKEN: adminToken },
    stdio: 'pipe'
  });

  const base = `http://127.0.0.1:${port}`;
  const reqJson = async (p, opts = {}) => {
    const r = await fetch(`${base}${p}`, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    return { status: r.status, data: await r.json() };
  };

  try {
    for (let i = 0; i < 30; i++) {
      try {
        const h = await reqJson('/api/health');
        if (h.status === 200) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }

    // 1. 生成 2 个激活码并激活普通成员 A 与二级管理员候选 B
    const gen = await reqJson('/api/admin/codes/create', {
      method: 'POST',
      headers: { 'X-Admin-Token': adminToken },
      body: { count: 2, note: '成员' }
    });
    const codeA = gen.data.created[0].code;
    const codeB = gen.data.created[1].code;

    const devA = 'ORB-AA11-BB22-CC33';
    const devB = 'ORB-DD44-EE55-FF66';
    const actA = await reqJson('/api/auth/activate', {
      method: 'POST',
      body: { deviceId: devA, code: codeA, memberName: '运维小A' }
    });
    const actB = await reqJson('/api/auth/activate', {
      method: 'POST',
      body: { deviceId: devB, code: codeB, memberName: '副组长小B' }
    });
    const headersA = { 'X-Device-Id': devA, 'X-Device-Token': actA.data.deviceToken };
    const headersB = { 'X-Device-Id': devB, 'X-Device-Token': actB.data.deviceToken };

    // 2. 超级管理员将 B 设为二级管理员
    const setSub = await reqJson('/api/admin/devices/role', {
      method: 'POST',
      headers: { 'X-Admin-Token': adminToken },
      body: { deviceId: devB, role: 'subadmin' }
    });
    assert.equal(setSub.status, 200);
    assert.equal(setSub.data.role, 'subadmin');

    // 3. 普通成员 A 提交新增脚本变更 -> 进入待审批队列
    const submit = await reqJson('/api/team-data/contribute', {
      method: 'POST',
      headers: headersA,
      body: {
        note: '新增 Nginx 重载脚本',
        opsBoard: {
          snippets: [{ id: 'sn-new-1', title: '安全重载 Nginx', category: 'Linux', content: 'nginx -t && nginx -s reload' }]
        }
      }
    });
    assert.equal(submit.status, 200);
    assert.equal(submit.data.ok, true);
    const changeId = submit.data.changeId;
    assert.ok(changeId);

    // 4. 越权拦截测试：普通成员 A 试图自己批准 -> 必须 403 拒绝！
    const selfApprove = await reqJson('/api/review/approve', {
      method: 'POST',
      headers: headersA,
      body: { changeId }
    });
    assert.equal(selfApprove.status, 403);

    // 5. 越权拦截测试：二级管理员 B 试图访问超级管理员专属接口 /api/admin/codes -> 必须 403 拒绝！
    const subHitAdmin = await reqJson('/api/admin/codes', {
      headers: { ...headersB, 'X-Admin-Token': actB.data.deviceToken }
    });
    assert.equal(subHitAdmin.status, 403);

    // 6. 二级管理员 B 正常查看待审批列表并批准 -> 正式发布 v1
    const pendingList = await reqJson('/api/review/pending', { headers: headersB });
    assert.equal(pendingList.status, 200);
    assert.equal(pendingList.data.changes.length, 1);

    const approveB = await reqJson('/api/review/approve', {
      method: 'POST',
      headers: headersB,
      body: { changeId }
    });
    assert.equal(approveB.status, 200);
    assert.equal(approveB.data.dataVersion, 1);

    // 7. 普通成员 A 拉取正式团队数据已包含审批通过的脚本，且可只读查看同步审计日志
    const pulled = await reqJson('/api/team-data', { headers: headersA });
    assert.equal(pulled.data.opsBoard.snippets.some((s) => s.id === 'sn-new-1'), true);

    const logs = await reqJson('/api/sync-logs', { headers: headersA });
    assert.equal(logs.status, 200);
    assert.ok(logs.data.logs.length >= 3, '应完整记录设角色、提交、批准 3 条只读审计日志');
  } finally {
    proc.kill();
    await new Promise((r) => setTimeout(r, 150));
    fs.rmSync(tmpWork, { recursive: true, force: true });
  }
});
