#!/usr/bin/env node
// Khoá file lõi: chặn mọi thay đổi ngoài ý muốn vào các file "không được sửa".
//
//   node scripts/guard.mjs            # kiểm tra, sai thì exit 1
//   node scripts/guard.mjs --list     # in danh sách + trạng thái
//   node scripts/guard.mjs --update   # chốt lại hash mới (chỉ dùng khi CỐ Ý sửa)
//
// Chạy tự động trước mỗi lần deploy (npm run build trong Cloudflare).

import { createHash } from 'node:crypto';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = join(ROOT, 'protected-files.json');

const args = new Set(process.argv.slice(2));
const MODE = args.has('--update') ? 'update' : args.has('--list') ? 'list' : 'check';

const C = {
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
};

function sha256(file) {
  return createHash('sha256').update(readFileSync(join(ROOT, file))).digest('hex');
}

if (!existsSync(MANIFEST)) {
  console.error(C.red('✗ Thiếu protected-files.json'));
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
const entries = manifest.files ?? [];

// File manifest tự tham chiếu chính nó nên không hash được -> bỏ qua.
const skipped = new Set(['protected-files.json']);

let problems = 0;
let warnings = 0;
const rows = [];

for (const entry of entries) {
  if (skipped.has(entry.path)) {
    rows.push({ ...entry, state: 'skip', now: '-' });
    continue;
  }
  const abs = join(ROOT, entry.path);
  if (!existsSync(abs)) {
    rows.push({ ...entry, state: 'missing', now: '-' });
    if (entry.tier === 'locked') problems++;
    else warnings++;
    continue;
  }
  const now = sha256(entry.path);
  const state = !entry.sha256 ? 'new' : now === entry.sha256 ? 'ok' : 'changed';
  if (state !== 'ok') {
    // locked: chặn deploy. watch: chỉ cảnh báo.
    if (entry.tier === 'locked') problems++;
    else warnings++;
  }
  rows.push({ ...entry, state, now });
}

function printList() {
  const width = Math.max(...rows.map((r) => r.path.length), 10);
  for (const r of rows) {
    const icon =
      r.state === 'ok' ? C.green('✓') :
      r.state === 'skip' ? C.dim('·') :
      r.state === 'missing' ? C.red('✗') :
      r.state === 'new' ? C.yellow('+') : C.red('✗');
    const tier = r.tier === 'locked' ? 'LOCKED' : 'GUARD ';
    console.log(`  ${icon} [${tier}] ${r.path.padEnd(width)}  ${C.dim(r.reason ?? '')}`);
  }
}

if (MODE === 'list') {
  console.log(`\nKhoá file — ${rows.length} mục (${manifest.updatedAt ?? 'chưa chốt'})\n`);
  printList();
  console.log('');
  process.exit(0);
}

if (MODE === 'update') {
  const next = { ...manifest, updatedAt: new Date().toISOString(), files: [] };
  for (const r of rows) {
    next.files.push({ ...r, sha256: r.state === 'skip' ? undefined : r.now, state: undefined, now: undefined });
  }
  for (const f of next.files) {
    delete f.state;
    delete f.now;
    if (f.sha256 === undefined) delete f.sha256;
  }
  writeFileSync(MANIFEST, JSON.stringify(next, null, 2) + '\n');
  console.log(C.green(`✓ Đã chốt lại hash cho ${rows.length} file.`));
  printList();
  console.log(C.yellow('\n⚠ Chỉ chạy --update khi bạn CỐ Ý sửa file lõi. Ghi rõ lý do vào commit message.'));
  process.exit(0);
}

// ---- check ----
if (problems === 0) {
  if (warnings > 0) {
    console.log(C.yellow(`\n⚠ ${warnings} file theo dõi có thay đổi (không chặn deploy):\n`));
    printList();
    console.log(C.dim('\nNhắc: sửa public/index.html thì phải tăng ?v= trong <script src="js/app.js?v=N">.\n'));
  } else {
    console.log(C.green(`✓ ${rows.length} file lõi nguyên vẹn.`));
  }
  process.exit(0);
}

console.log(C.red('\n✗ Có file lõi bị sửa hoặc mất:\n'));
printList();
console.log(`
${C.red('Deploy đã bị chặn.')}

Nếu đây là sửa nhầm (agent khác tự ý đổi), khôi phục lại:
    git checkout -- <file>

Nếu bạn CỐ Ý đổi (đổi route, đổi upstream, đổi hợp đồng API...):
    node scripts/guard.mjs --update
    git add protected-files.json && git commit -m "chore: chốt lại hash sau khi sửa <file> vì <lý do>"

Chi tiết luật: xem AGENTS.md
`);
process.exit(1);
