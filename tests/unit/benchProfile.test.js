const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const {
  analyzeCpuProfile,
  renderProfileMarkdown,
  categoryOf,
  findProfile,
} = require('../../scripts/bench/profile');
const { summarizeServerSamples } = require('../../scripts/bench/aggregate');
const { renderReport } = require('../../scripts/bench/report');

const frame = (functionName, url = '', lineNumber = 0) => ({
  functionName,
  url,
  lineNumber,
});

// Невеликий профіль: root → handler (app) → render (ejs), плюс idle і GC
const profile = {
  nodes: [
    { id: 1, callFrame: frame('(root)'), children: [2, 5, 6] },
    {
      id: 2,
      callFrame: frame('handler', 'file:///app/index.js', 9),
      children: [3],
    },
    {
      id: 3,
      callFrame: frame('render', 'file:///app/node_modules/ejs/lib/ejs.js', 19),
      children: [4],
    },
    { id: 4, callFrame: frame('escape', '"/app/views/a.ejs"', 2) },
    { id: 5, callFrame: frame('(idle)') },
    { id: 6, callFrame: frame('(garbage collector)') },
  ],
  // вибірка i триває timeDeltas[i + 1]
  samples: [2, 3, 4, 5, 6],
  timeDeltas: [0, 1000, 2000, 3000, 4000, 500],
};

describe('розбір CPU-профілю', () => {
  const summary = analyzeCpuProfile(profile, { appRoot: '/app' });

  test('час розподілено між idle, GC і зайнятим часом', () => {
    assert.equal(summary.idleMs, 4);
    assert.equal(summary.gcMs, 0.5);
    assert.equal(summary.totalMs, 10.5);
    assert.ok(Math.abs(summary.busyPercent - (6.5 / 10.5) * 100) < 1e-6);
  });

  test('inclusive включає викликані функції', () => {
    const handler = summary.topInclusive.find((i) =>
      i.name.startsWith('handler')
    );
    assert.equal(handler.ms, 6);
    const render = summary.topSelf.find((i) => i.name.startsWith('render'));
    assert.equal(render.ms, 2);
  });

  test('категорії: файл застосунку, пакет, шаблон', () => {
    assert.equal(
      categoryOf(frame('f', 'file:///app/index.js'), '/app'),
      'index.js'
    );
    assert.equal(
      categoryOf(frame('f', '/app/node_modules/@a/b/x.js'), '/app'),
      'пакет @a/b'
    );
    assert.equal(
      categoryOf(frame('f', '"/app/views/a.ejs"'), '/app'),
      'views/a.ejs'
    );
    assert.equal(
      categoryOf(frame('f', 'node:fs'), '/app'),
      'Node.js (вбудовані модулі)'
    );
    assert.equal(categoryOf(frame('f'), '/app'), 'native-код без файлу');
    assert.equal(
      categoryOf(frame('(program)'), '/app'),
      'native-код поза JS (program)'
    );
  });

  test('markdown містить розділи', () => {
    const md = renderProfileMarkdown(summary);
    assert.match(md, /CPU-профіль сервера/);
    assert.match(md, /За модулями/);
  });

  test('findProfile бере найновіший .cpuprofile', () => {
    const files = { 'a.cpuprofile': 1, 'b.cpuprofile': 2, 'c.txt': 3 };
    const fs = {
      readdirSync: () => Object.keys(files),
      statSync: (p) => ({ mtimeMs: files[p.split(/[\\/]/).pop()] }),
    };
    assert.match(findProfile(fs, 'dir'), /b\.cpuprofile$/);
    assert.equal(findProfile({ ...fs, readdirSync: () => [] }, 'dir'), null);
  });
});

describe('метрики сервера за вікно повтору', () => {
  const sample = (t, elu, rssMb) => ({
    t,
    elu,
    cpuPercent: elu * 100,
    rssMb,
    heapUsedMb: 10,
    eldP99Ms: 5,
    eldMaxMs: 9,
  });

  test('береться лише вікно [from, to]', () => {
    const result = summarizeServerSamples(
      [
        sample(0, 0.1, 50),
        sample(10, 0.5, 60),
        sample(20, 0.9, 70),
        sample(99, 1, 99),
      ],
      5,
      25
    );
    assert.equal(result.samples, 2);
    assert.equal(result.eluMax, 0.9);
    assert.equal(result.rssMbStart, 60);
    assert.equal(result.rssMbEnd, 70);
  });

  test('порожнє вікно → null', () => {
    assert.equal(summarizeServerSamples([], 0, 1), null);
  });
});

describe('звіт', () => {
  const sp = (v) => ({ median: v, min: v, max: v, mean: v, cv: 0 });
  const lat = { p50: sp(1), p95: sp(2), p99: sp(3), max: sp(4) };
  const result = {
    meta: {
      label: 't',
      startedAt: 'now',
      gitSha: 'abc',
      targetSha: 'def',
      target: 'x',
      node: 'v22',
      os: 'os',
      cpu: 'cpu',
      cores: 2,
      memoryGb: '8',
      dataset: {
        counts: { cities: 1, tours: 2, bookings: 3, reviews: 4 },
        bytes: 1048576,
        indexes: [{ name: 'ix' }],
      },
      migrations: ['schema'],
      params: {
        durationSec: 1,
        warmupSec: 1,
        repeats: 1,
        concurrency: [1],
        seed: 1,
      },
      mix: [{ name: 'home', weight: 1 }],
    },
    levels: [
      {
        concurrency: 1,
        repeats: 1,
        completed: 10,
        errors: 2,
        rps: sp(5),
        clientElu: sp(0.9),
        overall: { ...lat, p95: { ...sp(2), cv: 50 } },
        perScenario: {
          home: { completed: 10, errors: 2, avgBytes: 1024, latency: lat },
        },
        server: null,
      },
    ],
  };

  test('попереджає про помилки, перевантажений генератор, розкид і чужий SHA', () => {
    const md = renderReport(result);
    assert.match(md, /помилкові відповіді/);
    assert.match(md, /генератор навантаження сам завантажений/);
    assert.match(md, /розкид p95/);
    assert.match(md, /НЕ збігається з комітом/);
    assert.match(md, /Метрики сервера недоступні/);
  });
});
