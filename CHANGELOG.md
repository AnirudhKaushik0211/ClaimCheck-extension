# Changelog
## 0.3.5
Text-parsing fixes ported from ListingCheck 0.3.2, so a claim word inside a larger name or a list of products is no longer read as a claim about this product. Local text and OCR only; no new network calls, no new permission, no new buttons. The shared rules (src/vendor/rules.mjs, sha256 c2c05b10...) are unchanged.
### Changed
- Whole-unit reading (new src/units.mjs). "Palm sugar free", "jaggery sugar free", "sugarcane", "sugar alcohols", "sugar crash" and "sugar-coated" no longer give a sugar-free, low-sugar or no-added-sugar claim. A claim phrase must be a whole word.
- Collective and range mentions are skipped: "choose from no sugar, jaggery and honey varieties", "in our range", "sugar free or regular", "sugar free / regular". More comparison words are recognised: "alternative to", "substitute for", "replaces", "similar to", "just like", "tastes like".
- Low-trust A+ content: brand-story modules, carousels and sibling-comparison tables are ignored for claims and nutrition. A plain A+ paragraph and a real nutrition table ("Per 100 g", "Per serving") are still read, and ingredients are still read from A+.
- Numbers attached to units are not nutrition values: "Palm Sugar 100g" gives no sugars value, and "Pack of 100g" or "Net weight 100g" no longer makes a value per 100 g or per serving.
- A brand name that contains a claim word (for example the brand "Sugar Free") is a name, not a sugar-free claim, for non-family claims. Vegan, natural, pure, fresh, provenance and organic are unchanged, and organic is still "cannot check".
- Long lists show the first 3 terms, then "+N more" (was 6 terms and "and N more"). The page-vs-pack difference lists use the same form.
### Not applicable or not adopted
- Colour name, size chart, size dropdown, UK/EU size and W x L items: ClaimCheck reads no colours or sizes.
- Child-ASIN vs parent text: not adopted. ClaimCheck has no variant dimension, and it already stays silent when the item's own text is missing.
### Tests
- New unit tests for each rule, with false-positive and true-positive cases, and two regression fixtures modelled on Farmley B0BSXC1Z63 and palm sugar B09QJLH2QD (titles real, everything else invented).
## 0.3.4
The toolbar popup now links to the project website and GitHub, with the version number. No new permissions; no change to checks or rules.
### Added
- Popup links to the project website and GitHub: one small muted line under the feedback button, "Project website · Source on GitHub · v0.3.4". Links open in a new tab, only the two project URLs are allowed, and they work with the keyboard.
## 0.3.3
Clearer finding messages: label says X vs page shows Y, with the rule in one line. Copy and panel text only; the shared rules (src/vendor/rules.mjs) are unchanged.
### Changed
- **Every finding is now three short lines.** Line 1: "Label says 'Natural' (Title) — but this is a composite food with 25 ingredients." Line 2: the rule in plain words with its clause. Line 3: "Check the pack photo.", plus one caveat only when it applies ("This claim appears only in the description, which sometimes covers other variants." or "Read from the pack image by OCR; it may contain errors."). The tier ("Apparent inconsistency", "Possible mismatch") is a small tag above the sentence.
- Consistent results read "✓ Label says 'X' — no conflict found in the ingredients on this page."; notes read "Note: label says 'X' — ..."; cannot-check results read "Can't check 'X' from page text — ...".
- The generic sentence "This may have an explanation, such as a different variant or a vegan or natural version of the product" is removed everywhere.
- The page-vs-pack alert reads "Page ingredients vs pack image: they differ (read by OCR; check the photo)." with one line on why it matters.


