# Wheel Pros API proxy (`/api/wheelpros/*`)

These are server-side Vercel Node functions. The browser never talks to `api.wheelpros.com` and never sees the Wheel Pros login, the access token or the dealer cost (NIP).

Code: `lib/wheelpros/core.js` (config, CORS, validation, token cache, price rules), `lib/wheelpros/handlers.js` (endpoints), `lib/wheelpros/mock.js` (sample data), `api/wheelpros/*.js` (route files). Tests: `node --test tests/wheelpros/*.test.js`.

> The site uses `trailingSlash: true`, so call the endpoints **with a trailing slash**, for example `/api/wheelpros/search/?type=wheel`. Without it you get a 308 redirect first.

## Environment variables (Vercel > Settings > Environment Variables)

| Name | Required | Notes |
|---|---|---|
| `WHEELPROS_USERNAME` | yes | Wheel Pros API user (`userName` for `POST /auth/v1/authorize`) |
| `WHEELPROS_PASSWORD` | yes | Wheel Pros API password |
| `WHEELPROS_COMPANY` | no | Sales org. Default `1000` (US/CA). Others: 1500 USD, 4000 CAD, 5000 AUD, 6000 GBP, 7000 EUR |
| `WHEELPROS_CUSTOMER` | no | Only for service accounts: the customer number to price against |
| `WHEELPROS_MARKUP_PCT` | no | For example `25`. When set, display price = max(MAP, cost x (1 + markup/100)) |
| `WHEELPROS_ALLOWED_ORIGINS` | no | Extra CORS origins, comma separated (for example `https://staging.example.com`) |
| `WHEELPROS_SHOW_PRICES` | no | `1` = show Wheel Pros prices. Unset (default since Dec 16 2026) = every Wheel Pros item says "Call for price" |
| `WHEELPROS_MOCK` | no | `1` = every endpoint returns sample data (useful before the credentials exist) |

If the username or password is missing, every data endpoint returns `503 {"error":"not_configured"}` (mock mode still works).

### GET /api/wheelpros/fit/ (Dec 25 2026)
`?year&make&model&diameter&width&offset&boltPattern` (all required, one bolt pattern). Is a wheel of this size on Wheel Pros'
fitment list for the vehicle? Used by "Fits your vehicle" (`site/fit/et-fit.js`) next to the Wheel-Size.com factory data.
- `listed`: `stock` (at stock height, every version checked), `some` (at stock height, versions in `on`), `lift` (only with a lift),
  `any` (some version, height unknown), `no`, or `null` (Wheel Pros has no data). `trims` = the versions checked.
- Matched by size and offset (1 mm either way), not part number, so ATD wheels and out-of-stock listings count.
- Wheel Pros' Vehicle API is closed for this account, so trim names are tried from a list in `lib/wheelpros/fit.js` (`TRIMS`) and
  remembered for a day. If the account gets Vehicle API access, replace that list with the real submodels.
- Wheel Pros slow or down: 200 with `busy: true`, never cached.

## Price rules (enforced server-side)

**Dec 16 2026 (owner): every Wheel Pros item goes out as `"Call for price"` (`display: null`).** `send()` in `lib/wheelpros/core.js` blanks the price on every item in every 200 answer (search, product, catalog, family, tires-for-wheel, the chat). ATD items (sku `A123456`) are untouched. Checkout refuses a wheel with no price, so Wheel Pros items are sold by phone. Set env `WHEELPROS_SHOW_PRICES=1` and redeploy to bring the rules below back.

