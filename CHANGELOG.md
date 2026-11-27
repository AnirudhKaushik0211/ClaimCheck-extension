# Changelog
## 0.2.0
### Added
- Claims are read from the whole product page: title, bullets, product-details rows (Specialty, Diet type, Allergen information, Special feature), description, A+ text and the important-information section (except Ingredients, Directions, Legal disclaimer, Safety information, Indications, Nutrition).
- Each claim shows where it was found ("Title", "Bullets", "Product details: Specialty", "Description", "A+ content", "Important information", "Pack image (OCR)"). The same claim from several places is shown once with all labels. Results are grouped by claim.
- Claims found only in the description or A+ text carry the caution "Descriptions sometimes cover other variants; check the pack."
- Negations, comparisons, questions, disclaimers, claim words inside ingredient lists and health-claim wording ("helps maintain blood cholesterol") are ignored.
- Ingredients text fallback: important information, then description or A+ blocks headed Ingredients, then a product-details row named Ingredients.
- Product pages are found by ASIN in all common URL forms (`/dp/`, `/<name>/dp/`, `/gp/product/`, `/gp/aw/d/`, `/gp/aw/dp/`, `/exec/obidos/ASIN/`, `/o/`, `/product/`, `/<name>/product/`, `?asin=`), on www.amazon.in, amazon.in and m.amazon.in (mobile best effort). Cart, checkout, buy, sign-in, account, orders, wishlist, search, deals and review pages are excluded in the manifest and in the script.
- In-page navigation: when the ASIN in the address bar changes without a reload, the new product is checked once and the badge is replaced.
- Pack-image OCR with a bundled Tesseract.js 7.0.0 (English fast model), run in an offscreen extension page. Automatic when a claim is found and the page has no ingredients text (product-details tables inside the lazy-loaded item details block are now read too); quick read, then a refined read of the same image when confidence is low; Cancel; 30-day cache per product with Re-read; options toggle "Auto-read pack images" (on by default).
- OCR results are labelled "Read from pack image (OCR) - may contain errors", show the recognised text, and can at most be "Possible mismatch (from image)". Low-confidence OCR text never gives "No conflict found".
- Compare with pack: when the page has ingredients text, a Compare with pack button (or the options toggle Auto-compare with pack, off by default) reads the pack list and compares it word by word. A separate, neutral "Page and pack ingredients differ" alert appears when they differ enough; it is not a rules finding.
- Feedback records (schema 2) include the claim's source labels and whether OCR was used. Schema 1 records still load.
### Changed
- Permissions: added `offscreen` and the host permission `https://m.media-amazon.com/images/*`; added a service worker; extension-page CSP allows `'wasm-unsafe-eval'` and connections to that image path only.
- The build's banned-token check runs per module; `fetch(` is allowed only in `src/ocr-image-loader.mjs`, which enforces the image allowlist at run time.
- Feedback export schema is `claimcheck-feedback/2`.
## 0.1.0
- First version: Chrome and Edge MV3 extension for Amazon.in `/dp/` and `/gp/product/` pages. Claims from the title and bullets, ingredients from page text, rules from ClaimCheck-audit (FSSAI Advertising and Claims Regulations 2018, compendium Version IV), Shadow DOM badge, local "Wrong flag?" feedback with JSON export. No network access.
