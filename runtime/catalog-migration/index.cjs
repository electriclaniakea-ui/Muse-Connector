'use strict';

/**
 * catalog-migration
 *
 * 把「每个项目各自持有一份 server 列表」的旧模型，迁移成
 * 「全局共享 catalog + 每个项目只管 grants（id -> 已授权工具名）」的新模型。
 *
 * 旧模型:
 *   { projects: [ { servers: [ { config:{id,...}, tools:[{name,...}], allowed:[name,...] } ], ...其他字段 } ], ...其他字段 }
 *
 * 新模型:
 *   { catalog: [ { config, tools } ], projects: [ { grants: { [id]: [name,...] }, ...其他字段 } ], ...其他字段 }
 *
 * 约束:
 *   - 纯函数: 不修改入参, 输出与入参不共享任何可变引用。
 *   - 保留 projects 与顶层除 catalog / projects / servers 之外的所有字段。
 *   - 删除项目上的 servers。
 *   - (config, tools) 完全相同的 server 只保留一份 catalog 条目。
 *   - id 相同但 config 或 tools 不同时, 后出现的那个换一个新 id
 *     (小写字母开头, 仅 [a-z0-9_], 最长 16 字符), 并同步改写对应项目的 grants。
 *   - allowed 里不存在于该 server tools 中的名字、非字符串、以及
 *     __proto__ / prototype / constructor 一律不授权。
 *   - 入参已含 catalog / grants 时保持幂等: migrate(migrate(x)) 深等于 migrate(x)。
 */

const ID_MAX_LENGTH = 16;
const ID_PATTERN = /^[a-z][a-z0-9_]{0,15}$/;
const FALLBACK_ID_BASE = 'server';
const BLOCKED_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const KEY_SEPARATOR = '\u0000';

/* -------------------------------------------------------------------------- */
/* 基础工具                                                                    */
/* -------------------------------------------------------------------------- */

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 该键能否安全地作为自有属性写入（挡住原型污染的几个键）。 */
function isSafeKey(key) {
  return typeof key === 'string' && key.length > 0 && !BLOCKED_KEYS.has(key);
}

/** 始终写自有属性, 绕开 __proto__ 的 setter 行为。 */
function defineOwn(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
  return target;
}

/** 深拷贝; 跳过危险键, 保持入参不被污染也不被引用。 */
function clone(value, memo) {
  if (value === null || typeof value !== 'object') return value;

  const seen = memo || new Map();
  if (seen.has(value)) return seen.get(value);

  if (Array.isArray(value)) {
    const out = [];
    seen.set(value, out);
    for (const item of value) out.push(clone(item, seen));
    return out;
  }
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof RegExp) return new RegExp(value.source, value.flags);
  if (value instanceof Map) {
    const out = new Map();
    seen.set(value, out);
    for (const [k, v] of value) out.set(clone(k, seen), clone(v, seen));
    return out;
  }
  if (value instanceof Set) {
    const out = new Set();
    seen.set(value, out);
    for (const item of value) out.add(clone(item, seen));
    return out;
  }

  const out = {};
  seen.set(value, out);
  for (const key of Object.keys(value)) {
    if (!isSafeKey(key)) continue;
    defineOwn(out, key, clone(value[key], seen));
  }
  return out;
}

/** 与键顺序无关的稳定序列化, 用于判定「相同配置 / 相同工具」。 */
function canonical(value, stack) {
  if (value === null) return 'null';

  const type = typeof value;
  if (type === 'string') return JSON.stringify(value);
  if (type === 'number') return Number.isFinite(value) ? String(value) : 'null';
  if (type === 'boolean') return value ? 'true' : 'false';
  if (type !== 'object') return 'null'; // undefined / function / symbol / bigint

  const seen = stack || new Set();
  if (seen.has(value)) return '[circular]';
  seen.add(value);

  let out;
  if (Array.isArray(value)) {
    out = '[' + value.map((item) => canonical(item, seen)).join(',') + ']';
  } else if (value instanceof Date) {
    out = 'date:' + value.getTime();
  } else {
    const keys = Object.keys(value)
      .filter((key) => {
        const item = value[key];
        return item !== undefined && typeof item !== 'function' && typeof item !== 'symbol';
      })
      .sort();
    out = '{' + keys.map((key) => JSON.stringify(key) + ':' + canonical(value[key], seen)).join(',') + '}';
  }

  seen.delete(value);
  return out;
}

