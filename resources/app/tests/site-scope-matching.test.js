const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { VaultStore, parseSiteIdentity } = require('../src/vault-store');

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-site-scope-'));
  const store = new VaultStore({ userDataDir: dir });
  return { store, dir };
}

test('parseSiteIdentity 精准提取 IP、端口与应用后缀并过滤纯登录入口名', () => {
  const zentao = parseSiteIdentity('http://192.0.0.48:8088/zentao/user-login.html');
  assert.equal(zentao.host, '192.0.0.48');
  assert.equal(zentao.port, '8088');
  assert.equal(zentao.hostPort, '192.0.0.48:8088');
  assert.equal(zentao.appPrefix, '/zentao');
  assert.equal(zentao.siteKey, '192.0.0.48:8088/zentao');

  const rootLogin = parseSiteIdentity('http://192.0.0.48:8018/login');
  assert.equal(rootLogin.appPrefix, '');
  assert.equal(rootLogin.siteKey, '192.0.0.48:8018');

  const indexFile = parseSiteIdentity('https://ops.example.com:443/index.html');
  assert.equal(indexFile.port, '');
  assert.equal(indexFile.appPrefix, '');
  assert.equal(indexFile.siteKey, 'ops.example.com');
});

test('同 IP 不同端口、同端口不同应用后缀严格隔离保存与分级匹配', () => {
  const { store, dir } = createTempStore();
  try {
    const initialCount = store.listAccounts().length;
    // 1. 同一 IP 三个不同服务（不同端口 & 同端口不同应用后缀），甚至用户名完全相同
    const acc8018 = store.saveAccount({
      title: '旧版业务系统',
      url: 'http://192.0.0.48:8018/login',
      username: 'ruanfei',
      password: 'pw-8018'
    });
    const accZentao = store.saveAccount({
      title: '禅道项目管理',
      url: 'http://192.0.0.48:8088/zentao/user-login.html',
      username: 'ruanfei',
      password: 'pw-zentao',
      matchScope: 'app'
    });
    const accJenkins = store.saveAccount({
      title: 'Jenkins 构建',
      url: 'http://192.0.0.48:8088/jenkins/login',
      username: 'ruanfei',
      password: 'pw-jenkins',
      matchScope: 'app'
    });

    // 三条应独立保存，互不覆盖
    assert.equal(store.listAccounts().length, initialCount + 3);
    assert.notEqual(acc8018.id, accZentao.id);
    assert.notEqual(accZentao.id, accJenkins.id);

    // 2. 在禅道业务页 /zentao/my/ 下查重与匹配
    const zentaoDup = store.findAllMatchingCredentials('http://192.0.0.48:8088/zentao/my/', 'ruanfei');
    assert.equal(zentaoDup.length, 1);
    assert.equal(zentaoDup[0].id, accZentao.id);

    const zentaoMatches = store.matchAccountsByUrl('http://192.0.0.48:8088/zentao/my/');
    assert.equal(zentaoMatches[0].id, accZentao.id);
    assert.equal(zentaoMatches[0].matchType, 'exact');
    const jenkinsMatch = zentaoMatches.find((m) => m.id === accJenkins.id);
    assert.equal(jenkinsMatch.matchType, 'origin');
    const port8018Match = zentaoMatches.find((m) => m.id === acc8018.id);
    assert.equal(port8018Match.matchType, 'same-host');

    // 3. 在新后缀 /oa/login 下登录同一用户名，查重为空（应触发新保存提示）
    const oaDup = store.findAllMatchingCredentials('http://192.0.0.48:8088/oa/login', 'ruanfei');
    assert.equal(oaDup.length, 0);

    // 4. 在新端口 :9000 下登录同一用户名，查重为空（应触发新保存提示）
    const port9000Dup = store.findAllMatchingCredentials('http://192.0.0.48:9000/login', 'ruanfei');
    assert.equal(port9000Dup.length, 0);

    // 5. 若显式保存为 matchScope='host'（同 IP 全端口通用），则在任意端口都能精准匹配
    const accHostWide = store.saveAccount({
      title: '同服务器统一 LDAP',
      url: 'http://192.0.0.48:8088/zentao',
      username: 'ldap_admin',
      password: 'pw-ldap',
      matchScope: 'host'
    });
    const port9000Matches = store.matchAccountsByUrl('http://192.0.0.48:9000/dashboard');
    const ldapHit = port9000Matches.find((m) => m.id === accHostWide.id);
    assert.equal(ldapHit.matchType, 'exact');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
