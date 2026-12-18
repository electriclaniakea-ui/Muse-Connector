import fs from 'node:fs';
import path from 'node:path';

const ALLOWED_DIRS = ['scripts', 'references', 'assets', 'templates'];
const MAX_ITEMS = 200;
const MAX_DEPTH = 5;
const MAX_BYTES = 8 * 1024 * 1024;

const SENSITIVE_EXACT = new Set([
  '.env', '.npmrc', '.netrc', '.git-credentials', '.htpasswd', '.pgpass',
  'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', 'keystore', 'truststore',
]);
const SENSITIVE_PATTERN = /^(secrets?|credentials?|tokens?|passwords?|api[_-]?keys?)(\.[a-z0-9]+)?$/i;
const SENSITIVE_EXT = new Set(['.pem', '.key', '.p12', '.pfx', '.jks', '.kdbx', '.ppk', '.ovpn']);

function makeError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function isSensitiveName(name) {
  const lower = name.toLowerCase();
  if (SENSITIVE_EXACT.has(lower)) return true;
  if (lower.startsWith('.env')) return true;
  if (SENSITIVE_PATTERN.test(lower)) return true;
  return SENSITIVE_EXT.has(path.extname(lower));
}

function normalizeRelative(input) {
  if (typeof input !== 'string') throw makeError('relative path must be a string', 'EINVAL');
  const raw = input.trim();
  if (!raw) throw makeError('relative path must not be empty', 'EINVAL');
  if (raw.includes('\0')) throw makeError('relative path contains a null byte', 'EINVAL');
  if (raw.includes('\\')) throw makeError('relative path must use forward slashes', 'EINVAL');
  if (path.isAbsolute(raw) || raw.startsWith('/')) throw makeError('absolute path is not allowed', 'EABSOLUTE');
  if (/^[a-zA-Z]:/.test(raw)) throw makeError('absolute path is not allowed', 'EABSOLUTE');
  const parts = raw.split('/');
  for (const part of parts) {
    if (part === '' || part === '.' || part === '..') {
      throw makeError('path traversal or empty segment is not allowed', 'ETRAVERSAL');
    }
  }
  if (!ALLOWED_DIRS.includes(parts[0])) {
    throw makeError('path is outside the allowed skill subdirectories', 'EOUTSIDE');
  }
  return parts.join('/');
}

function walkDirectory(dirAbs, relDir, dirDepth, items) {
  if (items.length >= MAX_ITEMS) return;
  let names;
  try {
    names = fs.readdirSync(dirAbs);
  } catch {
    return;
  }
  names.sort();
  for (const name of names) {
    if (items.length >= MAX_ITEMS) return;
    if (!name || name.startsWith('.')) continue;
    const childDepth = dirDepth + 1;
    if (childDepth > MAX_DEPTH) continue;
    const abs = path.join(dirAbs, name);
    const rel = relDir + '/' + name;
    let stat;
    try {
      stat = fs.lstatSync(abs);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      walkDirectory(abs, rel, childDepth, items);
      continue;
    }
    if (!stat.isFile()) continue;
    if (isSensitiveName(name)) continue;
    items.push(rel);
  }
}

function walkTree(rootReal) {
  const items = [];
  for (const dir of ALLOWED_DIRS) {
    if (items.length >= MAX_ITEMS) break;
    const startAbs = path.join(rootReal, dir);
    let stat;
    try {
      stat = fs.lstatSync(startAbs);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) continue;
    walkDirectory(startAbs, dir, 1, items);
  }
  items.sort();
  return items;
}

function assertInsideRoot(rootReal, abs) {
  const prefix = rootReal.endsWith(path.sep) ? rootReal : rootReal + path.sep;
  if (!abs.startsWith(prefix)) {
    throw makeError('resolved path escapes the skill root', 'EOUTSIDE');
  }
}

