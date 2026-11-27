# Changelog
## 0.2.1
### Added
- Nutrition from pack images. When a Schedule I nutrient claim (energy, fat, saturated fat, trans fat, sugars, sodium or salt, protein, fibre, cholesterol) has no per 100 g or per 100 ml value on the page, the pack read looks for a "Nutrition(al) Information / Facts" table. Rows are read conservatively against the per 100 g / per 100 ml column only (units g, mg, mcg, kcal, kJ; decimals; "Nil" and "0"); a row is used only when its OCR line has confidence 70 or more and the value is plausible. The values go through the same shared rules as page values, marked "Pack image (OCR)". New result: "Consistent with claim (read from pack - check the photo)", with the recognised row text and a link to the image. A failing value is "Possible mismatch (from image)".
- "Nutrition from pack (read by OCR - check the photo)" table with the rows read clearly, the per-serve column when its numbers carry a unit, and the page value side by side with "differs" when they disagree.
- Cholesterol claims are compared with a declared value (page or pack): at most 5 mg per 100 g for "free", 20 mg per 100 g (10 mg per 100 ml) for "low". Only the cholesterol value is compared.
- Reg 6(1)(b): for a "no added sugar" claim with naturally sugary ingredients, all OCR text from the gallery is searched for "contains naturally occurring sugars" (fuzzy, up to 2 errors per word). The note then says the pack shows it, or that it was not found on the page or the pack images read. Always a note.
- One OCR job per tab collects the ingredients list, the nutrition table and the Reg 6(1)(b) statement together and stops when all wanted items are found or the caps (6 images, about 20 s) are hit. Every OCR result is also used to compare page and pack ingredients, with an "Ingredients match pack" note or the "Page and pack ingredients differ" alert.
- Small text: an image whose median word height is under 14 px, or whose confidence is below 60, is read once more, cropped to Tesseract's largest text block and enlarged 2 to 3 times.
### Changed
- Ingredients hit rule: an "Ingredient(s):" heading (OCR variants accepted) followed by one or more items. Single-ingredient lists count. The list ends at a sentence end, a line break that does not continue the list, or the next label heading (Store, Storage, Mfd, Mkt, Manufactured, Marketed, Net, Nutrition, Allergen, Best before, Use by, Customer care, FSSAI, Lic). A heading with no colon is still not a hit.
- Gallery image URLs are rewritten to the largest useful variant (`._SL1500_.`; `._AC_SL1500_.` is kept) from every source on the page.
- "Auto-compare with pack" is now on by default. It runs only on product pages with a claim, once per product.
- OCR cache is per image id (30 days) instead of per product; a revisit downloads nothing.
- Panel wording: the cholesterol message no longer mentions another data source ("Cannot check: cholesterol needs a declared value ...; none on this page"); rule terms written for the audit data source are adapted to the page; claim sources are joined with " · "; the footer reads "Rules: ClaimCheck rules <first 7 characters of the rules sha256>".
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
