import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanOcrText, ocrIngredients } from '../src/ocr-text.mjs';
import { diffIngredients } from '../src/ingredient-diff.mjs';
import { isIngredientsHit } from '../src/offscreen.mjs';
test('typical OCR label errors are fixed so the ingredients reader finds the list', () => {
  for (const label of ['lngredients', 'Ingredlents', '1ngredients', 'INGREDIENTS', 'Ingredients']) {
    const r = ocrIngredients(`${label}: Oats (40%), Jaggery, Palm Oil, Salt.\nNutrition Information`);
    assert.ok(r, label);
    assert.match(r.text, /^Oats \(40%\), Jaggery, Palm Oil, Salt\./, label);
  }
  assert.equal(ocrIngredients('lngredients Oats, Jaggery, Salt').text, 'Oats, Jaggery, Salt');
});
test('split first letters are joined; stop words are not', () => {
  assert.match(cleanOcrText('Ingredients: Oats, J aggery, Vitamin C and D'), /Jaggery/);
  assert.match(cleanOcrText('Ingredients: Oats, Vitamin C and D'), /Vitamin C and D/);
});
test('INS codes with digit confusions are repaired (INS plus three characters only)', () => {
  assert.match(cleanOcrText('Preservative (INS2ll)'), /INS211/);
  assert.match(cleanOcrText('Preservative (INS 2l1)'), /INS211/);
  assert.match(cleanOcrText('INS Oh'), /INS Oh/);
});
test('line-break hyphens are removed; a clean list passes through unchanged', () => {
  assert.match(cleanOcrText('Ingredients: Malto-\ndextrin, Salt'), /Maltodextrin/);
  const clean = 'Ingredients: Oats (40%), Jaggery, Palm Oil, Salt.';
  assert.equal(ocrIngredients(clean).text, 'Oats (40%), Jaggery, Palm Oil, Salt.');
  assert.equal(ocrIngredients('no list here'), null);
  assert.equal(ocrIngredients(undefined), null);
});
test('diff: identical lists, OCR noise, and a real extra term on each side', () => {
  assert.deepEqual(diffIngredients('Oats, Jaggery, Salt', 'Oats, Jaggery, Salt'), { onlyOnPack: [], onlyOnPage: [] });
  assert.deepEqual(diffIngredients('Oats, Maltodextrin, Almonds', 'Oats, Matodextrin, Almond'), { onlyOnPack: [], onlyOnPage: [] });
  const d = diffIngredients('Oats, Honey, Salt', 'Oats, Cane Sugar, Salt');
  assert.deepEqual(d, { onlyOnPack: ['Cane Sugar'], onlyOnPage: ['Honey'] });
  assert.deepEqual(diffIngredients('Dates, Cashew', 'Dates, Cashew (2%)'), { onlyOnPack: [], onlyOnPage: [] });
});
test('ingredients hit rule: heading with a colon and at least five comma items', () => {
  assert.equal(isIngredientsHit('INGREDIENTS: Oats, Jaggery, Palm Oil, Salt, Cocoa'), true);
  assert.equal(isIngredientsHit('lngredients: Oats, Jaggery, Palm Oil, Salt, Cocoa'), true);
  assert.equal(isIngredientsHit('Ingredients, Endless nourishment, healthy, tasty, fresh, crunchy'), false);
  assert.equal(isIngredientsHit('Ingredients: Oats, Jaggery'), false);
  assert.equal(isIngredientsHit(''), false);
});
