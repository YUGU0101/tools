const { ipcRenderer, webFrame, contextBridge } = require('electron');

// 最近一次用户输入的凭据缓存（应对 SPA 登录成功后立刻卸载 DOM 或两步登录跨页）
let lastTypedUsername = '';
const editedPasswords = new WeakSet();
const knownPasswordInputs = new WeakSet();

function rememberOriginUsername(user) {
  if (!user) return;
  lastTypedUsername = user;
  try {
    window.sessionStorage.setItem('__vb_last_user', user);
  } catch {}
}

function getRememberedOriginUsername() {
  if (lastTypedUsername) return lastTypedUsername;
  try {
    return window.sessionStorage.getItem('__vb_last_user') || '';
  } catch {
    return '';
  }
}

function isVisible(el) {
  if (!el) return false;
  const win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
  const style = win.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function getAllInputs(root = document, { scanShadow = false } = {}) {
  const inputs = [];
  const visited = new Set();
  let shadowScanBudget = 2500;

  const collect = (node, allowShadow) => {
    if (!node || visited.has(node)) return;
    visited.add(node);
    if (node.querySelectorAll) {
      node.querySelectorAll('input').forEach((inp) => inputs.push(inp));
      // 支持同源 iframe 与传统 frameset/frame（堡垒机资产连接弹窗常位于多层 iframe/frame 内）
      node.querySelectorAll('iframe, frame').forEach((frame) => {
        try {
          if (frame.contentDocument) collect(frame.contentDocument, allowShadow);
        } catch {}
      });
      // 仅在必要时按需探测 Shadow DOM，避免大型页面每次全量 querySelectorAll('*') 造成卡顿
      if (allowShadow && shadowScanBudget > 0 && typeof document.createTreeWalker === 'function') {
        try {
          const walker = (node.ownerDocument || document).createTreeWalker(node, NodeFilter.SHOW_ELEMENT);
          let cur = walker.nextNode();
          while (cur && shadowScanBudget > 0) {
            shadowScanBudget--;
            if (cur.shadowRoot) collect(cur.shadowRoot, true);
            cur = walker.nextNode();
          }
        } catch {}
      }
    }
  };

  collect(root, scanShadow);
  return inputs;
}

function getFieldMeta(input) {
  let labelText = '';
  try {
    if (input.id && input.ownerDocument) {
      const lbl = input.ownerDocument.querySelector(`label[for="${CSS.escape(input.id)}"]`);
      if (lbl) labelText = lbl.innerText || '';
    }
    // 兼容传统表格布局 <td>密码：</td><td><input/></td> 或相邻 span/label 文本
    if (!labelText) {
      const td = input.closest('td');
      if (td && td.previousElementSibling) {
        labelText = (td.previousElementSibling.innerText || '').trim().slice(0, 60);
      }
    }
    if (!labelText && input.previousElementSibling) {
      labelText = (input.previousElementSibling.innerText || '').trim().slice(0, 60);
    }
    if (!labelText && input.parentElement && input.parentElement.previousElementSibling) {
      const prev = input.parentElement.previousElementSibling;
      if (prev.tagName && !['INPUT', 'FORM', 'TABLE'].includes(prev.tagName)) {
        labelText = (prev.innerText || '').trim().slice(0, 60);
      }
    }
    if (!labelText) {
      const parentLabel = input.closest('label, .el-form-item, .ant-form-item, .form-group, tr, li');
      if (parentLabel) labelText = (parentLabel.innerText || '').slice(0, 80);
    }
  } catch {}
  return [
    input.name,
    input.id,
    input.autocomplete,
    input.placeholder,
    input.getAttribute('aria-label'),
    input.className,
    labelText
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

// 识别真实 password 框，以及国产堡垒机常见的“伪装成 text 的密码框”和“readonly 防自动填充锁密码框”
function isPasswordLikeField(input, { allowReadOnlyUnlock = false } = {}) {
  if (!input || input.disabled) return false;
  if (input.readOnly) {
    // 部分堡垒机给密码框设 readonly，并在 focus 时才解除 readonly
    const isRealPw = (input.type || '').toLowerCase() === 'password';
    if (!allowReadOnlyUnlock || !isRealPw) return false;
  }
  if (!isVisible(input) || isOtpOrCaptchaField(input)) return false;
  const type = (input.type || 'text').toLowerCase();
  if (type === 'password') return true;
  if (!['text', ''].includes(type)) return false;
  try {
    const win = (input.ownerDocument && input.ownerDocument.defaultView) || window;
    const style = win.getComputedStyle(input);
    const sec = style.getPropertyValue('-webkit-text-security') || style.webkitTextSecurity || '';
    if (sec && sec !== 'none') return true;
  } catch {}
  const meta = getFieldMeta(input);
  if (/search|query|keyword|检索|搜索|地址|名称|类型/.test(meta)) return false;
  return /\b(password|passwd|pwd|pass)\b|密码|口令/.test(meta);
}

// 精准识别验证码 / MFA / OTP / 动态口令框，避免误把验证码当成密码保存或填充
function isOtpOrCaptchaField(input) {
  if (!input) return false;
  const ac = (input.autocomplete || '').toLowerCase();
  if (ac === 'one-time-code') return true;
  const meta = getFieldMeta(input);
  if (
    /\b(otp|mfa|totp|2fa|captcha|vcode|smscode|verifycode|authcode|token|pin)\b|验证码|动态口令|动态码|校验码|短信码|安全码|二次认证|双因素|谷歌验证|令牌/.test(
      meta
    )
  ) {
    return true;
  }
  const maxLen = input.maxLength;
  if (maxLen >= 4 && maxLen <= 8 && (input.inputMode === 'numeric' || /code|verify|otp/.test(meta))) {
    return true;
  }
  return false;
}

function scoreUsernameCandidate(input) {
  if (!input || input.disabled || input.readOnly) return -100;
  const type = (input.type || 'text').toLowerCase();
  if (!['text', 'email', 'tel', ''].includes(type)) return -100;
  if (!isVisible(input)) return -50;
  if (isPasswordLikeField(input)) return -100;

  const meta = getFieldMeta(input);

  // 排除搜索框、验证码框、资产列表过滤框
  if (/search|query|keyword|captcha|vcode|verify|sms|otp|code|校验|验证|搜索|检索|地址或名称/.test(meta)) {
    return -80;
  }

  let score = 10;
  if (type === 'email') score += 40;
  if (type === 'tel') score += 20;
  if (/username|user|account|login|email|mail|phone|mobile|账号|帐号|用户名|邮箱|手机|通行证/.test(meta)) {
    score += 35;
  }
  if (/username|email/.test(input.autocomplete || '')) {
    score += 30;
  }
  return score;
}

function getDeepActiveElement(doc = document) {
  try {
    let active = doc.activeElement;
    while (active && (active.tagName === 'IFRAME' || active.tagName === 'FRAME')) {
      if (!active.contentDocument) break;
      active = active.contentDocument.activeElement;
    }
    return active;
  } catch {
    return null;
  }
}

function findLoginFields(preferredScope = null, { deepShadow = false } = {}) {
  const scopeRoot = preferredScope || document;
  let allInputs = getAllInputs(scopeRoot, { scanShadow: false });
  let passwordInputs = allInputs.filter((el) => isPasswordLikeField(el, { allowReadOnlyUnlock: deepShadow }));
  // 常规 DOM 未找到密码框且显式需要深度探测（如填充指令）时再扫描 Shadow DOM
  if (passwordInputs.length === 0 && deepShadow) {
    allInputs = getAllInputs(scopeRoot, { scanShadow: true });
    passwordInputs = allInputs.filter((el) => isPasswordLikeField(el, { allowReadOnlyUnlock: true }));
  }

  // 优先选择有值的或最后一个可见密码框（堡垒机弹窗往往后插入 DOM）
  let passwordInput =
    passwordInputs.slice().reverse().find((el) => el.value && el.value.length > 0) ||
    passwordInputs[passwordInputs.length - 1] ||
    null;
  let usernameInput = null;

  if (passwordInput) {
    const scope =
      passwordInput.form ||
      passwordInput.closest('form, [role="dialog"], .el-dialog, .ant-modal, .modal, .dialog, .window, .panel, table, main, section') ||
      passwordInput.ownerDocument ||
      document;
    const scopeInputs = Array.from(scope.querySelectorAll('input'));
    const pwIdx = scopeInputs.indexOf(passwordInput);

    let bestScore = -1;
    const candidates = pwIdx > 0 ? scopeInputs.slice(0, pwIdx) : scopeInputs;
    for (const inp of candidates) {
      if (inp === passwordInput || isOtpOrCaptchaField(inp)) continue;
      const s = scoreUsernameCandidate(inp);
      if (s > bestScore) {
        bestScore = s;
        usernameInput = inp;
      }
    }
  }

  if (!usernameInput) {
    let bestScore = 15;
    for (const inp of allInputs) {
      if (inp === passwordInput || isOtpOrCaptchaField(inp)) continue;
      const s = scoreUsernameCandidate(inp);
      if (s > bestScore) {
        bestScore = s;
        usernameInput = inp;
      }
    }
  }

  // 兜底：若用户已主动点击聚焦了弹窗里的某个输入框，按“当前聚焦框 + 相邻下一个可见框”成对识别
  if (!passwordInput && !usernameInput) {
    const active = getDeepActiveElement(document);
    if (active && active.tagName === 'INPUT' && !active.disabled && !active.readOnly && isVisible(active)) {
      const visibleList = allInputs.filter(
        (el) => !el.disabled && !el.readOnly && isVisible(el) && ['text', 'password', 'email', 'tel', ''].includes((el.type || 'text').toLowerCase())
      );
      const idx = visibleList.indexOf(active);
      if (idx !== -1) {
        usernameInput = active;
        if (visibleList[idx + 1]) {
          passwordInput = visibleList[idx + 1];
          passwordInputs = [passwordInput];
        }
      }
    }
  }

  return { usernameInput, passwordInput, passwordInputs, passwordCount: passwordInputs.length };
}

function setNativeValue(el, value, { dispatchBlur = false } = {}) {
  if (!el) return;
  const strVal = String(value ?? '');
  const doc = el.ownerDocument || document;
  const win = doc.defaultView || window;

  // 若堡垒机对密码框加了防自动填充的 readonly 锁，先解除再聚焦
  const wasReadOnly = Boolean(el.readOnly);
  if (wasReadOnly && (el.type || '').toLowerCase() === 'password') {
    try {
      el.removeAttribute('readonly');
      el.readOnly = false;
    } catch {}
  }

  el.focus();

  // 关键兼容（圣博润等国产堡垒机双框切换机制 EncryptedPwd.js）：
  // focus 假框时，页面 JS 会隐藏假框并 show()+focus() 真正的密码框；此时必须改写当前真正获得焦点的可见 input！
  let target = el;
  try {
    const active = doc.activeElement;
    if (
      active &&
      active !== el &&
      active.tagName === 'INPUT' &&
      !active.disabled &&
      isVisible(active) &&
      (!isVisible(el) || (active.type || '').toLowerCase() === 'password')
    ) {
      target = active;
      if (target.readOnly && (target.type || '').toLowerCase() === 'password') {
        target.removeAttribute('readonly');
        target.readOnly = false;
      }
    }
  } catch {}

  const lastValue = target.value;

  // 1. 优先走浏览器原生 execCommand('insertText') 真实输入管道（100% 兼容堡垒机、Vue、React、ExtJS）
  let usedExecCmd = false;
  try {
    if (typeof target.select === 'function') {
      target.select();
    } else if (typeof target.setSelectionRange === 'function') {
      target.setSelectionRange(0, String(target.value || '').length);
    }
    if (typeof doc.execCommand === 'function') {
      doc.execCommand('delete', false);
      if (strVal.length > 0) {
        doc.execCommand('insertText', false, strVal);
      }
      if (target.value === strVal) {
        usedExecCmd = true;
      }
    }
  } catch {}

  // 2. 若原生输入管道未生效（或值不完全一致），回退使用原生 setter + _valueTracker
  if (!usedExecCmd) {
    const proto = Object.getPrototypeOf(target);
    const desc =
      Object.getOwnPropertyDescriptor(proto, 'value') ||
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value');

    if (desc && desc.set) {
      desc.set.call(target, strVal);
    } else {
      target.value = strVal;
    }
    const tracker = target._valueTracker;
    if (tracker) {
      tracker.setValue(lastValue);
    }
  }

  // 3. 补发完整事件链（圣博润 EncryptedPwd.js 在 blur 时将真密码写入隐藏提交域 #pwd）
  const EventCtor = win.Event || Event;
  if (!usedExecCmd) {
    target.dispatchEvent(new EventCtor('input', { bubbles: true, composed: true }));
  }
  target.dispatchEvent(new EventCtor('change', { bubbles: true, composed: true }));
  if (dispatchBlur) {
    try {
      target.blur();
    } catch {}
    target.dispatchEvent(new EventCtor('blur', { bubbles: false }));
  }
  return target;
}

function highlightFilled(el) {
  if (!el) return;
  const origShadow = el.style.boxShadow;
  const origTransition = el.style.transition;
  el.style.transition = 'box-shadow 0.25s ease';
  el.style.boxShadow = '0 0 0 2px #3b82f6, 0 0 12px rgba(59,130,246,0.45)';
  setTimeout(() => {
    el.style.boxShadow = origShadow;
    el.style.transition = origTransition;
  }, 900);
}

function trySubmitForm(passwordInput, usernameInput) {
  const anchor = passwordInput || usernameInput;
  if (!anchor) return false;
  const form = anchor.form || anchor.closest('form');
  if (form) {
    const submitBtn = form.querySelector(
      'button[type="submit"], input[type="submit"], button:not([type="button"]):not([type="reset"])'
    );
    if (submitBtn && isVisible(submitBtn) && !submitBtn.disabled) {
      submitBtn.click();
      return true;
    }
    if (typeof form.requestSubmit === 'function') {
      form.requestSubmit();
      return true;
    }
  }

  // 兜底：在密码框发送回车键
  anchor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
  anchor.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
  anchor.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
  return true;
}

function reportFormStatus() {
  const { usernameInput, passwordInput } = findLoginFields();
  ipcRenderer.sendToHost('vault:form-status', {
    hasPasswordField: Boolean(passwordInput),
    hasUsernameField: Boolean(usernameInput),
    url: window.location.href
  });
}

function isMaskedPlaceholderPassword(val) {
  const s = String(val || '').trim();
  return s.length >= 4 && /^[*•●·\u2022\u25CF\u00B7]+$/.test(s);
}

function emitCapturedCredentials(scope) {
  if(!scope)return;
  const isPwEl = (el) =>
    el.type === 'password' || (typeof knownPasswordInputs !== 'undefined' && knownPasswordInputs.has(el));
  const fields=[...scope.querySelectorAll('input')].filter(el=>isPwEl(el) && !el.disabled && !el.readOnly &&
    isVisible(el) && !isOtpOrCaptchaField(el) && (scope.tagName==='FORM'?el.form===scope:true));
  const pw=fields.at(-1);
  if(!pw || !editedPasswords.has(pw) || !pw.value || isMaskedPlaceholderPassword(pw.value))return;
  // 仅当存在明确的“确认密码”框且与前一个新密码不一致时拦截，允许“原密码 + 新密码”双框正常触发更新
  if(fields.length>1 && fields.at(-2).value!==pw.value && pw.autocomplete!=='new-password'){
    const meta=`${pw.name||''} ${pw.id||''} ${pw.placeholder||''}`.toLowerCase();
    if(/confirm|repeat|again|retype|确认|重复|再次/.test(meta))return;
  }
  const password=pw.value;
  const {usernameInput}=findLoginFields(scope);
  const username=usernameInput && scope.contains(usernameInput) && isVisible(usernameInput)
    ? usernameInput.value.trim() : getRememberedOriginUsername();
  if(username && typeof rememberOriginUsername==='function')rememberOriginUsername(username);
  for(const el of fields)editedPasswords.delete(el);
  ipcRenderer.sendToHost('vault:credentials-captured', {
    url: window.location.href,
    title: document.title || window.location.hostname,
    username,
    password
  });
}

function attachListenersToDoc(doc) {
  if (!doc || doc.__vbListenersAttached) return;
  doc.__vbListenersAttached = true;

  // 点击网页内部时通知宿主自动收起顶部下拉弹窗（账号列表/历史/书签/盾牌等）
  doc.addEventListener(
    'mousedown',
    () => {
      ipcRenderer.sendToHost('vault:webview-mousedown');
    },
    true
  );

  // 解除堡垒机/政务系统对密码框的禁止粘贴限制（允许自由 Ctrl+V 与右键粘贴）
  doc.addEventListener(
    'paste',
    (e) => {
      const target = e.target;
      if (!target || (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA')) return;
      if (target.disabled || target.readOnly) return;
      try {
        if (target.hasAttribute('onpaste')) target.removeAttribute('onpaste');
        if (typeof target.onpaste === 'function') target.onpaste = null;
      } catch {}
      // 对密码框阻止页面后续恶意监听器拦截粘贴，保证粘贴 100% 成功
      if (target.tagName === 'INPUT' && ((target.type || '').toLowerCase() === 'password' || isPasswordLikeField(target))) {
        const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
        if (text) {
          e.preventDefault();
          e.stopImmediatePropagation();
          const cur = String(target.value || '');
          const start = typeof target.selectionStart === 'number' ? target.selectionStart : cur.length;
          const end = typeof target.selectionEnd === 'number' ? target.selectionEnd : cur.length;
          const nextVal = cur.slice(0, start) + text + cur.slice(end);
          setNativeValue(target, nextVal);
          if (nextVal && isVisible(target) && !isOtpOrCaptchaField(target)) {
            knownPasswordInputs.add(target);
            editedPasswords.add(target);
          }
          try {
            const pos = start + text.length;
            target.setSelectionRange(pos, pos);
          } catch {}
        }
      }
    },
    true
  );


  doc.addEventListener('input', e => {
    const el=e.target;
    if(!e.isTrusted || el?.tagName!=='INPUT' || isOtpOrCaptchaField(el))return;
    const isPw=el.type==='password' || (typeof knownPasswordInputs!=='undefined' && knownPasswordInputs.has(el));
    if(isPw){
      if(typeof knownPasswordInputs!=='undefined')knownPasswordInputs.add(el);
      if(el.value && isVisible(el))editedPasswords.add(el);
      else editedPasswords.delete(el);
    }else if(el.value && el.value.trim()){
      const meta=`${el.autocomplete||''} ${el.name||''} ${el.id||''} ${el.placeholder||''}`.toLowerCase();
      if(el.autocomplete==='username' || /user|account|login|phone|mobile|email|账号|帐号|用户名|工号|手机/.test(meta)){
        if(typeof rememberOriginUsername==='function')rememberOriginUsername(el.value.trim());
      }
    }
  },true);
  const scopeOf=el=>el.form || el.closest?.('form,[role="dialog"],.el-dialog,.ant-modal,.modal,.login,.login-box,.login-form') || doc.body;
  doc.addEventListener('submit',e=>{
    if(e.isTrusted && e.target.tagName==='FORM')emitCapturedCredentials(e.target);
  },true);
  doc.addEventListener('keydown',e=>{
    if(!e.isTrusted || e.isComposing || e.key!=='Enter')return;
    if(editedPasswords.has(e.target)){
      emitCapturedCredentials(scopeOf(e.target));
    }else if(e.target?.tagName==='INPUT'){
      /* 填完图形验证码或账号后直接按回车提交登录 */
      const sc=scopeOf(e.target);
      if(sc && [...(sc.querySelectorAll?.('input')||[])].some(inp=>editedPasswords.has(inp)))emitCapturedCredentials(sc);
    }
  },true);
  doc.addEventListener('click',e=>{
    if(!e.isTrusted)return;
    const btn=e.target.closest?.('button,input[type="submit"],input[type="button"],[role="button"],a,.el-button,.ant-btn,[class*="btn"],[class*="login"],[class*="submit"]');
    if(!btn)return;
    const label=(btn.innerText||btn.value||btn.getAttribute?.('aria-label')||'').replace(/[\s→➜➔>]+/g,'');
    if(!label || label.length>16)return;
    if(/^(?:立即|确认|确定|安全|账号|帐号|密码|验证|一键|用户|系统|管理员)?(?:登录|登陆|登录系统|进入系统|注册|创建账号|修改密码|重置密码|更改密码|更新密码|保存密码|确认修改|确定修改|提交|连接|下一步|signin|signup|register|login|connect|continue|next|submit|changepassword|resetpassword|updatepassword)$/i.test(label))
      emitCapturedCredentials(scopeOf(btn));
  },true);


  // 支持 Ctrl + 鼠标滚轮缩放当前网页
  doc.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      ipcRenderer.sendToHost('vault:wheel-zoom', { delta: e.deltaY < 0 ? 0.1 : -0.1 });
    },
    { passive: false, capture: true }
  );
}

function attachAllFrameListeners(rootDoc = document, visited = new Set()) {
  if (!rootDoc || visited.has(rootDoc)) return;
  visited.add(rootDoc);
  attachListenersToDoc(rootDoc);
  rootDoc.querySelectorAll('iframe, frame').forEach((frame) => {
    try {
      if (frame.contentDocument) attachAllFrameListeners(frame.contentDocument, visited);
    } catch {}
    if (!frame.__vbLoadHooked) {
      frame.__vbLoadHooked = true;
      frame.addEventListener('load', () => {
        try {
          if (frame.contentDocument) attachAllFrameListeners(frame.contentDocument);
        } catch {}
      });
    }
  });
}

attachAllFrameListeners();

// 监听动态插入的同源 iframe（如登录后弹出的修改密码弹窗 iframe）
try {
  if (typeof MutationObserver !== 'undefined' && document.documentElement) {
    const frameObs = new MutationObserver((muts) => {
      for (const m of muts) {
        for (const node of m.addedNodes || []) {
          if (!node || node.nodeType !== 1) continue;
          if (node.tagName === 'IFRAME' || node.tagName === 'FRAME') {
            attachAllFrameListeners(document);
            return;
          }
          if (node.querySelector && node.querySelector('iframe, frame')) {
            attachAllFrameListeners(document);
            return;
          }
        }
      }
    });
    frameObs.observe(document.documentElement, { childList: true, subtree: true });
  }
} catch {}



// 接收宿主浏览器的填充指令（支持注册页多个密码框同时填充）
ipcRenderer.on('vault:fill', (_, payload) => {
  const { username, password, autoSubmit, fillAllPasswords, expectedOrigin } = payload || {};
  if (!expectedOrigin || location.origin !== expectedOrigin || window !== window.top) return;
  const { usernameInput, passwordInput, passwordInputs } = findLoginFields(null, { deepShadow: true });

  let filledAny = false;
  let actualUserEl = usernameInput;
  let actualPwEl = passwordInput;
  if (usernameInput && username) {
    actualUserEl = setNativeValue(usernameInput, username, { dispatchBlur: true }) || usernameInput;
    highlightFilled(actualUserEl);
    rememberOriginUsername(username);
    filledAny = true;
  }
  if (password) {
    const targets = fillAllPasswords && passwordInputs && passwordInputs.length > 0 ? passwordInputs : passwordInput ? [passwordInput] : [];
    for (const pwEl of targets) {
      actualPwEl = setNativeValue(pwEl, password, { dispatchBlur: true }) || pwEl;
      highlightFilled(actualPwEl);
      filledAny = true;
    }
    for (const el of targets) editedPasswords.delete(el);
  }

  ipcRenderer.sendToHost('vault:fill-result', {
    filled: filledAny,
    filledUsername: Boolean(actualUserEl && username),
    filledPassword: Boolean(actualPwEl && password)
  });

  if (filledAny && autoSubmit) {
    setTimeout(() => { if (location.origin === expectedOrigin) trySubmitForm(actualPwEl, actualUserEl); }, 180);
  }
});

// 接收宿主浏览器的 2FA / TOTP 6 位动态验证码填充指令（兼容单框与 6 格分段框）
ipcRenderer.on('vault:fill-totp', (_, payload) => {
  if (!payload?.expectedOrigin || location.origin !== payload.expectedOrigin || window !== window.top) return;
  const code = String((payload && payload.code) || '').trim();
  if (!code) return;
  const allInputs = getAllInputs(document, { scanShadow: true }).filter(
    (el) => !el.disabled && !el.readOnly && isVisible(el)
  );

  // 1. 检测 6 格分段 OTP 输入框（每个 maxLength === 1）
  const singleCharInputs = allInputs.filter(
    (el) =>
      ['text', 'tel', 'number', ''].includes((el.type || 'text').toLowerCase()) &&
      el.maxLength === 1
  );
  if (singleCharInputs.length >= code.length) {
    for (let i = 0; i < code.length; i++) {
      setNativeValue(singleCharInputs[i], code[i]);
      highlightFilled(singleCharInputs[i]);
    }
    ipcRenderer.sendToHost('vault:totp-fill-result', { filled: true, code });
    return;
  }

  // 2. 优先匹配当前聚焦的“可输入”框（严格排除 button/submit/checkbox 等非文本控件），其次匹配 OTP/验证码框
  const editableTotpTypes = new Set(['text', 'tel', 'number', 'password', 'search', '']);
  const isEditableTotpInput = (el) =>
    Boolean(
      el &&
        el.tagName === 'INPUT' &&
        !el.disabled &&
        !el.readOnly &&
        isVisible(el) &&
        editableTotpTypes.has((el.type || 'text').toLowerCase())
    );
  const editableInputs = allInputs.filter(isEditableTotpInput);

  const active = document.activeElement;
  let target = isEditableTotpInput(active) ? active : null;

  if (!target) {
    target = editableInputs.find((el) => isOtpOrCaptchaField(el)) || null;
  }
  if (!target) {
    target =
      editableInputs.find((el) =>
        ['text', 'tel', 'number', ''].includes((el.type || 'text').toLowerCase())
      ) ||
      editableInputs.find((el) => (el.type || '').toLowerCase() === 'password') ||
      null;
  }

  if (target) {
    setNativeValue(target, code);
    highlightFilled(target);
    ipcRenderer.sendToHost('vault:totp-fill-result', { filled: true, code });
  } else {
    ipcRenderer.sendToHost('vault:totp-fill-result', { filled: false, code });
  }
});

// 定时/DOM变化汇报页面是否含登录框（防抖节流，避免复杂 SPA 频繁全量扫描）
let reportTimer = null;
let frameHookTimer = null;
function scheduleReport() {
  clearTimeout(reportTimer);
  reportTimer = setTimeout(reportFormStatus, 450);
}

function scheduleFrameHook() {
  if (frameHookTimer) return;
  frameHookTimer = setTimeout(() => {
    frameHookTimer = null;
    attachAllFrameListeners();

// 监听动态插入的同源 iframe（如登录后弹出的修改密码弹窗 iframe）
try {
  if (typeof MutationObserver !== 'undefined' && document.documentElement) {
    const frameObs = new MutationObserver((muts) => {
      for (const m of muts) {
        for (const node of m.addedNodes || []) {
          if (!node || node.nodeType !== 1) continue;
          if (node.tagName === 'IFRAME' || node.tagName === 'FRAME') {
            attachAllFrameListeners(document);
            return;
          }
          if (node.querySelector && node.querySelector('iframe, frame')) {
            attachAllFrameListeners(document);
            return;
          }
        }
      }
    });
    frameObs.observe(document.documentElement, { childList: true, subtree: true });
  }
} catch {}
  }, 600);
}

window.addEventListener('DOMContentLoaded', () => {
  attachAllFrameListeners();

// 监听动态插入的同源 iframe（如登录后弹出的修改密码弹窗 iframe）
try {
  if (typeof MutationObserver !== 'undefined' && document.documentElement) {
    const frameObs = new MutationObserver((muts) => {
      for (const m of muts) {
        for (const node of m.addedNodes || []) {
          if (!node || node.nodeType !== 1) continue;
          if (node.tagName === 'IFRAME' || node.tagName === 'FRAME') {
            attachAllFrameListeners(document);
            return;
          }
          if (node.querySelector && node.querySelector('iframe, frame')) {
            attachAllFrameListeners(document);
            return;
          }
        }
      }
    });
    frameObs.observe(document.documentElement, { childList: true, subtree: true });
  }
} catch {}
  scheduleReport();
  const observer = new MutationObserver(() => {
    scheduleFrameHook();
    scheduleReport();
  });
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }
});
window.addEventListener('load', scheduleReport);

// 双击大图或 Alt+点击图片时唤醒毛玻璃图片查看器
function resolveImgSrc(target) {
  if (!target || target.tagName !== 'IMG') return '';
  return target.currentSrc || target.src || '';
}

document.addEventListener(
  'dblclick',
  (e) => {
    const img = e.target && e.target.closest ? e.target.closest('img') : null;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    if (rect.width >= 160 || rect.height >= 160) {
      const src = resolveImgSrc(img);
      if (src) {
        e.preventDefault();
        e.stopPropagation();
        ipcRenderer.sendToHost('vault:open-image', { src });
      }
    }
  },
  true
);

document.addEventListener(
  'click',
  (e) => {
    if (!e.altKey) return;
    const img = e.target && e.target.closest ? e.target.closest('img') : null;
    if (!img) return;
    const src = resolveImgSrc(img);
    if (src) {
      e.preventDefault();
      e.stopPropagation();
      ipcRenderer.sendToHost('vault:open-image', { src });
    }
  },
  true
);


// ==================== 1. Shift + 点击链接触发 Peek 毛玻璃小窗预览 ====================
document.addEventListener(
  'click',
  (e) => {
    if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.button !== 0) return;
    const link = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!link) return;
    const href = link.href;
    if (!href || !/^https?:\/\//i.test(href)) return;
    e.preventDefault();
    e.stopPropagation();
    ipcRenderer.sendToHost('vault:peek-link', { url: href });
  },
  true
);

// ==================== 2. 沉浸式阅读模式：安全结构化正文提取 ====================
function findBestArticleContainer() {
  const selectors = [
    'article',
    '[role="main"] article',
    '.markdown-body',
    '.rich_media_content',
    '.article-content',
    '.post-content',
    '.entry-content',
    '.article_content',
    'main',
    '[role="main"]',
    '#content',
    '.content'
  ];
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (el && (el.innerText || '').trim().length > 260) {
      return el;
    }
  }
  // 兜底：按包含 <p> 段落总字数打分找正文容器
  let bestEl = document.body;
  let bestScore = 0;
  const candidates = document.querySelectorAll('div, section, main, article');
  let checked = 0;
  for (const el of candidates) {
    if (++checked > 600) break;
    const cls = `${el.className || ''} ${el.id || ''}`.toLowerCase();
    if (/sidebar|comment|footer|header|nav|menu|recommend|related|advert|banner/.test(cls)) continue;
    const ps = el.querySelectorAll(':scope > p, :scope > div > p');
    if (ps.length < 2) continue;
    let score = 0;
    for (const p of ps) score += (p.innerText || '').trim().length;
    if (score > bestScore) {
      bestScore = score;
      bestEl = el;
    }
  }
  return bestEl || document.body;
}

