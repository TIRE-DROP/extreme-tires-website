# extreme-tires-website

Vercel project `extreme-tires-website`. The live store is the Shopify theme on extremetires.com; this repo serves the parts the theme
calls from outside Shopify: wheel/tire APIs, the website assistant chat, Google rating/reviews, pay.extremetires.com and the SEO city pages.
Merging to `main` deploys (about 1 minute).

| Folder | What's in it | Deployed? |
|---|---|---|
| `api/` | Serverless functions. File path = public URL (`api/wheelpros/search.js` → `/api/wheelpros/search/`). Keep these thin; logic goes in `lib/`. Never rename: Shopify calls them | Yes |
| `lib/` | Function logic: `wheelpros/` (catalog, prices, ATD sheet), `chat/` (assistant + site guide), `google/` (rating) | Yes |
| `site/` | Static files copied to `out/` by `scripts/build-site.sh`: `index.html`, `media/`, `chat/et-chat.js` (embedded by Shopify), `scan/`, `i18n/` (site languages, embedded by Shopify; built by `tools/i18n`), `fit/et-fit.js` ("Fits your vehicle" and Good/Better/Best tires on the product pages, embedded by Shopify), `pay/` (pay.extremetires.com), `.well-known/` (Apple Pay). `source/` = the old prototype builder, not deployed. Never rebuild `index.html` from it: the live file has newer sections | Yes (except `source/`) |
| `seo/` | `build-seo.js` + config: city/service SEO pages built into `out/` | Yes |
| `scripts/build-site.sh` | The Vercel build command (`vercel.json` → `buildCommand`) | Yes |
| `review-sync/` | `skip.json` is read/written by the `/api/sync-review-photos` cron through GitHub; harvest scripts for the review gallery | Cron only |
| `docs/` | API notes: `wheelpros-api.md`, `google-rating-api.md`, image shot list | No |
| `tests/` | `npm test` (Node test runner: chat, google, wheelpros). `cardpay.test.js` (Playwright) and `recaptcha.test.js` (Playwright + a local server) are run by hand | No |
| `tools/` | Dev-only: `site-checks/` (link crawl, phone audit, conversion audit, hero video check), `build-atd-wheels.py` (makes `lib/wheelpros/atdWheels.json`), `Setup-ExtremeCowork.ps1` | No |
| `archive/` | History: Melissa's design mockups, the old-site audit, the Nov Cowork brief/prompt, the never-enabled Instagram sync | No |

`.vercelignore` keeps `archive/`, `tools/`, `docs/`, `tests/` and `site/source/` out of the deploy upload. Never add `api/`, `lib/`,
`site/`, `seo/`, `scripts/` or `review-sync/` to it.

**Test:** `npm ci && npm test`.

**Rules:** never invent prices, policies, reviews or coupon values. Never commit passwords, tokens or 2FA keys.
