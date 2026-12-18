'use strict';

/**
 * 项目模型：纯函数 normalize / update。
 * 仅依赖 Node 内置模块，normalize 完全不碰磁盘，update 只读目录元信息。
 */

const path = require('path');
const fs = require('fs');

const NAME_MAX_LEN = 60;
const FOLDERS_MAX = 10;
const FOLDERS_MIN = 1;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F-\u009F]/;
const TRAILING_SEP_RE = /[\\/]+$/;

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function requireProjectObject(project) {
  if (!project || typeof project !== 'object' || Array.isArray(project)) {
    throw new Error('项目数据无效，应为对象');
  }
  return project;
}

function basenameOf(folder) {
  const base = path.basename(folder);
  return base === path.sep ? '' : base;
}

function pickName(name, folders) {
  if (isNonEmptyString(name)) return name.trim();
  for (const folder of folders) {
    const base = basenameOf(folder);
    if (base) return base;
  }
  return '未命名项目';
}

/**
 * 迁移旧项目对象到新结构：{ name, folders, root, ...其他字段 }
 * 兼容已有 name / folders；不读磁盘，目录离线也不丢数据。
 */
function normalize(project) {
  const source = typeof project === 'string' ? { root: project } : project;
  requireProjectObject(source);

  const folders = [];
  if (Array.isArray(source.folders)) {
    for (const item of source.folders) {
      if (isNonEmptyString(item)) folders.push(item.trim());
    }
  }
  if (folders.length === 0 && isNonEmptyString(source.root)) {
    folders.push(source.root.trim());
  }
  if (folders.length === 0) {
    throw new Error('缺少有效的项目根目录');
  }

  const result = Object.assign({}, source);
  result.name = pickName(source.name, folders);
  result.folders = folders;
  result.root = folders[0];
  return result;
}

function museConnectorDir() {
  const base = process.env.LOCALAPPDATA;
  if (!isNonEmptyString(base)) return null;
  return path.resolve(base.trim(), 'MuseConnector');
}

function isDriveRoot(target) {
  return /^[a-zA-Z]:[\\/]*$/.test(target);
}

function isSameOrInside(child, parent) {
  const a = path.resolve(child).replace(TRAILING_SEP_RE, '').toLowerCase();
  const b = path.resolve(parent).replace(TRAILING_SEP_RE, '').toLowerCase();
  if (!a || !b) return false;
  return a === b || a.startsWith(b + path.sep);
}

function assertAllowedPath(target, index, shown) {
  if (isDriveRoot(target)) {
    throw new Error(`第 ${index} 个目录不能是盘符根目录：${shown}`);
  }
  const forbidden = museConnectorDir();
  if (forbidden && isSameOrInside(target, forbidden)) {
    throw new Error(`第 ${index} 个目录不能是应用数据目录或其子目录：${shown}`);
  }
}

function validateName(name) {
  if (typeof name !== 'string') {
    throw new Error('项目名必须是字符串');
  }
  const trimmed = name.trim();
  if (trimmed === '') {
    throw new Error('项目名不能为空');
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    throw new Error('项目名不能包含控制字符');
  }
  if ([...trimmed].length > NAME_MAX_LEN) {
    throw new Error(`项目名不能超过 ${NAME_MAX_LEN} 个字符`);
  }
  return trimmed;
}

function validateFolders(folders) {
  if (!Array.isArray(folders)) {
    throw new Error('目录必须是数组');
  }
  if (folders.length < FOLDERS_MIN) {
    throw new Error(`至少需要 ${FOLDERS_MIN} 个目录`);
  }
  if (folders.length > FOLDERS_MAX) {
    throw new Error(`最多只能设置 ${FOLDERS_MAX} 个目录`);
  }
}

function resolveFolder(raw, index) {
  const value = raw.trim();
  assertAllowedPath(path.resolve(value), index, value);

  let real;
  try {
    real = fs.realpathSync(value);
  } catch (err) {
    throw new Error(`第 ${index} 个目录不存在或无法访问：${value}`);
  }
  assertAllowedPath(real, index, value);

  let stat;
  try {
    stat = fs.statSync(real);
  } catch (err) {
    throw new Error(`第 ${index} 个目录不存在或无法访问：${value}`);
  }
  if (!stat.isDirectory()) {
    throw new Error(`第 ${index} 个路径不是目录：${value}`);
  }
  return real;
}

/**
 * 校验并生成新的项目对象，不修改入参。
 */
function update(project, name, folders) {
  const source = requireProjectObject(project);
  const nextName = validateName(name);
  validateFolders(folders);

  const resolved = [];
  const seen = new Set();
  for (let i = 0; i < folders.length; i += 1) {
    const raw = folders[i];
    const index = i + 1;
    if (!isNonEmptyString(raw)) {
      throw new Error(`第 ${index} 个目录不能为空`);
    }
    const dir = resolveFolder(raw, index);
    const key = dir.replace(TRAILING_SEP_RE, '').toLowerCase();
    if (seen.has(key)) {
      throw new Error(`第 ${index} 个目录与前面的目录重复：${dir}`);
    }
    seen.add(key);
    resolved.push(dir);
  }

  const result = Object.assign({}, source);
  result.name = nextName;
  result.folders = resolved;
  result.root = resolved[0];
  return result;
}

module.exports = { normalize, update };
