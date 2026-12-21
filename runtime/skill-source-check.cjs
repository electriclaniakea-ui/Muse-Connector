#!/usr/bin/env node
'use strict';

/**
 * runtime/skill-source-check.cjs
 *
 * 扫描接口：
 *   require('./library.cjs').scan(sources) -> Array<{name,label,root,source,body}>
 *
 * sources: [{id:'aaaa1111', root:'<绝对路径>', enabled:true}]
 *   - 以 root 为核心：一条来源 = 一棵技能树根目录，返回项围绕技能自身目录（root）描述
 *   - enabled:false 的来源整体跳过
 *   - 同一 root 重复出现按路径去重（不看 id）
 *
 * 覆盖场景：
 *   1. 直接 Skill：root 下一级目录里就是 SKILL.md
 *   2. 中文分类多级嵌套：root/中文分类/子分类/技能目录/SKILL.md
 *   3. 同名不同路径：两个来源下同名技能，返回的 name 不能相同
 *   4. 重复来源按路径去重：同一 root 用不同 id 传入两次，技能只出现一次
 *   5. 停用来源：enabled:false 的来源一条都不返回
 *   6. 排除 node_modules：树里的 node_modules 完全不下钻
 *   7. 找到 SKILL.md 后停止下钻：技能目录内部的子目录不再产出条目
 *
 * 约束：fixture 全部建在 os.tmpdir() 下的临时目录，跑完整棵删除；
 *       不读写用户真实技能目录，不启动/停止任何进程，不碰 git。
 *
 * 用法：node runtime/skill-source-check.cjs
 * 现状：接口仍在开发，本文件目前只通过 node --check 做过语法校验，尚未执行。
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const library = require('./library.cjs');

const ENTRY_KEYS = ['name', 'label', 'root', 'source', 'body'];
const MARK = 'MUSE_SKILL_SOURCE_CHECK_MARK';

const tmpRoots = [];
const cases = [];
const failures = [];

/* ---------- 路径工具 ---------- */

function tmpRoot(tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `muse-skill-${tag}-`));
  tmpRoots.push(dir);
  return dir;
}

