// Create-only file output shared by context-pack.js --out/--out-dir and qa-isolate.js
// fingerprint --out/--out-dir. Zero dependencies; Node >= 18 on Windows, Linux and macOS.
//
// Guarantees: the destination never existed before (nothing is replaced, and a symlink
// at the destination is refused); a racing creator loses with EEXIST instead of being
// overwritten; the file is read back and its size and SHA-256 are checked before the
// caller gets a receipt.
//
// Publication is atomic only where the filesystem supports hard links: the content goes to
// a private temp file in the same directory and is then linked to the destination. Elsewhere
// the destination is created exclusively and written in place, so it is visible while still
// incomplete. Readers must therefore take the path from the receipt, never watch for the file.
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function fail(code, error) {
  return { ok: false, code, error };
}

function realOrResolved(p) {
  try { return fs.realpathSync.native(p); } catch { return path.resolve(p); }
}

// Real path of the deepest ancestor that exists, so a not-yet-created destination can
// still be compared with a directory that does exist.
function nearestExisting(p) {
  let current = path.resolve(p);
  while (!fs.existsSync(current) && path.dirname(current) !== current) current = path.dirname(current);
  return realOrResolved(current);
}

function isSameOrInside(parent, child) {
  const rel = path.relative(parent, child);
  // `..name` is a child whose name starts with two dots, not a parent.
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function createFile(dest, content) {
  const data = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
  let existing = null;
  try {
    existing = fs.lstatSync(dest);
  } catch (error) {
    if (error.code !== 'ENOENT') return fail(error.code, `Cannot inspect ${dest}: ${error.code || error.message}`);
  }
  if (existing) {
    return existing.isSymbolicLink()
      ? fail('ESYMLINK', `Refusing ${dest}: it is a symbolic link.`)
      : fail('EEXIST', `Refusing to overwrite ${dest}: it already exists. Choose a new file, or use --out-dir for a unique name.`);
  }
  const dir = path.dirname(dest);
  const temp = path.join(dir, `.${path.basename(dest)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  let published = false;
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(temp, data, { flag: 'wx', mode: 0o600 });
    try {
      fs.linkSync(temp, dest);
    } catch (error) {
      if (error.code === 'EEXIST') return fail('EEXIST', `Refusing to overwrite ${dest}: it already exists.`);
      // No hard links here: create exclusively and write in place. Never replaces anything, but is not atomic (see top).
      const fd = fs.openSync(dest, 'wx', 0o600);
      published = true; // from here on a failure must remove our own partial file
      try { fs.writeFileSync(fd, data); } finally { fs.closeSync(fd); }
    }
    published = true;
    const written = fs.lstatSync(dest);
    if (!written.isFile() || written.size !== data.length || sha256Hex(fs.readFileSync(dest)) !== sha256Hex(data)) {
      try { fs.unlinkSync(dest); } catch { /* our own file, best-effort */ }
      return fail('EVERIFY', `Wrote ${dest} but it does not match the content; removed it.`);
    }
    return { ok: true, file: dest, bytes: data.length, sha256: sha256Hex(data) };
  } catch (error) {
    if (published) { try { fs.unlinkSync(dest); } catch { /* our own file, best-effort */ } }
    return fail(error.code || 'EWRITE', `Cannot write ${dest}: ${error.code || error.message}`);
  } finally {
    try { fs.unlinkSync(temp); } catch { /* already gone or never created */ }
  }
}

// A fresh, collision-free name inside `dir`: <prefix>-<hint>-<random><ext>
function createUniqueFile(dir, prefix, hint, ext, content) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const name = `${prefix}-${hint}-${crypto.randomBytes(4).toString('hex')}${ext}`;
    const result = createFile(path.join(path.resolve(dir), name), content);
    if (result.ok || result.code !== 'EEXIST') return result;
  }
  return fail('EEXIST', `Could not find an unused file name in ${dir}.`);
}

module.exports = { createFile, createUniqueFile, nearestExisting, isSameOrInside, realOrResolved, sha256Hex };