export function bundle(root) {
  if (typeof root !== 'string' || root.trim() === '') {
    throw makeError('root must be a non-empty string', 'EINVAL');
  }
  const rootAbs = path.resolve(root);
  let rootReal;
  try {
    rootReal = fs.realpathSync(rootAbs);
  } catch {
    throw makeError('skill root is not accessible', 'ENOENT');
  }
  let rootStat;
  try {
    rootStat = fs.statSync(rootReal);
  } catch {
    throw makeError('skill root is not accessible', 'ENOENT');
  }
  if (!rootStat.isDirectory()) {
    throw makeError('skill root must be a directory', 'ENOTDIR');
  }

  function list() {
    return walkTree(rootReal);
  }

  function resolveListed(relative) {
    const rel = normalizeRelative(relative);
    const items = walkTree(rootReal);
    if (!items.includes(rel)) {
      throw makeError('file is not part of the published skill resource list: ' + rel, 'ENOTLISTED');
    }
    const abs = path.join(rootReal, ...rel.split('/'));
    let stat;
    try {
      stat = fs.lstatSync(abs);
    } catch {
      throw makeError('file disappeared: ' + rel, 'ENOENT');
    }
    if (stat.isSymbolicLink()) throw makeError('symbolic links are not allowed: ' + rel, 'ELINK');
    if (!stat.isFile()) throw makeError('not a regular file: ' + rel, 'ENOTFILE');
    if (stat.nlink > 1) throw makeError('hard links are not allowed: ' + rel, 'ELINK');
    let real;
    try {
      real = fs.realpathSync(abs);
    } catch {
      throw makeError('file is not readable: ' + rel, 'ENOENT');
    }
    assertInsideRoot(rootReal, real);
    return { rel, abs: real, size: stat.size };
  }

  function read(relative) {
    const entry = resolveListed(relative);
    if (entry.size > MAX_BYTES) {
      throw makeError('file exceeds the 8 MiB limit: ' + entry.rel, 'ETOOLARGE');
    }
    const buffer = fs.readFileSync(entry.abs);
    if (buffer.length > MAX_BYTES) {
      throw makeError('file exceeds the 8 MiB limit: ' + entry.rel, 'ETOOLARGE');
    }
    return buffer;
  }

  function copy(relative, project) {
    const entry = resolveListed(relative);
    if (typeof project !== 'string' || project.trim() === '') {
      throw makeError('project must be a non-empty string', 'EINVAL');
    }
    const projectAbs = path.resolve(project);
    let projectStat;
    try {
      projectStat = fs.lstatSync(projectAbs);
    } catch {
      throw makeError('project directory is not accessible', 'ENOENT');
    }
    if (projectStat.isSymbolicLink()) {
      throw makeError('project directory must not be a symbolic link', 'ELINK');
    }
    if (!projectStat.isDirectory()) {
      throw makeError('project must be a directory', 'ENOTDIR');
    }
    let projectReal;
    try {
      projectReal = fs.realpathSync(projectAbs);
    } catch {
      throw makeError('project directory is not accessible', 'ENOENT');
    }

    const outDir = path.join(projectReal, 'Muse-Output');
    let outStat = null;
    try {
      outStat = fs.lstatSync(outDir);
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error;
    }
    if (outStat) {
      if (outStat.isSymbolicLink()) {
        throw makeError('Muse-Output must not be a symbolic link', 'ELINK');
      }
      if (!outStat.isDirectory()) {
        throw makeError('Muse-Output exists but is not a directory', 'ENOTDIR');
      }
    } else {
      fs.mkdirSync(outDir);
    }
    const outReal = fs.realpathSync(outDir);
    assertInsideRoot(projectReal, outReal);
    if (path.relative(projectReal, outReal) !== 'Muse-Output') {
      throw makeError('Muse-Output resolves outside the project directory', 'EOUTSIDE');
    }

    const name = entry.rel.slice(entry.rel.lastIndexOf('/') + 1);
    if (!name || name.startsWith('.')) {
      throw makeError('invalid target file name: ' + entry.rel, 'EINVAL');
    }
    const target = path.join(outReal, name);
    if (fs.existsSync(target)) {
      throw makeError('refusing to overwrite existing file: ' + name, 'EEXIST');
    }
    fs.writeFileSync(target,read(relative),{flag:'wx'});
    return path.relative(projectReal, target).split(path.sep).join('/');
  }

  return { list, read, copy };
}