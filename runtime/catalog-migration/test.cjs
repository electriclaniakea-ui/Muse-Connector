'use strict';

const assert = require('node:assert/strict');
const { migrate } = require('./index.cjs');

const ID_PATTERN = /^[a-z][a-z0-9_]{0,15}$/;

let passed = 0;
const failed = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('  ok   ' + name);
  } catch (err) {
    failed.push({ name, err });
    console.log('  FAIL ' + name);
    console.log('       ' + String((err && err.message) || err).split('\n').join('\n       '));
  }
}

function snapshot(value) {
  return JSON.stringify(value);
}

/* -------------------------------------------------------------------------- */

console.log('\n1. 基本迁移');
test('顶层与项目其他字段保留，servers 被删除', () => {
  const input = {
    version: 3,
    meta: { owner: 'hws', tags: ['a', 'b'] },
    projects: [
      {
        name: 'alpha',
        path: 'C:/work/alpha',
        servers: [
          {
            config: { id: 'fs', command: 'node', args: ['fs.cjs'], env: { ROOT: '/a' } },
            tools: [{ name: 'read_file', desc: 'r' }, { name: 'write_file' }],
            allowed: ['read_file'],
          },
          {
            config: { id: 'git', command: 'git-mcp' },
            tools: [{ name: 'status' }],
            allowed: ['status'],
          },
        ],
      },
    ],
  };

  const out = migrate(input);

  assert.equal(out.version, 3);
  assert.deepEqual(out.meta, { owner: 'hws', tags: ['a', 'b'] });
  assert.equal(out.catalog.length, 2);
  assert.deepEqual(out.catalog[0].config, {
    id: 'fs',
    command: 'node',
    args: ['fs.cjs'],
    env: { ROOT: '/a' },
  });
  assert.deepEqual(out.catalog[0].tools, [{ name: 'read_file', desc: 'r' }, { name: 'write_file' }]);
  assert.deepEqual(out.projects[0].grants, { fs: ['read_file'], git: ['status'] });
  assert.equal(out.projects[0].name, 'alpha');
  assert.equal(out.projects[0].path, 'C:/work/alpha');
  assert.ok(!('servers' in out.projects[0]), 'servers 应被删除');
  assert.ok(!('allowed' in out.catalog[0]), 'allowed 不属于 catalog 条目');
});

test('顶层不残留 servers 字样', () => {
  const input = {
    projects: [{ servers: [{ config: { id: 'a' }, tools: [{ name: 't' }], allowed: ['t'] }] }],
  };
  assert.equal(snapshot(migrate(input)).includes('servers'), false);
});

/* -------------------------------------------------------------------------- */

console.log('\n2. 去重');
test('跨项目完全相同的 server 只占一条 catalog，两个项目各自持有 grants', () => {
  const server = {
    config: { id: 'fs', command: 'node' },
    tools: [{ name: 'read' }],
    allowed: ['read'],
  };
  const input = {
    projects: [
      { name: 'p1', servers: [JSON.parse(JSON.stringify(server))] },
      { name: 'p2', servers: [JSON.parse(JSON.stringify(server))] },
    ],
  };

  const out = migrate(input);

  assert.equal(out.catalog.length, 1);
  assert.deepEqual(out.projects[0].grants, { fs: ['read'] });
  assert.deepEqual(out.projects[1].grants, { fs: ['read'] });
});

test('同一项目内重复的 server 去重且 grants 合并去重', () => {
  const input = {
    projects: [
      {
        servers: [
          { config: { id: 'fs' }, tools: [{ name: 'read' }, { name: 'write' }], allowed: ['read'] },
          { config: { id: 'fs' }, tools: [{ name: 'read' }, { name: 'write' }], allowed: ['write', 'read', 'read'] },
        ],
      },
    ],
  };

  const out = migrate(input);

  assert.equal(out.catalog.length, 1);
  assert.deepEqual(out.projects[0].grants, { fs: ['read', 'write'] });
});

