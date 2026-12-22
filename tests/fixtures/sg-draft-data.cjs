// Shopee SG first draft + number check (sg-draft.js) — made-up products, in the shape the crawl stores (mirror.json spec rows, pc.html Key Features list)
const spec = (group, rows) => ({ component_id: 'PD0008', text: '', media: [], specs: rows.map(([label, value]) => ({ label, value, group })) });
const FRIDGE = [spec('BASIC SPEC', [['Product Type', 'Top Mount']]), spec('ENERGY', [['ENERGY CONSUMPTION GRADE', '3 Tick'], ['Energy Consumption (kWh/Year)', '376']]),
  spec('CAPACITY', [['Storage Volume Total (L)', '461'], ['Storage Volume Freezer (L)', '100'], ['Storage Volume Refrigerator (L)', '361']]),
  spec('DIMENSIONS & WEIGHT', [['Product Dimension (WxHxD, mm)', '700 x 1845 x 725'], ['Packing Weight (kg)', '77']]),
  spec('MATERIAL & FINISH', [['Finish (Door)', 'Prime Silver'], ['Handle Type', 'Horizontal Pocket']]), spec('SMART TECHNOLOGY', [['ThinQ (Wi-Fi)', 'Yes']]),
  spec('REFRIGERATOR COMPARTMENT', [['Shelf_Tempered Glass', '2']])];
const FRIDGE_HTML = '<p class="tit">Key Features</p><ul class="c-list" id="keyFeatureList" role="list"><li class="x"><span>Smart Inverter Compressor™</span></li><li><span>Linear &amp; Even Cooling</span></li></ul><ul><li>Not this one</li></ul>';
const TV = [spec('Key Specs', [['DIMENSIONS AND WEIGHTS - TV Dimensions with Stand (WxHxD, mm)', '1 x 2 x 3']]),
  spec('DIMENSIONS AND WEIGHTS', [['TV Dimensions with Stand (WxHxD, mm)', '1441 x 880 x 230'], ['TV Dimensions without Stand (WxHxD, mm)', '1441 x 826 x 45.1'], ['Packaging Dimensions (WxHxD, mm)', '1600 x 970 x 172']]),
  spec('PICTURE (PROCESSING)', [['Picture Processor', 'Alpha 9 AI Processor']])];
const TV_TEXT = ['Promotion Details:', '● Free Delivery + Free Wall Mount Installation worth $200 + Free Disposal', '', 'Dimensions with Stand (WxHxD in mm):', '● 1441 x 878 x 230', '', 'Picture:', '● α9 AI Processor'].join('\n');
module.exports = { SPECS: { 0: TV, 6: FRIDGE }, FRIDGE, FRIDGE_HTML, TV, TV_TEXT,
  draftOf: (dir, url) => { const D = require('../../sg-draft'); return D.insert('', D.forListing('', url, dir)); } };