function entryKey(config, tools) {
  return canonical(config) + KEY_SEPARATOR + canonical(tools);
}

/* -------------------------------------------------------------------------- */
/* id 生成                                                                     */
/* -------------------------------------------------------------------------- */

/** 把任意字符串压成合法的 id 基底: 小写字母开头, 仅 [a-z0-9_], 最长 16。 */
function normalizeIdBase(raw) {
  let base = String(raw === null || raw === undefined ? '' : raw)
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+/, '');

  if (base.length > 0 && !/^[a-z]/.test(base)) base = 's' + base;
  base = base.slice(0, ID_MAX_LENGTH).replace(/_+$/, '');

  return base.length > 0 ? base : FALLBACK_ID_BASE;
}

/** 在已占用集合里挑一个没被用掉的 id（确定性: 依次尝试 _2、_3 …）。 */
function makeUniqueId(rawBase, takenIds) {
  const base = normalizeIdBase(rawBase);
  if (!takenIds.has(base)) return base;

  for (let n = 2; n < 100000; n += 1) {
    const suffix = '_' + n;
    const head = base.slice(0, Math.max(1, ID_MAX_LENGTH - suffix.length));
    const candidate = head + suffix;
    if (ID_PATTERN.test(candidate) && !takenIds.has(candidate)) return candidate;
  }

  for (let n = 1; ; n += 1) {
    const candidate = 'srv' + n;
    if (!takenIds.has(candidate)) return candidate;
  }
}

/* -------------------------------------------------------------------------- */
/* grants                                                                      */
/* -------------------------------------------------------------------------- */