function extractReaderPayload() {
  const container = findBestArticleContainer();
  const title =
    (document.querySelector('h1')?.innerText || '').trim() ||
    document.title ||
    window.location.hostname;
  const byline =
    (document.querySelector('[rel="author"], .author, .byline, meta[name="author"]')?.getAttribute('content') ||
      document.querySelector('[rel="author"], .author, .byline')?.innerText ||
      '').trim().slice(0, 80);

  const blocks = [];
  const mdLines = [`# ${title}`, ''];
  if (byline) {
    mdLines.push(`> 作者：${byline} · 来源：${window.location.href}`, '');
  } else {
    mdLines.push(`> 来源：${window.location.href}`, '');
  }

  const seenText = new Set();
  const pushBlock = (type, text, extra = {}) => {
    const clean = String(text || '').replace(/\s+\n/g, '\n').trim();
    if (!clean && type !== 'img') return;
    if (type !== 'img') {
      if (clean.length < 2 || seenText.has(clean)) return;
      seenText.add(clean);
    }
    blocks.push({ type, text: clean, ...extra });
  };

  const nodes = container.querySelectorAll('h1, h2, h3, h4, p, blockquote, pre, ul, ol, img');
  for (const node of nodes) {
    if (blocks.length >= 240) break;
    if (node.closest('nav, aside, footer, header, form, [class*="comment"], [class*="recommend"], [class*="advert"]')) {
      continue;
    }
    const tag = node.tagName.toLowerCase();
    if (tag === 'img') {
      const src = node.currentSrc || node.src || '';
      const rect = node.getBoundingClientRect();
      if (src && /^https?:|^data:image\//i.test(src) && (rect.width >= 180 || node.naturalWidth >= 180)) {
        const alt = (node.alt || '').trim();
        pushBlock('img', '', { src, alt });
        mdLines.push(`![${alt}](${src})`, '');
      }
      continue;
    }
    if (tag === 'pre') {
      const code = (node.innerText || '').trim();
      if (code) {
        pushBlock('code', code);
        mdLines.push('```', code, '```', '');
      }
      continue;
    }
    if (tag === 'ul' || tag === 'ol') {
      const items = Array.from(node.querySelectorAll(':scope > li'))
        .map((li) => (li.innerText || '').trim())
        .filter((t) => t.length > 0);
      if (items.length > 0) {
        pushBlock('list', items.join('\n'), { ordered: tag === 'ol', items });
        items.forEach((it, idx) => mdLines.push(tag === 'ol' ? `${idx + 1}. ${it}` : `- ${it}`));
        mdLines.push('');
      }
      continue;
    }
    if (node.closest('pre, ul, ol, blockquote') && tag === 'p') continue;
    const text = (node.innerText || '').trim();
    if (!text) continue;
    if (tag === 'h1' && text === title) continue;
    if (['h1', 'h2', 'h3', 'h4'].includes(tag)) {
      const level = Number(tag[1]);
      pushBlock('heading', text, { level });
      mdLines.push(`${'#'.repeat(Math.min(4, level + 1))} ${text}`, '');
    } else if (tag === 'blockquote') {
      pushBlock('quote', text);
      mdLines.push(`> ${text.replace(/\n/g, '\n> ')}`, '');
    } else {
      pushBlock('p', text);
      mdLines.push(text, '');
    }
  }

  return {
    title,
    byline,
    url: window.location.href,
    blocks,
    markdown: mdLines.join('\n')
  };
}

