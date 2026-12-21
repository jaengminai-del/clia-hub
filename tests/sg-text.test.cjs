// Shopee SG description sections (2026-12-21, sg-text.js): CLIA rewrites the fixed sections, people's sections stay verbatim.
//   Synthetic rows in the shape of the SG export (no production data).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const sg = require('../sg-text');

const NB = '\u00a0', ZW = '\u200b';
const RET15 = (n) => [
  'LG Singapore Terms & Conditions for 15-day return policy: ',
  `${n ? '1. ' : ''}Only purchases that follow our valid return reasons are entitled to a 15-day return period from the date of delivery. Once the period is exceeded, we will not accept any return. `,
  `${n ? '2. ' : ''}Valid return reasons are as follows: `,
  `${n ? 'a. ' : ''}Received wrong item(s) from what was ordered.`,
  `${n ? 'iii. ' : ''}Damaged/faulty item(s): This return reason requires approval from an LG technician.`,
].join('\n');
const row = (o = {}) => [
  'Pre-order Details:',
  `● Ships from 5 Jan 2027${ZW}`,
  '',
  'Promotion Details: ',
  '● Free Delivery + Free Table Top Setup',
  '',
  'Product Description:',
  `● LG OLED evo${NB}AI TV — perfect black`,
  '',
  `Delivery${NB}Details: `,
  '● All orders are to be fulfilled within 30 days from the date of purchase.',
  '● Old wording that CLIA replaces.',
  `LG${NB}Singapore After Care Service Information:`,
  '● Address: 991D Alexandra Rd (old address)',
  '● Contact: 6512 0555',
  '',
  o.ret === 'none' ? '' : o.ret === 'bare' ? RET15(false) : o.ret === 30 ? RET15(true).replace(/15-day/g, '30-day') : RET15(true),
  '',
  'Note: Gift colour may vary.',
  '*Video and Images on thumbnails are for explanation purposes only and may different from actual ones.',
  '',
  'https://cf.shopee.sg/file/sg-11134207-aaaa',
  'https://cf.shopee.sg/file/sg-11134207-bbbb',
].join('\n');

test('people\'s sections stay character for character, fixed sections come from the templates in the standard order', () => {
  const r = sg.build(row(), { name: 'LG OLED55C5 55" TV', model: 'OLED55C5PSA' });
  const t = r.text;
  // people's text (pre-order · promotion · copy · note) unchanged, invisible marks included, in its own order
  assert.ok(t.startsWith(`Pre-order Details:\n● Ships from 5 Jan 2027${ZW}\n\nPromotion Details: \n● Free Delivery + Free Table Top Setup\n\nProduct Description:\n● LG OLED evo${NB}AI TV — perfect black`));
  assert.ok(t.includes('Note: Gift colour may vary.'));
  assert.ok(t.indexOf('Note: Gift') < t.indexOf('Delivery Details:'), 'people\'s sections go before the fixed ones');
  // fixed sections: template text, old wording gone
  assert.ok(!t.includes('Old wording') && !t.includes('991D Alexandra'));
  assert.ok(!/may different/.test(t));
  const order = ['Delivery Details:', 'LG Singapore After Care Service Information:', 'LG Singapore Terms & Conditions for 15-day return policy:', sg.DISCLAIMER].map((s) => t.indexOf(s));
  assert.ok(order.every((x) => x >= 0) && order.every((x, k) => !k || x > order[k - 1]), JSON.stringify(order));
  assert.ok(t.endsWith(sg.DISCLAIMER));
  // image URL lines are not part of the words (bulk-shopee.compose puts them back)
  assert.ok(!/cf\.shopee\.sg/.test(t));
  // marks cover exactly the CLIA parts
  assert.deepEqual(r.marks.map(([a, b]) => t.slice(a, b)), [sg.deliveryText('details'), sg.AFTER_CARE, sg.returnText(15), sg.DISCLAIMER]);
  assert.deepEqual(sg.marksIn(t), r.marks);
  assert.deepEqual(r.info, { delivery: 'details', returnDays: 15, missing: [] });
});

