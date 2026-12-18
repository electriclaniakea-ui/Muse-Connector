'use strict';

// 纯函数模块：只做解析与校验，不读写文件、不联网、不读环境变量、不抛副作用。
// 输入均为字符串，输出为普通对象或字符串；非法输入只抛 Error（normalizeUrl）或不抛异常（parseStatus）。

// 只匹配精确的 4097 端口，40970 / 40971 等不匹配（靠后续非数字断言）。
const LOOPBACK_SERVE_PATTERN = /https?:\/\/127\.0\.0\.1:4097(?!\d)/;

function emptyResult() {
  return { online: false, dns: '', url: '', forwarding: false };
}

/**
 * 解析 tailscale status --json 与 tailscale serve status 文本。
 * @param {string} statusJson tailscale status --json 的原始输出
 * @param {string} serveText  tailscale serve status 的原始输出
 * @returns {{online:boolean, dns:string, url:string, forwarding:boolean}}
 */
function parseStatus(statusJson, serveText) {
  const result = emptyResult();

  // forwarding 与 status 是否有效无关，先独立判断，避免状态异常时丢失这个事实。
  const serve = typeof serveText === 'string' ? serveText : '';
  result.forwarding = LOOPBACK_SERVE_PATTERN.test(serve);

  if (typeof statusJson !== 'string' || statusJson.trim() === '') return result;

  let status;
  try {
    status = JSON.parse(statusJson);
  } catch {
    return result;
  }

  if (!status || typeof status !== 'object' || Array.isArray(status)) return result;

  const self = status.Self;
  if (!self || typeof self !== 'object' || Array.isArray(self)) return result;

  const dnsRaw = typeof self.DNSName === 'string' ? self.DNSName : '';
  result.dns = dnsRaw.replace(/\.+$/, '');
  result.url = result.dns === '' ? '' : 'https://' + result.dns;

  // BackendState 必须是 Running，且 Self.Online 不为 false（缺省视为在线）。
  result.online = status.BackendState === 'Running' && self.Online !== false;

  return result;
}

/**
 * 校验并归一化一个 http(s) 地址，只接受根路径，返回不带末尾斜杠的 origin。
 * @param {string} text
 * @returns {string} 空字符串输入返回空字符串；非法输入抛中文错误。
 */
function normalizeUrl(text) {
  if (typeof text !== 'string') throw new Error('地址必须是字符串');
  const raw = text.trim();
  if (raw === '') return '';

  if (/\s/.test(raw)) throw new Error('地址中不能包含空格或换行');

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('地址格式不合法，必须是 http:// 或 https:// 开头的完整地址');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('只接受 http 或 https 地址');
  }
  if (parsed.username !== '' || parsed.password !== '' || raw.includes('@')) {
    throw new Error('地址中不能包含账号或密码');
  }
  if (parsed.search !== '' || raw.includes('?')) {
    throw new Error('地址中不能包含查询参数');
  }
  if (parsed.hash !== '' || raw.includes('#')) {
    throw new Error('地址中不能包含片段标识');
  }
  if (parsed.pathname !== '/' && parsed.pathname !== '') {
    throw new Error('地址只能是根路径，不能包含子路径');
  }
  if (parsed.hostname === '') {
    throw new Error('地址缺少主机名');
  }

  return parsed.origin;
}

module.exports = { parseStatus, normalizeUrl };