ipcRenderer.on('vault:extract-reader', () => {
  try {
    const payload = extractReaderPayload();
    ipcRenderer.sendToHost('vault:reader-extracted', payload);
  } catch (err) {
    ipcRenderer.sendToHost('vault:reader-extracted', { error: err.message || '正文提取失败' });
  }
});

// ==================== 3. 鼠标手势（右键拖动 + 毛玻璃悬浮气泡提示） ====================
let gesturesEnabled = true;
ipcRenderer.on('vault:set-gestures', (_, enabled) => {
  gesturesEnabled = Boolean(enabled);
});

const GESTURE_MAP = {
  L: { action: 'back', label: '← 后退' },
  R: { action: 'forward', label: '→ 前进' },
  U: { action: 'scroll-top', label: '↑ 回到顶部' },
  D: { action: 'scroll-bottom', label: '↓ 滚到底部' },
  DR: { action: 'close-tab', label: '↓→ 关闭标签页' },
  UD: { action: 'reload', label: '↑↓ 刷新页面' },
  DU: { action: 'reload', label: '↓↑ 刷新页面' }
};

let gTracking = false;
let gActive = false;
let gLastX = 0;
let gLastY = 0;
let gSeq = '';
let gSuppressContextMenuUntil = 0;
let gHudEl = null;

