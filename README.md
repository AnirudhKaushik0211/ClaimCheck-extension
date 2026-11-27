# ClaimCheck for Amazon.in
A browser extension for Chrome and Edge. On an Amazon.in product page it reads the title, the feature bullets and the ingredients text already on the page. If the page makes a food claim ("No Added Sugar", "No Preservatives", "High Protein", "Low Fat", "Sodium Free", "Source of Fibre" and others), it compares the claim with the ingredients and shows a small badge in the bottom-right corner. Click the badge to see what it found.

Example: `Possible mismatch: label says 'No Added Sugar', ingredients list 'jaggery'. Check the pack photo.`

**Nothing leaves your browser.** No account, no server, no telemetry, no network calls.

Results of running the same rules over Indian products in Open Food Facts: <https://anirudhkaushik0211.github.io/ClaimCheck-audit/>

## Install
The extension is not on any store. You load it from a folder, in two minutes.

1. On this GitHub page click **Code**, then **Download ZIP**. Unzip it somewhere you will keep it (the browser reads the folder each time it starts, so do not delete it).
2. Chrome: open `chrome://extensions`. Edge: open `edge://extensions`.
3. Switch on **Developer mode** (top right in Chrome, left menu in Edge).
4. Click **Load unpacked**.
5. Choose the `extension` folder inside the unzipped folder.
6. Open any product page on amazon.in. The badge appears bottom-right when the page makes a claim.

To remove it, click **Remove** on the same extensions page.

## What it checks
The rules follow the Food Safety and Standards (Advertising and Claims) Regulations, 2018, FSSAI compendium Version IV (14.12.2022). The panel shows the exact citation next to each rule.

| Claim | Rule used |
|---|---|
| No added sugar | Reg 6(1)(a)(i)-(iv) and 6(1)(b). Added sugars (sugar, jaggery, honey, syrups, glucose and similar), sugar-containing ingredients (jam, sweetened chocolate) and sugar substitutes such as fruit paste, powder and juice concentrate are a possible mismatch. Whole dried fruit (raisins, dates and similar) is not, because naturally present sugars are allowed if the label says "CONTAINS NATURALLY OCCURRING SUGARS"; a note says when the page text does not show that statement. |
| No preservatives | Reg 6(3), by functional class (sorbates, benzoates, sulphites, nitrites, propionates and others) |
| No added salt | Reg 6(2) |
| Nutrient claims (protein, fat, saturated fat, trans fat, sugars, sodium, energy, fibre) | Schedule I (synonyms in Schedule II). Checked only when the value is on the page. |

## Limits (read these first)
- **Amazon.in only.** It runs on product pages (`/dp/...` and `/gp/product/...`) and nowhere else.
- **Text only.** It does not read images. If the ingredients are only in a picture, it says "No ingredients text on this page".
- **Nutrition is often missing.** Amazon shows nutrition values as text on only some pages. Nutrient claims are checked only when the value, stated per 100 g (or per 100 ml), is on the page. Otherwise it shows "Cannot check: nutrition not on page". It never guesses.
- **Some claims cannot be checked from text.** Gluten free, lactose free, probiotic, low GI, omega-3, DHA and cholesterol claims need a lab test, so they always show "Cannot check".
- **Page and seller data may be wrong or incomplete.** The extension checks what the page says, not what is on the pack. Always check the pack photo.
- **Not legal advice.** A "Possible mismatch" is a prompt to look closer, not a finding that anyone broke a rule.
- **"No refined sugar" is a different claim** from "no added sugar". Date paste or jaggery under a "no refined sugar" claim is not a mismatch, so the extension shows nothing for it.
- **"No artificial preservatives" is treated like "no preservatives".** Natural preservatives are not told apart.
- **Variant switches are not re-checked.** If you switch size or flavour on the page without a reload, reload the page.
- **Protein uses an assumed reference person.** The regulation names none. ICMR-NIN 2020 gives about 46 g a day for an adult woman and about 54 g for an adult man. A possible mismatch is shown only when the protein fails on every basis at 46 g (the benefit of the doubt). A product that passes at 46 g but fails at 54 g gets a "Borderline" note. Any one passing basis (per 100 g, per 100 ml or per 100 kcal) makes the claim compliant.
- **Sweeteners are an information note, never a mismatch.** For sugar claims, a sweetener or polyol (sucralose, aspartame, acesulfame K, stevia, INS 950 to 968, maltitol, sorbitol, erythritol and similar) is shown as "Contains sucralose (a sweetener, not a sugar; compliant)".

## Privacy
The extension asks for one permission, `storage`, to keep the feedback you choose to save in this browser's extension storage. The feedback stays there until you export or delete it. Click **Wrong flag?** under a Possible mismatch or Note to save a short record. To see or export the records, click the ClaimCheck toolbar icon, then **Open feedback and export**. **Export JSON** downloads a file. Nothing is uploaded.

The content script runs only on `https://www.amazon.in/dp/*`, `https://www.amazon.in/*/dp/*` and `https://www.amazon.in/gp/product/*`.

## For developers
Needs Node 24. `npm install` once, then:

| Command | What it does |
|---|---|
| `npm run sync` | Copies `rules.mjs` from the `ClaimCheck-audit` project (sibling folder `off-claims` in the author's workspace) into `src/vendor/` and records its commit in `src/vendor/rules.SOURCE.json`. Never edit the copy by hand. |
| `npm run build` | Builds `extension/content.js`, `options.js` and `popup.js` from `src/`. Fails if a banned token such as `innerHTML` or `fetch(` appears. |
| `npm test` | Builds, then runs the `node --test` unit and jsdom tests. |
| `npm run test:e2e` | Loads the extension in the installed Edge and Chrome and checks fixtures served through `context.route`. |
| `npm run fixtures` | Rewrites the synthetic test pages. |

Test pages in `tests/fixtures/amazon/` are **synthetic**: invented products, brands and ASINs that copy the page structure (`#productTitle`, `#feature-bullets`, `#important-information`, `#detailBullets_feature_div`). They hold no Amazon page text.

## Attribution
- The rules come from the ClaimCheck-audit project (<https://github.com/AnirudhKaushik0211/ClaimCheck-audit>, MIT). The source commit is recorded in `src/vendor/rules.SOURCE.json`; the full rule text is in its `docs/RULES.md`.
- The shipped `extension/` folder contains no Open Food Facts data and no Amazon data.

## Licence
MIT. See `LICENSE`.
