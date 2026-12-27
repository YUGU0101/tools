// 纯本地零延迟智能工具（安全无 eval 四则计算器 / 时间戳 / UUID / 单位换算 / Base64）
(function (global) {
  // 递归下降算术表达式解析器（支持 + - * / % ^ 与括号，完全符合严格 CSP）
  function safeEvalMath(expr) {
    const clean = String(expr || '').trim();
    if (!clean || !/^[\d\s+\-*/%^().]+$/.test(clean)) return null;
    // 必须包含至少一个运算符，避免普通纯数字被当算式
    if (!/[+\-*/%^]/.test(clean)) return null;

    const tokens = [];
    let i = 0;
    while (i < clean.length) {
      const ch = clean[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (/\d|\./.test(ch)) {
        let numStr = '';
        while (i < clean.length && /[\d.]/.test(clean[i])) numStr += clean[i++];
        const val = Number(numStr);
        if (!Number.isFinite(val)) return null;
        tokens.push({ type: 'num', value: val });
      } else if ('+-*/%^()'.includes(ch)) {
        tokens.push({ type: 'op', value: ch });
        i++;
      } else {
        return null;
      }
    }
    if (tokens.length === 0) return null;

    let pos = 0;
    const peek = () => tokens[pos] || null;
    const consume = () => tokens[pos++] || null;

    function parseExpr() {
      let left = parseTerm();
      while (peek() && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }

    function parseTerm() {
      let left = parsePower();
      while (peek() && (peek().value === '*' || peek().value === '/' || peek().value === '%')) {
        const op = consume().value;
        const right = parsePower();
        if (op === '*') left *= right;
        else if (op === '/') {
          if (right === 0) throw new Error('div0');
          left /= right;
        } else {
          left %= right;
        }
      }
      return left;
    }

    function parsePower() {
      let base = parseUnary();
      if (peek() && peek().value === '^') {
        consume();
        const exp = parsePower();
        base = Math.pow(base, exp);
      }
      return base;
    }

    function parseUnary() {
      if (peek() && peek().value === '+') {
        consume();
        return parseUnary();
      }
      if (peek() && peek().value === '-') {
        consume();
        return -parseUnary();
      }
      return parsePrimary();
    }

    function parsePrimary() {
      const tok = peek();
      if (!tok) throw new Error('eof');
      if (tok.type === 'num') {
        consume();
        return tok.value;
      }
      if (tok.value === '(') {
        consume();
        const val = parseExpr();
        if (!peek() || peek().value !== ')') throw new Error('paren');
        consume();
        return val;
      }
      throw new Error('unexpected');
    }

    try {
      const res = parseExpr();
      if (pos !== tokens.length || !Number.isFinite(res)) return null;
      const rounded = Number.isInteger(res) ? String(res) : String(Number(res.toFixed(8)));
      return rounded;
    } catch {
      return null;
    }
  }

  function formatBeijingDateTime(ms) {
    const d = new Date(ms + 8 * 3600000);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  }

  function generateUuidV4() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function evaluateInstantQuery(rawQuery, nowMs = Date.now()) {
    const q = String(rawQuery || '').trim();
    if (!q) return [];
    const lower = q.toLowerCase();
    const results = [];

    // 1. UUID 生成
    if (lower === 'uuid') {
      const val = generateUuidV4();
      results.push({ badge: 'UUID', title: val, sub: '点击或回车复制到剪贴板', copyValue: val });
      return results;
    }

    // 2. 当前时间戳
    if (lower === 'now' || lower === 'ts' || lower === 'timestamp') {
      const sec = String(Math.floor(nowMs / 1000));
      const ms = String(nowMs);
      results.push({ badge: '时间戳(秒)', title: sec, sub: `${formatBeijingDateTime(nowMs)} (北京时间) · 回车复制`, copyValue: sec });
      results.push({ badge: '时间戳(毫秒)', title: ms, sub: '13 位毫秒级时间戳 · 回车复制', copyValue: ms });
      return results;
    }

    // 3. 10 位或 13 位 Unix 时间戳转北京时间
    if (/^\d{10}$/.test(q) || /^\d{13}$/.test(q)) {
      const ms = q.length === 10 ? Number(q) * 1000 : Number(q);
      if (ms >= 0 && ms < 4102444800000) {
        const formatted = formatBeijingDateTime(ms);
        results.push({
          badge: '时间转换',
          title: formatted,
          sub: `Unix ${q.length === 10 ? '秒' : '毫秒'}时间戳 → 北京时间 · 回车复制`,
          copyValue: formatted
        });
      }
    }

    // 4. Base64 编解码（b64 xxx / unb64 xxx）
    if (lower.startsWith('b64 ') && q.length > 4) {
      const text = q.slice(4);
      try {
        const encoded =
          typeof Buffer !== 'undefined'
            ? Buffer.from(text, 'utf8').toString('base64')
            : btoa(unescape(encodeURIComponent(text)));
        results.push({ badge: 'Base64', title: encoded, sub: 'UTF-8 Base64 编码结果 · 回车复制', copyValue: encoded });
      } catch {}
    } else if (lower.startsWith('unb64 ') && q.length > 6) {
      const b64 = q.slice(6).trim();
      try {
        const decoded =
          typeof Buffer !== 'undefined'
            ? Buffer.from(b64, 'base64').toString('utf8')
            : decodeURIComponent(escape(atob(b64)));
        results.push({ badge: 'Base64解码', title: decoded, sub: 'Base64 解码结果 · 回车复制', copyValue: decoded });
      } catch {}
    }

    // 5. 常用单位换算（px/rem、KB/MB/GB、C/F、km/mi）
    const unitMatch = lower.match(/^(-?\d+(?:\.\d+)?)\s*(px|rem|kb|mb|gb|c|f|km|mi)\s*(?:to|->|=)?\s*(px|rem|kb|mb|gb|c|f|km|mi)?$/);
    if (unitMatch) {
      const val = Number(unitMatch[1]);
      const from = unitMatch[2];
      const to = unitMatch[3];
      let out = null;
      let label = '';
      if (from === 'px' && (!to || to === 'rem')) {
        out = `${+(val / 16).toFixed(4)}rem`;
        label = `${val}px (基准 16px)`;
      } else if (from === 'rem' && (!to || to === 'px')) {
        out = `${+(val * 16).toFixed(2)}px`;
        label = `${val}rem (基准 16px)`;
      } else if (from === 'gb' && (!to || to === 'mb')) {
        out = `${+(val * 1024).toFixed(2)} MB`;
        label = `${val} GB`;
      } else if (from === 'mb' && to === 'gb') {
        out = `${+(val / 1024).toFixed(4)} GB`;
        label = `${val} MB`;
      } else if (from === 'mb' && (!to || to === 'kb')) {
        out = `${+(val * 1024).toFixed(2)} KB`;
        label = `${val} MB`;
      } else if (from === 'kb' && (!to || to === 'mb')) {
        out = `${+(val / 1024).toFixed(4)} MB`;
        label = `${val} KB`;
      } else if (from === 'c' && (!to || to === 'f')) {
        out = `${+(val * 1.8 + 32).toFixed(2)} °F`;
        label = `${val} °C`;
      } else if (from === 'f' && (!to || to === 'c')) {
        out = `${+((val - 32) / 1.8).toFixed(2)} °C`;
        label = `${val} °F`;
      } else if (from === 'km' && (!to || to === 'mi')) {
        out = `${+(val * 0.621371).toFixed(3)} mi`;
        label = `${val} km`;
      } else if (from === 'mi' && (!to || to === 'km')) {
        out = `${+(val * 1.60934).toFixed(3)} km`;
        label = `${val} mi`;
      }
      if (out) {
        results.push({ badge: '换算', title: `= ${out}`, sub: `${label} · 回车复制结果`, copyValue: out });
      }
    }

    // 6. 安全算术计算器
    const mathRes = safeEvalMath(q);
    if (mathRes !== null) {
      results.push({
        badge: '计算',
        title: `= ${mathRes}`,
        sub: `${q} · 回车复制计算结果`,
        copyValue: mathRes
      });
    }

    return results;
  }

  global.VaultInstantTools = { evaluateInstantQuery, safeEvalMath };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { evaluateInstantQuery, safeEvalMath };
  }
})(typeof window !== 'undefined' ? window : globalThis);