**Dec 25 2026 (owner: "use our rim rule pricing"): ATD wheels show with a price.** They come from ATD's live account: `atd-wheels-sync` (ops repo, db/797) reads every ATD wheel hourly and `web_atd_wheels()` answers with the customer price already worked out: the higher of MAP and cost + $60 (18" and under), $80 (19-20"), $110 (21-22"), $150 (23" and up). Cost, MAP and counts stay in the database. `lib/wheelpros/atd.js` holds the list 10 minutes; no answer from the database = the last list for up to 3 hours, then no ATD wheels. Stock wording: "Ready in 1-2 days" (4 or more near us), "Ships in 3-5 days" (4 or more anywhere), else "Call to confirm stock". Status stays `call`, so there is no cart button and checkout takes no card for a rim. In the catalog list the parent site's own ATD rows (the Nov 9 sheet) are dropped and taken out of the counts. Off switch: `ATD_WHEELS=off` + redeploy, or setting `web_atd_wheels_on` = false in the ops database (no deploy; clears within about 10 minutes).

1. Markup set and cost known: `display = max(MAP, cost x (1 + markup))`.
2. Otherwise MAP if present, else MSRP.
3. Otherwise `display: null`, `label: "Call for price"`.

The dealer cost (NIP) is only used inside the function. It is never sent to the browser, and cost-like fields (`nip`, `cost`, `dealer*`, `net*`, `invoice`, `wholesale`, `margin`, raw `prices`) are removed from any passthrough spec data. A unit test checks that the cost value and key never appear in any response.

## Common behaviour

- Only `GET` (and `OPTIONS` preflight). Other methods: `405`.
- **Whitelist validation.** Unknown, duplicated or malformed query params give `400 {"error":"unknown_param"|"duplicate_param"|"invalid_param"|"missing_param"|"param_not_for_type","param":"<name>"}`. `company`, `customer`, `priceType` and `currencyCode` are set by the server and are rejected if a client sends them.
- **CORS** is allowed for `https://extremetires.com`, `https://www.extremetires.com`, `https://extrememobiletires.com`, `https://www.extrememobiletires.com`, `https://yte3rp-um.myshopify.com`, any `https://*.shopifypreview.com`, plus `WHEELPROS_ALLOWED_ORIGINS`. Responses send `Vary: Origin`.
- **Caching.** Successful search, vehicle, brands and product responses send `Cache-Control: public, max-age=0, s-maxage=300, stale-while-revalidate=3600`, so stock can be up to 5 minutes old. Errors and health send `no-store`.
- **Upstream.** There is a 9 s overall timeout (`504 upstream_timeout`). The access token is cached in memory until 5 minutes before it expires. On an upstream 401 the function gets a new token and retries once. Other upstream failures return `502 {"error":"upstream_error","status":N}` and the upstream body is not passed through. An upstream 404 returns `404 not_found`.
- **Rate limit.** About 90 requests per minute per IP on each warm instance (`429` with `Retry-After`). This is best effort, and CDN-cached hits do not count.
- **Mock.** Add `mock=1` to any endpoint, or set `WHEELPROS_MOCK=1`. You get 8 wheels and 6 tires with `image: null` and the header `X-WheelPros-Mock: 1`. Mock items carry a fake cost, so the markup rule runs on them too.

## Endpoints

### `GET /api/wheelpros/vehicle/`
Params: `year`, `make`, `model`, optional `type=wheel|tire` (default `wheel`), `mock`.

| Params given | Response |
|---|---|
| none | `{"years":[2027,2026,...]}`. Wheel Pros marks its years list "internal use only". On 403 or 404 the function returns a generated range back to 1990 |
| `year` | `{"makes":["Acura",...]}` |
| `year` + `make` | `{"models":["F-150",...]}` |
| `year` + `make` + `model` | `{"submodels":["Lariat","Raptor",...]}` |

While Wheel Pros keeps its Vehicle API closed for the account (403), the lists come from `lib/wheelpros/vehicles.js` instead: a fixed
list of makes, the models from NHTSA vPIC (the free US government list) with truck and van names fixed to the Wheel Pros spelling
("Silverado" becomes "Silverado 1500", "Silverado 2500 HD", "Silverado 3500 HD"), and an empty submodel list. One refusal is remembered
for 10 minutes. When Wheel Pros opens the API its own lists are used again with no change here.