/** 清洗工具名列表: 只留非空字符串, 挡危险键, 去重保序。 */
function cleanToolNames(list) {
  const out = [];
  const seen = new Set();
  if (!Array.isArray(list)) return out;

  for (const item of list) {
    if (typeof item !== 'string' || item.length === 0) continue;
    if (!isSafeKey(item)) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

/** allowed 中真正存在且合法的那部分。 */
function authorizedTools(allowed, tools) {
  if (!Array.isArray(allowed) || allowed.length === 0) return [];

  const declared = new Set();
  if (Array.isArray(tools)) {
    for (const tool of tools) {
      if (!isPlainObject(tool)) continue;
      if (typeof tool.name !== 'string' || tool.name.length === 0) continue;
      declared.add(tool.name);
    }
  }

  const out = [];
  const seen = new Set();
  for (const name of allowed) {
    if (typeof name !== 'string' || name.length === 0) continue;
    if (!isSafeKey(name)) continue;
    if (!declared.has(name)) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* 迁移                                                                        */
/* -------------------------------------------------------------------------- */

function entryId(entry) {
  if (!isPlainObject(entry) || !isPlainObject(entry.config)) return '';
  const id = entry.config.id;
  return typeof id === 'string' && id.length > 0 ? id : '';
}

/** 处理单个旧 server: 复用或新增 catalog 条目, 返回落定后的 id 与授权工具。 */
function migrateServer(sourceServer, state) {
  const { catalog, takenIds, indexByKey } = state;

  const config = isPlainObject(sourceServer.config) ? clone(sourceServer.config) : {};
  const tools = Array.isArray(sourceServer.tools) ? clone(sourceServer.tools) : [];

  // 1) (config, tools) 与已有条目完全一致 -> 直接复用
  const reuseIndex = indexByKey.get(entryKey(config, tools));
  if (reuseIndex !== undefined) {
    const entry = catalog[reuseIndex];
    const id = entryId(entry);
    const entryTools = Array.isArray(entry.tools) ? entry.tools : [];
    return { id, granted: id ? authorizedTools(sourceServer.allowed, entryTools) : [] };
  }

  // 2) 需要新条目: 沿用原 id, 冲突或非法则换新 id
  const requestedId = config.id;
  let id;
  if (typeof requestedId === 'string' && requestedId.length > 0 && isSafeKey(requestedId) && !takenIds.has(requestedId)) {
    id = requestedId;
  } else {
    const baseSource = typeof requestedId === 'string' && requestedId.length > 0
      ? requestedId
      : (typeof config.name === 'string' ? config.name : '');
    id = makeUniqueId(baseSource, takenIds);
  }
  defineOwn(config, 'id', id);

  const entry = { config, tools };
  for (const key of Object.keys(sourceServer)) {
    if (key === 'config' || key === 'tools' || key === 'allowed') continue;
    if (!isSafeKey(key)) continue;
    defineOwn(entry, key, clone(sourceServer[key]));
  }

  const key = entryKey(entry.config, entry.tools);
  const existing = indexByKey.get(key);
  if (existing !== undefined) {
    // 理论上不会走到（新 id 唯一），兜底仍走复用
    const found = catalog[existing];
    const foundId = entryId(found);
    const foundTools = Array.isArray(found.tools) ? found.tools : [];
    return { id: foundId, granted: foundId ? authorizedTools(sourceServer.allowed, foundTools) : [] };
  }

  catalog.push(entry);
  takenIds.add(id);
  indexByKey.set(key, catalog.length - 1);

  return { id, granted: authorizedTools(sourceServer.allowed, tools) };
}

/**
 * @param {object} model 旧模型（也接受已经迁移过的新模型）
 * @returns {{catalog: Array, projects: Array}}
 */
function migrate(model) {
  const source = isPlainObject(model) ? model : {};

  const result = {};

  // 顶层其他字段原样保留
  for (const key of Object.keys(source)) {
    if (key === 'projects' || key === 'catalog') continue;
    if (!isSafeKey(key)) continue;
    defineOwn(result, key, clone(source[key]));
  }

  const catalog = [];
  const takenIds = new Set();
  const indexByKey = new Map();

  // 已有 catalog 作为基底（保证幂等）
  const seedCatalog = Array.isArray(source.catalog) ? source.catalog : [];
  for (const raw of seedCatalog) {
    if (!isPlainObject(raw)) continue;
    const entry = clone(raw);
    catalog.push(entry);

    const id = entryId(entry);
    if (id) takenIds.add(id);

    const key = entryKey(entry.config, entry.tools);
    if (!indexByKey.has(key)) indexByKey.set(key, catalog.length - 1);
  }

  const state = { catalog, takenIds, indexByKey };
  const sourceProjects = Array.isArray(source.projects) ? source.projects : [];
  const projects = [];

  for (const sourceProject of sourceProjects) {
    if (!isPlainObject(sourceProject)) {
      projects.push(clone(sourceProject));
      continue;
    }

    const project = {};
    for (const key of Object.keys(sourceProject)) {
      if (key === 'servers' || key === 'grants') continue;
      if (!isSafeKey(key)) continue;
      defineOwn(project, key, clone(sourceProject[key]));
    }

    const grants = {};
    if (isPlainObject(sourceProject.grants)) {
      for (const id of Object.keys(sourceProject.grants)) {
        if (!isSafeKey(id)) continue;
        const names = cleanToolNames(sourceProject.grants[id]);
        if (names.length > 0) defineOwn(grants, id, names);
      }
    }

    const servers = Array.isArray(sourceProject.servers) ? sourceProject.servers : [];
    for (const sourceServer of servers) {
      if (!isPlainObject(sourceServer)) continue;
      const migrated = migrateServer(sourceServer, state);
      if (!migrated.id || migrated.granted.length === 0) continue;

      const previous = Object.prototype.hasOwnProperty.call(grants, migrated.id)
        ? grants[migrated.id]
        : [];
      const merged = cleanToolNames(previous.concat(migrated.granted));
      if (merged.length > 0) defineOwn(grants, migrated.id, merged);
    }

    defineOwn(project, 'grants', grants);
    projects.push(project);
  }

  defineOwn(result, 'catalog', catalog);
  defineOwn(result, 'projects', projects);

  return result;
}

module.exports = { migrate };