function real(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

function norm(p) {
  const r = real(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
}

function samePath(a, b) {
  return norm(a) === norm(b);
}

/** child 是否等于 parent 或位于 parent 之下（按路径边界判断，不是字符串前缀） */
function isInside(child, parent) {
  const c = norm(child);
  const p = norm(parent);
  return c === p || c.startsWith(p.endsWith(path.sep) ? p : p + path.sep);
}

/* ---------- fixture 工具 ---------- */

function quote(value) {
  // YAML 的双引号标量与 JSON 字符串兼容，中文安全
  return JSON.stringify(String(value));
}

/**
 * 在 dir 下写一个带合法 frontmatter（name + description）与可识别正文的技能
 * @returns {{root:string,name:string,body:string}}
 */
function skill(dir, options = {}) {
  const name = options.name || path.basename(dir);
  const description = options.description || `${name} 的测试用技能说明`;
  const body = options.body || `${MARK}:${name}`;
  fs.mkdirSync(dir, { recursive: true });
  const text = ['---', `name: ${quote(name)}`, `description: ${quote(description)}`, '---', '', body, ''].join('\n');
  fs.writeFileSync(path.join(dir, 'SKILL.md'), text, 'utf8');
  return { root: dir, name, body };
}

/* ---------- 断言工具 ---------- */

function runScan(sources, where) {
  assert.equal(typeof library.scan, 'function', `${where}：library.cjs 没有导出 scan()`);
  const list = library.scan(sources).filter(s=>tmpRoots.some(root=>isInside(s.root,root)));
  assert.ok(Array.isArray(list), `${where}：scan() 应返回数组，实际 ${typeof list}`);
  return list;
}

function assertEntriesShape(list, where) {
  list.forEach((entry, index) => {
    const at = `${where}[${index}]`;
    assert.ok(entry && typeof entry === 'object' && !Array.isArray(entry), `${at}：每一项应为对象`);
    for (const key of ENTRY_KEYS) {
      assert.ok(key in entry, `${at}：缺少字段 ${key}`);
    }
    assert.equal(typeof entry.name, 'string', `${at}：name 应为字符串`);
    assert.ok(entry.name.trim().length > 0, `${at}：name 不能为空`);
    assert.equal(typeof entry.label, 'string', `${at}：label 应为字符串`);
    assert.ok(entry.label.trim().length > 0, `${at}：label 不能为空`);
    assert.equal(typeof entry.root, 'string', `${at}：root 应为字符串`);
    assert.ok(path.isAbsolute(entry.root), `${at}：root 应为绝对路径，实际 ${entry.root}`);
    assert.equal(typeof entry.source, 'string', `${at}：source 应为字符串`);
    assert.ok(entry.source.length > 0, `${at}：source 不能为空`);
    assert.equal(typeof entry.body, 'string', `${at}：body 应为字符串（正文）`);
  });
}

function assertRootsUnique(list, where) {
  const seen = new Map();
  for (const entry of list) {
    const key = norm(entry.root);
    assert.ok(!seen.has(key), `${where}：root 重复出现（${entry.root}），按路径没有去重`);
    seen.set(key, entry);
  }
}

function assertBelongsToSource(list, sources, where) {
  const enabled = sources.filter((item) => item && item.enabled !== false);
  for (const entry of list) {
    assert.ok(
      enabled.some((item) => isInside(entry.root, item.root)),
      `${where}：root ${entry.root} 不属于任何启用的来源`
    );
  }
}

function onlyMatch(list, where) {
  assert.equal(list.length, 1, `${where}：期望恰好 1 条，实际 ${list.length}`);
  return list[0];
}

function atRoot(list, dir) {
  return list.filter((entry) => samePath(entry.root, dir));
}

function assertNameMentions(entry, base, where) {
  assert.ok(
    entry.name.toLowerCase().includes(base.toLowerCase()),
    `${where}：name 应能看出技能名 ${base}，实际为 ${entry.name}`
  );
}

function assertIgnoreTree(list, dir, where) {
  const leaked = list.filter((entry) => isInside(entry.root, dir));
  assert.equal(leaked.length, 0, `${where}：不该返回 ${dir} 下的条目，却出现了 ${leaked.map((e) => e.root).join('、')}`);
}

/* ---------- 用例 ---------- */

// 1. 直接 Skill
cases.push([
  '直接 Skill：root 下一级目录即技能',
  () => {
    const root = tmpRoot('direct');
    const a = skill(path.join(root, 'direct-skill'));
    const sources = [{ id: 'dir00001', root, enabled: true }];
    const list = runScan(sources, '直接 Skill');
    assertEntriesShape(list, '直接 Skill');
    assertBelongsToSource(list, sources, '直接 Skill');
    assert.equal(list.length, 1, `直接 Skill：期望 1 条，实际 ${list.length}`);
    const hit = onlyMatch(atRoot(list, a.root), '直接 Skill');
    assertNameMentions(hit, 'direct-skill', '直接 Skill');
    assert.ok(hit.body.includes(MARK), '直接 Skill：body 应是 frontmatter 之后的正文');
    assert.ok(!/^\uFEFF?---/.test(hit.body), '直接 Skill：body 里不应残留 frontmatter');
  }
]);

// 2. 中文分类多级嵌套
cases.push([
  '中文分类多级嵌套：root/办公文档/表格/图表/sheet-tool',
  () => {
    const root = tmpRoot('cn');
    const a = skill(path.join(root, '办公文档', '表格', '图表', 'sheet-tool'));
    const sources = [{ id: 'cn000001', root, enabled: true }];
    const list = runScan(sources, '中文嵌套');
    assertEntriesShape(list, '中文嵌套');
    const hit = onlyMatch(list, '中文嵌套');
    assert.ok(samePath(hit.root, a.root), `中文嵌套：root 应是技能目录，实际 ${hit.root}`);
    assertNameMentions(hit, 'sheet-tool', '中文嵌套');
    assert.ok(hit.body.includes(MARK), '中文嵌套：body 应包含技能正文');
    // 中文分类目录本身不是技能，不能产出条目
    assert.equal(
      list.filter((entry) => samePath(entry.root, path.join(root, '办公文档'))).length,
      0,
      '中文嵌套：分类目录不能被当成技能'
    );
  }
]);

// 3. 同名不同路径
cases.push([
  '同名不同路径：两个来源下同名技能的 name 必须不同',
  () => {
    const rootA = tmpRoot('dup-a');
    const rootB = tmpRoot('dup-b');
    const a = skill(path.join(rootA, 'shared-name'), { name: 'shared-name' });
    const b = skill(path.join(rootB, 'shared-name'), { name: 'shared-name' });
    const sources = [
      { id: 'dupa0001', root: rootA, enabled: true },
      { id: 'dupb0001', root: rootB, enabled: true }
    ];
    const list = runScan(sources, '同名不同路径');
    assertEntriesShape(list, '同名不同路径');
    assert.equal(list.length, 2, `同名不同路径：期望 2 条，实际 ${list.length}`);
    const hitA = onlyMatch(atRoot(list, a.root), '同名不同路径/A');
    const hitB = onlyMatch(atRoot(list, b.root), '同名不同路径/B');
    assertNameMentions(hitA, 'shared-name', '同名不同路径/A');
    assertNameMentions(hitB, 'shared-name', '同名不同路径/B');
    assert.notEqual(hitA.name, hitB.name, '同名不同路径：两条的 name 不能相同');
    assert.notEqual(hitA.root, hitB.root, '同名不同路径：两条的 root 应各自独立');
  }
]);

// 4. 重复来源按路径去重
cases.push([
  '重复来源按路径去重：同一 root 换 id 传两次只返回一份',
  () => {
    const root = tmpRoot('dup-src');
    const a = skill(path.join(root, 'dup-one'));
    const b = skill(path.join(root, 'group', 'dup-two'));
    const sources = [
      { id: 'dup00001', root, enabled: true },
      { id: 'dup00002', root, enabled: true }
    ];
    const list = runScan(sources, '重复来源');
    assertEntriesShape(list, '重复来源');
    assert.equal(list.length, 2, `重复来源：期望 2 条（去重后），实际 ${list.length}`);
    assertRootsUnique(list, '重复来源');
    onlyMatch(atRoot(list, a.root), '重复来源/dup-one');
    onlyMatch(atRoot(list, b.root), '重复来源/dup-two');
  }
]);

// 5. 停用来源
cases.push([
  '停用来源：enabled:false 一条都不返回',
  () => {
    const onRoot = tmpRoot('on');
    const offRoot = tmpRoot('off');
    const live = skill(path.join(onRoot, 'live-skill'));
    skill(path.join(offRoot, 'sleep-skill'));
    skill(path.join(offRoot, '类别', 'sleep-nested'));
    const sources = [
      { id: 'on000001', root: onRoot, enabled: true },
      { id: 'off00001', root: offRoot, enabled: false }
    ];
    const list = runScan(sources, '停用来源');
    assertEntriesShape(list, '停用来源');
    assert.equal(list.length, 1, `停用来源：只应返回启用来源的 1 条，实际 ${list.length}`);
    const hit = onlyMatch(list, '停用来源');
    assert.ok(samePath(hit.root, live.root), `停用来源：应返回 live-skill，实际 ${hit.root}`);
    assertIgnoreTree(list, offRoot, '停用来源');
  }
]);

// 6. 排除 node_modules
cases.push([
  '排除 node_modules：树下 node_modules 完全不下钻',
  () => {
    const root = tmpRoot('node-modules');
    skill(path.join(root, 'node_modules', 'hidden-skill'));
    skill(path.join(root, 'node_modules', 'pkg', 'deep-skill'));
    skill(path.join(root, 'visible-skill'));
    const sources = [{ id: 'nm000001', root, enabled: true }];
    const list = runScan(sources, '排除 node_modules');
    assertEntriesShape(list, '排除 node_modules');
    assert.equal(list.length, 1, `排除 node_modules：期望 1 条，实际 ${list.length}`);
    const hit = onlyMatch(list, '排除 node_modules');
    assert.ok(samePath(hit.root, path.join(root, 'visible-skill')), `排除 node_modules：应只有 visible-skill，实际 ${hit.root}`);
    assert.equal(
      list.filter((entry) => /(^|[\\/])node_modules([\\/]|$)/i.test(entry.root)).length,
      0,
      '排除 node_modules：不能让 node_modules 内的技能漏出来'
    );
  }
]);

// 7. 找到 SKILL.md 后停止下钻
cases.push([
  '停止下钻：技能目录内部的子目录不再产出条目',
  () => {
    const root = tmpRoot('stop');
    const outer = skill(path.join(root, 'outer-skill'));
    skill(path.join(root, 'outer-skill', 'sub', 'inner-skill'));
    skill(path.join(root, 'outer-skill', 'reference', 'inner-two'), { name: 'inner-two' });
    const sources = [{ id: 'stop0001', root, enabled: true }];
    const list = runScan(sources, '停止下钻');
    assertEntriesShape(list, '停止下钻');
    assert.equal(list.length, 1, `停止下钻：期望只返回外层 1 条，实际 ${list.length}`);
    const hit = onlyMatch(list, '停止下钻');
    assert.ok(samePath(hit.root, outer.root), `停止下钻：应返回 outer-skill，实际 ${hit.root}`);
    const nested = list.filter((entry) => isInside(entry.root, outer.root) && !samePath(entry.root, outer.root));
    assert.equal(nested.length, 0, `停止下钻：不该再返回外层技能内部的目录，出现了 ${nested.map((e) => e.root).join('、')}`);
  }
]);

// 8. 整体：多来源合并后的结构合法性
cases.push([
  '整体契约：多来源合并后字段齐全、root 全局唯一',
  () => {
    const rootA = tmpRoot('all-a');
    const rootB = tmpRoot('all-b');
    skill(path.join(rootA, 'alpha'));
    skill(path.join(rootA, '研究与笔记', 'beta'));
    skill(path.join(rootB, 'gamma'));
    const sources = [
      { id: 'all00001', root: rootA, enabled: true },
      { id: 'all00002', root: rootB, enabled: true }
    ];
    const list = runScan(sources, '整体契约');
    assertEntriesShape(list, '整体契约');
    assertBelongsToSource(list, sources, '整体契约');
    assertRootsUnique(list, '整体契约');
    assert.equal(list.length, 3, `整体契约：期望 3 条，实际 ${list.length}`);
    for (const base of ['alpha', 'beta', 'gamma']) {
      assert.ok(
        list.some((entry) => entry.name.toLowerCase().includes(base)),
        `整体契约：没有找到 ${base}`
      );
    }
  }
]);

/* ---------- 运行 ---------- */

function main() {
  for (const [title, run] of cases) {
    try {
      run();
      console.log(`  ok   ${title}`);
    } catch (error) {
      failures.push({ title, error });
      console.log(`  FAIL ${title}`);
      console.log(`       ${String(error && error.message).split('\n')[0]}`);
    }
  }
}

console.log(`skill-source-check：scan(sources) 契约测试（fixture 位于临时目录）\n`);
try {
  main();
} finally {
  for (const dir of tmpRoots) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // 清理失败不影响结论
    }
  }
}

if (failures.length > 0) {
  console.error(`\n${failures.length} 项未通过（共 ${cases.length} 项）`);
  for (const { title, error } of failures) {
    console.error(`\n- ${title}\n${error && error.stack ? error.stack : error}`);
  }
  process.exitCode = 1;
} else {
  console.log(`\n全部通过（共 ${cases.length} 项）`);
}
