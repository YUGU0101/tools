'use strict';

function webOrigin(value, allowBare = false) {
  try {
    let raw = String(value || '').trim();
    if (allowBare && !raw.includes('://')) raw = 'https://' + raw;
    const u = new URL(raw);
    return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password ? u.origin : '';
  } catch { return ''; }
}

function isTrustedUi({ sender, frame, localUi }) {
  if (!sender || sender.isDestroyed() || !frame || frame.parent) return false;
  const local = (url) => String(url || '').split(/[?#]/)[0] === localUi;
  return local(sender.getURL()) && local(frame.url);
}

function validateFillTarget({ wc, sender, frame, localUi, accountUrl }) {
  const fail = (message) => ({ ok: false, message });
  if (!wc || wc.isDestroyed() || !sender || sender.isDestroyed() || !frame) return fail('目标页面不可用');
  if (!isTrustedUi({ sender, frame, localUi }) || wc.getType() !== 'webview' || wc.hostWebContents?.id !== sender.id) {
    return fail('当前页面不属于发起填充的浏览器窗口，已阻止填充');
  }
  const origin = webOrigin(wc.getURL());
  if (!origin || origin !== webOrigin(accountUrl, true)) return fail('账号保存的网址与当前页面协议、主机或端口不一致，已阻止填充。请核对账号网址。');
  return { ok: true, wc, origin };
}

module.exports = { webOrigin, validateFillTarget, isTrustedUi };