test('同名但配置不同 -> 后者换新 id，grants 同步', () => {
  const input = {
    projects: [
      {
        servers: [
          { config: { id: 'fs', root: '/a' }, tools: [{ name: 'read' }], allowed: ['read'] },
          { config: { id: 'fs', root: '/b' }, tools: [{ name: 'read' }], allowed: ['read', 'write'] },
        ],
      },
    ],
  };

  const out = migrate(input);
  const ids = out.catalog.map((entry) => entry.config.id);

  assert.equal(out.catalog.length, 2);
  assert.equal(ids[0], 'fs');
  assert.notEqual(ids[1], 'fs');
  assert.match(ids[1], ID_PATTERN);
  assert.equal(new Set(ids).size, 2);
  // 'write' 未在该 server 的 tools 中声明 -> 不授权
  assert.deepEqual(out.projects[0].grants, { fs: ['read'], [ids[1]]: ['read'] });
  assert.equal(out.catalog[1].config.root, '/b');
});

test('同名同配置但工具不同 -> 后者换新 id', () => {
  const input = {
    projects: [
      {
        servers: [
          { config: { id: 'db' }, tools: [{ name: 'query' }], allowed: ['query'] },
          { config: { id: 'db' }, tools: [{ name: 'exec' }], allowed: ['exec'] },
        ],
      },
    ],
  };

  const out = migrate(input);
  const ids = out.catalog.map((entry) => entry.config.id);

  assert.equal(out.catalog.length, 2);
  assert.equal(ids[0], 'db');
  assert.match(ids[1], ID_PATTERN);
  assert.deepEqual(out.projects[0].grants, { db: ['query'], [ids[1]]: ['exec'] });
  assert.deepEqual(out.catalog[1].tools, [{ name: 'exec' }]);
});

test('第三个重名依次派生 db_2 / db_3，全部合法且唯一', () => {
  const input = {
    projects: [
      {
        servers: [
          { config: { id: 'db' }, tools: [{ name: 't' }], allowed: ['t'] },
          { config: { id: 'db', v: 2 }, tools: [{ name: 't' }], allowed: ['t'] },
          { config: { id: 'db', v: 3 }, tools: [{ name: 't' }], allowed: ['t'] },
        ],
      },
    ],
  };

  const out = migrate(input);
  const ids = out.catalog.map((entry) => entry.config.id);

  assert.deepEqual(ids, ['db', 'db_2', 'db_3']);
  assert.equal(new Set(ids).size, 3);
  for (const id of ids) assert.match(id, ID_PATTERN);
});

/* -------------------------------------------------------------------------- */

console.log('\n3. id 生成规则');
test('数字开头的 id 冲突后派生的新 id 以字母开头', () => {
  const input = {
    projects: [
      {
        servers: [
          { config: { id: '9lives' }, tools: [{ name: 't' }], allowed: ['t'] },
          { config: { id: '9lives', extra: 1 }, tools: [{ name: 't' }], allowed: ['t'] },
          { config: { id: '9lives', extra: 2 }, tools: [{ name: 't' }], allowed: ['t'] },
        ],
      },
    ],
  };

  const out = migrate(input);
  const ids = out.catalog.map((entry) => entry.config.id);

  assert.equal(ids[0], '9lives'); // 首个不与任何 id 冲突，原样保留
  assert.equal(ids[1], 's9lives');
  assert.equal(ids[2], 's9lives_2');
  for (const id of ids.slice(1)) assert.match(id, ID_PATTERN);
});

test('新 id 最长 16 字符', () => {
  const longId = 'a'.repeat(40);
  const input = {
    projects: [
      {
        servers: [
          { config: { id: longId }, tools: [{ name: 't' }], allowed: ['t'] },
          { config: { id: longId, extra: 1 }, tools: [{ name: 't' }], allowed: ['t'] },
          { config: { id: longId, extra: 2 }, tools: [{ name: 't' }], allowed: ['t'] },
        ],
      },
    ],
  };

  const out = migrate(input);
  const ids = out.catalog.map((entry) => entry.config.id);

  assert.equal(ids[0], longId);
  for (const id of ids.slice(1)) {
    assert.ok(id.length <= 16, 'id 超长: ' + id);
    assert.match(id, ID_PATTERN);
  }
  assert.equal(new Set(ids).size, 3);
});

test('非法字符被压成下划线', () => {
  const input = {
    projects: [
      {
        servers: [
          { config: { id: 'my server' }, tools: [{ name: 't' }], allowed: ['t'] },
          { config: { id: 'my server', v: 2 }, tools: [{ name: 't' }], allowed: ['t'] },
        ],
      },
    ],
  };

  const ids = migrate(input).catalog.map((entry) => entry.config.id);
  assert.equal(ids[0], 'my server');
  assert.equal(ids[1], 'my_server');
});

