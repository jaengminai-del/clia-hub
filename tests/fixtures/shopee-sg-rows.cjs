// Shopee SG 설명 칸 모양 3가지 (2026-12-15): 실제 SG 파일(mass_update_basic_info, 1,158행)을 분석한 모양대로 만든 고정값.
//   글: 프로모션 · 사은품 · Product Description · Key Features · Warranty · 배송 · A/S · 15일 반품 약관 · 면책 문구, ● · ® · 보이지 않는 문자(U+200B · U+FEFF · NBSP)
//   A: 글 + 빈 줄 + 이미지 주소(cf.shopee.sg, 한 줄에 하나) — 705행 중 대부분
//   B: 글 + 이미지 주소 + 주소 뒤 글 (705행 중 3행)
//   C: 글만 (이미지 주소 없음)
//   LONG: 글만 5,000자 가까이 + 주소 12줄 (글 최대 5,000 · 주소 포함 최대 5,707 이 라이브)
const ZW = '​', BOM = '﻿', NB = ' ';
const img = (k) => `https://cf.shopee.sg/file/sg-11134207-7r98o-lq${String(k).padStart(2, '0')}ab3c4d5e6f`;
const body = (model) => [
  `${BOM}🎁 12.12 PROMOTION: FREE LG Air Purifier (worth $299) with every ${model} purchase!${ZW}`,
  '● Promotion period: 1 Dec – 31 Dec 2026, while stocks last',
  '● Free gift will be delivered separately within 14 working days',
  '',
  'Product Description',
  `LG OLED evo${NB}AI TV ${model} — Brilliance redefined with the α9 AI Processor Gen7®.`,
  'Self-lit pixels deliver perfect black and infinite contrast.',
  '',
  'Key Features',
  '● 4K OLED evo with Brightness Booster',
  '● α9 AI Processor Gen7®',
  '● Dolby Vision® & Dolby Atmos®',
  '● webOS 24 with ThinQ AI',
  '',
  'Warranty',
  '● 3 years LG Singapore warranty (panel & parts)',
  '',
  'Delivery & Installation',
  '● Free delivery within Singapore (excluding Sentosa & Jurong Island)',
  '● Delivery within 3–7 working days after order confirmation',
  '',
  'After-Sales Service',
  '● LG Customer Service: 6513 2888 (Mon–Sat, 9am–6pm)',
  '',
  '15-Day Return Policy',
  '● Returns are accepted within 15 days of delivery for unused items in original packaging.',
  '',
  `Disclaimer: Images are for illustration purposes only. Specifications are subject to change without prior notice.${ZW}`,
].join('\n');

const A = body('OLED65C4PSA') + '\n\n' + [1, 2, 3, 4, 5, 6, 7, 8].map(img).join('\n');
const B = body('OLED55B4PSA') + '\n\n' + [1, 2, 3].map(img).join('\n') + '\n*Terms & conditions apply. Gift colour may vary.';
const C = body('75QNED86TSA');
const filler = (n) => Array.from({ length: n }, (_, i) => `● Feature line ${i + 1}: AI Picture Pro and AI Sound Pro adjust to what you watch.`).join('\n');
const LONG0 = body('OLED77G4PSA') + '\n' + filler(60);
const LONG = LONG0.slice(0, 5000 - 1) + '.' + '\n\n' + Array.from({ length: 12 }, (_, k) => img(k + 1)).join('\n');

module.exports = { A, B, C, LONG, img };