function showGestureHud(text) {
  if (!gHudEl) {
    gHudEl = document.createElement('div');
    gHudEl.style.cssText = [
      'position:fixed',
      'left:50%',
      'top:50%',
      'transform:translate(-50%,-50%)',
      'z-index:2147483647',
      'padding:12px 22px',
      'border-radius:16px',
      'background:rgba(15,23,42,0.78)',
      'color:#f8fafc',
      'font:600 15px/1.2 "Segoe UI","Microsoft YaHei",sans-serif',
      'backdrop-filter:blur(16px)',
      'border:1px solid rgba(255,255,255,0.18)',
      'box-shadow:0 12px 32px rgba(0,0,0,0.35)',
      'pointer-events:none',
      'transition:opacity 0.12s ease'
    ].join(';');
    (document.body || document.documentElement).appendChild(gHudEl);
  }
  gHudEl.textContent = text;
  gHudEl.style.opacity = '1';
}

function hideGestureHud() {
  if (gHudEl) {
    gHudEl.remove();
    gHudEl = null;
  }
}

window.addEventListener(
  'mousedown',
  (e) => {
    if (!gesturesEnabled || e.button !== 2) return;
    gTracking = true;
    gActive = false;
    gLastX = e.clientX;
    gLastY = e.clientY;
    gSeq = '';
  },
  true
);

