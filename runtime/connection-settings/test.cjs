'use strict';

// 纯 mock 数据测试：不调用真实 tailscale，不联网，不读写其他文件。
const assert = require('node:assert');
const { parseStatus, normalizeUrl } = require('./index.cjs');

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('PASS  ' + name);
  } catch (err) {
    failures.push({ name, message: err.message });
    console.log('FAIL  ' + name + '  ->  ' + err.message);
  }
}

function testThrows(name, fn) {
  test(name, () => {
    let threw = false;
    try {
      fn();
    } catch (err) {
      threw = true;
      assert.ok(err instanceof Error, '抛出的必须是 Error');
      assert.match(err.message, /[\u4e00-\u9fa5]/, '错误信息必须是中文');
    }
    assert.ok(threw, '应当抛出错误但没有抛');
  });
}

function status(overrides) {
  return JSON.stringify({
    Version: '1.78.1',
    BackendState: 'Running',
    Self: {
      ID: 'nAbCd1234',
      DNSName: 'hws-desktop.tail8d2e.ts.net.',
      HostName: 'hws-desktop',
      OS: 'windows',
      Online: true,
      TailscaleIPs: ['100.101.102.103'],
    },
    Peer: {},
    ...overrides,
  });
}

const SERVE_ON = [
  'https://hws-desktop.tail8d2e.ts.net/',
  '|-- / proxy http://127.0.0.1:4097',
  '',
].join('\n');

console.log('--- parseStatus ---');

test('运行中 + serve 已转发 4097', () => {
  assert.deepStrictEqual(parseStatus(status({}), SERVE_ON), {
    online: true,
    dns: 'hws-desktop.tail8d2e.ts.net',
    url: 'https://hws-desktop.tail8d2e.ts.net',
    forwarding: true,
  });
});

test('serve 只转发 40970 时不算转发', () => {
  const text = 'https://hws-desktop.tail8d2e.ts.net/\n|-- / proxy http://127.0.0.1:40970';
  assert.strictEqual(parseStatus(status({}), text).forwarding, false);
});

test('serve 端口 40977 也不算转发', () => {
  const text = '|-- / proxy http://127.0.0.1:40977';
  assert.strictEqual(parseStatus(status({}), text).forwarding, false);
});

test('serve 端口后紧跟斜杠仍算转发', () => {
  const text = '|-- / proxy http://127.0.0.1:4097/';
  assert.strictEqual(parseStatus(status({}), text).forwarding, true);
});

test('serve 为空文本不算转发', () => {
  assert.strictEqual(parseStatus(status({}), '').forwarding, false);
});

test('serve 非字符串也不抛异常', () => {
  assert.strictEqual(parseStatus(status({}), undefined).forwarding, false);
  assert.strictEqual(parseStatus(status({}), null).forwarding, false);
});

test('BackendState 非 Running 时 online=false 但地址仍解析', () => {
  const r = parseStatus(status({ BackendState: 'NeedsLogin' }), SERVE_ON);
  assert.deepStrictEqual(r, {
    online: false,
    dns: 'hws-desktop.tail8d2e.ts.net',
    url: 'https://hws-desktop.tail8d2e.ts.net',
    forwarding: true,
  });
});

test('Self.Online=false 时 online=false', () => {
  const r = parseStatus(status({ Self: { DNSName: 'hws-desktop.tail8d2e.ts.net.', Online: false } }), '');
  assert.strictEqual(r.online, false);
  assert.strictEqual(r.url, 'https://hws-desktop.tail8d2e.ts.net');
});

test('Self.Online 缺失时视为在线', () => {
  const r = parseStatus(status({ Self: { DNSName: 'hws-desktop.tail8d2e.ts.net.' } }), '');
  assert.strictEqual(r.online, true);
});

test('DNSName 无尾点时原样保留', () => {
  const r = parseStatus(status({ Self: { DNSName: 'hws-desktop.tail8d2e.ts.net', Online: true } }), '');
  assert.strictEqual(r.dns, 'hws-desktop.tail8d2e.ts.net');
  assert.strictEqual(r.url, 'https://hws-desktop.tail8d2e.ts.net');
});

test('DNSName 多个尾点也全部去掉', () => {
  const r = parseStatus(status({ Self: { DNSName: 'a.ts.net..', Online: true } }), '');
  assert.strictEqual(r.dns, 'a.ts.net');
});

