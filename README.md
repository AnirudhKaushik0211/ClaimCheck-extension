# ClaimCheck for Amazon.in
A browser extension for Chrome and Edge. On an Amazon.in product page it reads the product text already on the page: the title, the feature bullets, the product-details rows, the description, the A+ text and the important-information section. If the page makes a food claim ("No Added Sugar", "No Preservatives", "High Protein", "Low Fat", "Cholesterol Free", "Source of Fibre" and others), it compares the claim with the ingredients and shows a small badge in the bottom-right corner. Click the badge to see what it found.
Example: `Possible mismatch: label says 'No Added Sugar', ingredients list 'jaggery'. Check the pack photo.`
**Nothing is sent anywhere.** No account, no server, no telemetry. The only network requests the extension makes are downloads of the product's own pack images from Amazon's image server, to read them on your computer (see Privacy).
Results of running the same rules over Indian products in Open Food Facts: <https://anirudhkaushik0211.github.io/ClaimCheck-audit/>
## What's new in 0.2.0
- **Claims from the whole product page**, with the source of each claim shown in the panel.
- **Any product URL with an ASIN**, on www.amazon.in, amazon.in and m.amazon.in, and re-checks when the page switches product without a reload.
- **Reads pack images (OCR)** when a claim is found but the page has no ingredients text, and, when you click **Compare with pack**, compares the pack with the page text. This runs on your computer with a bundled engine. It can be turned off in the options page.
See `CHANGELOG.md` for the full list.
## Install
The extension is not on any store. You load it from a folder, in two minutes.
1. On this GitHub page click **Code**, then **Download ZIP**. Unzip it somewhere you will keep it (the browser reads the folder each time it starts, so do not delete it).
2. Chrome: open `chrome://extensions`. Edge: open `edge://extensions`.
3. Switch on **Developer mode** (top right in Chrome, left menu in Edge).
4. Click **Load unpacked**.
5. Choose the `extension` folder inside the unzipped folder.
6. Open any product page on amazon.in. The badge appears bottom-right when the page makes a claim.
To update from an earlier version, replace the folder and click the reload icon on the extension's card. To remove it, click **Remove** on the same extensions page.
## Supported product URLs
The extension runs on product pages of `www.amazon.in`, `amazon.in` and `m.amazon.in`. It finds the 10-character ASIN in any of these forms, with or without `/ref=...`, query strings such as `?th=1&psc=1`, or `#fragments`:
`/dp/ASIN`, `/<name>/dp/ASIN`, `/gp/product/ASIN`, `/gp/aw/d/ASIN`, `/gp/aw/dp/ASIN`, `/exec/obidos/ASIN/ASIN`, `/o/ASIN`, `/product/ASIN`, `/<name>/product/ASIN`, and `?asin=ASIN` on `/dp`, `/gp/product`, `/product` and `/gp/aw/d`.
It never runs on cart, checkout, buy, sign-in (`/ap/`), account, orders, `/gp/css`, wishlist, search (`/s`), deals, best-seller or review pages. Mobile pages (`m.amazon.in`) are supported on a best-effort basis: they were not tested against live pages, and if the page layout differs the extension shows nothing.
When the product changes without a reload (for example a size or flavour switch that changes the ASIN in the address bar), it checks the new product once and replaces the badge.
## Where claims are read
| Panel label | Page section |
|---|---|
| Title | `#productTitle` |
| Bullets | "About this item" feature bullets |
| Product details: Specialty / Diet type / Allergen information / Special feature | rows with those names in the product-details tables |
| Description | the product description |
| A+ content | the A+ ("From the manufacturer") text |
| Important information | the important-information section, except Ingredients, Directions, Legal disclaimer, Safety information, Indications and Nutrition |
| Pack image (OCR) | text read from a pack image |
The same claim found in several places is shown once, with all its labels. Claims from the title, bullets and details rows are "stated on the page". Claims found only in the description or A+ text carry a caution: "Descriptions sometimes cover other variants; check the pack." Claim words inside the ingredients list, legal text, disclaimers, questions, negations ("not sugar free") and comparisons ("unlike sugar-free...", "compared to regular...") are ignored. Health-claim wording such as "helps maintain blood cholesterol" is not read as a "cholesterol free" claim.
Ingredients text is taken from, in order: the important-information "Ingredients" section, a description or A+ block headed Ingredients, then a product-details row named Ingredients.
## Reading pack images (OCR)
When the page makes a claim but has no ingredients text, the extension reads the product's gallery images, one at a time, in the order 2nd, 3rd, 4th, 5th, 6th, then 1st (the first is usually the front of the pack). It stops at the first image that shows an "Ingredients:" heading followed by a list. The badge shows "Reading pack images..." with a **Cancel** button.
- **Quick read** comes first. If the engine was not confident, the same image is read again at a larger size in the background and the panel updates in place to **Refined read**.
- Results from images are labelled "Read from pack image (OCR) - may contain errors", show the recognised text so you can check it, and can at most be "Possible mismatch (from image)". When the image text was read with low confidence, a claim is shown as "Could not verify" rather than "No conflict found".
- If no ingredients list is found within about 20 seconds or 6 images, it says "Could not find an ingredients list in pack images - could not verify". It never says "no mismatch" in that case.
- **Compare with pack.** When the page has ingredients text and a claim, a **Compare with pack** button reads the pack on click and compares the two lists word by word. The **Auto-compare with pack** option (off by default) does this automatically. If they differ (at least two ingredient words, or one sugar, syrup, honey, jaggery or preservative term on one side only), a separate alert says "Page and pack ingredients differ (read by OCR - check the photo)" and lists the words on each side, with the gallery image it came from. This is not a rules finding. The rules always use the page text first.
- Results are cached on your computer for 30 days per product. **Re-read** reads the images again.
- Turn it off with **Auto-read pack images** in the options page (toolbar icon, then **Open feedback and export**). When it is off, nothing is downloaded until you click **Read pack images** or **Compare with pack**. **Auto-compare with pack** is a separate option, off by default.
OCR limits: English only; no nutrition tables are read from images; A+ images are read only if they are also in the gallery; small, curved or low-contrast print gives errors ("Matodextrin"); two-column labels can mix columns.
## What it checks
The rules follow the Food Safety and Standards (Advertising and Claims) Regulations, 2018, FSSAI compendium Version IV (14.12.2022). The panel shows the exact citation next to each rule.
| Claim | Rule used |
|---|---|
| No added sugar | Reg 6(1)(a)(i)-(iv) and 6(1)(b). Added sugars (sugar, jaggery, honey, syrups, glucose and similar), sugar-containing ingredients (jam, sweetened chocolate) and sugar substitutes such as fruit paste, powder and juice concentrate are a possible mismatch. Whole dried fruit (raisins, dates and similar) is not, because naturally present sugars are allowed if the label says "CONTAINS NATURALLY OCCURRING SUGARS"; a note says when the page text does not show that statement. |
| No preservatives | Reg 6(3), by functional class (sorbates, benzoates, sulphites, nitrites, propionates and others) |
| No added salt | Reg 6(2) |
| Nutrient claims (protein, fat, saturated fat, trans fat, sugars, sodium, energy, fibre) | Schedule I (synonyms in Schedule II). Checked only when the value is on the page. |
## Limits (read these first)
- **Amazon.in only**, product pages only (see Supported product URLs).
- **Descriptions can cover other variants.** A claim found only in the description or A+ text gets a caution; check the pack.
- **Nutrition is often missing.** Amazon shows nutrition values as text on only some pages. Nutrient claims are checked only when the value, stated per 100 g (or per 100 ml), is on the page. Otherwise it shows "Cannot check: nutrition not on page". It never guesses, and it does not read nutrition from images.
- **Some claims cannot be checked from text.** Gluten free, lactose free, probiotic, low GI, omega-3, DHA and cholesterol claims need a lab test, so they always show "Cannot check".
- **Page and seller data may be wrong or incomplete.** The extension checks what the page says, and what OCR reads from the images. Always check the pack photo.
- **Not legal advice.** A "Possible mismatch" is a prompt to look closer, not a finding that anyone broke a rule.
- **"No refined sugar" is a different claim** from "no added sugar". Date paste or jaggery under a "no refined sugar" claim is not a mismatch, so the extension shows nothing for it.
- **"No artificial preservatives" is treated like "no preservatives".** Natural preservatives are not told apart.
- **Protein uses an assumed reference person.** The regulation names none. ICMR-NIN 2020 gives about 46 g a day for an adult woman and about 54 g for an adult man. A possible mismatch is shown only when the protein fails on every basis at 46 g (the benefit of the doubt). A product that passes at 46 g but fails at 54 g gets a "Borderline" note. Any one passing basis (per 100 g, per 100 ml or per 100 kcal) makes the claim compliant.
- **Sweeteners are an information note, never a mismatch.** For sugar claims, a sweetener or polyol (sucralose, aspartame, acesulfame K, stevia, INS 950 to 968, maltitol, sorbitol, erythritol and similar) is shown as "Contains sucralose (a sweetener, not a sugar; compliant)".
## Privacy
When a claim is found and the page has no ingredients text (and **Auto-read pack images** is on in options), or when you click **Compare with pack** (or turn on **Auto-compare with pack**), the extension downloads the product's own images from Amazon's image server to read them on your computer. You can turn this off in options. Nothing is sent anywhere else.
Feedback you choose to save stays in this browser's extension storage until you export or delete it. Click **Wrong flag?** under a Possible mismatch or Note to save a short record (it includes where the claim was found and whether OCR was used). **Export JSON** in the options page downloads a file. Nothing is uploaded.
### Permissions
| Permission | Why |
|---|---|
| `storage` | Saves your feedback, the Auto-read setting and the OCR cache (30 days, at most 200 products) in this browser. |
| `offscreen` | Runs the OCR engine in a hidden extension page, because a service worker cannot run it and the engine must not run inside the Amazon page. |
| Host `https://m.media-amazon.com/images/*` | Downloads the product gallery images that the page already shows. No other host. Requests are sent without cookies, redirects are refused, and every URL is checked against `https://m.media-amazon.com/images/I/<file>.jpg/.png/.webp` before download. |
| Content script on `www.amazon.in`, `amazon.in`, `m.amazon.in` | Reads product pages. Cart, checkout, sign-in, account, orders, wishlist, search and deals pages are excluded in the manifest and again in the script. |
The extension pages' Content Security Policy allows `'wasm-unsafe-eval'` so that the bundled OCR engine (WebAssembly) can run, and allows network connections only to `https://m.media-amazon.com/images/`. There is no `unsafe-eval`, no remote code and no `web_accessible_resources`.
## Third-party software
`extension/vendor/ocr/` contains, unchanged:
- Tesseract.js 7.0.0 (`tesseract.min.js`, `worker.min.js`), Apache-2.0, `LICENSE.tesseract.js.txt`.
- tesseract.js-core 7.0.0 (the relaxed-SIMD and SIMD LSTM WebAssembly builds), Apache-2.0, `LICENSE.tesseract.js-core.txt`.
- The English "fast" model from tessdata_fast (`fast/eng.traineddata`), Apache-2.0, `LICENSE.tessdata.txt`.
Versions, sizes and sha256 hashes are in `extension/vendor/ocr/SOURCE.json`. The OCR files are 12.1 MB; the whole `extension/` folder is 12.3 MB (about 5.0 MB zipped).
## For developers
Needs Node 24. `npm install` once, then:
| Command | What it does |
|---|---|
| `npm run sync` | Copies `rules.mjs` from the `ClaimCheck-audit` project (sibling folder `off-claims` in the author's workspace) into `src/vendor/` and records its commit in `src/vendor/rules.SOURCE.json`. Never edit the copy by hand. |
| `npm run build` | Builds `extension/content.js`, `background.js`, `offscreen.js`, `options.js` and `popup.js` from `src/`. Fails if a banned token such as `innerHTML` appears. `fetch(` is allowed only in `src/ocr-image-loader.mjs`, which checks the image allowlist at run time. |
| `npm run vendor-ocr` | Copies the pinned Tesseract.js files from `node_modules` (and the tessdata_fast English model, checked by sha256) into `extension/vendor/ocr/`, with licences and `SOURCE.json`. |
| `npm test` | Builds, then runs the `node --test` unit and jsdom tests. |
| `npm run test:e2e` | Loads the extension in the installed Edge and Chrome and checks synthetic pages served through `context.route`. Pack images are drawn at test time and served through the browser's CDP Fetch domain; `m.media-amazon.com` is mapped to an unresolvable address so nothing reaches Amazon. |
| `npm run fixtures` | Rewrites the synthetic test pages in `tests/fixtures/amazon/`. |
OCR parameters live in `src/ocr-config.mjs` (`OCR_CONFIG`): `maxImages` 6, `scanOrder` 1, 2, 3, 4, 5, 0, `totalMs` 20000, `perImageMs` 10000, pass 1 at 1500 px long side, pass 2 at 2000 px only when pass-1 mean confidence is below 60, `negativeClaimMinConfidence` 70, worker ended after 60 s idle, cache 30 days. They were set from a benchmark on six live products.
Test pages in `tests/fixtures/` are **synthetic**: invented products, brands and ASINs (`B0SYNTH...`, `B000000000`) that copy the page structure. They hold no Amazon page text.
## Attribution
- The rules come from the ClaimCheck-audit project (<https://github.com/AnirudhKaushik0211/ClaimCheck-audit>, MIT). The source commit is recorded in `src/vendor/rules.SOURCE.json`; the full rule text is in its `docs/RULES.md`.
- OCR: Tesseract.js and tessdata, Apache-2.0 (see Third-party software).
- The shipped `extension/` folder contains no Open Food Facts data and no Amazon data.
## Licence
MIT for ClaimCheck. See `LICENSE`. Bundled third-party files keep their own licences.