test('idempotent: building the built text again changes nothing', () => {
  for (const o of [{}, { ret: 30 }, { ret: 'bare' }, { ret: 'none' }]) {
    const a = sg.build(row(o), { name: 'LG Front Load Washer 9kg FV1409' });
    assert.equal(sg.build(a.text, { name: 'LG Front Load Washer 9kg FV1409' }).text, a.text, JSON.stringify(o));
  }
});

test('return period comes from the original: 30 · 15 · headless and unnumbered list · none', () => {
  assert.equal(sg.build(row({ ret: 30 })).info.returnDays, 30);
  assert.ok(sg.build(row({ ret: 30 })).text.includes(sg.returnText(30)));
  const bare = sg.build(row({ ret: 'bare' }));
  assert.equal(bare.info.returnDays, 15);
  assert.ok(!bare.text.includes('Received wrong item(s) from what was ordered.\n\n'), 'unnumbered T&C lines are not left behind as people\'s text');
  assert.equal(bare.text.split('Received wrong item(s)').length, 2, 'the T&C appears once');
  const none = sg.build(row({ ret: 'none' }));
  assert.equal(none.info.returnDays, 0);
  assert.deepEqual(none.info.missing, ['return']);
  assert.ok(!/day return policy/.test(none.text), 'no period in the original → no return text is guessed');
  // return text with no heading, straight after After Care (5 rows in the export)
  const h = sg.build('Promo\n\nLG Singapore After Care Service Information:\n● Contact: 6512 0555\n\n1. Only purchases that follow our valid return reasons are entitled to a 30-day return period from the date of delivery.\n2. Valid return reasons are as follows:');
  assert.equal(h.info.returnDays, 30);
  assert.ok(h.text.startsWith('Promo\n\nLG Singapore After Care'));
});

test('delivery rules: aircon · washer · TV 83" and above · Delivery Details kept · accessories', () => {
  const ac = sg.build(row(), { name: 'LG ARTCOOL Multi Split Inverter Air Conditioner System 3' });
  assert.equal(ac.info.delivery, 'aircon');
  assert.ok(ac.text.includes('Free basic installation includes 1 installation trip'));
  const w = sg.build(row(), { name: 'LG Front Load Washer 9kg FB1209S6M' });
  assert.equal(w.info.delivery, 'washer');
  assert.ok(w.text.includes('Tap adaptor not included') && w.text.includes('Washing machine hose provided is around 1m'));
  assert.equal(sg.build(row(), { name: 'LG Front Control Dishwasher DFC532FP' }).info.delivery, 'details', 'a dishwasher is not a washing machine');
  for (const [ctx, want] of [
    [{ model: 'OLED83C5PSA', url: 'https://www.lg.com/sg/tvs/oled83c5psa/' }, 'tv83'],
    [{ name: 'LG Micro RGB evo AI MRGB96 100" Smart TV' }, 'tv83'],
    [{ model: '86QNED86TSA' }, 'tv83'],
    [{ name: 'LG QNED evo AI QNED86B 4K miniLED TV', model: 'QNED86B' }, 'details'],   // QNED86 is a series, not 86 inches
    [{ name: 'LG OLED55C5 55" TV' }, 'details'],
    [{ name: 'LG AKB74375404 Aircon Remote Control' }, 'details'],                      // an aircon remote is not an aircon
  ]) assert.equal(sg.build(row(), ctx).info.delivery, want, JSON.stringify(ctx));
  // the TV line survives from the original even when the product says nothing
  const tvIn = row().replace('● Old wording that CLIA replaces.', '● Additional fees may apply for deliveries of TVs 83" and above if the TV cannot fit into the lift.');
  assert.equal(sg.build(tvIn, {}).info.delivery, 'tv83');
  assert.ok(sg.build(tvIn, {}).text.includes('Delivery & Installation Notice:'));
  // an accessory with no delivery section gets none
  const acc = sg.build('LG AKB76046802 Magic Remote\n\nLG Singapore After Care Service Information:\n● Contact: 6512 0555', { name: 'LG AKB76046802 Magic Remote' });
  assert.equal(acc.info.delivery, '');
  assert.ok(!/Delivery/.test(acc.text));
  assert.ok(acc.text.endsWith(sg.DISCLAIMER));
});

