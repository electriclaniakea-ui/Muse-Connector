#!/usr/bin/env node
'use strict'

// Read-only check of an installed Muse Connector app directory (<install>/bin/resources/app):
//   workspace/Muse-Workspace.exe -> regular file, non-empty, PE image (MZ magic + PE signature)
//   workspace/                   -> exactly that one file, no other files, no logs
//   package.json                 -> version must be 1.1.0
//   runtime/panel.html           -> must mention openWorkspace
//   runtime/desktop.cjs          -> must mention openWorkspace
//
// Usage: node verify-workspace.cjs <path-to-bin/resources/app>
// Writes nothing, starts no process, reads only the files above.

const fs = require('fs')
const path = require('path')

const EXE_NAME = 'Muse-Workspace.exe'
const EXPECTED_VERSION = '1.1.0'

const argv = process.argv.slice(2)
if (argv.length !== 1) {
  console.error('usage: node verify-workspace.cjs <path-to-bin/resources/app>')
  process.exit(2)
}

const appDir = path.resolve(argv[0])
const failures = []

const pass = (msg) => console.log('ok   ' + msg)
const fail = (msg) => { failures.push(msg); console.log('FAIL ' + msg) }
const lstatOrNull = (p) => { try { return fs.lstatSync(p) } catch { return null } }
const statOrNull = (p) => { try { return fs.statSync(p) } catch { return null } }

// Read a byte range from a file without loading the whole thing (exe is 100+ MB).
function readAt(file, offset, size) {
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.alloc(size)
    const n = fs.readSync(fd, buf, 0, size, offset)
    return buf.subarray(0, n)
  } finally {
    fs.closeSync(fd)
  }
}

// 0. app directory itself
const appStat = statOrNull(appDir)
if (!appStat || !appStat.isDirectory()) fail('app directory not found: ' + appDir)
else pass('app directory: ' + appDir)

// 1. workspace/Muse-Workspace.exe: regular, non-empty, PE
const wsDir = path.join(appDir, 'workspace')
const exePath = path.join(wsDir, EXE_NAME)
const exeStat = lstatOrNull(exePath)
if (!exeStat) {
  fail('missing ' + path.join('workspace', EXE_NAME))
} else if (!exeStat.isFile()) {
  fail('workspace/' + EXE_NAME + ' is not a regular file (symlink, directory or special entry)')
} else if (exeStat.size === 0) {
  fail('workspace/' + EXE_NAME + ' is empty')
} else {
  const head = readAt(exePath, 0, 64)
  const hasMZ = head.length >= 2 && head[0] === 0x4d && head[1] === 0x5a
  if (!hasMZ) {
    fail('workspace/' + EXE_NAME + ' has no MZ magic (not a PE image)')
  } else if (head.length < 64) {
    fail('workspace/' + EXE_NAME + ' is too short to hold a PE header (' + head.length + ' bytes)')
  } else {
    const peOffset = head.readUInt32LE(0x3c)
    const sig = peOffset > 0 && peOffset + 4 <= exeStat.size ? readAt(exePath, peOffset, 4) : Buffer.alloc(0)
    const hasPE = sig.length === 4 && sig[0] === 0x50 && sig[1] === 0x45 && sig[2] === 0 && sig[3] === 0
    if (!hasPE) fail('workspace/' + EXE_NAME + ' has MZ magic but no PE signature')
    else pass('workspace/' + EXE_NAME + ': regular file, ' + exeStat.size + ' bytes, PE image')
  }
}

// 2. workspace/ must hold nothing but that exe (no extra files, no logs, no subdirs)
const wsStat = statOrNull(wsDir)
if (!wsStat || !wsStat.isDirectory()) {
  fail('missing workspace/ directory')
} else {
  const entries = fs.readdirSync(wsDir)
  const extra = entries.filter((name) => name.toLowerCase() !== EXE_NAME.toLowerCase())
  if (extra.length > 0) {
    const described = extra.map((name) => {
      const st = lstatOrNull(path.join(wsDir, name))
      return name + (st && st.isDirectory() ? '/' : '')
    })
    fail('workspace/ must contain only ' + EXE_NAME + ', found: ' + described.join(', '))
  } else if (entries.length === 0) {
    fail('workspace/ is empty')
  } else {
    pass('workspace/ contains only ' + EXE_NAME)
  }
}

// 3. package.json version
const pkgPath = path.join(appDir, 'package.json')
const pkgText = (() => { try { return fs.readFileSync(pkgPath, 'utf8') } catch { return null } })()
if (pkgText === null) {
  fail('missing package.json')
} else {
  try {
    const pkg = JSON.parse(pkgText)
    if (pkg.version !== EXPECTED_VERSION) fail('package.json version is ' + JSON.stringify(pkg.version) + ', expected "' + EXPECTED_VERSION + '"')
    else pass('package.json version ' + pkg.version)
  } catch (e) {
    fail('package.json is not valid JSON: ' + e.message)
  }
}

// 4/5. runtime entry points must expose openWorkspace
for (const rel of ['runtime/panel.html', 'runtime/desktop.cjs']) {
  const file = path.join(appDir, ...rel.split('/'))
  const text = (() => { try { return fs.readFileSync(file, 'utf8') } catch { return null } })()
  if (text === null) fail('missing ' + rel)
  else if (!text.includes('openWorkspace')) fail(rel + ' does not reference openWorkspace')
  else pass(rel + ' references openWorkspace')
}

console.log('')
if (failures.length > 0) {
  console.log('verify-workspace: ' + failures.length + ' failure(s)')
  process.exit(1)
}
console.log('verify-workspace: all checks passed')