### `GET /api/wheelpros/sizes/`
Params: `year`, `make`, `model` (all required), `mock`. The tire sizes of the in-stock tires Wheel Pros lists as fitting that vehicle:

`{"vehicle":{"year":2020,"make":"Toyota","model":"Camry"},"model":"Camry","sizes":[{"size":"235/45R18","width":235,"aspectRatio":45,"diameter":18,"count":12}],"total":56}`

- The list includes larger upgrade sizes, so the page asks the shopper to confirm the size on the sidewall. It is not a factory fitment table.
- `model` in the answer is the Wheel Pros spelling that matched (`null` when Wheel Pros does not know the vehicle; `sizes` is then empty).
  A pick like Lexus "ES" or Mercedes-Benz "C-Class" is tried as ES350, ES300h ... (up to 8 spellings, 3 used).
- Flotation sizes (35X12.50R20) are left out. Up to 12 pages of 24 tires are read per spelling. Answers are remembered for 6 hours.
- `/search/` translates a picked model the same way, so `year` + `make` + `model=Model 3` reaches Wheel Pros as model `3`.

- **`factoryOnly=1`** (Dec 8 2026): only the vehicle's factory (OE) and option sizes from Wheel-Size.com, with no Wheel Pros calls
  (fast). `{"vehicle":{...},"factoryOnly":true,"found":true,"sizes":[{"size":"215/55R17","width":215,"aspectRatio":55,"diameter":17,"factory":true,"option":false,"lt":false}],"factory":{"oeSizes":[...],"optionSizes":[...],"bolt":"5x114.3","staggered":false,"source":"Wheel-Size.com"}}`.
  `factory` also carries what the product pages' "Fits your vehicle" box checks (Dec 25 2026), when Wheel-Size sent the trims:
  `bolts` (`["5x127"]`), `hubs` (mm, `[71.6]`), `rims` (`[{"d":17,"w":7.5,"et":44.45}]`) and `tires`
  (`[{"size":"245/75R17","axles":["all"],"oe":true,"load":112}]`; `axles` is `front` / `rear` on staggered cars, `load` is the highest any version lists).
  `minRim`: the smallest factory wheel of the version with the biggest brakes; under it, brake clearance is not certain.
  Unknown vehicle or Wheel-Size down: `found:false`, `sizes:[]`, `factory:null` (200, never an error). Without the flag nothing changes.