test('tvSize reads inches, not series numbers', () => {
  assert.equal(sg.tvSize('OLED83C5PSA tv'), 83);
  assert.equal(sg.tvSize('LG QNED86B TV'), 0);
  assert.equal(sg.tvSize('LG 100" Smart TV'), 100);
  assert.equal(sg.tvSize('LG 34U511A-B 34" UltraWide Monitor'), 0, 'not a TV');
});

test('switch: off unless SG_TEXT_SECTIONS=1', () => {
  const was = process.env.SG_TEXT_SECTIONS;
  delete process.env.SG_TEXT_SECTIONS; assert.equal(sg.on(), false);
  process.env.SG_TEXT_SECTIONS = '1'; assert.equal(sg.on(), true);
  if (was === undefined) delete process.env.SG_TEXT_SECTIONS; else process.env.SG_TEXT_SECTIONS = was;
});

test('setSection: replace, remove, add in the standard order; other lines untouched', () => {
  const t = 'Promotion Details:\n● A\n● B\n\nRedemption Details:\n● R1\n\nProduct Description:\n● X\n\n' + sg.AFTER_CARE;
  assert.equal(sg.setSection(t, 'promotion', '● NEW'), t.replace('● A\n● B', '● NEW'));
  assert.equal(sg.setSection(t, 'redemption', '  \n'), t.replace('Redemption Details:\n● R1\n\n', ''));
  assert.ok(sg.setSection(t, 'preorder', 'Ships 5 Jan').startsWith('Pre-order:\nShips 5 Jan\n\nPromotion Details:'));
  const n = sg.setSection(t, 'note', 'Mon–Fri only');
  assert.ok(n.includes('● X\n\nNote:\nMon–Fri only\n\n' + sg.AFTER_CARE), 'note goes just before the first CLIA section');
  // missing promotion with a redemption there → before it; headings without a colon still end a section
  assert.equal(sg.setSection('Redemption Details:\n● R\n\nProduct Description\n● X', 'promotion', '● P'), 'Promotion Details:\n● P\n\nRedemption Details:\n● R\n\nProduct Description\n● X');
  assert.equal(sg.setSection('Promotion Details:\n● P\nKey Features\n● X', 'promotion', ''), 'Key Features\n● X');
  assert.equal(sg.setSection(t, 'note', ''), t, 'removing a section that is not there changes nothing');
  assert.throws(() => sg.setSection(t, 'delivery', 'x'));
});

test('setSection: a blank line ends a section, so own lines after it survive replace and remove', () => {
  const { setSection } = require('../sg-text');
  const a = setSection('MY LINE\nProduct Description\nfoo', 'promotion', '● y\n\n● z');
  assert.equal(a, 'Promotion Details:\n● y\n● z\n\nMY LINE\nProduct Description\nfoo');
  assert.equal(setSection(a, 'promotion', '● w'), 'Promotion Details:\n● w\n\nMY LINE\nProduct Description\nfoo');
  assert.equal(setSection(a, 'promotion', ''), 'MY LINE\nProduct Description\nfoo');
});

test('getSection: reads a people\'s section body; empty when missing; same bounds as setSection', () => {
  const { setSection, getSection } = require('../sg-text');
  const t = setSection(setSection('MY LINE\nProduct Description\nfoo', 'promotion', '● a\n● b'), 'note', 'Mon–Fri only');
  assert.equal(getSection(t, 'promotion'), '● a\n● b');
  assert.equal(getSection(t, 'preorder'), '');
  assert.equal(getSection(setSection(t, 'promotion', ''), 'promotion'), '');
  assert.throws(() => getSection(t, 'delivery'));
});
