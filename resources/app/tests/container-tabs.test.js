const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { VaultStore } = require('../src/vault-store');

const rendererSource = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');

function part(from, to) {
  const start = rendererSource.indexOf(from);
  const end = rendererSource.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, `renderer section not found: ${from}`);
  return rendererSource.slice(start, end);
}

class FakeElement {
  constructor() {
    this.children = [];
    this.dataset = {};
    this.events = new Map();
    this.actions = new Map();
    this.style = { setProperty() {} };
    this.scrollTop = 0;
    const classes = new Set();
    this.classList = {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
      toggle: (name, force = !classes.has(name)) => force ? classes.add(name) : classes.delete(name)
    };
  }
  set innerHTML(value) { this.html = value; this.children = []; this.actions.clear(); }
  get innerHTML() { return this.html; }
  setAttribute() {}
  remove() { this.removed = true; }
  addEventListener(name, fn) { this.events.set(name, fn); }
  appendChild(child) { this.children.push(child); }
  querySelector(selector) {
    if (selector === '.cfan-rename-input') return null;
    if (!this.actions.has(selector)) this.actions.set(selector, new FakeElement());
    return this.actions.get(selector);
  }
  emit(name, event = {}) { this.events.get(name)?.({ target: this, preventDefault() {}, stopPropagation() {}, ...event }); }
}

function createRendererHarness({ incognito = false } = {}) {
  const state = {
    tabs: [], activeWorkspaceId: 'ws-default', activeTabId: null,
    partition: incognito ? 'incognito-test-window' : 'persist:vault-browser',
    isIncognito: incognito, settings: {}, pendingAutoFillByTab: new Map(),
    closedTabs: [], adBlockCounts: new Map()
  };
  const host = new FakeElement();
  const sub = new FakeElement();
  const panel = new FakeElement();
  const elements = { 'cfan-cards': host, 'cfan-count-sub': sub, 'container-fan-panel': panel };
  let nextWcId = 1;
  const noOp = () => {};
  const els = { newtabView: new FakeElement(), blankTabView: new FakeElement() };
  const context = vm.createContext({
    state,
    els,
    $: (id) => elements[id],
    document: { createElement: () => new FakeElement(), querySelector: () => null },
    extractDomainLabel: (url) => { try { return new URL(url).hostname; } catch { return ''; } },
    resolveSystemSiteName: (tab) => tab.title,
    escapeHtml: (s) => String(s || ''),
    ensureTabWebview: (tab) => {
      const wv = new FakeElement();
      const wcId = nextWcId++;
      wv.getWebContentsId = () => wcId;
      tab.webview = wv;
      return wv;
    },
    closeAllPopovers: () => panel.classList.add('hidden'),
    closeFindBar: noOp, renderTabs: noOp, updateNavControls: noOp,
    updateLoadProgressBar: noOp, updateOrbitLoadingOverlay: noOp,
    refreshCurrentSiteMatches: noOp, renderWorkspaceUI: noOp,
    syncBookmarksDockForView: noOp, scheduleSaveSessionTabs: noOp,
    requestAnimationFrame: noOp,
    showWorkspaceHome: () => { state.activeTabId = null; }
  });
  vm.runInContext([
    part('let tabSeq = 1;', 'function ensureTabWebview('),
    part('function switchToTab(', 'function togglePinTab('),
    part('function closeTab(', 'function navigateActiveTab('),
    part('function toggleContainerFanPanel(', 'function updateNavControls('),
    'globalThis.testFns = { createTab, createTabFromOpenRequest, getContainerTabs, selectContainerTab, renderContainerFanPanel, toggleContainerFanPanel, switchToTab, closeTab };'
  ].join('\n'), context);
  return { state, host, sub, panel, els, ...context.testFns };
}

