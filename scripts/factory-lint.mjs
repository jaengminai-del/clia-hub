#!/usr/bin/env node
/**
 * The lint step of `npm run factory:verify`: fails on a likely bug that this branch adds (oxlint's `correctness` rules).
 * Only changed files are read, and what the same file already had on the base does not count, so old findings
 * never block a change that did not make them. Style rules are off. The linter is pinned and is not a dependency.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

/**
 * A comment that switches the linter off counts as a finding of its own: one that names no rule, or a rule that this
 * step checks. Rules of Next, React hooks and TypeScript are not checked here, so a comment for those is fine.
 */
export const silences = (line) => {
  const m = /(?:ox|es)lint-disable(?:-next-line|-line)?(?![\w-])(.*)$/.exec(line);
  if (!m) return false;
  const rules = m[1].split(/\*\/|-->|\s--\s/)[0].split(',').map((r) => r.trim()).filter(Boolean);
  return !rules.length || rules.some((r) => !/^(@next\/|react-hooks\/|@typescript-eslint\/)/.test(r) && !OFF.includes(r) && r !== 'no-console');
};
const silenced = (dir, files) => files.flatMap((file) => readFileSync(path.join(dir, file), 'utf8').split('\n').flatMap((l, i) =>
  silences(l) && file !== 'scripts/factory-lint.mjs' ? [{ file, rule: 'lint-disable', line: i + 1, message: 'the linter is switched off here' }] : []));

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
  // `--numstat -z` would hide the status, so `--name-status -z`: "M\0file" and, for a rename, "R90\0old\0new".
  const was = new Map();
  const parts = git('diff', '-z', '--name-status', '-M', '--diff-filter=AMR', from).split('\0').filter(Boolean);
  while (parts.length) {
    const status = parts.shift(), old = parts.shift(), file = status[0] === 'R' ? parts.shift() : old;
    if (/\.[cm]?[jt]sx?$/.test(file)) was.set(file, old);
  }
  const files = [...was.keys()];
  if (!files.length) { console.log('No code file changed.'); return 0; }
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'factory-lint-'));
  try {
    const old = [];
    for (const f of files) {
      let text;
      try { text = git('show', `${from}:${was.get(f)}`); } catch { continue; } // new file
      mkdirSync(path.join(tmp, path.dirname(f)), { recursive: true });
      writeFileSync(path.join(tmp, f), text);
      old.push(f);
    }
    const found = added([...lint('.', files), ...silenced('.', files)], old.length ? [...lint(tmp, old), ...silenced(tmp, old)] : []);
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
