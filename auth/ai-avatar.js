/**
 * auth/ai-avatar.js — AI 로 프로필 그림 만들기 (2026-12-02, 재미 기능)
 *
 * 내 계정 → [AI로 만들기]: 스타일 하나 + 몇 단어(선택) → OpenAI 이미지로 2장 → 하나 골라 프로필 사진으로.
 *   - 키: OPENAI_API_KEY (없으면 기능이 꺼지고 버튼도 안 보인다). 모델: OPENAI_IMAGE_MODEL (기본 gpt-image-1)
 *   - 하루 한 사람 AVATAR_AI_DAILY 번 (기본 5 · 한 번에 2장). 0 이면 끔
 *   - OpenAI 로 가는 것은 고른 스타일과 그 사람이 적은 몇 단어뿐 — 이름 · 메일 · 사진은 보내지 않는다
 *   - 정해진 스타일 + 짧은 단어만 (자유 문장 X): 업무 도구에 엉뚱한 그림이 나오지 않게. 실제 사람 · 글자 · 로고는 그리지 말라고 붙인다
 *   - 만든 그림은 저장하지 않는다: 브라우저가 고른 것만 256×256 으로 잘라 기존 사진 올리기(POST /api/v1/auth/avatar)로 보낸다
 */
const STYLES = {
  '3d': 'a cute 3D character render with soft studio lighting and smooth rounded shapes',
  watercolor: 'a gentle watercolor illustration with soft edges and light paper texture',
  pixel: 'retro pixel art with a limited color palette and crisp square pixels',
  line: 'clean minimal line art with bold outlines and two or three flat colors',
  clay: 'a playful claymation-style figure with visible clay texture',
};
const key = () => process.env.OPENAI_API_KEY || '';
const daily = () => { const n = parseInt(process.env.AVATAR_AI_DAILY, 10); return Number.isFinite(n) && n >= 0 ? Math.min(n, 50) : 5; };
const on = () => !!key() && daily() > 0;
const today = () => new Date().toISOString().slice(0, 10);
/** 남은 횟수 (오늘) */
const left = (a) => { const u = a.aiAvatar || {}; return Math.max(0, daily() - (u.day === today() ? u.n || 0 : 0)); };
/** 사람이 적은 말: 글자 · 숫자 · 띄어쓰기 · 쉼표 · 하이픈만, 40자까지 */
const cleanWords = (w) => String(w || '').normalize('NFKC').replace(/[^\p{L}\p{N} ,\-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
function prompt(style, words) {
  const subject = words ? `a friendly character inspired by: ${words}` : 'a cheerful friendly character';
  return `Square profile picture avatar. ${subject}, drawn as ${STYLES[style]}. Centered head and shoulders, simple plain pastel background. `
    + 'Not a real or famous person, no text, no letters, no logos, no brand marks. Wholesome and suitable for a workplace.';
}
/** → { images: [dataUrl, dataUrl], left } | { error, status } */
async function generate(a, { style, words }, { save, log } = {}) {
  if (!on()) return { error: 'ai_off', status: 503 };
  if (!STYLES[style]) return { error: 'bad_style' };
  if (!left(a)) return { error: 'ai_limit', status: 429 };
  const w = cleanWords(words);
  // 먼저 센다 (실패해도 한 번 — 같은 요청을 빠르게 여러 번 눌러 한도를 넘지 못하게)
  const d = today(); a.aiAvatar = { day: d, n: (a.aiAvatar && a.aiAvatar.day === d ? a.aiAvatar.n || 0 : 0) + 1 }; if (save) save();
  let r;
  try {
    r = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST', headers: { Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1', prompt: prompt(style, w), n: 2, size: '1024x1024', quality: 'low', output_format: 'webp' }),
      signal: AbortSignal.timeout(120000),
    });
  } catch (e) { console.warn('[auth] AI 그림 실패', e.message); return { error: 'ai_failed', status: 502 }; }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const blocked = j && j.error && /moderation|safety/i.test(`${j.error.code || ''} ${j.error.type || ''}`);
    console.warn('[auth] AI 그림 실패', r.status, j && j.error && j.error.code);
    return { error: blocked ? 'ai_blocked' : 'ai_failed', status: blocked ? 400 : 502 };
  }
  const images = (j.data || []).map((x) => x && x.b64_json).filter((x) => typeof x === 'string' && /^[A-Za-z0-9+/=]+$/.test(x)).slice(0, 2)
    .map((b) => `data:image/webp;base64,${b}`);
  if (!images.length) return { error: 'ai_failed', status: 502 };
  if (log) log({ style, words: w });
  return { images, left: left(a) };
}
module.exports = { STYLES: Object.keys(STYLES), on, left, daily, generate, cleanWords, prompt };
