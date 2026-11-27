import test from 'node:test';
import assert from 'node:assert/strict';
import { parseProtein, parseQuantity, parseNutrition } from '../src/nutrition.mjs';

test('parseQuantity', () => {
  assert.deepEqual(parseQuantity('700.0 Grams'), { value: 700, unit: 'g', normalized: '700 g' });
  assert.deepEqual(parseQuantity('500 millilitres'), { value: 500, unit: 'ml', normalized: '500 ml' });
  assert.equal(parseQuantity('1 Litre').normalized, '1 l');
  assert.equal(parseQuantity('2 pieces'), null);
  assert.equal(parseQuantity('0 g'), null);
  assert.equal(parseQuantity(undefined), null);
});
test('"Protein 11.6 G" parses as 11.6 g with unknown basis', () => {
  assert.deepEqual(parseProtein(['Protein 11.6 G']), { value: 11.6, basis: 'unknown' });
});
test('basis per 100 g / per serving', () => {
  assert.deepEqual(parseProtein(['Protein 11.6 g per 100 g']), { value: 11.6, basis: 'per-100' });
  assert.deepEqual(parseProtein(['Nutrition per 100g: Energy 400 kcal, Protein: 12 g']), { value: 12, basis: 'per-100' });
  assert.deepEqual(parseProtein(['Protein 6.0g per serving']), { value: 6, basis: 'per-serving' });
  assert.deepEqual(parseProtein(['Protein 8 g per 40 g serving']), { value: 8, basis: 'per-serving' });
});
test('a per-100 value wins over an earlier per-serving value', () => {
  assert.deepEqual(parseProtein(['Protein 6 g per serving', 'Protein 15 g per 100 g']), { value: 15, basis: 'per-100' });
});
test('no value: null. "23g protein" (number first) is not parsed', () => {
  assert.equal(parseProtein(['rich in protein and fibre']), null);
  assert.equal(parseProtein(['23g protein per 100g']), null);
  assert.equal(parseProtein([]), null);
  assert.equal(parseProtein(['Protein 150 g']), null);
});test('parseNutrition: reads each row per 100 g, converts mg to g, keeps the shared rules key names', () => {
  const { nutriments } = parseNutrition(['Nutrition per 100 g: Energy 450 kcal, Protein 12 g, Total Fat 10 g, Saturated Fat 2.5 g, Trans Fat 0 g, Total Sugars 8 g, Dietary Fibre 6.5 g, Sodium 120 mg']);
  assert.deepEqual(nutriments, {
    proteins_100g: 12, fat_100g: 10, 'saturated-fat_100g': 2.5, 'trans-fat_100g': 0, sugars_100g: 8, fiber_100g: 6.5, sodium_100g: 0.12, 'energy-kcal_100g': 450
  });
});
test('parseNutrition: energy in kJ goes under energy-kj; "Calories" implies kcal; a bare number has no unit and is skipped', () => {
  assert.deepEqual(parseNutrition(['Per 100 g: Energy 1500 kJ']).nutriments, { 'energy-kj_100g': 1500 });
  assert.deepEqual(parseNutrition(['Per 100 g: Energy (kcal) 350']).nutriments, { 'energy-kcal_100g': 350 });
  assert.deepEqual(parseNutrition(['Per 100 g: Calories 120']).nutriments, { 'energy-kcal_100g': 120 });
  assert.deepEqual(parseNutrition(['Per 100 g: Energy 350']).nutriments, {});
});
test('parseNutrition: salt is read separately from sodium', () => {
  assert.deepEqual(parseNutrition(['Per 100 g: Salt 1.2 g']).nutriments, { salt_100g: 1.2 });
});
test('parseNutrition: a row is not mistaken for a longer row name', () => {
  assert.deepEqual(parseNutrition(['Per 100 g: Saturated Fat 4 g, Trans Fat 1 g, Added Sugars 3 g, Polyunsaturated Fat 2 g, Monounsaturated fat 5 g']).nutriments,
    { 'saturated-fat_100g': 4, 'trans-fat_100g': 1 });
});
test('parseNutrition: per-serving values go under _serving; a value with no basis is left out; "<" values are not read', () => {
  assert.deepEqual(parseNutrition(['Fat 3 g per serving']).nutriments, { fat_serving: 3 });
  assert.deepEqual(parseNutrition(['Fat 3 g']).nutriments, {});
  assert.deepEqual(parseNutrition(['Per 100 g: Fat < 0.5 g']).nutriments, {});
  assert.deepEqual(parseNutrition([]).nutriments, {});
  assert.deepEqual(parseNutrition([null, 5]).nutriments, {});
});