## 0.3.2
Fixes found on a live muesli page: a false "Page and pack ingredients differ" alert, a nutrition claim stuck on "Reading pack images", and a title number read as nutrition. The shared rules (src/vendor/rules.mjs) are unchanged.
### Fixed
- **Ingredient lists with nested brackets.** `( )`, `[ ]` and `{ }` are now one kind of bracket, a closing bracket of another kind ("(Rolled Oats, Ragi Flakes}") is accepted, a stray closer is ignored, and percentages ("(34%)", "Cocoa Powder (6%)") are dropped. Sub-ingredients are compared one by one. A group heading with a sub-list ("Protein Blend (25%) {Soy Protein, Whey}") is never reported as missing, and a last fragment cut by an ellipsis is dropped. Stray brackets no longer appear in the lists of differences.
- **Partial pack reads no longer raise "Page and pack ingredients differ".** A pack read counts as complete only when it reached the end of the list (a full stop, or a following section such as Contains, Allergen, Store, Nutrition, Mfd/Mkt) and covers at least about 60% of the page's ingredient terms. On a complete read the old trigger is unchanged (two or more unmatched ingredient words, or one sugar, syrup, honey, jaggery or preservative term on one side only). On a partial read page-only terms are never listed or counted; terms found on the pack but not on the page still raise the alert. A partial read shows a neutral line, "Pack ingredients read only in part; not compared", and never "Ingredients match pack".
- **A nutrient claim no longer sticks on "Reading pack images".** While the pack read runs, the claim sits under its own headline ("Checking pack images..."), and the badge reads "Checking pack images...", instead of under "Not checkable from page text". If the job is still open shortly after its 20 second cap, it is closed. Every claim then shows its final state: the result, "No nutrition table was read clearly from the pack images", or "Pack images could not be read".
- **A title number is not nutrition.** "25g" next to "High Protein" in the title is usually per serving or per pack. It is not used as a value; the panel shows `Title mentions "25g"; basis not stated` under the claim.
### Added
- **Nutrition in A+ content and the description.** Tables in A+ content, the product description and key-value tables, and lines such as "Protein 25 g per 100 g", are read as page nutrition when they state a per 100 g or per 100 ml value. Table cells are now separated by a space when page text is read.
- "No refined sugar" is still a different claim and never a mismatch; "High Fibre" is detected and handled like "High Protein".
## 0.3.1
Clearer panel: verdict first, unverifiable items grouped. No change to the rules or to what is flagged.
### Changed
- One headline per claim: the strongest real result (possible mismatch or apparent inconsistency, then note, then "No conflict found"). Parts that page text can never settle (the vegan logo, the animal-testing rule, organic certification) are now a small line under the headline, "Not checkable from text: ...", instead of the headline.
- Panel order: possible mismatches, notes, consistent claims, then two collapsed groups: "Minor notes" (for example "natural antioxidants" on a composite food, or a compliant sweetener) and "Not checkable from page text (N)". The second group holds claims whose only result is "Cannot check" (organic, traditional/original/authentic, lab-only claims, nutrient claims with no value found). It stays collapsed and remembers whether you opened it (stored in chrome.storage.local).
- The rule text and its citation moved into a collapsed "Why / rule used" line under each claim.
- The badge shows a summary of the strongest result: "1 possible mismatch", "2 notes", "✓ 3 checks passed", "1 minor note", or "Nothing checkable". It no longer says "cannot check" when any claim has a real result.

## 0.3.0
### Added
- Three claim families, read from the title, bullets, product details, description and A+ text like every other claim, and judged from the ingredient text:
  - **Vegan** ("vegan", "100% vegan", "Diet type: Vegan", and "plant-based" as a note only). An animal-derived ingredient (milk, whey, casein, lactose, butter, ghee, cream, cheese, curd, paneer, khoa, egg, honey, beeswax, gelatin, collagen, fish, meat, lard, shellac, carmine, isinglass, lanolin) is an "Apparent inconsistency". A "may contain milk" advisory, INS 471/472, L-cysteine, flavours and vitamin D3 are notes ("could be animal-derived; check with the brand"). Plant items such as cocoa butter, coconut milk and eggplant are not matched. The vegan logo and the animal-testing rule cannot be checked from text. Source: FSS (Vegan Foods) Regulations, 2022, Reg 2(1)(a), 3(2), 3(4), 4(2).
  - **Natural, pure, fresh** (FSS Advertising and Claims Regulations, 2018, Schedule V items 1 to 3). A composite food called "natural" and a compound food called "pure" are an apparent inconsistency; "made from natural ingredients" is checked ingredient by ingredient (artificial or nature-identical flavour, artificial colour or sweetener, preservative); "natural goodness", "naturally better" and "nature's way" are barred phrases; "fresh" is a note at most; "natural sweetener" or "natural flavour" describing one ingredient is a note. A brand name containing the word is a note (Reg 4(7)). "Traditional", "original", "authentic", "genuine" and "real" are "Cannot check" (items 4 to 6).
  - **Organic** ("organic", "certified organic", "Specialty: Certified Organic", "Jaivik Bharat"). Always "Cannot check": organic status rests on NPOP or PGS-India certification and an accurate label (Organic Foods Regulations 2017, Reg 4(1), 4(2), 5(1)). If the pack-image read finds "Jaivik Bharat", "India Organic" or "PGS", the panel says so; the logo itself is not verified. Never a mismatch.
- The panel words these results as "Apparent inconsistency" and adds that there may be an explanation (a different variant, a vegan version). Negations ("not vegan", "non-vegan", "non-organic"), comparisons, questions and "vegan society" style phrases are ignored.
- The brand name is read from the "Brand" product-details row or the byline, to recognise brand-name use of a claim word.
### Changed
- Shared rules updated from the audit project (new rules version; the hash is in the panel footer).
- Feedback records accept the new claim ids.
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
