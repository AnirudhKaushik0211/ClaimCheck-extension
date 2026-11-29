// Regression fixtures modelled on two live amazon.in products (v0.3.5): Farmley B0BSXC1Z63 and palm sugar B09QJLH2QD.
// SYNTHETIC: only the titles are real. Bullets, ingredients, description and A+ are invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readPage } from '../src/parser.mjs';
import { detectClaimsFromSources } from '../src/claims.mjs';
import { parseNutrition } from '../src/nutrition.mjs';
import { evaluate } from '../src/evaluate.mjs';
import { dom, syntheticHtml } from './helpers.mjs';
const load = (name, asin) => readPage(dom(syntheticHtml(name)).window.document, '/dp/' + asin);
const ids = (f) => detectClaimsFromSources(f.claimSources, { brand: f.brand }).map((c) => c.claim);
const tier = (rs, claim) => (rs.find((r) => r.claim === claim) || {}).tier;
test('SYNTHETIC Farmley B0BSXC1Z63: claims from the title only; brand-story and comparison blocks add none', () => {
  const f = load('v035-farmley-date-bites', 'B0BSXC1Z63');
  assert.equal(f.brand, 'Farmley');
  const got = ids(f);
  for (const c of ['no-added-sugar', 'gluten-free', 'pure']) assert.ok(got.includes(c), c);
  for (const c of ['sugar-free', 'natural', 'fresh']) assert.ok(!got.includes(c), c);
});
test('SYNTHETIC Farmley B0BSXC1Z63: honey is an added sugar, so no-added-sugar is a mismatch; gluten-free needs a lab', () => {
  const rs = evaluate(load('v035-farmley-date-bites', 'B0BSXC1Z63'));
  assert.equal(tier(rs, 'no-added-sugar'), 'mismatch');
  assert.equal(tier(rs, 'gluten-free'), 'cannot-check');
  assert.equal(tier(rs, 'pure'), 'note');
});
test('SYNTHETIC palm sugar B09QJLH2QD: vegan, natural and organic; no sugar claim from "Palm Sugar", the range sentence or the 100g pack bullet', () => {
  const f = load('v035-palm-sugar', 'B09QJLH2QD');
  assert.equal(f.brand, 'The Divine Foods');
  const got = ids(f);
  for (const c of ['vegan', 'natural', 'organic']) assert.ok(got.includes(c), c);
  for (const c of ['sugar-free', 'low-sugar', 'no-added-sugar', 'fresh', 'pure']) assert.ok(!got.includes(c), c);
});
test('SYNTHETIC palm sugar B09QJLH2QD: "100g pack of palm sugar" is not a sugars value; organic stays cannot check', () => {
  const f = load('v035-palm-sugar', 'B09QJLH2QD');
  const n = parseNutrition(f.nutritionTexts);
  assert.equal(n.found.sugars, undefined);
  const rs = evaluate(f);
  assert.equal(tier(rs, 'organic'), 'cannot-check');
  assert.ok(!rs.some((r) => r.tier === 'mismatch'));
});