test('DNSName 缺失时 url 为空字符串', () => {
  const r = parseStatus(status({ Self: { Online: true } }), '');
  assert.deepStrictEqual(r, { online: true, dns: '', url: '', forwarding: false });
});

test('JSON 非法时不抛异常，返回全空', () => {
  const r = parseStatus('this is not json', '');
  assert.deepStrictEqual(r, { online: false, dns: '', url: '', forwarding: false });
});

test('JSON 非法但 serve 有转发时保留 forwarding', () => {
  const r = parseStatus('{broken', SERVE_ON);
  assert.strictEqual(r.forwarding, true);
  assert.strictEqual(r.online, false);
});

test('空字符串 / 非字符串状态不抛异常', () => {
  assert.deepStrictEqual(parseStatus('', ''), { online: false, dns: '', url: '', forwarding: false });
  assert.deepStrictEqual(parseStatus('   ', ''), { online: false, dns: '', url: '', forwarding: false });
  assert.deepStrictEqual(parseStatus(undefined, ''), { online: false, dns: '', url: '', forwarding: false });
  assert.deepStrictEqual(parseStatus(null, ''), { online: false, dns: '', url: '', forwarding: false });
});

test('JSON 是数组 / null / 字符串时不抛异常', () => {
  for (const raw of ['[]', 'null', '"text"', '42']) {
    assert.deepStrictEqual(parseStatus(raw, ''), { online: false, dns: '', url: '', forwarding: false }, raw);
  }
});

test('缺少 Self 时不抛异常', () => {
  const r = parseStatus(JSON.stringify({ BackendState: 'Running' }), '');
  assert.deepStrictEqual(r, { online: false, dns: '', url: '', forwarding: false });
});

console.log('--- normalizeUrl ---');

test('https 根域名返回 origin', () => {
  assert.strictEqual(normalizeUrl('https://hws-desktop.tail8d2e.ts.net'), 'https://hws-desktop.tail8d2e.ts.net');
});

test('末尾斜杠被去掉', () => {
  assert.strictEqual(normalizeUrl('https://hws-desktop.tail8d2e.ts.net/'), 'https://hws-desktop.tail8d2e.ts.net');
});

test('前后空白被裁剪', () => {
  assert.strictEqual(normalizeUrl('  http://127.0.0.1:4097/  '), 'http://127.0.0.1:4097');
});

test('带端口保留端口', () => {
  assert.strictEqual(normalizeUrl('http://127.0.0.1:4097'), 'http://127.0.0.1:4097');
});

test('默认端口被归一化掉', () => {
  assert.strictEqual(normalizeUrl('https://a.ts.net:443/'), 'https://a.ts.net');
});

test('协议与主机名大小写归一', () => {
  assert.strictEqual(normalizeUrl('HTTPS://A.TS.NET/'), 'https://a.ts.net');
});

test('空字符串返回空字符串', () => {
  assert.strictEqual(normalizeUrl(''), '');
  assert.strictEqual(normalizeUrl('    '), '');
});

test('幂等：二次归一化结果不变', () => {
  const once = normalizeUrl('https://A.TS.NET:443/');
  assert.strictEqual(normalizeUrl(once), once);
});

testThrows('非 http(s) 协议报错', () => normalizeUrl('ftp://a.ts.net'));
testThrows('缺少协议报错', () => normalizeUrl('a.ts.net'));
testThrows('账号密码报错', () => normalizeUrl('https://user:pass@a.ts.net'));
testThrows('仅账号也报错', () => normalizeUrl('https://user@a.ts.net'));
testThrows('查询参数报错', () => normalizeUrl('https://a.ts.net/?a=1'));
testThrows('片段报错', () => normalizeUrl('https://a.ts.net/#frag'));
testThrows('子路径报错', () => normalizeUrl('https://a.ts.net/admin'));
testThrows('双斜杠路径报错', () => normalizeUrl('https://a.ts.net//'));
testThrows('空主机名报错', () => normalizeUrl('http://'));
testThrows('非字符串报错', () => normalizeUrl(123));

console.log('');
console.log('总计 ' + (passed + failures.length) + ' 条，通过 ' + passed + ' 条，失败 ' + failures.length + ' 条');
if (failures.length > 0) {
  for (const f of failures) console.log('失败项: ' + f.name + ' -> ' + f.message);
  process.exit(1);
}
console.log('ALL TESTS PASSED');
