// ORBIT 运维智能百宝箱核心引擎（纯离线、无 eval、浏览器与 Node 测试通用）
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OrbitToolbox = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  // ==================== 1. 安全递归下降表达式求值器（无 eval） ====================
  function stripCommasAndCurrency(raw) {
    let s = String(raw || '').replace(/[¥￥$]/g, '');
    while (/\d,\d/.test(s)) {
      s = s.replace(/(\d),(\d)/g, '$1$2');
    }
    s = s
      .replace(/(\d+(?:\.\d+)?)\s*亿/g, '($1*100000000)')
      .replace(/(\d+(?:\.\d+)?)\s*万/g, '($1*10000)')
      .replace(/(\d+(?:\.\d+)?)\s*千/g, '($1*1000)')
      .replace(/([\d)])\s*元(?![\u4e00-\u9fa5])/g, '$1');
    return s;
  }

  function evaluateMathExpr(rawExpr, vars = {}) {
    const expr = stripCommasAndCurrency(rawExpr)
      .replace(/×/g, '*')
      .replace(/÷/g, '/')
      .replace(/[−–—]/g, '-')
      .replace(/（/g, '(')
      .replace(/）/g, ')')
      .trim();
    if (!expr) return null;

    // 预替换已定义变量（按变量名长度降序，避免短变量误替换长变量前缀）
    let substituted = expr;
    const varNames = Object.keys(vars).sort((a, b) => b.length - a.length);
    for (const name of varNames) {
      if (!name) continue;
      const val = vars[name];
      if (typeof val !== 'number' || !Number.isFinite(val)) continue;
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(?<![\\w\\u4e00-\\u9fa5])${escaped}(?![\\w\\u4e00-\\u9fa5])`, 'g');
      substituted = substituted.replace(re, `(${val})`);
    }

    // 处理 "A + 15%" 或 "A - 10%"
    substituted = substituted.replace(
      /(\d+(?:\.\d+)?)\s*([+-])\s*(\d+(?:\.\d+)?)%/g,
      (_, base, op, pct) => `(${base}${op}(${base}*${pct}/100))`
    );
    // 处理独立百分数 "15%" -> "(15/100)"
    substituted = substituted.replace(/(\d+(?:\.\d+)?)%/g, '($1/100)');

    // 仅允许数字、小数点、空白与基础运算符
    if (!/^[0-9+\-*/().^\s]+$/.test(substituted)) return null;

    const tokens = [];
    let i = 0;
    while (i < substituted.length) {
      const ch = substituted[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (/[0-9.]/.test(ch)) {
        let numStr = '';
        let dots = 0;
        while (i < substituted.length && /[0-9.]/.test(substituted[i])) {
          if (substituted[i] === '.') dots++;
          if (dots > 1) return null;
          numStr += substituted[i++];
        }
        const n = Number(numStr);
        if (!Number.isFinite(n)) return null;
        tokens.push({ type: 'num', value: n });
      } else if ('+-*/^()'.includes(ch)) {
        tokens.push({ type: 'op', value: ch });
        i++;
      } else {
        return null;
      }
    }
    if (tokens.length === 0) return null;

    let pos = 0;
    const peek = () => tokens[pos];
    const consume = () => tokens[pos++];

    function parseExpr() {
      let left = parseTerm();
      while (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }

    function parseTerm() {
      let left = parsePower();
      while (peek() && peek().type === 'op' && (peek().value === '*' || peek().value === '/')) {
        const op = consume().value;
        const right = parsePower();
        if (op === '/') {
          if (right === 0) throw new Error('DIV_ZERO');
          left = left / right;
        } else {
          left = left * right;
        }
      }
      return left;
    }

    function parsePower() {
      let base = parseUnary();
      if (peek() && peek().type === 'op' && peek().value === '^') {
        consume();
        const exp = parsePower();
        base = Math.pow(base, exp);
      }
      return base;
    }

    function parseUnary() {
      if (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const val = parseUnary();
        return op === '-' ? -val : val;
      }
      if (peek() && peek().type === 'op' && peek().value === '(') {
        consume();
        const val = parseExpr();
        if (!peek() || peek().value !== ')') throw new Error('UNCLOSED_PAREN');
        consume();
        return val;
      }
      if (peek() && peek().type === 'num') {
        return consume().value;
      }
      throw new Error('UNEXPECTED_TOKEN');
    }

    try {
      const result = parseExpr();
      if (pos !== tokens.length || !Number.isFinite(result)) return null;
      return Math.round((result + Number.EPSILON) * 1e10) / 1e10;
    } catch {
      return null;
    }
  }

  function formatNumberDisplay(num) {
    if (typeof num !== 'number' || !Number.isFinite(num)) return '';
    if (Math.abs(num) >= 1e15) return num.toExponential(6);
    const fixed = Number(num.toFixed(6));
    const parts = String(fixed).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return parts.join('.');
  }

  // 存储 / 带宽单位换算表（以 Byte 或 bps 为基准）
  const STORAGE_UNITS = {
    b: 1,
    byte: 1,
    bytes: 1,
    kb: 1024,
    mb: 1024 ** 2,
    gb: 1024 ** 3,
    tb: 1024 ** 4,
    pb: 1024 ** 5
  };

  function tryUnitConversion(line) {
    const cleaned = line.replace(/(\d),(\d)/g, '$1$2').trim();
    // 带宽换算：如 100 Mbps to MB/s 或 10 MB/s to Mbps
    const bw1 = cleaned.match(/^(\d+(?:\.\d+)?)\s*mbps\s*(?:to|转|->)\s*mb\/s$/i);
    if (bw1) {
      const val = Number(bw1[1]) / 8;
      return { value: val, display: `${formatNumberDisplay(val)} MB/s`, raw: String(Number(val.toFixed(4))) };
    }
    const bw2 = cleaned.match(/^(\d+(?:\.\d+)?)\s*mb\/s\s*(?:to|转|->)\s*mbps$/i);
    if (bw2) {
      const val = Number(bw2[1]) * 8;
      return { value: val, display: `${formatNumberDisplay(val)} Mbps`, raw: String(Number(val.toFixed(4))) };
    }
    // 存储容量换算：如 256 GB to MB / 2 TB 转 GB
    const m = cleaned.match(/^(\d+(?:\.\d+)?)\s*(b|bytes?|kb|mb|gb|tb|pb)\s*(?:to|转|->)\s*(b|bytes?|kb|mb|gb|tb|pb)$/i);
    if (m) {
      const fromKey = m[2].toLowerCase();
      const toKey = m[3].toLowerCase();
      if (STORAGE_UNITS[fromKey] && STORAGE_UNITS[toKey]) {
        const val = (Number(m[1]) * STORAGE_UNITS[fromKey]) / STORAGE_UNITS[toKey];
        const unitLabel = toKey.toUpperCase();
        return { value: val, display: `${formatNumberDisplay(val)} ${unitLabel}`, raw: String(Number(val.toFixed(6))) };
      }
    }
    return null;
  }

  // ==================== 2. NoteCalc 笔记式多行智能计算器 ====================
  function evaluateCalcPad(text) {
    const lines = String(text || '').split(/\r?\n/);
    const vars = {};
    const numericHistory = [];
    let lastValue = null;
    const rows = [];

    for (let idx = 0; idx < lines.length; idx++) {
      const rawLine = lines[idx];
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
        rows.push({ line: idx + 1, value: null, display: '', raw: '' });
        continue;
      }

      // 剥离行尾注释（// ... 或 # ...）
      const noComment = trimmed.replace(/\s*(?:\/\/|#).*$/, '').trim();
      if (!noComment) {
        rows.push({ line: idx + 1, value: null, display: '', raw: '' });
        continue;
      }

      // 检测变量赋值：`变量名 = 表达式` 或 `变量名：表达式`
      let varName = '';
      let exprPart = noComment;
      const assignMatch = noComment.match(/^([\u4e00-\u9fa5a-zA-Z_][\u4e00-\u9fa5a-zA-Z0-9_\-\s]{0,24})\s*[=＝:：]\s*(.+)$/);
      if (assignMatch) {
        varName = assignMatch[1].trim();
        exprPart = assignMatch[2].trim();
      }
      // 兼容习惯性在表达式末尾输入或点击 `=`（如 `100 + 100000 =`）
      exprPart = exprPart.replace(/\s*[=＝]+\s*$/, '').trim();
      if (!exprPart) {
        rows.push({ line: idx + 1, value: null, display: '', raw: '' });
        continue;
      }

      // 汇总关键词：sum / 合计 / total / avg / 平均 / max / min / prev
      const lowerExpr = exprPart.toLowerCase();
      let resultObj = null;
      if (['sum', 'total', '合计', '总计', '求和'].includes(lowerExpr)) {
        const s = numericHistory.reduce((a, b) => a + b, 0);
        resultObj = { value: s, display: formatNumberDisplay(s), raw: String(Number(s.toFixed(6))) };
      } else if (['avg', 'average', '平均', '均值'].includes(lowerExpr)) {
        const a = numericHistory.length > 0 ? numericHistory.reduce((x, y) => x + y, 0) / numericHistory.length : 0;
        resultObj = { value: a, display: formatNumberDisplay(a), raw: String(Number(a.toFixed(6))) };
      } else if (['max', '最大', '最大值'].includes(lowerExpr)) {
        const m = numericHistory.length > 0 ? Math.max(...numericHistory) : 0;
        resultObj = { value: m, display: formatNumberDisplay(m), raw: String(Number(m.toFixed(6))) };
      } else if (['min', '最小', '最小值'].includes(lowerExpr)) {
        const m = numericHistory.length > 0 ? Math.min(...numericHistory) : 0;
        resultObj = { value: m, display: formatNumberDisplay(m), raw: String(Number(m.toFixed(6))) };
      } else if (['prev', '上一行'].includes(lowerExpr) && lastValue !== null) {
        resultObj = { value: lastValue, display: formatNumberDisplay(lastValue), raw: String(lastValue) };
      } else {
        // 百分比自然语言：`8600 的 15%` 或 `15% of 8600`
        const pctZh = exprPart.replace(/(\d),(\d)/g, '$1$2').match(/^(\d+(?:\.\d+)?)\s*的\s*(\d+(?:\.\d+)?)%$/);
        const pctEn = exprPart.replace(/(\d),(\d)/g, '$1$2').match(/^(\d+(?:\.\d+)?)%\s*of\s*(\d+(?:\.\d+)?)$/i);
        if (pctZh) {
          const v = (Number(pctZh[1]) * Number(pctZh[2])) / 100;
          resultObj = { value: v, display: formatNumberDisplay(v), raw: String(Number(v.toFixed(6))) };
        } else if (pctEn) {
          const v = (Number(pctEn[2]) * Number(pctEn[1])) / 100;
          resultObj = { value: v, display: formatNumberDisplay(v), raw: String(Number(v.toFixed(6))) };
        } else {
          // 单位换算
          const conv = tryUnitConversion(exprPart);
          if (conv) {
            resultObj = conv;
          } else {
            // 常规表达式求值（支持 prev 关键词）
            const evalVars = lastValue !== null ? { ...vars, prev: lastValue, 上一行: lastValue } : vars;
            const v = evaluateMathExpr(exprPart, evalVars);
            if (v !== null) {
              resultObj = { value: v, display: formatNumberDisplay(v), raw: String(v) };
            }
          }
        }
      }

      if (resultObj && typeof resultObj.value === 'number' && Number.isFinite(resultObj.value)) {
        if (varName) vars[varName] = resultObj.value;
        lastValue = resultObj.value;
        // 若该行本身不是汇总指令，加入历史统计池
        if (!['sum', 'total', '合计', '总计', '求和', 'avg', 'average', '平均', '均值', 'max', '最大', '最大值', 'min', '最小', '最小值'].includes(lowerExpr)) {
          numericHistory.push(resultObj.value);
        }
        rows.push({ line: idx + 1, value: resultObj.value, display: resultObj.display, raw: resultObj.raw });
      } else {
        rows.push({ line: idx + 1, value: null, display: '', raw: '' });
      }
    }

    const total = numericHistory.reduce((a, b) => a + b, 0);
    return {
      rows,
      count: numericHistory.length,
      total,
      totalDisplay: formatNumberDisplay(total),
      totalRaw: String(Number(total.toFixed(6)))
    };
  }

  // ==================== 3. JSON 格式化 / 压缩 / 校验 ====================
  function locateJsonError(text, errMsg) {
    const posMatch = String(errMsg || '').match(/position\s+(\d+)/i);
    if (!posMatch) return errMsg;
    const pos = Number(posMatch[1]);
    if (!Number.isFinite(pos) || pos < 0) return errMsg;
    const before = text.slice(0, pos);
    const lines = before.split(/\r?\n/);
    const line = lines.length;
    const col = lines[lines.length - 1].length + 1;
    return `第 ${line} 行 第 ${col} 列语法错误：${errMsg}`;
  }

  function formatJsonTool(raw, mode = 'pretty', indent = 2) {
    const text = String(raw || '').trim();
    if (!text) return { ok: false, output: '', error: '请输入 JSON 内容', summary: '' };
    try {
      if (mode === 'escape') {
        const out = JSON.stringify(text);
        return { ok: true, output: out, error: '', summary: `已转义（${out.length} 字符）` };
      }
      if (mode === 'unescape') {
        const unescaped = JSON.parse(text);
        const str = typeof unescaped === 'string' ? unescaped : JSON.stringify(unescaped, null, indent);
        return { ok: true, output: str, error: '', summary: `已去转义（${str.length} 字符）` };
      }
      const parsed = JSON.parse(text);
      const output = mode === 'minify' ? JSON.stringify(parsed) : JSON.stringify(parsed, null, indent);
      const kind = Array.isArray(parsed)
        ? `数组 · ${parsed.length} 项`
        : parsed && typeof parsed === 'object'
        ? `对象 · ${Object.keys(parsed).length} 个字段`
        : typeof parsed;
      return { ok: true, output, error: '', summary: `${kind} · ${output.length} 字符` };
    } catch (err) {
      const msg = err && err.message ? err.message : 'JSON 语法错误';
      return { ok: false, output: '', error: locateJsonError(text, msg), summary: '' };
    }
  }

  // ==================== 4. 逐行文本对比（LCS Diff） ====================
  function computeLineDiff(leftText, rightText, options = {}) {
    const ignoreTrim = Boolean(options.ignoreTrim);
    const a = String(leftText || '').split(/\r?\n/);
    const b = String(rightText || '').split(/\r?\n/);
    const norm = (s) => (ignoreTrim ? s.trim() : s);

    // 防止超大文本 O(N*M) 内存爆炸：超过 600 行时先剥离共同前后缀
    let prefix = 0;
    while (prefix < a.length && prefix < b.length && norm(a[prefix]) === norm(b[prefix])) {
      prefix++;
    }
    let suffix = 0;
    while (
      suffix < a.length - prefix &&
      suffix < b.length - prefix &&
      norm(a[a.length - 1 - suffix]) === norm(b[b.length - 1 - suffix])
    ) {
      suffix++;
    }

    const midA = a.slice(prefix, a.length - suffix);
    const midB = b.slice(prefix, b.length - suffix);
    const result = [];

    for (let i = 0; i < prefix; i++) {
      result.push({ type: 'same', leftNo: i + 1, rightNo: i + 1, text: a[i] });
    }

    const m = midA.length;
    const n = midB.length;
    if (m * n <= 250000) {
      // 标准 LCS 动态规划
      const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
      for (let i = m - 1; i >= 0; i--) {
        for (let j = n - 1; j >= 0; j--) {
          if (norm(midA[i]) === norm(midB[j])) dp[i][j] = dp[i + 1][j + 1] + 1;
          else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
      let i = 0;
      let j = 0;
      while (i < m && j < n) {
        if (norm(midA[i]) === norm(midB[j])) {
          result.push({ type: 'same', leftNo: prefix + i + 1, rightNo: prefix + j + 1, text: midA[i] });
          i++;
          j++;
        } else if (dp[i + 1][j] >= dp[i][j + 1]) {
          result.push({ type: 'del', leftNo: prefix + i + 1, rightNo: null, text: midA[i] });
          i++;
        } else {
          result.push({ type: 'add', leftNo: null, rightNo: prefix + j + 1, text: midB[j] });
          j++;
        }
      }
      while (i < m) {
        result.push({ type: 'del', leftNo: prefix + i + 1, rightNo: null, text: midA[i] });
        i++;
      }
      while (j < n) {
        result.push({ type: 'add', leftNo: null, rightNo: prefix + j + 1, text: midB[j] });
        j++;
      }
    } else {
      // 超大文本线性兜底对比
      const maxLen = Math.max(m, n);
      for (let k = 0; k < maxLen; k++) {
        if (k < m && k < n && norm(midA[k]) === norm(midB[k])) {
          result.push({ type: 'same', leftNo: prefix + k + 1, rightNo: prefix + k + 1, text: midA[k] });
        } else {
          if (k < m) result.push({ type: 'del', leftNo: prefix + k + 1, rightNo: null, text: midA[k] });
          if (k < n) result.push({ type: 'add', leftNo: null, rightNo: prefix + k + 1, text: midB[k] });
        }
      }
    }

    for (let i = 0; i < suffix; i++) {
      const li = a.length - suffix + i;
      const ri = b.length - suffix + i;
      result.push({ type: 'same', leftNo: li + 1, rightNo: ri + 1, text: a[li] });
    }

    let added = 0;
    let removed = 0;
    let same = 0;
    for (const r of result) {
      if (r.type === 'add') added++;
      else if (r.type === 'del') removed++;
      else same++;
    }
    return { rows: result, added, removed, same };
  }

  // ==================== 5. 编解码、JWT 离线解析 & Linux chmod ====================
  function base64EncodeUtf8(str) {
    const bytes = new TextEncoder().encode(String(str || ''));
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return typeof btoa === 'function' ? btoa(bin) : Buffer.from(bytes).toString('base64');
  }

  function base64DecodeUtf8(b64) {
    const normalized = String(b64 || '').trim().replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    if (typeof atob === 'function') {
      const bin = atob(padded);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder().decode(bytes);
    }
    return Buffer.from(padded, 'base64').toString('utf8');
  }

  function decodeJwtOffline(token) {
    const raw = String(token || '').trim().replace(/^Bearer\s+/i, '');
    const parts = raw.split('.');
    if (parts.length < 2) return { ok: false, error: '无效的 JWT 格式（需要至少包含 Header.Payload 两段）' };
    try {
      const header = JSON.parse(base64DecodeUtf8(parts[0]));
      const payload = JSON.parse(base64DecodeUtf8(parts[1]));
      const nowSec = Math.floor(Date.now() / 1000);
      const exp = typeof payload.exp === 'number' ? payload.exp : null;
      const iat = typeof payload.iat === 'number' ? payload.iat : null;
      return {
        ok: true,
        header,
        payload,
        exp,
        iat,
        isExpired: exp !== null ? exp < nowSec : null,
        error: ''
      };
    } catch {
      return { ok: false, error: 'JWT 解码失败，请检查 Token 是否完整' };
    }
  }

  function chmodFromBits(owner, group, pub) {
    const toDigit = (p) => (p.r ? 4 : 0) + (p.w ? 2 : 0) + (p.x ? 1 : 0);
    const toSym = (p) => `${p.r ? 'r' : '-'}${p.w ? 'w' : '-'}${p.x ? 'x' : '-'}`;
    const octal = `${toDigit(owner)}${toDigit(group)}${toDigit(pub)}`;
    const symbolic = `${toSym(owner)}${toSym(group)}${toSym(pub)}`;
    return { octal, symbolic, command: `chmod ${octal} <file>` };
  }

  function chmodFromOctal(octalStr) {
    const clean = String(octalStr || '').trim().replace(/^0(?=\d{3}$)/, '');
    if (!/^[0-7]{3}$/.test(clean)) return null;
    const parse = (d) => ({ r: Boolean(d & 4), w: Boolean(d & 2), x: Boolean(d & 1) });
    const owner = parse(Number(clean[0]));
    const group = parse(Number(clean[1]));
    const pub = parse(Number(clean[2]));
    return { owner, group, pub, ...chmodFromBits(owner, group, pub) };
  }

  // ==================== 6. 中国大陆居民身份证 一代(15位)转二代(18位) & 18位校验 (GB 11643-1999) ====================
  const ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const ID_CHECK_CODES = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];

  function isValidYmd(y, m, d) {
    if (m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  function calcIdCheckDigit(id17) {
    let sum = 0;
    for (let i = 0; i < 17; i++) {
      sum += Number(id17[i]) * ID_WEIGHTS[i];
    }
    return ID_CHECK_CODES[sum % 11];
  }

  function convertOrVerifyChinaId(raw) {
    const clean = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
    if (/^\d{15}$/.test(clean)) {
      const seq = clean.slice(12, 15);
      // GB 11643-1999：顺序码 996/997/998/999 为百岁老人专用，补 18；其余补 19
      const century = ['996', '997', '998', '999'].includes(seq) ? '18' : '19';
      const id17 = `${clean.slice(0, 6)}${century}${clean.slice(6)}`;
      const year = Number(id17.slice(6, 10));
      const month = Number(id17.slice(10, 12));
      const day = Number(id17.slice(12, 14));
      if (!isValidYmd(year, month, day)) {
        return { ok: false, error: `出生日期 ${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')} 不合法，请检查 15 位身份证号` };
      }
      const check = calcIdCheckDigit(id17);
      const id18 = id17 + check;
      const gender = Number(id17[16]) % 2 === 1 ? '男' : '女';
      return {
        ok: true,
        mode: 'convert15to18',
        id15: clean,
        id18,
        birth: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        gender,
        checkDigit: check,
        valid: true
      };
    }

    if (/^\d{17}[\dX]$/.test(clean)) {
      const id17 = clean.slice(0, 17);
      const year = Number(id17.slice(6, 10));
      const month = Number(id17.slice(10, 12));
      const day = Number(id17.slice(12, 14));
      if (!isValidYmd(year, month, day)) {
        return { ok: false, error: `出生日期 ${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')} 不合法` };
      }
      const expected = calcIdCheckDigit(id17);
      const actual = clean[17];
      const valid = actual === expected;
      const gender = Number(id17[16]) % 2 === 1 ? '男' : '女';
      return {
        ok: true,
        mode: 'verify18',
        id18: id17 + expected,
        input: clean,
        birth: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        gender,
        checkDigit: expected,
        valid,
        error: valid ? '' : `第 18 位校验码错误（当前为 ${actual}，正确应为 ${expected}）`
      };
    }

    return { ok: false, error: '请输入 15 位一代身份证号（或 18 位二代身份证号校验）' };
  }

  return {
    evaluateMathExpr,
    evaluateCalcPad,
    formatNumberDisplay,
    formatJsonTool,
    computeLineDiff,
    base64EncodeUtf8,
    base64DecodeUtf8,
    decodeJwtOffline,
    chmodFromBits,
    chmodFromOctal,
    convertOrVerifyChinaId
  };
});
