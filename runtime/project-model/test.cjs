'use strict';

/**
 * 自测：node test.cjs
 * 只在当前目录下建临时样例目录，跑完清理。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { normalize, update } = require('./index.cjs');

let passed = 0;
const failures = [];

function ok(label, fn) {
  try {
    fn();
    passed += 1;
  } catch (err) {
    failures.push(`${label} → ${err && err.message}`);
    console.log(`FAIL ${label} → ${err && err.message}`);
    return;
  }
  console.log(`PASS ${label}`);
}

function expectThrow(label, fn, keyword) {
  ok(label, () => {
    let thrown = null;
    try {
      fn();
    } catch (err) {
      thrown = err;
    }
    assert.ok(thrown, '应该抛错但没有抛');
    assert.ok(thrown instanceof Error, '抛出的应该是 Error');
    assert.ok(thrown.message && thrown.message.trim() !== '', '错误信息不应为空');
    assert.ok(/[\u4e00-\u9fa5]/.test(thrown.message), `错误信息应为中文：${thrown.message}`);
    if (keyword) {
      assert.ok(thrown.message.includes(keyword), `错误信息应包含「${keyword}」，实际：${thrown.message}`);
    }
  });
}

// ---------------------------------------------------------------- normalize

ok('normalize：仅有 root 时补齐 name/folders', () => {
  const out = normalize({ root: 'D:\\hws\\programming\\MuseConnector' });
  assert.strictEqual(out.name, 'MuseConnector');
  assert.deepStrictEqual(out.folders, ['D:\\hws\\programming\\MuseConnector']);
  assert.strictEqual(out.root, 'D:\\hws\\programming\\MuseConnector');
});

ok('normalize：保留其他字段', () => {
  const out = normalize({ root: 'D:\\a\\b', lastOpen: 1700000000000, pinned: true, tags: ['x'] });
  assert.strictEqual(out.lastOpen, 1700000000000);
  assert.strictEqual(out.pinned, true);
  assert.deepStrictEqual(out.tags, ['x']);
});

ok('normalize：已有 name/folders 不被覆盖', () => {
  const out = normalize({
    name: '我的项目',
    folders: ['D:\\a\\b', 'E:\\c\\d'],
    root: 'D:\\old',
    extra: 'keep',
  });
  assert.strictEqual(out.name, '我的项目');
  assert.deepStrictEqual(out.folders, ['D:\\a\\b', 'E:\\c\\d']);
  assert.strictEqual(out.root, 'D:\\a\\b');
  assert.strictEqual(out.extra, 'keep');
});

ok('normalize：有 folders 但 name 为空时用首目录名', () => {
  const out = normalize({ name: '   ', folders: ['D:\\work\\alpha', 'D:\\work\\beta'] });
  assert.strictEqual(out.name, 'alpha');
  assert.strictEqual(out.root, 'D:\\work\\alpha');
});

ok('normalize：目录离线（不存在）也不丢数据', () => {
  const offline = 'Z:\\不存在的离线目录\\proj-x';
  const out = normalize({ root: offline });
  assert.strictEqual(out.root, offline);
  assert.deepStrictEqual(out.folders, [offline]);
  assert.strictEqual(out.name, 'proj-x');
});

ok('normalize：完全不读磁盘', () => {
  const origin = { realpathSync: fs.realpathSync, statSync: fs.statSync, existsSync: fs.existsSync, lstatSync: fs.lstatSync, readdirSync: fs.readdirSync };
  const boom = () => {
    throw new Error('normalize 不应访问磁盘');
  };
  fs.realpathSync = boom;
  fs.statSync = boom;
  fs.existsSync = boom;
  fs.lstatSync = boom;
  fs.readdirSync = boom;
  try {
    const out = normalize({ root: 'D:\\完全\\离线\\目录' });
    assert.strictEqual(out.root, 'D:\\完全\\离线\\目录');
    assert.strictEqual(out.name, '目录');
  } finally {
    Object.assign(fs, origin);
  }
});

ok('normalize：输入对象不被修改', () => {
  const input = Object.freeze({ root: 'D:\\a\\b' });
  const out = normalize(input);
  assert.notStrictEqual(out, input);
  assert.strictEqual(input.root, 'D:\\a\\b');
  assert.strictEqual(input.name, undefined);
});

ok('normalize：末尾反斜杠的根目录能取到目录名', () => {
  const out = normalize({ root: 'D:\\hws\\proj-1\\' });
  assert.strictEqual(out.name, 'proj-1');
});

ok('normalize：folders 里的非字符串项被忽略', () => {
  const out = normalize({ folders: [null, 'D:\\p\\q', 42, ''] });
  assert.deepStrictEqual(out.folders, ['D:\\p\\q']);
  assert.strictEqual(out.root, 'D:\\p\\q');
});

expectThrow('normalize：空对象报错', () => {
  normalize({});
}, '项目根目录');

expectThrow('normalize：非对象报错', () => {
  normalize(null);
}, '项目数据无效');

// ---------------------------------------------------------------- update

const tmpRoot = fs.mkdtempSync(path.join(__dirname, '.selftest-'));

try {
  const dirA = path.join(tmpRoot, 'alpha');
  const dirB = path.join(tmpRoot, 'beta');
  fs.mkdirSync(dirA);
  fs.mkdirSync(dirB);
  const realA = fs.realpathSync(dirA);
  const realB = fs.realpathSync(dirB);

  ok('update：正常写入并 realpath 规范化', () => {
    const input = Object.freeze({ name: '旧名', folders: ['D:\\old'], root: 'D:\\old', createdAt: 1 });
    const out = update(input, '  新项目名  ', [dirA, path.join(dirB, '..', 'beta')]);
    assert.strictEqual(out.name, '新项目名');
    assert.deepStrictEqual(out.folders, [realA, realB]);
    assert.strictEqual(out.root, realA);
    assert.strictEqual(out.createdAt, 1);
    assert.notStrictEqual(out, input);
    assert.deepStrictEqual(input.folders, ['D:\\old']);
    assert.strictEqual(input.name, '旧名');
  });

  ok('update：单个目录也合法', () => {
    const out = update({}, '单目录项目', [dirA]);
    assert.deepStrictEqual(out.folders, [realA]);
    assert.strictEqual(out.root, realA);
  });

  ok('update：返回对象可被再次 update', () => {
    const first = update({}, '第一次', [dirA]);
    const second = update(first, '第二次', [dirA, dirB]);
    assert.strictEqual(first.name, '第一次');
    assert.strictEqual(second.name, '第二次');
    assert.deepStrictEqual(second.folders, [realA, realB]);
  });

  expectThrow('update：项目名为空', () => update({}, '   ', [dirA]), '不能为空');
  expectThrow('update：项目名超长', () => update({}, '字'.repeat(61), [dirA]), '60');
  expectThrow('update：项目名含控制字符', () => update({}, '坏\u0007名字', [dirA]), '控制字符');
  expectThrow('update：项目名不是字符串', () => update({}, 123, [dirA]), '字符串');

  ok('update：项目名 60 字边界合法', () => {
    const name = '字'.repeat(60);
    assert.strictEqual(update({}, name, [dirA]).name, name);
  });

  expectThrow('update：目录不是数组', () => update({}, 'x', realA), '数组');
  expectThrow('update：目录为 0 个', () => update({}, 'x', []), '至少');
  expectThrow('update：目录超过 10 个', () => update({}, 'x', new Array(11).fill(dirA)), '10');

  expectThrow('update：目录不存在', () => update({}, 'x', [path.join(tmpRoot, 'not-exist')]), '不存在');
  expectThrow('update：目录重复', () => update({}, 'x', [dirA, dirA]), '重复');
  expectThrow('update：目录大小写不同也算重复', () => update({}, 'x', [dirA, realA.toUpperCase()]), '重复');

  const fileA = path.join(tmpRoot, 'a-file.txt');
  fs.writeFileSync(fileA, 'x');
  expectThrow('update：路径指向文件', () => update({}, 'x', [fileA]), '不是目录');

  expectThrow('update：盘符根目录', () => update({}, 'x', [path.parse(tmpRoot).root]), '盘符根目录');

  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData && localAppData.trim() !== '') {
    const museDir = path.join(localAppData, 'MuseConnector');
    expectThrow('update：拒绝 MuseConnector 目录本身', () => update({}, 'x', [museDir]), '应用数据目录');
    expectThrow('update：拒绝 MuseConnector 子目录', () => update({}, 'x', [path.join(museDir, 'sub', 'deep')]), '应用数据目录');
    expectThrow('update：拒绝用 .. 绕回 MuseConnector', () => update({}, 'x', [path.join(museDir, 'sub', '..')]), '应用数据目录');
  } else {
    console.log('SKIP LOCALAPPDATA 未设置，跳过应用数据目录用例');
  }
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

ok('清理：临时样例目录已删除', () => {
  assert.strictEqual(fs.existsSync(tmpRoot), false);
});

console.log('');
if (failures.length > 0) {
  console.log(`共 ${passed + failures.length} 项，失败 ${failures.length} 项：`);
  for (const item of failures) console.log(` - ${item}`);
  process.exit(1);
}
console.log(`全部 ${passed} 项通过`);