window.addEventListener(
  'mousemove',
  (e) => {
    if (!gTracking) return;
    const dx = e.clientX - gLastX;
    const dy = e.clientY - gLastY;
    const dist = Math.hypot(dx, dy);
    if (dist < 30) return;

    const dir = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : dy > 0 ? 'D' : 'U';
    if (gSeq[gSeq.length - 1] !== dir && gSeq.length < 3) {
      gSeq += dir;
    }
    gLastX = e.clientX;
    gLastY = e.clientY;
    gActive = true;

    const info = GESTURE_MAP[gSeq];
    showGestureHud(info ? info.label : `手势 ${gSeq}（未绑定）`);
  },
  true
);

window.addEventListener(
  'mouseup',
  (e) => {
    if (!gTracking || e.button !== 2) return;
    gTracking = false;
    hideGestureHud();
    if (!gActive) return;

    gSuppressContextMenuUntil = Date.now() + 350;
    const info = GESTURE_MAP[gSeq];
    gActive = false;
    gSeq = '';
    if (!info) return;

    if (info.action === 'scroll-top') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (info.action === 'scroll-bottom') {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
    } else {
      ipcRenderer.sendToHost('vault:mouse-gesture', { action: info.action });
    }
  },
  true
);

window.addEventListener(
  'contextmenu',
  (e) => {
    if (Date.now() < gSuppressContextMenuUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  },
  true
);


// ==================== 4. 网页元素橡皮擦 (Web Zap / Boost) ====================
let zapperActive = false;
let zapperBannerEl = null;
let zapperHoverEl = null;
let zapperOrigOutline = '';
let zapperOrigBg = '';

function applyZappedStyle(selectors) {
  let styleEl = document.getElementById('__vb_zapped_css');
  if (!Array.isArray(selectors) || selectors.length === 0) {
    if (styleEl) styleEl.remove();
    return;
  }
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = '__vb_zapped_css';
    (document.head || document.documentElement).appendChild(styleEl);
  }
  const rules = selectors
    .filter((s) => typeof s === 'string' && s.trim() && !s.includes('{') && !s.includes('}'))
    .map((s) => `${s} { display: none !important; visibility: hidden !important; }`)
    .join('\n');
  styleEl.textContent = rules;
}

