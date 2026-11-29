<div align="center">

# ClaimCheck

**Checks food-label claims on Amazon.in against India's FSSAI rules, on the product page.**

<img src="docs/screenshots/mismatch-no-added-sugar.png" alt="ClaimCheck panel on a synthetic product page: possible mismatch, the label says No Added Sugar and the ingredients list jaggery" width="560">

`FSSAI rules, clause-cited` · `Reads pack photos on-device` · `Nothing leaves your browser`

**[Install](#install)** · **[See audit results](https://anirudhkaushik0211.github.io/ClaimCheck-audit/)** · [Rules](https://github.com/AnirudhKaushik0211/ClaimCheck-audit/blob/main/docs/RULES.md) · [Changelog](CHANGELOG.md)

Chrome and Edge · Latest: 0.3.5 · Screenshots use invented products.

</div>

## Who it helps
- **Shoppers watching sugar:** is "no added sugar" true, or is jaggery on the list?
- **Vegans:** spot whey, ghee, honey or gelatin behind a "vegan" claim.
- **Parents:** check "no preservatives" against the ingredients.
- **Fitness buyers:** test "high protein" against the 20%-of-RDA rule.
- **Catalogue, compliance and research teams:** audit listings against the pack.

## What it checks
| Claim family | Rule | Example finding |
|---|---|---|
| Nutrient claims (high protein, low fat, sugar free, source of fibre, trans fat free, low sodium) | FSSAI Schedule I | Protein is under 20% of RDA per 100 g |
| No added sugar, salt or preservatives | Reg 6 | Jaggery listed under "No Added Sugar" |
| Vegan | Vegan Foods Regulations 2022 | Whey listed under "100% Vegan" |
| Natural, pure, fresh | Schedule V | "Pure" on a compound food |
| Organic | Organic Foods Regulations 2017 | Always "cannot check from text" |

Every finding cites the clause.

## How it works
1. **Reads the page.** Title, bullets, product-details rows, description and A+ text.
2. **Checks the rules.** If the page lacks ingredients or nutrition, it reads the pack photos on your computer.
3. **Shows a verdict with the clause.** Possible mismatch, note, ✓ no conflict, or cannot check.

<p>
<img src="docs/screenshots/vegan-inconsistency.png" alt="ClaimCheck panel on a synthetic page: apparent inconsistency, the label says vegan and the ingredients list whey" width="270">
<img src="docs/screenshots/checks-passed.png" alt="ClaimCheck panel on a synthetic page: checks passed" width="270">
<img src="docs/screenshots/nutrition-from-pack.png" alt="ClaimCheck panel on a synthetic page: nutrition table read from the pack photo" width="270">
</p>

## Privacy
No account, no server, no telemetry. The only request is a download of the product's own images from Amazon's image server, read on your computer.

## Limits
- Text and OCR only. OCR misses tiny print: about 27% of nutrition labels in a 40-product check were too small to read.
- Seller data may be wrong. Findings are "apparent inconsistencies", not legal advice.
- No accuracy rate is published. The held-out pilot (34 AI-assisted labels) is too small for one.
- Details are under "Limits in detail" below.

## How it was made
Specified by Anirudh Kaushik (product, rules and evaluation); implemented with AI coding agents.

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
The extension reads the product's gallery images only on product pages where it found a claim. It reads them when the page leaves something open (no ingredients text, a nutrient claim with no value on the page, or the "contains naturally occurring sugars" statement for a "no added sugar" claim) and, with **Auto-compare with pack** on (the default), to compare the page and pack ingredients. One job per tab does all of these: it reads the images one at a time, in the order 2nd, 3rd, 4th, 5th, 6th, then 1st (the first is usually the front of the pack), and stops when it has found everything it was looking for, or after 6 images or about 20 seconds. The panel shows "Reading pack images..." (or "Checking pack...") with a **Cancel** button, and fills in results as they arrive.
- Images are downloaded at the largest useful size: the size code in the image address (for example `._SL1000_.`) is changed to `._SL1500_.`. Amazon never enlarges past the original.
- **Ingredients list:** an "Ingredients:" heading (common OCR misreadings such as "lngredients" are accepted) followed by one or more items. The list ends at the end of the sentence, at a line break that does not continue the list, or at the next label heading (Store, Mfd, Mkt, Net, Nutrition, Allergen, Best before, Use by, Customer care, FSSAI, Lic). "Ingredients" with no colon, as on marketing banners, is not a list.
- **Nutrition table:** a "Nutrition(al) Information" or "Nutrition Facts" table with a "Per 100 g" or "Per 100 ml" column. Only rows read clearly are used: the line must be read with confidence 70 or more, the number needs a unit (g, mg, mcg, kcal or kJ; "0" and "Nil" need none), and the value must be plausible. Rows that repeat with different values, or a part larger than its whole (saturated fat above total fat), are dropped. The per-serve column is shown only when its numbers have a unit; a bare number there is a % RDA and is ignored. The rows are shown in a table "Nutrition from pack (read by OCR - check the photo)", next to the page value when the page has one ("differs" when they disagree by more than about 5%).
- When a page has no per 100 g value for a nutrient claim, a clearly read pack row is fed into the same rules. A pass is "Consistent with claim (read from pack - check the photo)". A fail is "Possible mismatch (from image)". An unclear table leaves the claim at "Cannot check".
- **Small text:** when an image's text is small (median word height under 14 px) or read with low confidence, it is read once more, cropped to the main text block and enlarged 2 to 3 times.
- **Quick read** comes first. If the engine was not confident about the ingredients image, it is read again at a larger size in the background and the panel updates in place to **Refined read**.
- Results from images are labelled "Read from pack image (OCR) - may contain errors", show the recognised text so you can check it, and can at most be "Possible mismatch (from image)". When the image text was read with low confidence, a claim is shown as "Could not verify" rather than "No conflict found".
- If no ingredients list is found within about 20 seconds or 6 images, it says "Could not find an ingredients list in pack images - could not verify". It never says "no mismatch" in that case.
- **Compare with pack.** When the page has ingredients text, every pack read also compares the two lists word by word, at no extra cost. With **Auto-compare with pack** turned off and nothing else to read, a **Compare with pack** button does it on click. When the lists agree the panel says "Ingredients match pack (read by OCR - check the photo)". If they differ (at least two ingredient words, or one sugar, syrup, honey, jaggery or preservative term on one side only), a separate alert says "Page and pack ingredients differ (read by OCR - check the photo)" and lists the words on each side, with the gallery image it came from. This is not a rules finding. The rules always use the page text first. Brackets of every kind, mismatched brackets and percentages are ignored, and sub-ingredients are compared one by one. The two lists are called different only when the pack read looks complete: it reached the end of the list (a full stop, or a following Contains, Allergen, Store, Nutrition or Mfd/Mkt line) and covers at least about 60% of the page list. Otherwise the panel says "Pack ingredients read only in part; not compared" and lists no page-only words; an ingredient found on the pack but not on the page still raises the alert.
- **"Contains naturally occurring sugars."** For a "no added sugar" claim whose ingredients have naturally sugary items, all the text read from the gallery is searched for this statement (allowing up to 2 OCR errors per word). If found, the note says "Pack shows ..." with the image. If every image was read and it was not found, the note says so; OCR can miss small text. It stays a note, never a mismatch.
- Results are cached on your computer for 30 days per image, so a second visit downloads nothing. **Re-read** reads the images again.
- **How the two options combine.** **Auto-read pack images** covers reads that validate claims: nutrition for nutrient claims the page cannot check, the ingredients fallback, and the "contains naturally occurring sugars" search. **Auto-compare with pack** covers reads whose only purpose is the page-versus-pack ingredients comparison. Both on: one job looks for everything. Auto-read off, Auto-compare on: the job looks for the ingredients list only and stops when it is found (a nutrition table or disclaimer that happens to be on that same image is still shown). Auto-read on, Auto-compare off: validation only. Both off: nothing is read until you click.
- Turn it off with **Auto-read pack images** and **Auto-compare with pack** in the options page (toolbar icon, then **Open feedback and export**). With both off, nothing is downloaded until you click **Read pack images** or **Compare with pack**.
- **Cost:** on a page with a claim, expect a few image downloads (about 100 to 200 KB each, at most 6) and up to about 20 seconds of computer time in the background, once per product.
OCR limits: English only; A+ images are read only if they are also in the gallery; small, curved or low-contrast print gives errors ("Matodextrin") or is not read at all. A back label that fills only a narrow strip of a 1000 px bottle photo is often too small to read, even enlarged: the panel then keeps "Cannot check" and says no table was read. Two-column labels can mix columns; rows are kept only when the label and number sit together on one clear line.
## Rules in detail
The rules follow the Food Safety and Standards (Advertising and Claims) Regulations, 2018, FSSAI compendium Version IV (14.12.2022). The panel shows the exact citation next to each rule.
| Claim | Rule used |
|---|---|
| No added sugar | Reg 6(1)(a)(i)-(iv) and 6(1)(b). Added sugars (sugar, jaggery, honey, syrups, glucose and similar), sugar-containing ingredients (jam, sweetened chocolate) and sugar substitutes such as fruit paste, powder and juice concentrate are a possible mismatch. Whole dried fruit (raisins, dates and similar) is not, because naturally present sugars are allowed if the label says "CONTAINS NATURALLY OCCURRING SUGARS"; a note says when the page text does not show that statement. |
| No preservatives | Reg 6(3), by functional class (sorbates, benzoates, sulphites, nitrites, propionates and others) |
| No added salt | Reg 6(2) |
| Nutrient claims (protein, fat, saturated fat, trans fat, sugars, sodium, energy, fibre) | Schedule I (synonyms in Schedule II). Checked when the value per 100 g or 100 ml is on the page, or read clearly from a pack-image nutrition table. |
| Vegan | FSS (Vegan Foods) Regulations, 2022 (compendium Version I): Reg 2(1)(a) definition, Reg 3(4) unintended presence, Reg 4(2) logo. An animal-derived ingredient is an apparent inconsistency. "May contain milk" and additives of unknown origin (INS 471/472, L-cysteine, flavours, vitamin D3) are notes. The vegan logo and animal testing are "Cannot check". |
| Natural, pure, fresh | Advertising and Claims Regulations, Schedule V items 1 to 3. "Natural" is for single foods; a composite food may say "made from natural ingredients" if every ingredient qualifies. "Pure" is for single-ingredient foods; compound foods may say "made with pure ingredients". "Natural goodness", "naturally better" and "nature's way" are barred. "Fresh" is a note at most. A brand name containing the word is a note (Reg 4(7)). |
| Traditional, original, authentic, genuine, real | Schedule V items 4 to 6. Always "Cannot check": they need a label explanation, 30 years of use or an unchanged formulation. |
| Organic | FSS (Organic Foods) Regulations, 2017 (compendium Version II): Reg 4(1) NPOP or PGS-India, Reg 4(2) small producers exempt, Reg 5(1) labelling. Always "Cannot check", never a mismatch. |
| Cholesterol free / low cholesterol | Schedule I item 3: at most 5 mg per 100 g (free) or 20 mg per 100 g (low; 10 mg per 100 ml for liquids). Only the declared cholesterol value is compared. |
Also covered:
- **Non-addition claims:** no added sugar, no added salt, no preservatives (rows above).
- **Nutrient claims:** read from the page (title numbers are not used; tables and lines in A+ content and the description are), else from the pack-image nutrition table, marked "read from pack".
- **Page versus pack ingredients:** compared whenever the pack is read, with the partial-read rule above.
- **Reg 6(1)(b) statement:** for "no added sugar" with naturally sugary ingredients, the pack images are searched for "Contains naturally occurring sugars".
- **Cross-contact:** "may contain" is a note for vegan claims.
### Panel groups
Possible mismatches and apparent inconsistencies first, then notes, then consistent claims, then claims still being checked ("Checking pack images..."). Two collapsed groups follow: **Minor notes** and **Not checkable from page text**. Each claim has a **Why / rule used** line with the rule and its citation.
## Limits in detail
- **Amazon.in only**, product pages only (see Supported product URLs).
- **Descriptions can cover other variants.** A claim found only in the description or A+ text gets a caution; check the pack.
- **Nutrition is often missing.** Amazon shows nutrition values as text on only some pages. Nutrient claims are checked only when the value, stated per 100 g (or per 100 ml), is on the page. If the page has none, the pack images are read for a nutrition table; if no row is read clearly it shows "Cannot check: nutrition not on page". It never guesses.
- **Some claims cannot be checked from text.** Gluten free, lactose free, probiotic, low GI, omega-3 and DHA claims need a lab test, so they always show "Cannot check". Cholesterol needs a declared value; without one it shows "Cannot check".
- **Page and seller data may be wrong or incomplete.** The extension checks what the page says, and what OCR reads from the images. Always check the pack photo.
- **Not legal advice.** A "Possible mismatch" is a prompt to look closer, not a finding that anyone broke a rule.
- **Vegan, natural, pure, fresh and organic are judged from text only.** Animal testing, the vegan logo, organic certification and the organic logo cannot be seen, so they show "Cannot check". An additive such as INS 471 may be plant or animal; it is a note. Ingredient matching is English only, so a transliterated or misspelt animal ingredient can be missed. Where a rule is ambiguous the softer result is used ("plant-based" is a note, "fresh" is a note, a word that is only part of a brand name is a note).
- **"No refined sugar" is a different claim** from "no added sugar". Date paste or jaggery under a "no refined sugar" claim is not a mismatch, so the extension shows nothing for it.
- **"No artificial preservatives" is treated like "no preservatives".** Natural preservatives are not told apart.
- **Protein uses an assumed reference person.** The regulation names none. ICMR-NIN 2020 gives about 46 g a day for an adult woman and about 54 g for an adult man. A possible mismatch is shown only when the protein fails on every basis at 46 g (the benefit of the doubt). A product that passes at 46 g but fails at 54 g gets a "Borderline" note. Any one passing basis (per 100 g, per 100 ml or per 100 kcal) makes the claim compliant.
- **Sweeteners are an information note, never a mismatch.** For sugar claims, a sweetener or polyol (sucralose, aspartame, acesulfame K, stevia, INS 950 to 968, maltitol, sorbitol, erythritol and similar) is shown as "Contains sucralose (a sweetener, not a sugar; compliant)".
## Privacy and permissions
On a product page where a claim is found, the extension downloads up to 6 of the product's own gallery images from Amazon's image server and reads them on your computer (with the default options; see Reading pack images). It does not do this on pages with no claim. You can turn it off in options. Nothing is sent anywhere else.
Feedback you choose to save stays in this browser's extension storage until you export or delete it. Click **Wrong flag?** under a Possible mismatch or Note to save a short record (it includes where the claim was found and whether OCR was used). **Export JSON** in the options page downloads a file. Nothing is uploaded.
### Permissions
| Permission | Why |
|---|---|
| `storage` | Saves your feedback, the two OCR settings and the OCR cache (text read from each image, 30 days, at most 200 entries) in this browser. |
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
OCR parameters live in `src/ocr-config.mjs` (`OCR_CONFIG`): `maxImages` 6, `scanOrder` 1, 2, 3, 4, 5, 0, `totalMs` 20000, `perImageMs` 10000, pass 1 at 1500 px long side, pass 2 at 2000 px only when pass-1 mean confidence is below 60, a retry (pass 3) cropped to the largest text block and enlarged 2 to 3 times (at most 3000 px) when the median word height is under 14 px or confidence is below 60, `negativeClaimMinConfidence` 70, `nutritionMinConfidence` 70 per table line, worker ended after 60 s idle, cache 30 days per image. They were set from a benchmark on six live products.
Test pages in `tests/fixtures/` are **synthetic**: invented products, brands and ASINs (`B0SYNTH...`, `B000000000`) that copy the page structure. They hold no Amazon page text.
## Attribution
- The rules come from the ClaimCheck-audit project (<https://github.com/AnirudhKaushik0211/ClaimCheck-audit>, MIT). The source commit is recorded in `src/vendor/rules.SOURCE.json`; the full rule text is in its `docs/RULES.md`.
- OCR: Tesseract.js and tessdata, Apache-2.0 (see Third-party software).
- The shipped `extension/` folder contains no Open Food Facts data and no Amazon data.
## Licence
MIT for ClaimCheck. See `LICENSE`. Bundled third-party files keep their own licences.

## Version history
Latest: 0.3.5. The full list is in [CHANGELOG.md](CHANGELOG.md).

###  0.3.5
- **Fewer false claims from names and product lists.** A claim word inside a larger name ("palm sugar free", "sugarcane", "sugar crash", a brand called "Sugar Free"), a list of products ("choose from ... varieties", "sugar free or regular"), a brand-story or comparison block in A+ content, or a pack size ("Pack of 100g") is no longer read as a claim or a nutrition value. Long lists show the first 3 terms, then "+N more". Rules are unchanged; nothing new is sent anywhere.
###  0.3.4
- **Popup links to the project website and GitHub.** The toolbar popup shows one small line under the button: "Project website · Source on GitHub · v0.3.4". No new permissions.
###  0.3.3

- **Clearer finding messages: label says X vs page shows Y, with the rule in one line.** Each finding now reads "Label says 'Natural' (Title) — but this is a composite food with 25 ingredients.", then the rule in plain words, then "Check the pack photo." with one caveat when it applies (description-only or OCR). The generic "may have an explanation" sentence is gone. Rules are unchanged.

###  0.3.2
- **No false "differ" alert from a partly read pack list.** Ingredient lists with nested brackets (`( )`, `[ ]`, `{ }`) and percentages are compared ingredient by ingredient. The alert needs a pack read that reached the end of the list and covers about 60% of the page list, or an ingredient on the pack that the page lacks. A partly read list shows "Pack ingredients read only in part; not compared".
- **Claims no longer stick on "Reading pack images".** A pending claim shows "Checking pack images..." under its own headline, then its final state.
- **A title number such as "25g High Protein" is not used as nutrition.** It is shown as context. Nutrition tables and "Protein 25 g per 100 g" lines in A+ content and the description are read.
###  0.3.1
- **Clearer panel: verdict first, unverifiable items grouped.** Each claim shows one headline (the strongest real result). Claims that can only be "Cannot check" (organic, traditional, lab-only claims, nutrient claims with no value) sit in a collapsed "Not checkable from page text" group that remembers its state. Rule text and citation are under "Why / rule used". The badge now reads, for example, "1 possible mismatch", "2 notes", "✓ 3 checks passed" or "Nothing checkable".
###  0.3.0
- **Vegan, natural / pure / fresh and organic claims** are now checked. A vegan claim next to an animal-derived ingredient, a composite food called "natural" and a compound food called "pure" are shown as an "Apparent inconsistency", each with the rule in one line. Organic claims always show "Cannot check" (certification is not visible in page text). See "Rules in detail" and "Limits in detail".
###  0.2.1
- **Nutrition from pack images.** When a nutrient claim (trans fat, cholesterol, fat, saturated fat, sugars, sodium, energy, protein, fibre) cannot be checked from the page, the extension looks for a "Nutrition(al) Information" table in the pack images and uses the per 100 g (or per 100 ml) rows it reads clearly. A passing value shows "Consistent with claim (read from pack - check the photo)" with the text it read and a link to the image.
- **Cholesterol claims are checked** when a cholesterol value is declared on the page or read from the pack.
- **Single-ingredient packs** ("Ingredients: Cold Pressed Sunflower Oil") are now found in pack images.
- **Page and pack ingredients are compared automatically** whenever the pack is read, and **Auto-compare with pack** is now on by default. The panel shows "Ingredients match pack" or "Page and pack ingredients differ".
- **"Contains naturally occurring sugars"**: for a "no added sugar" claim, the pack images are searched for this statement.
- Clearer panel wording: sources are separated with " · ", and the footer names the rules as "ClaimCheck rules" plus a short hash.
###  0.2.0
- **Claims from the whole product page**, with the source of each claim shown in the panel.
- **Any product URL with an ASIN**, on www.amazon.in, amazon.in and m.amazon.in, and re-checks when the page switches product without a reload.
- **Reads pack images (OCR)** when a claim is found but the page has no ingredients text, and compares the pack with the page text. This runs on your computer with a bundled engine. It can be turned off in the options page.

## More projects by Anirudh

- **listing-mismatch**: Catches product listings whose photo contradicts the text. [Site](https://anirudhkaushik0211.github.io/listing-mismatch/) · [GitHub](https://github.com/AnirudhKaushik0211/listing-mismatch)
- **ListingCheck**: Flags product-listing contradictions that lead to returns. [Site](https://anirudhkaushik0211.github.io/ListingCheck-extension/)

---

Built by Anirudh Kaushik, Account Consultant at Amazon, working on catalogue quality. [LinkedIn](https://www.linkedin.com/in/anirudh-kaushik0211/)  
<sub>Personal project. Not affiliated with, endorsed by, or using any data from Amazon.</sub>
