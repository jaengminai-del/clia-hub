'use strict';
/**
 * slice-pick.js — slice-html 이 그려 둔 묶음 중 무엇을 돌려줄지 (2026-12-07, #177 H4 · H6). server.js 에서 떼어 테스트한다
 *
 *   blanks(m)  빠진 이미지 수 (images_loaded n/m)
 *   fixable(m) 다시 그리면 채워질 수 있는 빈칸이 있나 — lg.com 404 · 410(lgGone)만 빠진 것은 다시 그려도 같다
 *   pick({ hash, man, cacheOnly, key, kept, readFixed, settle, lgUrl, hashOf, now })
 *     → { hash, man, fixedNow, miss }   miss: cacheOnly 에 돌려줄 것 없음 (404)
 *   once(map, hash, draw) — 같은 해시를 동시에 두 번 그리지 않는다 (먼저 시작한 그리기를 기다려 같은 결과)
 */
const blanks = (m) => { const [got, all] = String((m && m.images_loaded) || '').split('/').map(Number); return m && all > got ? all - got : 0; };
const fixable = (m) => { const n = blanks(m); if (!n) return false; const gone = (Array.isArray(m.broken) ? m.broken : []).filter((b) => b && b.lgGone).length; return n > gone; };

async function pick({ hash, man, cacheOnly, key, kept, readFixed, settle, lgUrl, hashOf, now = Date.now() }) {
  if (!fixable(man)) return { hash, man, fixedNow: false, miss: !man && cacheOnly === true };
  // 고칠 빈칸이 있는 묶음 — 깨끗하게 다시 그린 것이 있으면 그것
  const fx = await readFixed(hash);
  const good = fx && await kept(fx);
  if (good && !fixable(good)) return { hash: fx, man: good, fixedNow: false, miss: false };
  // cacheOnly(벌크)에 빈칸 묶음을 돌려주지 않는다 — 예전엔 같은 시간 안이면 그대로 돌려줘 다음 작업 · 다른 채널도 빈칸이었다
  if (cacheOnly === true) return { hash, man: null, fixedNow: false, miss: true, blank: true };
  const prev = good || man, prevHash = good ? fx : hash;
  const lgMiss = (Array.isArray(prev.broken) ? prev.broken : []).filter((b) => b && !b.lgGone && lgUrl(b.src)).map((b) => b.src);
  const r = lgMiss.length ? await settle(lgMiss, 60 * 1000) : null;
  if (r && r.fail.length) return { hash: prevHash, man: prev, fixedNow: false, miss: false };   // 아직 못 받음 — 다시 그려도 같다
  // 받아졌으면 지금(분 단위) 새로 그린다 — 같은 분에 부른 쪽들은 한 번 그린 것을 나눠 쓴다. lg.com 밖 빈칸만이면 시간 단위
  const bucket = new Date(now).toISOString().slice(0, r ? 16 : 13);
  const h = hashOf(`${key}|img-copy|${bucket}`);
  const m = await kept(h);
  return { hash: h, man: m, fixedNow: !m, miss: false };
}

function once(map, hash, draw) {
  if (!map.has(hash)) map.set(hash, Promise.resolve().then(draw).finally(() => map.delete(hash)));
  return map.get(hash);
}

// 슬라이스 묶음 해시 열쇠 (server.js slice-html 에서 옮김, 2026-12-10) — 같은 열쇠면 같은 묶음
//   편집 화면용 동영상 표시(data-video-src)는 그림에 영향이 없어 빼고 · rev 는 같은 HTML 을 새로 그리게 하는 선택 값
//   판(v): Shopee·Lazada v3 (2026-11-28 글자 줄 보호), 그 밖 v1 · review(Check)는 남길 갤러리 사진까지 열쇠에
function sliceKey({ html: rawHtml, medium = 'shopee_lazada', rev = '', review = false, reviewGallery } = {}) {
  const html = String(rawHtml || '').replace(/\s+data-video-src="[^"]*"/gi, '');
  const med = /^[a-z_]+$/.test(medium) ? medium : 'shopee_lazada';
  const rv = /^[\w.-]{1,20}$/.test(String(rev)) ? `|${rev}` : '';
  const ver = med === 'shopee_lazada' ? 'v3' : 'v1';
  const gallery = review === true && Array.isArray(reviewGallery) ? [...new Set(reviewGallery.filter(x => typeof x === 'string'))].sort() : [];
  const reviewKey = review === true ? '|pdp-authoritative-v4|' + JSON.stringify(gallery) : '';
  return { html, med, rv, ver, gallery, reviewKey, key: `${ver}|${med}|${html}${rv}${reviewKey}` };
}

module.exports = { blanks, fixable, pick, once, sliceKey };