function buildSafeCssSelector(el) {
  if (!el || el === document.body || el === document.documentElement) return '';
  if (el.id && !/^\d/.test(el.id)) {
    return `#${CSS.escape(el.id)}`;
  }
  const parts = [];
  let cur = el;
  let depth = 0;
  while (cur && cur.nodeType === 1 && cur !== document.body && depth < 4) {
    let seg = cur.tagName.toLowerCase();
    if (cur.id && !/^\d/.test(cur.id)) {
      parts.unshift(`#${CSS.escape(cur.id)}`);
      break;
    }
    const classes = Array.from(cur.classList || [])
      .filter((c) => c && !/^(__vb_|active|hover|focus|open|show)/.test(c) && c.length < 40)
      .slice(0, 2);
    if (classes.length > 0) {
      seg += '.' + classes.map((c) => CSS.escape(c)).join('.');
    }
    parts.unshift(seg);
    cur = cur.parentElement;
    depth++;
  }
  return parts.join(' > ');
}

function clearZapperHover() {
  if (zapperHoverEl) {
    zapperHoverEl.style.outline = zapperOrigOutline;
    zapperHoverEl.style.backgroundColor = zapperOrigBg;
    zapperHoverEl = null;
  }
}

function setZapperMode(enable) {
  zapperActive = Boolean(enable);
  if (!zapperActive) {
    clearZapperHover();
    if (zapperBannerEl) {
      zapperBannerEl.remove();
      zapperBannerEl = null;
    }
    return;
  }
  if (!zapperBannerEl) {
    zapperBannerEl = document.createElement('div');
    zapperBannerEl.id = '__vb_zapper_banner';
    zapperBannerEl.textContent = '🧹 元素橡皮擦已开启：悬停选中烦人浮窗/侧边栏，单击永久隐藏，按 Esc 退出';
    zapperBannerEl.style.cssText = [
      'position:fixed',
      'top:14px',
      'left:50%',
      'transform:translateX(-50%)',
      'z-index:2147483647',
      'padding:9px 18px',
      'border-radius:999px',
      'background:rgba(15,23,42,0.88)',
      'color:#f8fafc',
      'font:600 13px/1.3 "Segoe UI","Microsoft YaHei",sans-serif',
      'border:1px solid rgba(59,130,246,0.55)',
      'box-shadow:0 10px 30px rgba(0,0,0,0.4)',
      'pointer-events:none'
    ].join(';');
    (document.body || document.documentElement).appendChild(zapperBannerEl);
  }
}

document.addEventListener(
  'mousemove',
  (e) => {
    if (!zapperActive) return;
    const el = e.target;
    if (!el || el === zapperHoverEl || el === zapperBannerEl || el === document.body || el === document.documentElement) {
      return;
    }
    clearZapperHover();
    zapperHoverEl = el;
    zapperOrigOutline = el.style.outline;
    zapperOrigBg = el.style.backgroundColor;
    el.style.outline = '2px dashed #3b82f6';
    el.style.backgroundColor = 'rgba(59, 130, 246, 0.14)';
  },
  true
);

document.addEventListener(
  'click',
  (e) => {
    if (!zapperActive) return;
    const el = e.target;
    if (!el || el === zapperBannerEl || el === document.body || el === document.documentElement) return;
    e.preventDefault();
    e.stopPropagation();
    clearZapperHover();
    const selector = buildSafeCssSelector(el);
    if (selector) {
      el.style.display = 'none';
      ipcRenderer.sendToHost('vault:zapped-element', {
        url: window.location.href,
        selector
      });
    }
  },
  true
);

document.addEventListener(
  'keydown',
  (e) => {
    if (zapperActive && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setZapperMode(false);
      ipcRenderer.sendToHost('vault:zapper-closed', {});
    }
  },
  true
);

ipcRenderer.on('vault:apply-zapped', (_, selectors) => {
  applyZappedStyle(selectors);
});

ipcRenderer.on('vault:toggle-zapper', (_, enable) => {
  setZapperMode(enable);
});

