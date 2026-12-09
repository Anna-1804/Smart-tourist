// Зведення кількох повторів одного вимірювання: для кожної метрики (p50, p95,
// p99, rps) беремо медіану між повторами і показуємо розкид (мін–макс, cv).
// Одне вимірювання нічого не доводить, а розкид показує, чи можна йому вірити.
const { spread } = require('./stats');

const LATENCY_KEYS = ['p50', 'p95', 'p99', 'max'];

const aggregateLatency = (summaries) => {
  const result = {};
  for (const key of LATENCY_KEYS) {
    result[key] = spread(summaries.map((s) => s[key]));
  }
  return result;
};

// repeats: масив результатів runRepeat (одного рівня паралельності)
const aggregateRepeats = (repeats) => {
  const names = Object.keys(repeats[0].perScenario);
  const perScenario = {};
  for (const name of names) {
    const items = repeats.map((r) => r.perScenario[name]);
    perScenario[name] = {
      completed: items.reduce((sum, i) => sum + i.completed, 0),
      errors: items.reduce((sum, i) => sum + i.errors, 0),
      avgBytes: spread(items.map((i) => i.avgBytes)).median,
      latency: aggregateLatency(items.map((i) => i.latency)),
    };
  }
  return {
    repeats: repeats.length,
    concurrency: repeats[0].concurrency,
    completed: repeats.reduce((sum, r) => sum + r.completed, 0),
    errors: repeats.reduce((sum, r) => sum + r.errors, 0),
    rps: spread(repeats.map((r) => r.rps)),
    clientElu: spread(repeats.map((r) => r.clientElu)),
    overall: aggregateLatency(repeats.map((r) => r.overall)),
    perScenario,
  };
};

// Метрики процесу сервера за вікно часу одного повтору.
// samples: [{ t, elu, cpuPercent, rssMb, heapUsedMb, eldP99Ms, ... }]
const summarizeServerSamples = (samples, from, to) => {
  const window = samples.filter((s) => s.t >= from && s.t <= to);
  if (window.length === 0) return null;
  const pick = (key) => window.map((s) => s[key]);
  const max = (key) => Math.max(...pick(key));
  const avg = (key) => spread(pick(key)).mean;
  return {
    samples: window.length,
    eluMean: avg('elu'),
    eluMax: max('elu'),
    cpuPercentMean: avg('cpuPercent'),
    cpuPercentMax: max('cpuPercent'),
    rssMbStart: window[0].rssMb,
    rssMbMax: max('rssMb'),
    rssMbEnd: window[window.length - 1].rssMb,
    heapUsedMbMax: max('heapUsedMb'),
    eldP99MsMax: max('eldP99Ms'),
    eldMaxMs: max('eldMaxMs'),
  };
};

module.exports = { aggregateRepeats, summarizeServerSamples };
