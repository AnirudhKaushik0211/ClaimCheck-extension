// Dev-time only. Writes the SYNTHETIC Amazon-style fixtures used by the tests. No network, no real pages.
// Every product name, brand, manufacturer and ASIN below is invented. The markup mimics the sections the extension reads:
// #productTitle, #feature-bullets, #important-information, #detailBullets_feature_div, #productDescription.
// Usage: node scripts/make-fixtures.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'tests', 'fixtures', 'amazon');
const LRM = '\u200e', RLM = '\u200f';
const DISCLAIMER = 'Actual product packaging and materials may contain more and different information than what is shown on our app or website. We recommend that you do not rely solely on the information presented here and that you always read labels, warnings, and directions before using or consuming a product.';

const FIXTURES = {
  B0SYNTH001: {
    title: 'Sunrise Foods Wholegrain Breakfast Muesli - Dark Chocolate and Cranberry, 700g (Super Saver Pack)',
    bullets: ['Whole grains: Quinoa, Oats and Brown Rice', 'Made from 100% natural ingredients', 'Rich in nuts and dried fruits: almonds, raisins, dried cranberries rich in seeds: pumpkin, chia and flax', 'Antioxidant rich dark chocolate + cranberry', 'Slow-roasted, slow ground in small batches for superior taste', 'Gluten free ingredients'],
    ingredients: 'Whole Grains (Rolled Oats 26%, Brown rice flakes 24%), Seeds (Quinoa 8%, Pumpkin, Chia 2%, Flax 2%), Dried Fruits (Raisins, Dried Cranberries 5%) , Dark Chocolate 12% (Cocoa, Cocoa Butter, Sugar, Soy, lecithin), Date Syrup, Almonds 4%, Soy Protein Flakes, Jaggery, Rice Bran Oil, Cocoa Powder, Pink Salt.',
    directions: '',
    meta: [['Product Dimensions', '17 x 7 x 28 cm; 700 g'], ['Manufacturer', 'Example Foods Private Limited'], ['ASIN', 'B0SYNTH001'], ['Country of Origin', 'India'], ['Net Quantity', '700.0 Grams'], ['Generic Name', 'Breakfast Cereal, Muesli']],
    description: 'Crunchy clusters of quinoa, oats, brown rice, flax and chia seeds with dark chocolate and cranberry. Key Features: Whole grains + Nuts + Seeds. Rich in Protein 6.0g and Fibre 4.3g per serving, Omega 0.5g. Light yet filling breakfast. Gluten free ingredients. No added artificial colours, flavours, preservatives or stabilizer.'
  },
  B0SYNTH002: {
    title: 'Orchard Bites Dry Fruit Bites, 23g Protein, 14g Fibre, No Refined Sugar, Lactose Free, No Palm Oil, Chocolate flavoured, 160g',
    bullets: ['With 23g protein and 14g fibre per 100g, these bites help keep you fuller for longer.', 'Sweetened naturally with date paste and raisins. It has no refined sugar and no palm oil.', 'Made with plant protein, making it a great choice for someone looking for lactose free snacks.', 'Made with almonds, pumpkin seeds, sunflower seeds, raisins, and dates.'],
    ingredients: 'Date Paste (38.8%), Dry Fruit, Nuts and Seeds (22.4%) [Raisins (9.4%), Pumpkin Seeds (6.0%), Sunflower Seeds (3.5%), Almond (3.5%)], Soya Crispies, Cocoa Mass (13.0%), Ghee (5.2%), Nature Identical Flavouring Substances, Natural Flavours and Natural Flavouring Substances.',
    directions: '',
    meta: [['Product Dimensions', '26 x 3.6 x 10 cm; 160 g'], ['Manufacturer', 'Example Foods Limited'], ['ASIN', 'B0SYNTH002'], ['Country of Origin', 'India'], ['Net Quantity', '160.0 Grams'], ['Generic Name', 'Dry Fruit Bites, Chocolate flavoured, 160g']],
    description: 'Dry fruit bites in a chocolate flavour. Our bites are high in protein and fibre, have no refined sugar, no palm oil and are lactose free.'
  },
  B0SYNTH003: {
    title: 'Meadow Date Bites I Dates Barfi Made with Dates, Pista, Cashews, Almonds, Honey and Pure Ghee I Dry Fruits Nuts, Healthy Snacks Sweets,Gluten Free, No Added Sugar (200 g (Pack of 1), Classic Date Bites)',
    bullets: ['Healthy Superfood: Date bites are rich in fiber, loaded with antioxidants and has zero added sugar.', 'Benefits: Date bites contain dried nuts, so their calorie content is higher than most fresh fruit.', 'Perfect choice for people who want a snack that does not contain added sugar.', 'Anytime guilt-free snacking: Snack on them at any time of the day.', 'Reusable tin jar for on-the-go nutrition.'],
    ingredients: 'Dates, Dried Apple, Pista, Cashews, Almonds, Honey, Cinnamon, Pure Ghee',
    directions: 'Snack on them at any time of the day or night when you feel hungry or low on energy.',
    meta: [['Product Dimensions', '9.98 x 9.98 x 14.48 cm; 200 g'], ['Manufacturer', 'Example Foods Private Limited'], ['ASIN', 'B0SYNTH003'], ['Country of Origin', 'India'], ['Net Quantity', '200.0 Grams'], ['Generic Name', 'Dates']],
    description: 'Snack on them at any time of the day or night when you feel hungry or low on energy.'
  },
  B0SYNTH004: {
    title: 'Morning Crunch Muesli 0% Added Sugar | 12 In 1 Power Breakfast | 10g Protein Per Serve | No Maida| No Palm Oil | 500g',
    bullets: ['Nourishing and tasty breakfast cereal with 12 multigrain, fruit, nut, and super-seed inclusions.', 'Made with 7 wholesome grains: oats, ragi, jowar, wheat, barley, corn, and rice, plus dried fruits, nuts, and super-seeds.', 'Powerful nutrient-rich formula: packed with iron and vitamins, and high in fiber, this muesli supports an active lifestyle. It is also high in protein to keep you fueled throughout the day.', 'Naturally healthy: free from trans fats, added preservatives, and cholesterol.', 'Versatile and convenient: have it straight from the bag, with milk, or paired with yogurt.'],
    ingredients: 'MULTIGRAIN MIX (79.5%) {(WHEAT (19.9%), CORN GRITS & CORN MEAL (16.7%), RICE (13.9%), ROLLED BARLEY (13%), ROLLED OATS (10%), RAGI MILLET FLOUR (3%), SORGHUM MILLET (JOWAR) FLOUR (3%))}, DRY FRUITS, NUT & SEED (17.3%) {BROWN RAISINS (8.3%), BLACK CURRANTS (3%), ALMONDS (3%), PUMPKIN SEEDS (3%)}, CEREAL EXTRACT, OLIGOFRUCTOSE, WHEAT BRAN, IODIZED SALT, VITAMINS, ANTIOXIDANT (INS 307b) AND MINERAL. ALLERGEN DECLARATION: CONTAINS WHEAT, BARLEY, OATS, NUT (ALMONDS) AND SULPHITE. MAY CONTAIN OTHER NUTS, SOY AND MILK.',
    directions: 'Have it right out of the bag or have it in a bowl and pour some milk on it or couple it with yogurt.',
    meta: [['Product Dimensions', '23.6 x 13.9 x 9.4 cm; 500 g'], ['Manufacturer', 'Example Foods India Pvt Ltd'], ['ASIN', 'B0SYNTH004'], ['Country of Origin', 'India'], ['Net Quantity', '500.0 Grams'], ['Generic Name', 'Muesli']],
    description: ''
  },
  B0SYNTH005: {
    title: 'Grain Valley No Added Sugar Muesli with Fruits, Nuts & Seeds - 700g | High Fibre & Protein | 0% Added Sugar, No Corn Flakes | Whole Grain Breakfast Cereal with Almonds, Raisins, Pumpkin Seeds & Berries',
    bullets: ['Start your morning with a no added sugar muesli made for health-conscious people.', 'Made using wholegrain oats, almonds, pumpkin seeds, black raisins, black currants, and golden wheat flakes: a fibre-rich, protein-packed breakfast.', 'Oats are known for their low glycaemic index (GI) and are rich in dietary fibre.', 'True to our recipe, we use no artificial preservatives and no artificial sweeteners.', 'Trans-fat free and cholesterol free, with no palm oil.'],
    ingredients: 'Whole Rolled Oats, No Added Sugar Whole Wheat Flakes, Sweetener (INS 965-Maltitol), Almonds, Black Currant, Raisins, Pumpkin Seeds, Natural & Nature Identical Flavouring Substances, Lemon Powder, Antioxidant (INS 307b).',
    directions: 'Pour into a bowl and add milk or yogurt.',
    meta: [['Product Dimensions', '25 x 15 x 8 cm; 700 g'], ['Manufacturer', 'Example Foods Pvt Ltd'], ['ASIN', 'B0SYNTH005'], ['Country of Origin', 'India'], ['Net Quantity', '700.0 Grams'], ['Generic Name', 'Muesli']],
    description: 'A muesli sweetened with dried fruit only.'
  }
};

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function page(asin, f) {
  const li = (b) => `<li class="a-spacing-mini"><span class="a-list-item"> ${esc(b)} </span></li>`;
  const row = ([k, v]) => `<li><span class="a-list-item"> <span class="a-text-bold">${k} ${RLM} : ${LRM} </span> <span>${esc(v)}</span> </span></li>`;
  const dirs = f.directions ? ` <div class="a-section content"> <h4>Directions:</h4> <p></p><p>${esc(f.directions)}</p><p></p> </div>` : '';
  return `<!doctype html>
<!-- SYNTHETIC fixture ${asin}: invented product, written by scripts/make-fixtures.mjs -->
<html><head><meta charset="utf-8"></head><body>
<span id="productTitle" class="a-size-large product-title-word-break"> ${esc(f.title)} </span>
<div id="feature-bullets" class="a-section a-spacing-medium"> <div id="text-veg" class="a-section vnv-text"> This is a <b>Vegetarian</b> product. </div> <hr aria-hidden="true" class="a-divider-normal"> <h2 class="a-size-base-plus a-text-bold"> About this item </h2> <ul class="a-unordered-list a-vertical a-spacing-mini"> ${f.bullets.map(li).join(' ')} </ul> </div>
<div id="important-information" class="a-section a-spacing-extra-large bucket"> <h2>Important information</h2> <div class="a-section content"> <h4>Ingredients:</h4> <p></p><p>${esc(f.ingredients)}</p><p></p> </div>${dirs} <div class="a-section content"> <h4>Legal Disclaimer:</h4> <p></p><p>${DISCLAIMER}</p><p></p> </div> </div>
<div id="detailBullets_feature_div"> <ul class="a-unordered-list a-nostyle a-vertical a-spacing-none detail-bullet-list"> ${f.meta.map(row).join(' ')} </ul> </div>${f.description ? `\n<div id="productDescription" class="a-section a-spacing-small"> <p> <span>${esc(f.description)}</span> </p> </div>` : ''}
</body></html>
`;
}
mkdirSync(outDir, { recursive: true });
for (const [asin, f] of Object.entries(FIXTURES)) {
  if (!/^[A-Z0-9]{10}$/.test(asin)) throw new Error('bad ASIN ' + asin);
  writeFileSync(join(outDir, asin + '.html'), page(asin, f));
}
console.log('wrote', Object.keys(FIXTURES).length, 'synthetic fixtures to', outDir);
