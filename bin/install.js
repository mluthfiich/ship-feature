#!/usr/bin/env node
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const HELP = `Pemakaian: npx <sumber> [opsi]

Memasang skill ship-feature. Tanpa opsi: ke proyek di direktori saat ini, untuk Claude Code dan Antigravity.

Opsi:
  --global         pasang ke folder pengguna (~/.claude/skills dan ~/.agents/skills)
  --claude         hanya Claude Code
  --antigravity    hanya Antigravity
  --force          timpa instalasi yang sudah ada
  -h, --help       tampilkan bantuan`;

const FLAGS = new Set(['--global', '--claude', '--antigravity', '--force', '-h', '--help']);
const args = process.argv.slice(2);
const unknown = args.filter((a) => !FLAGS.has(a));
if (unknown.length) {
  console.error(`Opsi tidak dikenal: ${unknown.join(' ')}\n\n${HELP}`);
  process.exit(1);
}
if (args.includes('-h') || args.includes('--help')) {
  console.log(HELP);
  process.exit(0);
}

const source = path.join(__dirname, '..', 'skills', 'ship-feature');
const base = args.includes('--global') ? os.homedir() : process.cwd();
const onlyClaude = args.includes('--claude');
const onlyAntigravity = args.includes('--antigravity');
const force = args.includes('--force');

const targets = [];
if (!onlyAntigravity) targets.push(['Claude Code', path.join(base, '.claude', 'skills', 'ship-feature')]);
if (!onlyClaude) targets.push(['Antigravity', path.join(base, '.agents', 'skills', 'ship-feature')]);

let installed = 0;
for (const [label, dest] of targets) {
  if (fs.existsSync(dest) && !force) {
    console.log(`Dilewati (sudah ada): ${dest}. Gunakan --force untuk menimpa.`);
    continue;
  }
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(source, dest, { recursive: true });
  console.log(`Terpasang untuk ${label}: ${dest}`);
  installed += 1;
}

if (installed === 0) process.exit(1);
console.log('\nLangkah berikutnya: mulai sesi baru di Claude Code, atau jalankan "Developer: Reload Window" di VS Code, lalu ketik /ship-feature.');
