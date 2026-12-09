const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const {
  percentile,
  summarize,
  spread,
  createRng,
  zipfWeights,
  createPicker,
  formatMs,
} = require('../../scripts/bench/stats');
const { aggregateRepeats } = require('../../scripts/bench/aggregate');
const { parseMix, buildMix } = require('../../scripts/bench/scenarios');

describe('перцентилі (метод найближчого рангу)', () => {
  const hundred = Array.from({ length: 100 }, (_, i) => i + 1);

  test('p50, p95, p99 для 1..100', () => {
    assert.equal(percentile(hundred, 0.5), 50);
    assert.equal(percentile(hundred, 0.95), 95);
    assert.equal(percentile(hundred, 0.99), 99);
  });

  test('порожній масив → NaN, один елемент → він сам', () => {
    assert.ok(Number.isNaN(percentile([], 0.5)));
    assert.equal(percentile([7], 0.99), 7);
  });

  test('summarize сортує числа за значенням, а не як рядки', () => {
    const s = summarize([10, 9, 100, 2]);
    assert.equal(s.min, 2);
    assert.equal(s.max, 100);
    assert.equal(s.count, 4);
  });

  test('summarize порожнього набору не падає', () => {
    const s = summarize([]);
    assert.equal(s.count, 0);
    assert.ok(Number.isNaN(s.p95));
  });
});

describe('розкид між повторами', () => {
  test('медіана, мін, макс, cv', () => {
    const s = spread([10, 12, 14]);
    assert.equal(s.median, 12);
    assert.equal(s.min, 10);
    assert.equal(s.max, 14);
    assert.ok(Math.abs(s.cv - (2 / 12) * 100) < 1e-9);
  });

  test('парна кількість: медіана — середнє двох середніх', () => {
    assert.equal(spread([1, 2, 3, 4]).median, 2.5);
  });

  test('один повтор: розкиду немає, нечислові значення відкидаються', () => {
    const s = spread([5, NaN]);
    assert.equal(s.n, 1);
    assert.equal(s.stddev, 0);
  });

  test('порожній набір і нульове середнє', () => {
    assert.equal(spread([]).n, 0);
    assert.equal(spread([0, 0]).cv, 0);
  });
});

describe('відтворюваність і розподіл Ціпфа', () => {
  test('те саме зерно дає ту саму послідовність', () => {
    const a = createRng(42);
    const b = createRng(42);
    assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
  });

  test('picker вибирає популярні елементи частіше', () => {
    const pick = createPicker(zipfWeights(10, 1), createRng(1));
    const counts = new Array(10).fill(0);
    for (let i = 0; i < 20000; i += 1) counts[pick()] += 1;
    assert.ok(counts[0] > counts[4]);
    assert.ok(counts[4] > counts[9]);
  });

  test('exponent=0 — рівномірні ваги', () => {
    assert.deepEqual(zipfWeights(3, 0), [1, 1, 1]);
  });
});

describe('formatMs', () => {
  test('формати за величиною', () => {
    assert.equal(formatMs(0.4), '0.40');
    assert.equal(formatMs(12.34), '12.3');
    assert.equal(formatMs(1234.5), '1235');
    assert.equal(formatMs(NaN), 'н/д');
  });
});

describe('суміш сценаріїв', () => {
  test('parseMix читає "home=10,tour=5"', () => {
    assert.deepEqual(parseMix('home=10,tour=5'), { home: 10, tour: 5 });
  });

  test('parseMix відхиляє невідомий сценарій і від’ємну вагу', () => {
    assert.throws(() => parseMix('nope=1'));
    assert.throws(() => parseMix('home=-1'));
  });

  test('buildMix без запису прибирає сценарії, що пишуть у БД', () => {
    const names = buildMix(undefined, { allowWrites: false }).map(
      (e) => e.name
    );
    assert.ok(!names.includes('book'));
    assert.ok(!names.includes('review'));
    assert.ok(names.includes('home'));
  });

  test('buildMix без жодного запиту → помилка', () => {
    assert.throws(() => buildMix({ book: 1 }, { allowWrites: false }));
  });
});

describe('aggregateRepeats', () => {
  const repeat = (rps, p95) => ({
    concurrency: 4,
    completed: 100,
    errors: 1,
    rps,
    clientElu: 0.2,
    overall: { p50: 1, p95, p99: p95 * 2, max: p95 * 3 },
    perScenario: {
      home: {
        completed: 100,
        errors: 1,
        avgBytes: 2048,
        latency: { p50: 1, p95, p99: p95 * 2, max: p95 * 3 },
      },
    },
  });

  test('сумує запити й бере медіану між повторами', () => {
    const level = aggregateRepeats([
      repeat(100, 10),
      repeat(120, 14),
      repeat(110, 12),
    ]);
    assert.equal(level.repeats, 3);
    assert.equal(level.completed, 300);
    assert.equal(level.errors, 3);
    assert.equal(level.rps.median, 110);
    assert.equal(level.overall.p95.min, 10);
    assert.equal(level.overall.p95.max, 14);
    assert.equal(level.perScenario.home.completed, 300);
  });
});
