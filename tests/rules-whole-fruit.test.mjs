import test from 'node:test';
import assert from 'node:assert/strict';
import { checkNoAddedSugar } from '../src/vendor/rules.mjs';

const NOTE = 'Label disclaimer "contains naturally occurring sugars" not found in OFF text (may be on pack)';
const all = (s) => checkNoAddedSugar(s).filter((f) => f.tier !== 'info');

test('whole dried fruit: no flag, Reg 6(1)(b) note when the disclaimer is missing', () => {
  for (const s of ['Rolled oats, dates, raisins, almonds', 'Oats, cranberries, sultanas, apricots, figs, prunes']) {
    const r = all(s);
    assert.equal(r.filter((f) => f.tier !== 'note').length, 0, s);
    assert.deepEqual(r.map((f) => f.term), [NOTE], s);
  }
  assert.equal(all('Oats, raisins. Contains naturally occurring sugars').length, 0);
});

test('paste, powder, syrup and concentrate of fruit stay possible mismatches', () => {
  for (const s of ['Oats, fig paste', 'Oats, raisin powder', 'Oats, apricot concentrate', 'Oats, dried fruit paste', 'Oats, date syrup', 'Oats, cranberry powder']) {
    assert.ok(checkNoAddedSugar(s).some((f) => f.tier === 'added-sugar'), s);
  }
  assert.ok(checkNoAddedSugar('Oats, date syrup, dates').some((f) => f.tier === 'added-sugar'));
});

test('pure honey keeps the debatable treatment', () => {
  const r = all('Honey');
  assert.ok(r.length > 0 && r.every((f) => f.tier === 'debatable'));
});