/* -------------------------------------------------------------------------- */

console.log('\n4. 非法工具名不授权');
test('未声明 / 非字符串 / 危险键 / 重复项全部过滤', () => {
  const input = {
    projects: [
      {
        servers: [
          {
            config: { id: 'fs' },
            tools: [{ name: 'read' }, { name: 'write' }],
            allowed: ['read', 'bogus', 42, null, '', '__proto__', 'constructor', 'read'],
          },
        ],
      },
    ],
  };

  const out = migrate(input);
  assert.deepEqual(out.projects[0].grants, { fs: ['read'] });
});

test('allowed 非数组 / 缺失时不产生 grants', () => {
  const input = {
    projects: [
      { servers: [{ config: { id: 'a' }, tools: [{ name: 'read' }] }] },
      { servers: [{ config: { id: 'b' }, tools: [{ name: 'read' }], allowed: 'read' }] },
      { servers: [{ config: { id: 'c' }, tools: [], allowed: ['read'] }] },
    ],
  };

  const out = migrate(input);
  assert.deepEqual(out.projects.map((p) => p.grants), [{}, {}, {}]);
  assert.equal(out.catalog.length, 3);
});

/* -------------------------------------------------------------------------- */

console.log('\n5. 原型污染防护');
test('__proto__ 作为 id / 键不会污染 Object.prototype', () => {
  const payload = JSON.parse(
    '{"__proto__":{"polluted":true},' +
      '"projects":[{"__proto__":{"polluted":true},"name":"p",' +
      '"servers":[{"config":{"id":"__proto__"},"tools":[{"name":"polluted"}],"allowed":["polluted"]}]}]}'
  );

  const out = migrate(payload);

  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(Object.keys(out).includes('__proto__'), false);

  const id = out.catalog[0].config.id;
  assert.notEqual(id, '__proto__');
  assert.match(id, ID_PATTERN);
  assert.deepEqual(Object.keys(out.projects[0].grants), [id]);
  assert.deepEqual(out.projects[0].grants[id], ['polluted']);
  assert.equal(Object.getPrototypeOf(out.projects[0].grants), Object.prototype);
});

test('已有 grants 里的 __proto__ / prototype 键被丢弃', () => {
  const payload = JSON.parse(
    '{"projects":[{"name":"p","grants":{"__proto__":["x"],"prototype":["y"],"ok":["z"],"__proto__2":["w"]}}]}'
  );

  const out = migrate(payload);

  assert.deepEqual(out.projects[0].grants, { ok: ['z'], __proto__2: ['w'] });
  assert.equal({}.x, undefined);
  assert.equal(Object.prototype.y, undefined);
});

test('tools 里的 __proto__ 名字不会被授权', () => {
  const payload = JSON.parse(
    '{"projects":[{"servers":[{"config":{"id":"s"},"tools":[{"name":"__proto__"},{"name":"ok"}],"allowed":["__proto__","ok"]}]}]}'
  );
  const out = migrate(payload);
  assert.deepEqual(out.projects[0].grants, { s: ['ok'] });
});

/* -------------------------------------------------------------------------- */

console.log('\n6. 纯函数');
test('不修改入参', () => {
  const input = {
    version: 1,
    projects: [
      {
        name: 'p',
        servers: [
          { config: { id: 'fs', env: { A: '1' } }, tools: [{ name: 'read' }], allowed: ['read'] },
        ],
      },
    ],
  };
  const before = snapshot(input);

  migrate(input);

  assert.equal(snapshot(input), before);
  assert.ok(Array.isArray(input.projects[0].servers));
});

test('输出与入参不共享可变引用', () => {
  const input = {
    meta: { tags: ['x'] },
    projects: [
      { servers: [{ config: { id: 'fs', env: { A: '1' } }, tools: [{ name: 'read' }], allowed: ['read'] }] },
    ],
  };

  const first = migrate(input);
  first.catalog[0].config.env.A = 'mutated';
  first.catalog[0].tools.push({ name: 'evil' });
  first.projects[0].grants.fs.push('evil');
  first.meta.tags.push('evil');

  const second = migrate(input);
  assert.equal(second.catalog[0].config.env.A, '1');
  assert.equal(second.catalog[0].tools.length, 1);
  assert.deepEqual(second.projects[0].grants, { fs: ['read'] });
  assert.deepEqual(second.meta.tags, ['x']);
  assert.deepEqual(input.meta.tags, ['x']);
});

