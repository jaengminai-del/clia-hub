# SG marketplace description: automatic and manual sections (design draft)

Status: draft, 2026-12-21. Nothing in the code has changed yet.

## 1. Inputs used

- Teams thread, 2026-12-17: 강재영 with Xavier Chang and Corrinne Kang (LGESL Online).
- Shopee SG export `mass_update_basic_info_258397439_20261216153805.xlsx`: 273 rows, all with a description.
- Lazada SG export `basic…export…1216-16-08-08.xlsx`: 1,226 rows, 871 with `Main Description`.
- CLIA Shopee SG jobs (77 original cells).

## 2. What the data shows

Section order is stable (sections can be missing, the order does not change):

`Pre-order` → `Promotion Details` → `Redemption Details` → product copy (`Product Description` / `Key Features` / `Design` / `Energy Efficiency` / …) → `Note` → `Delivery Details` or `Delivery & Installation Notice` → `LG Singapore After Care Service Information` → `Terms & Conditions for 15-day | 30-day return policy` → disclaimer.

| Section | Shopee rows / distinct bodies | Kind |
|---|---|---|
| Disclaimer ("…for explanation purposes only…") | 272 / 1 | fixed |
| After Care | 222 / 7 (200 identical) | fixed |
| Delivery Details | 131 / 6 (97 identical) | template |
| Delivery & Installation Notice | 82 / 9 (51 identical) | template + category add-ons |
| Return policy 15-day / 30-day text | 194 / 24, 65 / 8 | template, two versions |
| Promotion Details | 175 / 104 | manual (campaign) |
| Redemption Details | 100 / 63 | manual (campaign) |
| Product copy | 146 / 134 | per product |
| Pre-order, Stock, Note | 33, 14, 15 | manual |

Findings that drive the design:

1. **Which return period (15 or 30 days) is used has no rule** we can see. It is mixed inside every category, with or without promotion or installation. It is a per-listing choice.
2. **Shopee and Lazada differ for the same model** (221 models on both): return period differs for 102, promotion for 157, product copy for 162. Corrinne: "kept the same across all platforms, but edited separately in each platform". So every value is per model × channel.
3. Delivery add-ons (Corrinne 17:29): aircon has its own notice; TVs 83" and larger get one extra line; washing machines get three extra lines (tap adapter, hose).
4. Lazada `Product Highlights` is the short USP field ("enabler keys in the USPs"); Lazada's AI writes the Highlights box. We leave it alone in phase 1.

## 3. Section rules

| # | Section | Source | Default value |
|---|---|---|---|
| 1 | Pre-order | manual | parsed from the current cell |
| 2 | Promotion Details | manual, bulk | parsed from the current cell |
| 3 | Redemption Details | manual, bulk | parsed from the current cell |
| 4 | Product copy | auto: English PDP summary of the lg.com/sg page; a person can override | current cell until the summary is approved |
| 5 | Note | manual | parsed from the current cell |
| 6 | Delivery | auto: template by category (base, aircon, installation; add-ons for 83"+ TV and washers) | — |
| 7 | After Care | auto: fixed text | — |
| 8 | Return policy | text auto from template; **period 15/30 is manual per model × channel** | period read from the current cell |
| 9 | Disclaimer | auto: fixed text | — |

Rule for missing data: a manual section left empty is left out of the output. It is never guessed.

## 4. Data

- `sg-templates.json` (bucket, admin-editable): `aftercare`, `disclaimer`, `delivery.base`, `delivery.install`, `delivery.aircon`, `delivery.addon.tv83`, `delivery.addon.washer`, `returns.15`, `returns.30`, plus section titles. Seeded from the most common body of each section in the two exports.
- Category for the delivery rule: lg.com/sg URL path (`air-conditioners`, `washing-machines`, `tvs-soundbars` …). TV size from the model code (e.g. `OLED83…`, `86QNED…`).
- Per product × channel record, `sg-listing/<channel>/<model>.json`: `{ preorder, promotion, redemption, note, returnDays, copyOverride, updatedBy, at }`. Version history is kept like `listing-routes.js`.

## 5. Flow

1. **Upload** (Shopee `mass_update_basic_info` or Lazada `basic` export): parse each description cell into sections (same splitter as this analysis). Fill an empty per-model record from it. Nothing is lost: what SG has today becomes the starting value.
2. **Bulk manual input** (new tab in the bulk Review screen, per channel): one row per model; columns Pre-order, Promotion, Redemption, Note, Return 15/30.
   - Select rows and "Apply to selected" (one campaign text to many models).
   - Paste from Excel (tab-separated columns).
   - Copy a value from the other channel.
3. **Build output**: sections in the fixed order, using the templates.
   - Shopee: plain text, then CLIA image URLs (current `bulk-shopee.compose` rules: max 12, text limit 5,000 counted without image lines, never cut text, flag `tooLong`).
   - Lazada: same sections as HTML, then slice HTML. Flag the length (template says 20–3,000 characters; 472 live rows are above that, so check how Lazada counts before enforcing).
4. **Review**: show before and after per section; changed sections are marked.

## 6. Code touch points

- `bulk-jobs.js` `contentFor` / `keepsText` / `shopeeKeep`: add the SG section path. Keep the current "keep original text" path as the default until the switch is on.
- `bulk-shopee.js`: add `sections(text)` (parse) and `build(sections, urls)`.
- New `sg-sections.js`: templates, delivery rule, record read/write.
- `listing-routes.js`: reuse the field and version pattern; add the batch API `POST /api/v1/sg-listing/batch`.
- `server.js` `/api/v1/pdp-summary`: today Thai only (`lg.com/th/`). Needs an English path for `lg.com/sg/`.
- Review UI (`review/index.html`): the bulk input tab.

## 7. Rollout

1. Parser, templates and prefill. Output unchanged. Report how many cells rebuild to the same text (target: fixed sections match for ≥ 95% of rows).
2. Assembly behind the switch `SG_SECTIONS=1`, Shopee first.
3. Bulk input tab.
4. Lazada SG.
5. English product summary for SG.

## 8. Open questions for SG (via 강재영)

1. What decides 15-day vs 30-day return per listing?
2. Is the product copy in the Description written by people or by a tool? May CLIA replace it with an lg.com summary?
3. Redemption Details: who writes it, per campaign or per product?
4. Lazada length limit: is 3,000 enforced on text or HTML?
5. Should "Delivery Details" (older wording) be replaced by the newer "Delivery & Installation Notice" everywhere?
