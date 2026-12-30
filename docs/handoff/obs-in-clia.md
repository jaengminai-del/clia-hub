# Handoff — OBS builders inside CLIA (2026-12-18)

Pick up from here in a new session. All code below is merged; this note is the only open item.

## Merged

| PR | Base | What |
|---|---|---|
| [#264](https://github.com/jaengminai-del/clia-hub/pull/264) | staging | Home and Contents style (Figma spacing, same button sizes) |
| [#266](https://github.com/jaengminai-del/clia-hub/pull/266) | staging | OBS opens fast: proxy cache, warm on start, works without a service worker (Claude side panel) |
| [#267](https://github.com/jaengminai-del/clia-hub/pull/267) | staging | Crawl once in CLIA. Requests send their SKUs to the shared crawl (`admin-imports.startFor` → `crawler-routes.crawl`). OBS `POST /obs/api/crawl-page` is answered from `mirror.json` (`obs-crawl.js`) |
| [#268](https://github.com/jaengminai-del/clia-hub/pull/268) | staging | Contents step-by-step builder: step 1 cards (`vCards`), step 2 one item full screen (`vStep`, `body.mk-solo`). Gallery = per SKU, Shop-in-shop = 5 sections, Banner = PC / MO |
| [#269](https://github.com/jaengminai-del/clia-hub/pull/269) | staging | Inside CLIA the OBS server never crawls a request product: wait for the CLIA crawl (120s), 503 still crawling / 502 failed. Make/Edit disabled while crawling, cards refresh every 15s |
| [#270](https://github.com/jaengminai-del/clia-hub/pull/270) | **main** | Port of #263: bulk Check upload survives restarts and deploys (saved source + `task.json`, `resumeUploads()` on start, drain on SIGTERM, page waits 2 min then re-uploads once). Past-uploads "Checking/Checked" rows left out (staging-only list) |

Production deploy of #270 (`91505d5`) went through drain correctly (old server finished 12 review jobs in 153s, new server reloaded its results). No bulk job was running at that deploy, so "deploy during a running match" is not yet seen live.

## Why the OBS server must not crawl

LG.com whitelists only the CLIA crawler (`crawler-py/lg_fetch.py`). The OBS server's own fetch gets 403 → OBS shows "Failed to fetch page: Forbidden" (`lg-retail-obs-content-builder/server.ts:653`). Requesters register SKUs → CLIA crawls once → everyone (hub, PDP, bulk, Gallery, Shop-in-shop, Banner) reads the same `mirror.json`.

## Not verified yet (do on staging)

- Real request → Contents card → Make → OBS opens with the SKU filled → images come from the CLIA crawl → Download lands on the card → next SKU → Send for review.
- Local runs could not crawl (sandbox cannot reach the fetch service), so only the error paths were seen locally.
- Staging is on hold (user, 2026-12-18) — ask before merging more to staging.

## Open decisions (ask the user)

1. **Lift "OBS repo 는 바꾸지 않는다" (2026-12-16, comment in `obs-proxy.js`) and go with option C?**
   Analysis of the OBS repo (main `9819421`) + an independent second opinion both pick C:
   - Add `?embed=clia` to OBS: hide its header, open straight from a payload via `App.tsx` `handleOpenDraft` (payload types in `src/app/drafts/*`), send files back from `src/app/utils/fileSaver.ts` `saveBlob` via `postMessage`, and take product data from CLIA so `/api/crawl-page` is never called.
   - Replaces today's DOM scripting in `campaign/index.html` (`wireObs`, `fillUrls`, `autoSave`, `obsButtons`, `obsFile`), which breaks when OBS UI language is not English (`t()` labels), hits `MAX_DRAFTS = 20` (`draftStore.ts:46`), and keeps drafts per device.
   - Estimate 3–5 days. Start with Gallery (Thumbnail) and Banner; Shop-in-shop needs a section ↔ module map first (`moduleRegistry.ts` is not 1:1 with CLIA's 5 sections).
   - Rejected: B (extract templates into a package — React + i18n coupling, CLIA has no React, weeks) and A (copy ~33k lines).
   - OBS repo rules: verify locally and get the user's OK before commit/push; one change at a time.
2. **URLs not in any request**: keep relaying to the OBS server (current), or crawl them with CLIA too? CLIA crawl is whitelisted, so using it for any URL needs a decision.
3. **main vs staging**: main is ~640 commits behind staging. #263's Past-uploads rows exist only on staging.

## Local test setup (no real accounts)

- Env in a scratch dir: `ACCOUNTS=on AUTH_MODE=on AUTH_DIR=<scratch>/auth CAMPAIGNS_DIR=<scratch>/campaigns AUTH_ADMIN_EMAILS=local-admin@clia.test PORT=3998`, peer / Resend variables empty. `CAMPAIGNS_AUTOCRAWL=off` unless testing the crawl.
- Login body is `{ "email", "password" }`. Kill servers by PID, not `pkill -f`.
- Tests: `node --test --test-concurrency=3 tests/*.test.cjs`. On staging, `auto crawl: models found only on LG.com…` fails already (not from this work).
