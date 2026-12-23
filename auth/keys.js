/**
 * auth/keys.js — data keys for auth/seal.js, wrapped by AWS KMS (2026-12-23)
 *
 * The KMS key never leaves AWS. It wraps small data keys; the wrapped ones are kept in the bucket (system/data-keys.json and a copy).
 * At start the server asks KMS to unwrap them, once, and keeps them in memory only. No KMS call after that.
 *   CLIA_KMS_KEY_ARN · CLIA_KMS_ACCESS_KEY_ID · CLIA_KMS_SECRET_ACCESS_KEY — all three, or none (none: nothing is sealed, as before).
 *     Own names on purpose: the bucket has its own credentials.
 *   CLIA_DATA_KEY_ROTATE — any word, e.g. a date. Changing it makes a new data key at the next start; store.js and people-migrate.js
 *     then seal everything again with it. Old keys stay in the list, so nothing becomes unreadable on the way.
 * The server does not listen before the keys are there (server.js): KMS out of reach = keep trying, never write plain text or empty accounts.
 */
const crypto = require('crypto');
const seal = require('./seal');
const store = require('../crawl-store');

const FILES = ['system/data-keys.json', 'system/data-keys.copy.json'];
const CONTEXT = { app: 'clia' };   // KMS checks it on unwrap; the AWS policy allows only this
const VARS = ['CLIA_KMS_KEY_ARN', 'CLIA_KMS_ACCESS_KEY_ID', 'CLIA_KMS_SECRET_ACCESS_KEY'];
const env = (n) => String(process.env[n] || '').trim();
class ConfigError extends Error {}

/** → null (off) or { arn, region, credentials } */
function config() {
  const missing = VARS.filter((n) => !env(n));
  if (missing.length === VARS.length) return null;
  if (missing.length) throw new ConfigError('missing ' + missing.join(', '));
  const arn = env(VARS[0]), m = /^arn:aws[a-z-]*:kms:([a-z0-9-]+):\d{12}:key\/[\w-]+$/.exec(arn);
  if (!m) throw new ConfigError('CLIA_KMS_KEY_ARN is not a KMS key ARN');
  if (!store.enabled()) throw new ConfigError('CLIA_KMS_* needs the bucket');
  return { arn, region: m[1], credentials: { accessKeyId: env(VARS[1]), secretAccessKey: env(VARS[2]) } };
}

async function readList() {
  for (const f of FILES) {
    const b = await store.getBuffer(f, true); if (!b) continue;   // strict: bucket out of reach throws, it is not "no keys yet"
    try { const v = JSON.parse(String(b)); if (v.current && v.keys.some((k) => k.id === v.current)) return v; } catch (_) {}
    console.warn('[keys] 읽을 수 없는 키 목록:', f);
  }
  return null;
}
async function load() {
  const c = config(); if (!c) { seal.setKeys(); return { on: false }; }
  const t = Date.now();
  const { KMSClient, GenerateDataKeyCommand, DecryptCommand } = require('@aws-sdk/client-kms');
  const kms = new KMSClient({ region: c.region, credentials: c.credentials, maxAttempts: 2, requestHandler: { connectionTimeout: 5000, requestTimeout: 8000 } });
  try {
    let list = await readList(), made = false; const ready = new Map();
    if (!list) {
      const acc = await store.getBuffer('auth/accounts.json', true);
      if (acc && seal.isSealed(acc)) throw new ConfigError('accounts are sealed but ' + FILES[0] + ' is gone — restore it, do not make a new key');
      list = { current: '', keys: [] };
    }
    const want = env('CLIA_DATA_KEY_ROTATE'), cur = list.keys.find((k) => k.id === list.current);
    if (!cur || (want && want !== cur.label)) {
      const r = await kms.send(new GenerateDataKeyCommand({ KeyId: c.arn, KeySpec: 'AES_256', EncryptionContext: CONTEXT }));
      const id = crypto.randomBytes(5).toString('hex');
      ready.set(id, Buffer.from(r.Plaintext));
      list = { current: id, keys: [...list.keys, { id, label: want, kms: c.arn, wrapped: Buffer.from(r.CiphertextBlob).toString('base64'), at: Date.now() }] };
      made = true;
    }
    for (const k of list.keys) if (!ready.has(k.id)) {
      const r = await kms.send(new DecryptCommand({ KeyId: k.kms, CiphertextBlob: Buffer.from(k.wrapped, 'base64'), EncryptionContext: CONTEXT }));
      ready.set(k.id, Buffer.from(r.Plaintext));
    }
    if (made) {   // both copies are in the bucket, and read back, before anything is sealed with the new key
      const body = JSON.stringify(list, null, 1);
      for (const f of FILES) {
        await store.putBuffer(f, Buffer.from(body), 'application/json');
        if (String(await store.getBuffer(f, true)) !== body) throw new Error(f + ' did not save');
      }
    }
    seal.setKeys([...ready].map(([id, key]) => ({ id, key })), list.current);
    return { on: true, made, count: list.keys.length, ms: Date.now() - t };
  } finally { kms.destroy(); }
}
/** Keys in memory, or no KMS set. Keeps trying while AWS or the bucket is out of reach; wrong settings throw */
async function ready({ wait = 10000 } = {}) {
  for (let n = 1; ; n++) {
    try {
      const r = await load();
      if (r.on) console.log(`[keys] 암호화 키 준비: ${r.made ? '새 키 만듦 · ' : ''}키 ${r.count}개 · ${r.ms}ms`);
      return r;
    } catch (e) {
      if (e instanceof ConfigError) throw e;
      console.error(`[keys] 암호화 키를 못 받음 (${n}번째, 다시 시도): ${e.name} ${e.message}`);
      await new Promise((res) => setTimeout(res, wait));
    }
  }
}
module.exports = { ready, load, ConfigError };
