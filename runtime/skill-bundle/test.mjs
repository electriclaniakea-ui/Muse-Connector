import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from './index.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const tempRoot = fs.mkdtempSync(path.join(here,'.tmp-test-'));
const skillRoot = path.join(tempRoot, 'skill');
const projectRoot = path.join(tempRoot, 'project');
const notes = [];
let failed = 0;
let skipped = 0;

function check(name, fn) {
  try {
    fn();
    console.log('PASS  ' + name);
  } catch (error) {
    failed += 1;
    console.log('FAIL  ' + name + ' :: ' + (error && error.message));
  }
}

function skip(name, reason) {
  skipped += 1;
  notes.push('SKIP  ' + name + ' :: ' + reason);
  console.log('SKIP  ' + name);
}

function writeSample(relative, content) {
  const abs = path.join(skillRoot, relative);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}

function expectThrow(fn, label) {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  assert.equal(threw, true, label + ' 应当抛出错误但没有');
}

function tryDirLink(target, linkPath) {
  for (const type of ['dir', 'junction']) {
    try {
      fs.symlinkSync(target, linkPath, type);
      return true;
    } catch {
      /* 尝试下一种链接类型 */
    }
  }
  return false;
}

try {

  fs.mkdirSync(projectRoot, { recursive: true });

  writeSample('scripts/run.mjs', 'console.log(1);');
  writeSample('scripts/notes/about.md', '# about');
  writeSample('scripts/deep/a/b/ok.txt', 'depth-five');
  writeSample('scripts/deep/a/b/c/too-deep.txt', 'depth-six');
  writeSample('references/ref.md', '# ref');
  writeSample('assets/logo.txt', 'LOGO-BYTES');
  writeSample('templates/tpl.html', '<p>t</p>');
  writeSample('README.md', 'root level file');
  writeSample('scripts/.hidden', 'hidden file');
  writeSample('scripts/server.pem', 'PEM');
  writeSample('scripts/credentials.json', '{}');

  const linkReason = '当前文件系统不允许创建符号链接（Windows 未开启开发者模式或无权限）';
  let fileLinkOk = true;
  try {
    fs.symlinkSync(path.join(skillRoot, 'assets', 'logo.txt'), path.join(skillRoot, 'scripts', 'linked.txt'), 'file');
  } catch {
    fileLinkOk = false;
  }
  let hardLinkOk = true;
  try {
    fs.linkSync(path.join(skillRoot, 'scripts', 'run.mjs'), path.join(skillRoot, 'scripts', 'hard-run.mjs'));
  } catch {
    hardLinkOk = false;
  }

  const fakeProject = path.join(tempRoot, 'project-link');
  fs.mkdirSync(fakeProject, { recursive: true });
  const outLinkOk = tryDirLink(projectRoot, path.join(fakeProject, 'Muse-Output'));
  const projectLink = path.join(tempRoot, 'project-symlink');
  const projectLinkOk = tryDirLink(projectRoot, projectLink);

  const skill = bundle(skillRoot);

  check('返回同步对象 list/read/copy', () => {
    assert.equal(typeof skill.list, 'function');
    assert.equal(typeof skill.read, 'function');
    assert.equal(typeof skill.copy, 'function');
    assert.equal(skill.list() instanceof Promise, false);
  });

  check('list 仅覆盖四个子目录且为有序数组', () => {
    const items = skill.list();
    assert.ok(Array.isArray(items));
    for (const item of items) {
      assert.equal(typeof item, 'string');
      assert.ok(!item.includes('\\'), '必须使用正斜杠: ' + item);
      assert.ok(!item.startsWith('/'), '不能是绝对路径: ' + item);
      assert.ok(
        ['scripts/', 'references/', 'assets/', 'templates/'].some((prefix) => item.startsWith(prefix)),
        '越界条目: ' + item,
      );
    }
    assert.deepEqual(items, [...items].sort(), '结果需稳定排序');
    assert.deepEqual(skill.list(), items, '多次调用结果一致');
  });

  check('list 命中允许的文件', () => {
    const items = skill.list();
    for (const expected of [
      'scripts/run.mjs',
      'scripts/notes/about.md',
      'scripts/deep/a/b/ok.txt',
      'references/ref.md',
      'assets/logo.txt',
      'templates/tpl.html',
    ]) {
      assert.ok(items.includes(expected), '缺少: ' + expected);
    }
  });

  check('list 跳过隐藏文件、敏感配置与目录外文件', () => {
    const items = skill.list();
    assert.ok(!items.includes('README.md'));
    assert.ok(!items.includes('scripts/.hidden'));
    assert.ok(!items.includes('scripts/server.pem'));
    assert.ok(!items.includes('scripts/credentials.json'));
  });

  check('list 限制 5 层深度', () => {
    const items = skill.list();
    assert.ok(items.includes('scripts/deep/a/b/ok.txt'));
    assert.ok(!items.includes('scripts/deep/a/b/c/too-deep.txt'));
    for (const item of items) {
      assert.ok(item.split('/').length <= 5, '超出层数: ' + item);
    }
  });

  if (fileLinkOk) {
    check('list 跳过符号链接', () => {
      assert.ok(!skill.list().includes('scripts/linked.txt'));
    });
  } else {
    skip('list 跳过符号链接', linkReason);
  }

  check('read 返回 Buffer 内容', () => {
    const buffer = skill.read('assets/logo.txt');
    assert.ok(Buffer.isBuffer(buffer));
    assert.equal(buffer.toString('utf8'), 'LOGO-BYTES');
  });

  check('read 拒绝路径穿越与绝对路径', () => {
    expectThrow(() => skill.read('../README.md'), '../README.md');
    expectThrow(() => skill.read('scripts/../../etc/passwd'), 'scripts/../../etc/passwd');
    expectThrow(() => skill.read('/etc/passwd'), '/etc/passwd');
    expectThrow(() => skill.read('C:/Windows/win.ini'), 'C:/Windows/win.ini');
    expectThrow(() => skill.read('scripts\\run.mjs'), '反斜杠路径');
    expectThrow(() => skill.read(''), '空路径');
    expectThrow(() => skill.read(null), 'null 路径');
  });

  check('read 拒绝 list 之外的文件', () => {
    expectThrow(() => skill.read('README.md'), 'README.md');
    expectThrow(() => skill.read('scripts/.hidden'), '.hidden');
    expectThrow(() => skill.read('scripts/server.pem'), 'server.pem');
    expectThrow(() => skill.read('scripts/deep/a/b/c/too-deep.txt'), '超深度文件');
  });

  if (fileLinkOk) {
    check('read 拒绝符号链接', () => {
      expectThrow(() => skill.read('scripts/linked.txt'), 'scripts/linked.txt');
    });
  } else {
    skip('read 拒绝符号链接', linkReason);
  }

  if (hardLinkOk) {
    check('read 拒绝硬链接', () => {
      expectThrow(() => skill.read('scripts/hard-run.mjs'), 'scripts/hard-run.mjs');
    });
  } else {
    skip('read 拒绝硬链接', '当前文件系统不允许创建硬链接');
  }

  check('read 限制 8 MiB', () => {
    const limit = 8 * 1024 * 1024;
    writeSample('assets/exact.bin', Buffer.alloc(limit, 1));
    writeSample('assets/over.bin', Buffer.alloc(limit + 1, 1));
    assert.equal(skill.read('assets/exact.bin').length, limit);
    expectThrow(() => skill.read('assets/over.bin'), 'assets/over.bin');
  });

  check('copy 独占复制到 Muse-Output 并返回项目相对路径', () => {
    const returned = skill.copy('assets/logo.txt', projectRoot);
    assert.equal(returned, 'Muse-Output/logo.txt');
    const copied = path.join(projectRoot, 'Muse-Output', 'logo.txt');
    assert.equal(fs.readFileSync(copied, 'utf8'), 'LOGO-BYTES');
  });

  check('copy 拒绝覆盖同名文件', () => {
    expectThrow(() => skill.copy('assets/logo.txt', projectRoot), '重复复制 logo.txt');
    const copied = path.join(projectRoot, 'Muse-Output', 'logo.txt');
    assert.equal(fs.readFileSync(copied, 'utf8'), 'LOGO-BYTES', '原文件不应被改写');
  });

  check('copy 不同来源同名文件同样拒绝覆盖', () => {
    writeSample('templates/logo.txt', 'OTHER');
    expectThrow(() => skill.copy('templates/logo.txt', projectRoot), '同名冲突');
  });

  check('copy 拒绝未列出文件与穿越路径', () => {
    expectThrow(() => skill.copy('README.md', projectRoot), 'README.md');
    expectThrow(() => skill.copy('../project', projectRoot), '../project');
  });

  if (outLinkOk) {
    check('copy 拒绝链接形式的输出目录', () => {
      expectThrow(() => skill.copy('references/ref.md', fakeProject), '链接输出目录');
    });
  } else {
    skip('copy 拒绝链接形式的输出目录', linkReason);
  }

  if (projectLinkOk) {
    check('copy 拒绝链接形式的项目目录', () => {
      expectThrow(() => skill.copy('references/ref.md', projectLink), '链接项目目录');
    });
  } else {
    skip('copy 拒绝链接形式的项目目录', linkReason);
  }

  check('list 上限 200 项', () => {
    for (let i = 0; i < 210; i += 1) {
      writeSample('templates/bulk/f' + String(i).padStart(3, '0') + '.txt', 'x');
    }
    assert.equal(skill.list().length, 200);
  });
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

for (const note of notes) console.log(note);
if (fs.existsSync(tempRoot)) {
  failed += 1;
  console.log('FAIL  临时样例目录未清理: ' + tempRoot);
}
console.log('RESULT 通过 ' + (failed === 0 ? '全部' : (failed + ' 项失败')) + '，跳过 ' + skipped + ' 项（环境限制）');
if (failed > 0) process.exitCode = 1;