// ORBIT workload assistant
;(() => {
  if (location.origin !== 'http://192.0.0.48:8018' || window !== window.top) return;
  const clean = el => (el.textContent || '').replace(/\s/g,'').replace(/（/g,'(').replace(/）/g,')').replace(/[:：]$/,'');
  const visible = e => e.getClientRects().length && e.ownerDocument.defaultView.getComputedStyle(e).visibility === 'visible';
  const hours = x => /^\d{1,2}(?:\.\d+)?$/.test(x) && Number(x)>0 && Number(x)<=24;
  let timer, deadline, candidate, last, stable;
  const bound = new WeakSet();
  function stop() { clearInterval(timer); timer = null; candidate = null; }
  function arm(e) {
    if (!e.isTrusted) return;
    const b=e.target.closest('button,a,[role="button"],input[type="button"],.layui-btn') || e.target;
    if ((b.value || clean(b)) !== '设置核算工作量') return;
    stop(); deadline=Date.now()+10000; stable=0;
    timer=setInterval(scan,150);
  }
  function documents(d, list) {
    if (!d || list.includes(d)) return;
    list.push(d);
    if (!bound.has(d)) {
      bound.add(d);
      d.addEventListener('click',arm,true);
      for (const type of ['input','keydown','pointerdown']) d.addEventListener(type,e=>{
        if (timer && e.isTrusted) stop();
      },true);
      d.addEventListener('load',e=>{if (/^(IFRAME|FRAME)$/.test(e.target.tagName)) documents(document,[]);},true);
    }
    for(const f of d.querySelectorAll('iframe,frame')) try {
      if(visible(f)) documents(f.contentDocument,list);
    } catch {}
  }
  function find(d) {
    const fields=[];
    for(const input of d.querySelectorAll('input,textarea')){
      if(!['text','number','tel','textarea'].includes(input.type)||input.disabled||input.readOnly||!visible(input)) continue;
      let area=input.parentElement;
      for(let i=0;area && i<8 && area!==d.body.parentElement;i++,area=area.parentElement){
        if(area.childElementCount>50) break;
        const text=area.innerText || '';
        if(text.length>600) break;
        const s=text.replace(/\s/g,'').replace(/（/g,'(').replace(/）/g,')');
        if(!/核算工作量\(默认合计\)/.test(s))continue;
        if(!s.includes('工作量(小时)'))continue;
        if(area===d.body && d===document && !s.includes('设置核算工作量'))break;
        const inputs=[...area.querySelectorAll('input,textarea')].filter(el=>['text','number','tel','textarea'].includes(el.type)&&visible(el)&&!el.readOnly&&!el.disabled);
        if(inputs.length!==1)break;
        const match=s.match(/工作量\(小时\)[:：]?(\d+(?:\.\d+)?)核算工作量\(默认合计\)/);
        if(match && hours(match[1]))fields.push({input,value:match[1]});
        break;
      }
    }
    return fields;
  }
  function scan(){
    if(Date.now()>deadline)return stop();
    const docs=[];documents(document,docs);
    const matches=docs.flatMap(find);
    if(matches.length!==1){stable=0;return;}
    const {input,value}=matches[0];
    const old=input.value;
    if(old.trim()!==''&&!/^0(?:\.0+)?$/.test(old.trim()))return stop();
    if(candidate!==input||last!==value){candidate=input;last=value;stable=0;}
    if(++stable<3)return;
    stop();
    const w=input.ownerDocument.defaultView;
    const proto=input.tagName==='INPUT'?w.HTMLInputElement.prototype:w.HTMLTextAreaElement.prototype;
    const set=Object.getOwnPropertyDescriptor(proto,'value').set;
    set.call(input,value);
    if(input.value!==value||!input.validity.valid){set.call(input,old);return;}
    for(const type of ['input','change'])input.dispatchEvent(new w.Event(type,{bubbles:true}));
    input.animate?.([{outline:'2px solid #149884'},{outline:'2px solid transparent'}],1800);
  }
  documents(document,[]);
  window.addEventListener('DOMContentLoaded',()=>documents(document,[]));
  window.addEventListener('pagehide',stop);
})();