/* -------------------------------------------------------------------------- */

console.log('\n7. 幂等');
const idempotentCases = [
  ['简单模型', { version: 1, projects: [{ name: 'p', servers: [{ config: { id: 'fs' }, tools: [{ name: 'read' }], allowed: ['read'] }] }] }],
  [
    '含 id 冲突',
    {
      projects: [
        {
          servers: [
            { config: { id: 'fs', root: '/a' }, tools: [{ name: 'read' }], allowed: ['read'] },
            { config: { id: 'fs', root: '/b' }, tools: [{ name: 'read' }], allowed: ['read'] },
          ],
        },
      ],
    },
  ],
  [
    '跨项目共享',
    {
      a: 1,
      projects: [
        { name: 'p1', servers: [{ config: { id: 'sh' }, tools: [{ name: 't' }], allowed: ['t'] }] },
        { name: 'p2', servers: [{ config: { id: 'sh' }, tools: [{ name: 't' }], allowed: ['t'] }] },
      ],
    },
  ],
];

for (const [name, input] of idempotentCases) {
  test('migrate(migrate(x)) 深等于 migrate(x) —— ' + name, () => {
    const once = migrate(input);
    const twice = migrate(once);
    assert.deepEqual(twice, once);
  });
}

test('已含 catalog / grants 时二次迁移不改动', () => {
  const already = {
    version: 2,
    catalog: [{ config: { id: 'fs' }, tools: [{ name: 'read' }] }],
    projects: [{ name: 'p', grants: { fs: ['read'] } }],
  };
  assert.deepEqual(migrate(already), already);
});

test('已有 catalog 与新 server 混合时增量合并', () => {
  const input = {
    catalog: [{ config: { id: 'fs' }, tools: [{ name: 'read' }] }],
    projects: [
      {
        name: 'p',
        grants: { fs: ['read'] },
        servers: [
          { config: { id: 'fs' }, tools: [{ name: 'read' }], allowed: ['read'] },
          { config: { id: 'git' }, tools: [{ name: 'status' }], allowed: ['status'] },
        ],
      },
    ],
  };

  const out = migrate(input);
  assert.equal(out.catalog.length, 2);
  assert.deepEqual(out.projects[0].grants, { fs: ['read'], git: ['status'] });
});

/* -------------------------------------------------------------------------- */

console.log('\n8. 边界输入');
test('缺少 / 错误形态的输入不抛异常', () => {
  assert.deepEqual(migrate(), { catalog: [], projects: [] });
  assert.deepEqual(migrate(null), { catalog: [], projects: [] });
  assert.deepEqual(migrate('x'), { catalog: [], projects: [] });
  assert.deepEqual(migrate({}), { catalog: [], projects: [] });
  assert.deepEqual(migrate({ projects: 'nope' }), { catalog: [], projects: [] });
  assert.deepEqual(migrate({ projects: [] }), { catalog: [], projects: [] });
  assert.deepEqual(migrate({ projects: [{}] }), { catalog: [], projects: [{ grants: {} }] });
});

test('残缺 server 条目被跳过', () => {
  const out = migrate({
    projects: [{ name: 'p', servers: [null, 'nope', 42, { config: { id: 'ok' }, tools: [{ name: 't' }], allowed: ['t'] }] }],
  });
  assert.equal(out.catalog.length, 1);
  assert.deepEqual(out.projects[0].grants, { ok: ['t'] });
});

test('server 的额外字段随条目进入 catalog', () => {
  const out = migrate({
    projects: [{ servers: [{ config: { id: 'fs' }, tools: [{ name: 't' }], allowed: ['t'], disabled: true }] }],
  });
  assert.equal(out.catalog[0].disabled, true);
  assert.ok(!('allowed' in out.catalog[0]));
});

/* -------------------------------------------------------------------------- */

console.log('\n' + '-'.repeat(60));
console.log('通过 ' + passed + ' / ' + (passed + failed.length));

if (failed.length > 0) {
  console.log('失败 ' + failed.length + ' 项');
  failList();
  process.exitCode = 1;
} else {
  console.log('全部通过');
}

function failList() {
  for (const { name } of failed) console.log('  - ' + name);
}