test('多个容器折叠后，卡片点击和键盘切换均激活真实标签页', () => {
  const h = createRendererHarness();
  const kinds = ['temp', 'prod', 'test', 'bank', 'temp', 'temp'];
  const tabs = kinds.map((kind, idx) => h.createTab(`https://site${idx}.example.com`, { containerId: kind, background: true }));
  h.toggleContainerFanPanel(true);
  assert.equal(h.host.children.length, tabs.length);
  assert.ok(h.host.classList.contains('cfan-compact'));
  const firstRender = h.host.children[0];
  h.renderContainerFanPanel();
  assert.equal(h.host.children[0], firstRender, '无变化时不应销毁容器卡片');
  for (let i = 0; i < tabs.length; i++) {
    h.toggleContainerFanPanel(true);
    const card = h.host.children[i];
    assert.equal(card.dataset.tabId, tabs[i].id);
    card.emit(i % 2 ? 'keydown' : 'click', { key: 'Enter' });
    assert.equal(h.state.activeTabId, tabs[i].id);
    assert.ok(tabs[i].webview.classList.contains('active'));
    assert.ok(h.panel.classList.contains('hidden'));
    assert.equal(tabs.filter((tab) => tab.webview.classList.contains('active')).length, 1);
  }
  assert.equal(h.selectContainerTab('missing'), false);
  assert.match(rendererSource, /selectContainerTab\(containerTabs\[idx\]\.id\)/);
  assert.doesNotMatch(rendererSource, /\bactivateTab\(/);
});

test('生产/测试/第三方与独立多开容器保持正确的会话隔离', () => {
  const h = createRendererHarness();
  const prod = h.createTab('', { containerId: 'prod' });
  const prod2 = h.createTab('', { containerId: 'prod' });
  const fixed = ['prod', 'test', 'bank'].map((kind) => h.createTab('', { containerId: kind }));
  const temporary = Array.from({ length: 8 }, () => h.createTab('', { containerId: 'temp' }));
  assert.equal(prod.partition, prod2.partition);
  assert.equal(new Set(fixed.map((tab) => tab.partition)).size, 3);
  assert.ok(fixed.every((tab) => tab.partition.startsWith('persist:orbit-container-')));
  assert.equal(new Set(temporary.map((tab) => tab.partition)).size, temporary.length);
  // 非隐私独立多开容器使用独立 persist:orbit-temp-* 分区以保障 Chromium 内置 PDF Viewer 正常渲染（重启自动清理）
  assert.ok(temporary.every((tab) => tab.partition.startsWith('persist:orbit-temp-')));
  assert.equal(h.createTab('').partition, 'persist:vault-browser');
  const incog = createRendererHarness({ incognito: true });
  const incogTemp = incog.createTab('', { containerId: 'temp' });
  assert.ok(!incogTemp.partition.startsWith('persist:'));
});

test('容器空白页可以打开、休眠页可以唤醒、关闭后正确选择剩余标签', () => {
  const h = createRendererHarness();
  const first = h.createTab('https://example.com', { containerId: 'prod' });
  const blank = h.createTab('', { containerId: 'temp' });
  assert.equal(h.state.activeTabId, blank.id);
  assert.equal(h.els.blankTabView.classList.contains('hidden'), false);
  const sleeper = h.createTab('https://example.org', { containerId: 'test', background: true });
  const partition = sleeper.partition;
  sleeper.hibernated = true;
  sleeper.webview = null;
  assert.equal(h.selectContainerTab(sleeper.id), true);
  assert.equal(sleeper.hibernated, false);
  assert.ok(sleeper.webview.classList.contains('active'));
  assert.equal(sleeper.partition, partition);
  h.closeTab(sleeper.id);
  assert.equal(h.state.activeTabId, blank.id);
  const otherWorkspace = h.createTab('', { containerId: 'bank', workspaceId: 'ws-other', background: true });
  h.closeTab(otherWorkspace.id);
  assert.equal(h.state.activeTabId, blank.id, '关闭其他工作区的容器不应让当前页面跳回主页');
  h.closeTab(blank.id);
  assert.equal(h.state.activeTabId, first.id);
});

test('网页新窗口、右键新标签继承来源容器，不进入普通会话', () => {
  const h = createRendererHarness();
  for (const kind of ['prod', 'test', 'bank', 'temp']) {
    const parent = h.createTab('https://example.com', { containerId: kind, workspaceId: 'ws-ops', customLabel: '惠城区' });
    const child = h.createTabFromOpenRequest({ url: 'https://example.com/child', sourceWcId: parent.webview.getWebContentsId(), background: true });
    assert.equal(child.containerId, kind);
    assert.equal(child.partition, parent.partition);
    assert.equal(child.workspaceId, parent.workspaceId);
    assert.equal(child.customLabel, '惠城区');
    if (kind === 'temp') assert.notEqual(h.createTab('', { containerId: kind }).partition, parent.partition);
  }
  assert.equal(h.createTabFromOpenRequest({ url: 'https://example.com', sourceWcId: -1 }).containerId, '');
});

test('隐私窗口的固定容器不会使用普通窗口持久会话', () => {
  const h = createRendererHarness({ incognito: true });
  for (const kind of ['prod', 'test', 'bank']) {
    const a = h.createTab('', { containerId: kind });
    const b = h.createTab('', { containerId: kind });
    assert.equal(a.partition, b.partition);
    assert.ok(a.partition.startsWith('incognito-test-window-container-'));
    assert.ok(!a.partition.startsWith('persist:'));
  }
});

test('恢复会话可保留容器类型和用户备注，普通标签不保存容器备注', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-container-test-'));
  try {
    // 纯 Node 测试环境没有 Electron 的系统加密存储，使用仅限测试的可逆替身。
    const safeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (value) => Buffer.from(value, 'utf8'),
      decryptString: (value) => value.toString('utf8')
    };
    const store = new VaultStore({ userDataDir: temp, safeStorage });
    store.saveLastSessionTabs([
      { url: 'https://example.com', containerId: 'temp', customLabel: '惠城区' },
      { url: 'https://example.org', customLabel: '不应保存' }
    ]);
    store.flush();
    const saved = new VaultStore({ userDataDir: temp, safeStorage }).getLastSessionTabs();
    assert.equal(saved[0].containerId, 'temp');
    assert.equal(saved[0].customLabel, '惠城区');
    assert.equal(saved[1].customLabel, '');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