// ==================== 堡垒机 HTML5 远程桌面 (Guacamole / isomp-protocol) 视图增强与去黑边 ====================
(() => {
  const isRemoteDesktopPage = () => /\/isomp-protocol\/|guacamole|webssh|rdp|vnc/i.test(location.href);
  const triggerResizeSync = () => {
    try {
      window.dispatchEvent(new Event('resize'));
    } catch {}
  };

  let fillActive = false;
  let fillTarget = null;
  let origStyles = null;
  let currentZoomIdx = 0;
  const ZOOM_STEPS = [1.0, 1.15, 1.25];

  function findRdpDisplayTarget() {
    const canvases = Array.from(document.querySelectorAll('canvas'));
    let bestCanvas = null;
    let bestArea = 0;
    for (const c of canvases) {
      const r = c.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea && r.width >= 300 && r.height >= 200) {
        bestArea = area;
        bestCanvas = c;
      }
    }
    if (!bestCanvas) return null;
    // 向上寻找 Guacamole 的外层显示容器（通常含 display 类或包着多层 canvas）
    let target = bestCanvas;
    let cur = bestCanvas.parentElement;
    for (let i = 0; i < 4 && cur && cur !== document.body; i++) {
      const cls = String(cur.className || '').toLowerCase();
      const id = String(cur.id || '').toLowerCase();
      const r = cur.getBoundingClientRect();
      if (
        (cls.includes('display') || id.includes('display') || cur.querySelectorAll('canvas').length > 1) &&
        r.width >= 300 &&
        r.height >= 200
      ) {
        target = cur;
        if (cls.includes('display') || id.includes('display')) break;
      }
      cur = cur.parentElement;
    }
    return target;
  }

  function applyFillScreen(enable) {
    if (!enable) {
      if (fillTarget && origStyles) {
        fillTarget.style.transform = origStyles.transform;
        fillTarget.style.transformOrigin = origStyles.transformOrigin;
        fillTarget.style.transition = origStyles.transition;
      }
      fillActive = false;
      fillTarget = null;
      origStyles = null;
      return false;
    }
    // 先复位以便测量真实渲染尺寸
    if (fillTarget && origStyles) {
      fillTarget.style.transform = origStyles.transform;
      fillTarget.style.transformOrigin = origStyles.transformOrigin;
    }
    const target = findRdpDisplayTarget();
    if (!target) return false;
    const rect = target.getBoundingClientRect();
    if (rect.width < 100 || rect.height < 100) return false;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const sx = vw / rect.width;
    const sy = vh / rect.height;
    origStyles = {
      transform: target.style.transform || '',
      transformOrigin: target.style.transformOrigin || '',
      transition: target.style.transition || ''
    };
    fillTarget = target;
    const baseTf = origStyles.transform && origStyles.transform !== 'none' ? `${origStyles.transform} ` : '';
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = vw / 2 - cx;
    const dy = vh / 2 - cy;
    target.style.transition = 'transform 0.18s ease';
    target.style.transformOrigin = 'center center';
    target.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)}) ${baseTf}`.trim();
    fillActive = true;
    return true;
  }

  function mountRdpToolbar() {
    if (!isRemoteDesktopPage() || !document.body || document.getElementById('orbit-rdp-bar')) return;
    const bar = document.createElement('div');
    bar.id = 'orbit-rdp-bar';
    bar.style.cssText = [
      'position:fixed',
      'top:0',
      'left:50%',
      'transform:translateX(-50%)',
      'z-index:2147483646',
      'display:flex',
      'flex-direction:column',
      'align-items:center',
      'font-family:"Microsoft YaHei UI",system-ui,sans-serif',
      'pointer-events:auto'
    ].join(';');

    const pill = document.createElement('div');
    pill.style.cssText = [
      'display:flex',
      'align-items:center',
      'gap:6px',
      'padding:5px 10px',
      'margin-top:6px',
      'border-radius:999px',
      'background:rgba(16,19,28,0.88)',
      'border:1px solid rgba(255,255,255,0.16)',
      'backdrop-filter:blur(10px)',
      'box-shadow:0 8px 24px rgba(0,0,0,0.42)',
      'color:#f1f5f9',
      'font-size:12px',
      'transition:opacity 0.2s ease, transform 0.2s ease',
      'opacity:0',
      'transform:translateY(-120%)',
      'pointer-events:none'
    ].join(';');

    const handle = document.createElement('div');
    handle.title = '悬停展开堡垒机画面调节条（全屏 / 去黑边 / 放大）';
    handle.style.cssText = [
      'width:56px',
      'height:6px',
      'margin-top:2px',
      'border-radius:999px',
      'background:rgba(255,255,255,0.36)',
      'box-shadow:0 2px 6px rgba(0,0,0,0.4)',
      'cursor:pointer',
      'transition:all 0.18s ease'
    ].join(';');

    const mkBtn = (text, title) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.title = title;
      b.style.cssText = [
        'border:1px solid rgba(255,255,255,0.14)',
        'background:rgba(255,255,255,0.08)',
        'color:#f8fafc',
        'font-size:11.5px',
        'font-weight:600',
        'padding:4px 9px',
        'border-radius:999px',
        'cursor:pointer',
        'white-space:nowrap'
      ].join(';');
      return b;
    };

    const btnZen = mkBtn('⛶ 沉浸全屏', '隐藏浏览器顶部标签栏和地址栏，释放更多高度');
    const btnFill = mkBtn('↔ 铺满去黑边', '一键拉伸画布填满左右黑边（再点恢复原比例）');
    const btnZoom = mkBtn('🔍 100%', '切换清晰度缩放（100% / 115% / 125%，鼠标零偏移）');
    const btnSync = mkBtn('↻ 适配', '重新触发远程桌面尺寸同步');

    btnZen.addEventListener('click', () => {
      if (typeof ipcRenderer !== 'undefined' && ipcRenderer) {
        ipcRenderer.sendToHost('rdp:toggle-zen');
      }
      setTimeout(() => {
        triggerResizeSync();
        if (fillActive) applyFillScreen(true);
      }, 220);
    });

    btnFill.addEventListener('click', () => {
      const next = !fillActive;
      const ok = applyFillScreen(next);
      btnFill.textContent = ok ? '↔ 还原比例' : '↔ 铺满去黑边';
      btnFill.style.background = ok ? 'rgba(212,175,95,0.28)' : 'rgba(255,255,255,0.08)';
      btnFill.style.borderColor = ok ? 'rgba(212,175,95,0.65)' : 'rgba(255,255,255,0.14)';
    });

    btnZoom.addEventListener('click', () => {
      currentZoomIdx = (currentZoomIdx + 1) % ZOOM_STEPS.length;
      const z = ZOOM_STEPS[currentZoomIdx];
      btnZoom.textContent = `🔍 ${Math.round(z * 100)}%`;
      if (typeof ipcRenderer !== 'undefined' && ipcRenderer) {
        ipcRenderer.sendToHost('rdp:set-zoom', { zoom: z });
      }
      setTimeout(() => {
        triggerResizeSync();
        if (fillActive) applyFillScreen(true);
      }, 150);
    });

    btnSync.addEventListener('click', () => {
      triggerResizeSync();
      if (fillActive) setTimeout(() => applyFillScreen(true), 180);
    });

    pill.appendChild(btnZen);
    pill.appendChild(btnFill);
    pill.appendChild(btnZoom);
    pill.appendChild(btnSync);
    bar.appendChild(handle);
    bar.appendChild(pill);
    document.body.appendChild(bar);

    let hideTimer = null;
    const showPill = () => {
      clearTimeout(hideTimer);
      pill.style.opacity = '1';
      pill.style.transform = 'translateY(0)';
      pill.style.pointerEvents = 'auto';
      handle.style.opacity = '0.2';
    };
    const hidePill = () => {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        pill.style.opacity = '0';
        pill.style.transform = 'translateY(-120%)';
        pill.style.pointerEvents = 'none';
        handle.style.opacity = '1';
      }, 360);
    };

    bar.addEventListener('mouseenter', showPill);
    bar.addEventListener('mouseleave', hidePill);
    handle.addEventListener('click', showPill);

    // 首次打开短暂展示 3.5 秒提示位置，随后自动收起为顶部细拉手
    showPill();
    hideTimer = setTimeout(() => {
      pill.style.opacity = '0';
      pill.style.transform = 'translateY(-120%)';
      pill.style.pointerEvents = 'none';
      handle.style.opacity = '1';
    }, 3500);
  }

  window.addEventListener('resize', () => {
    if (fillActive && isRemoteDesktopPage()) {
      setTimeout(() => applyFillScreen(true), 80);
    }
  });

  if (typeof ipcRenderer !== 'undefined' && ipcRenderer && typeof ipcRenderer.on === 'function') {
    ipcRenderer.on('viewport:sync-size', () => {
      if (!isRemoteDesktopPage()) return;
      setTimeout(triggerResizeSync, 60);
      setTimeout(() => {
        triggerResizeSync();
        if (fillActive) applyFillScreen(true);
      }, 320);
    });
  }
  window.addEventListener('load', () => {
    if (!isRemoteDesktopPage()) return;
    setTimeout(() => {
      triggerResizeSync();
      mountRdpToolbar();
    }, 450);
    setTimeout(triggerResizeSync, 1100);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && isRemoteDesktopPage()) {
      setTimeout(() => {
        triggerResizeSync();
        if (fillActive) applyFillScreen(true);
      }, 120);
    }
  });
})();

// ==================== 网页内打印与 window.prompt() 桥接 ====================
(function installWebviewPrintBridge() {
  if (typeof window === 'undefined' || typeof ipcRenderer === 'undefined' || !ipcRenderer) return;

  // 暴露受限同步 prompt 通道给主世界（Electron 内核原生不支持 window.prompt，此处补齐同步阻塞输入弹窗）
  if (typeof contextBridge !== 'undefined' && contextBridge && typeof contextBridge.exposeInMainWorld === 'function') {
    try {
      contextBridge.exposeInMainWorld('__orbitSyncPrompt', (message, defaultValue) => {
        let origin = '';
        try { origin = window.location.host || window.location.origin || ''; } catch {}
        return ipcRenderer.sendSync('webview:prompt-sync', {
          origin,
          message: message === undefined || message === null ? '' : String(message),
          defaultValue: defaultValue === undefined || defaultValue === null ? '' : String(defaultValue)
        });
      });
    } catch {}
  }

  // 接收顶层或任意嵌套子 iframe 发送的打印请求（含 PDF 字节流与 HTML 片段）并转发至主进程
  window.addEventListener('message', (event) => {
    if (!event || !event.source) return;
    const data = event.data;
    if (!data || data.__orbitPrintBridge !== true) return;
    ipcRenderer.send('webview:print-request', {
      isPdf: Boolean(data.isPdf),
      pdfBase64: typeof data.pdfBase64 === 'string' ? data.pdfBase64 : '',
      pdfUrl: typeof data.pdfUrl === 'string' ? data.pdfUrl : '',
      isIframe: Boolean(data.isIframe),
      html: typeof data.html === 'string' ? data.html : '',
      baseUrl: typeof data.baseUrl === 'string' ? data.baseUrl : window.location.href
    });
  });

  if (typeof webFrame === 'undefined' || !webFrame || typeof webFrame.executeJavaScript !== 'function') return;

  const mainWorldHook = String.raw`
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
    })();
  `;

  function injectHook() {
    try {
      webFrame.executeJavaScript(mainWorldHook, false).catch(() => {});
    } catch {}
  }

  injectHook();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectHook, { once: true });
  }
})();