### `GET /api/wheelpros/tires-for-wheel/`
"Show matching tires" on a wheel. Params: `diameter` (required, rim inches), `rimWidth` (wheel width inches), `boltPattern`, `offset`,
`fitment` (`car|truck|offroad`, overrides the guess), `year` + `make` + `model` (optional vehicle; `submodel` accepted, ignored),
`page`, `pageSize` (default 3, max 12), `mock`.
- Reads every in-stock tire for the rim (up to 20 pages of 24, remembered 5 minutes) and keeps only tires that fit the wheel:
  same rim diameter; section width in the approved range for `rimWidth` (rim-width chart in handlers.js `RIM_CHART`, e.g. 7.5" -> 205-265 mm);
  no LT or flotation tire (`LT285/75R17`, `37X13.50-17LT`) and nothing over 31" tall on a car wheel.
- Fitment guess: 6/8-lug, 5x127, 5x139.7 or 5x150 bolt pattern -> truck; offset <= 0 -> offroad; vehicle with LT factory sizes -> truck; else car.
- With a vehicle (Wheel-Size.com factory sizes): factory sizes for this rim first (`fit.factory`), then option sizes, then other sizes
  whose overall diameter is within -3% / +3% (car) or +8% (truck) of a factory size; others are left out.
- Order: factory, option, other; then in stock, low, call; then closest to the ideal width; then price.
- Answer: the `/search/` item shape plus `fit: {size, factory, option, overallDiameter}`, `total`, `page`, `pageSize` and
  `match: {diameter, rimWidth, widthRange, idealWidth, fitment, fitmentSource, ltAllowed, maxOverallDiameter, vehicle, vehicleFound, factorySizes, factoryNotInStock, basis}`.

### `GET /api/wheelpros/search/`
Required: `type=wheel|tire`.
- **Vehicle filters:** `vehicleYear`, `vehicleMake`, `vehicleModel`, `vehicleSubModel` (the aliases `year`, `make`, `model` and `submodel` also work).
- **Vehicle Wheel Pros has no fitment for** (model years from 2024 on): a tire search answers 200 with all tires, plus `vehicleFit: "unknown"` and `vehicle: {year, make, model}`, instead of 502. The page shows a "pick your size" note.
- **Filters for both types:** `brand`, `diameter`, `width`, `q` (free text, sent as Wheel Pros `filter`), `availabilityType` (`AVAILABLE` in stock, the default; `LOCAL`; `ALL` adds special-order and discontinued items). Wheel `diameter` and `width` are sent to Wheel Pros as `20.0` and `9.00`, which is the only form it matches, `realTimeInventory`.
- **Wheel-only filters:** `boltPattern` (for example `5X114.3`), `finish`, `minOffset`, `maxOffset`, `includeStaggered`, `includeLifted`.
- **Tire-only filters:** `aspectRatio`, `wheelDiameter`.
- **Paging and sort:** `page` (default 1), `pageSize` (1-24, default 12), `sortField` (`brand|popularity|price|status|style|styleNumber`), `sortOrder` (`asc|desc`).

```json
{
  "items": [{
    "sku": "ABL12-22055635BK", "type": "wheel", "brand": "Asanti Black", "name": "Asanti Black ABL-12 ORION",
    "image": "https://media.wheelpros.com/...Medium...png", "images": ["https://media.wheelpros.com/...Large...png"],
    "size": { "diameter": 22, "width": 10.5, "offset": 35, "boltPattern": "5X112", "aspectRatio": null, "section": null },
    "finish": "GLOSS BLACK",
    "price": { "display": 270, "label": "each", "map": 270, "msrp": 398 },
    "stock": { "status": "in_stock", "qty": 38 },
    "url": "/wheels-tires/?type=wheel&sku=ABL12-22055635BK"
  }],
  "facets": { "brand": [{"value":"Asanti Black","count":1}], "diameter": [], "width": [], "finish": [], "boltPattern": [] },
  "total": 1387, "page": 1, "pageSize": 12
}
```
- **Tires:** `size.diameter` is the rim diameter, `size.width` and `size.section` are the section width, and `aspectRatio` is filled in (read from the title, for example `23535ZR20`, when the property is missing). `boltPattern` and `offset` are `null`.
- **Stock:** `qty >= 11` gives `in_stock`, 1-10 gives `low` (Justin, Dec 10 2026), and 0 or unknown gives `call`.
- **Facets:** each is a list of `{value,count}`. If Wheel Pros returns no facets, they are counted from the current page.
- **`url`:** a placeholder deep link for the front end to route. Change it in `normalizeItem` when the product page exists.

### `GET /api/wheelpros/product/?sku=SKU`
`{"item": { ...same fields as a search item..., "title", "upc", "model", "brandInfo", "specs": { centerbore, backspacing, loadRating, tpmsCompatible, warranties, ... } }}`. The specs have cost fields removed. Prices come from `POST /pricings/v1/search` when the details call returns none.

### `GET /api/wheelpros/brands/?type=wheel|tire`
`{"type":"wheel","brands":[{"code":"AB","name":"Asanti Black","parent":"Asanti","logo":"https://media.wheelpros.com/..."}]}`

### `GET /api/wheelpros/health/`
`{"configured":true,"tokenOk":true,"mock":false,"markup":true}`. It never includes credentials or the token. `tokenOk` means a login to Wheel Pros worked, or a cached token is still valid. Not cached.

## Upstream calls used (from the official Postman collections)
- `POST https://api.wheelpros.com/auth/v1/authorize` `{userName,password}`. The function accepts `accessToken`, `token` or `access_token` in the response, and reads the expiry from `expiresIn` or the JWT `exp` (default 60 min).
- `GET /products/v1/search/{wheel|tire}`, `GET /products/v1/details/{sku}`, `GET /products/v1/brands?type=`
- `GET /vehicles/v1/years[/{y}/makes[/{make}/models[/{model}/submodels]]]?type=wheel|tire`
- `POST /pricings/v1/search` `{filters:{sku[],company,customer,currency},limit,priceType:["msrp"]}`. This is only called when the product data comes back without prices.

## Website assistant chat (`/api/chat/`, Dec 13 2026)
Answers wheels, tires, lift kits and general car repair questions (Justin: "everything"). General how-it-works answers come from the AI's own knowledge; anything vehicle-specific (fitment, sizes, wheel prices, stock) only from the tools below; no prices for tires, lifts or labor (quote).
Code: `lib/chat/chat.js` (server), `site/chat/et-chat.js` (widget, served at `/chat/et-chat.js`), `site/chat/index.html` (preview page at `/chat/`). Tests: `node --test tests/chat/*.test.js`.
- **Off switch:** nothing answers unless `CHAT_ENABLED=1`. While off, a page opened with `?etchat=<CHAT_PREVIEW_KEY>` still shows it (preview). To turn on for everyone: set `CHAT_ENABLED=1` and redeploy. To turn off: remove it (or `0`) and redeploy.
- **Data only from our tools:** Wheel Pros vehicle search (`/search/`), product details (`/product/`) and Wheel-Size factory sizes (`/sizes/?factoryOnly=1`), run in-process. Wheel cards are built server-side from tool results only. ATD rims are not in it (no fitment data). No cost ever leaves the proxy.
- **AI:** Vercel AI Gateway, OpenAI-compatible Chat Completions, model `CHAT_MODEL` (default `anthropic/claude-sonnet-5.5`; `anthropic/claude-haiku-5.5` is about 20x cheaper). Auth = the function's OIDC token (`x-vercel-oidc-token`), or `AI_GATEWAY_API_KEY`. `CHAT_AI_OFF=1` or any AI failure = guided mode (fixed wording, same real data, quote/call buttons).
- **Leads:** the widget's quote form posts to Supabase `booking-intake` (`kind: "quote"`, `services: "Wheels"`, notes start `AT SHOP | WEBSITE CHAT | Wheel: ...` or `Asked: <last question>`; `services` is `Wheels` or `Website chat question`), then `lead-source` with `form_name: "website_chat"`. It lands in the ops app Website tab and sends the staff lead text like the site's quote form.
- **Embed on Shopify:** `<script src="https://extreme-tires-website.vercel.app/chat/et-chat.js" defer></script>` before `</body>` in `layout/et-v6.liquid`. Safe while off (draws nothing). It sits above the phone `#actionbar`.
- Limits: 20 messages a minute per IP per instance, 16 turns of history, 600 characters a message, 4 tool rounds a turn.

### Claude API (Dec 13 2026)
- With `CLAUDE_PROXY_SECRET` set, requests go through the Supabase `claude?act=proxy` function (one shared key from the ops app, daily cap, on/off switch, spend log `web_chat`). Else with `ANTHROPIC_API_KEY` set (Vercel env), the assistant calls the Claude API through `@anthropic-ai/sdk` (model `CHAT_MODEL`, default `claude-opus-5-5`, effort low, server-side refusal fallback on). Without it, it falls back to Vercel AI Gateway, then to guided (no-AI) mode.
- The site now has a `package.json` (only that SDK) and installs with `npm ci`.
- Site knowledge: `lib/chat/site-guide.json` (80 extremetires.com pages, tools and blog guides). Re-pull from Shopify when pages or guides are added.
