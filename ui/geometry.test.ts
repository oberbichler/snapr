import assert from 'node:assert/strict';
import { test } from 'node:test';
import { grow, inStadium, inside, norm, segDist, union } from './geometry.ts';

test('norm dreht negative Breiten/Höhen um', () => {
  assert.deepEqual(norm({ x: 10, y: 10, w: -4, h: -6 }), { x: 6, y: 4, w: 4, h: 6 });
  assert.deepEqual(norm({ x: 1, y: 2, w: 3, h: 4 }), { x: 1, y: 2, w: 3, h: 4 });
});

test('union umschließt beide Rechtecke', () => {
  assert.deepEqual(union({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: -5, w: 20, h: 5 }), { x: 0, y: -5, w: 25, h: 15 });
});

test('grow vergrößert gleichmäßig, negativ verkleinert', () => {
  assert.deepEqual(grow({ x: 10, y: 10, w: 10, h: 10 }, 2), { x: 8, y: 8, w: 14, h: 14 });
  assert.deepEqual(grow({ x: 10, y: 10, w: 10, h: 10 }, -2), { x: 12, y: 12, w: 6, h: 6 });
});

test('inside mit Toleranz', () => {
  const r = { x: 0, y: 0, w: 10, h: 10 };
  assert.equal(inside({ x: 5, y: 5 }, r), true);
  assert.equal(inside({ x: 11, y: 5 }, r), false);
  assert.equal(inside({ x: 11, y: 5 }, r, 2), true);
});

test('segDist: Abstand zur Strecke, nicht zur Geraden', () => {
  assert.equal(segDist({ x: 5, y: 3 }, 0, 0, 10, 0), 3);
  assert.equal(segDist({ x: -4, y: 3 }, 0, 0, 10, 0), 5); // vor dem Anfang: Abstand zum Endpunkt
  assert.equal(segDist({ x: 2, y: 2 }, 1, 1, 1, 1), Math.SQRT2); // entartete Strecke
});

test('inStadium: Kreis und Pille', () => {
  assert.equal(inStadium({ x: 0, y: 0 }, 0, 0, 10, 10), true);
  assert.equal(inStadium({ x: 8, y: 8 }, 0, 0, 10, 10), false); // Ecke außerhalb des Kreises
  assert.equal(inStadium({ x: 15, y: 9 }, 0, 0, 30, 10), true);  // gerader Teil der Pille (bis x = 20)
  assert.equal(inStadium({ x: 29, y: 9 }, 0, 0, 30, 10), false); // abgerundetes Ende
});

test('simplify entfernt Zittern, behält Ecken und Endpunkte', async () => {
  const { simplify } = await import('./geometry.ts');
  const jitter = Array.from({ length: 50 }, (_, i) => ({ x: i, y: i % 2 ? 0.2 : -0.2 }));
  const s = simplify(jitter, 0.5);
  assert.deepEqual(s, [jitter[0], jitter[49]]);
  const corner = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }, { x: 10, y: 10 }];
  assert.deepEqual(simplify(corner, 0.5), [corner[0], corner[2], corner[4]]);
  assert.deepEqual(simplify([{ x: 1, y: 1 }], 1), [{ x: 1, y: 1 }]);
});
