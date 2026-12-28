#!/usr/bin/env node
/**
 * The lint step of `npm run factory:verify`: fails on a likely bug that this branch adds (oxlint's `correctness` rules).
 * Only changed files are read, and what the same file already had on the base does not count, so old findings
 * never block a change that did not make them. Style rules are off. The linter is pinned and is not a dependency.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const LINTER = 'oxlint@1.100.0';
/** Style, not bugs. */
const OFF = ['no-unused-vars', 'no-useless-escape', 'no-control-regex', 'no-unused-expressions', 'no-useless-spread', 'no-useless-fallback-in-spread', 'no-new-array', 'prefer-string-starts-ends-with', 'no-await-in-promise-methods', 'no-unnecessary-await'];

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });

/** What `now` has more of than `before`, counted per file and rule (line numbers move, so they are not compared). */
export function added(now, before) {
  const left = new Map();
  for (const f of before) left.set(`${f.file}\n${f.rule}`, (left.get(`${f.file}\n${f.rule}`) ?? 0) + 1);
  return now.filter((f) => {
    const key = `${f.file}\n${f.rule}`, n = left.get(key) ?? 0;
    if (n) left.set(key, n - 1);
    return !n;
  });
}

function lint(dir, files) {
  const run = spawnSync('npx', ['--yes', LINTER, '-D', 'correctness', ...OFF.flatMap((r) => ['-A', r]), '-f', 'json', ...files], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 });
  let out;
  try {
    out = JSON.parse(run.stdout);
  } catch {
    throw new Error(`the linter did not run: ${(run.error?.message || run.stderr || run.stdout || '').slice(0, 800)}`);
  }
  return out.diagnostics.map((d) => ({ file: d.filename.replace(/^\.\//, ''), rule: d.code ?? 'parse', line: d.labels?.[0]?.span?.line ?? 0, message: d.message }));
}

function main() {
  const base = process.argv[2] ?? 'origin/main';
  // A shallow checkout may not hold the common commit. Then the base itself is compared: more files, never fewer.
  let from = base;
  try { from = git('merge-base', base, 'HEAD').trim(); } catch { /* keep base */ }
  const files = git('diff', '-z', '--name-only', '--no-renames', '--diff-filter=AM', from, '--', '*.ts', '*.tsx', '*.js', '*.jsx', '*.mjs', '*.cjs').split('\0').filter(Boolean);
  if (!files.length) { console.log('No code file changed.'); return 0; }
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'factory-lint-'));
  try {
    const old = [];
    for (const f of files) {
      let text;
      try { text = git('show', `${from}:${f}`); } catch { continue; } // new file
      mkdirSync(path.join(tmp, path.dirname(f)), { recursive: true });
      writeFileSync(path.join(tmp, f), text);
      old.push(f);
    }
    const found = added(lint('.', files), old.length ? lint(tmp, old) : []);
    for (const f of found) console.log(`${f.file}:${f.line} ${f.rule} ${f.message}`);
    console.log(`${files.length} files, ${found.length} new findings`);
    return found.length ? 1 : 0;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.exit(main()); } catch (e) { console.error(e.message); process.exit(1); }
}
