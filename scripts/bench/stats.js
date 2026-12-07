// Статистика для вимірювань: перцентилі, розкид між повтореннями, генератор
// випадкових чисел із фіксованим зерном (щоб прогін можна було відтворити).

// Перцентиль за методом найближчого рангу: p95 це значення, не більше за яке
// 95% вимірів. Масив має бути відсортований за зростанням.
const percentile = (sorted, q) => {
  if (sorted.length === 0) return NaN;
  const rank = Math.ceil(q * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
};

// Float64Array.sort() сортує числа за значенням (а не як рядки)
const sortedCopy = (values) => Float64Array.from(values).sort();

const mean = (values) => {
  if (values.length === 0) return NaN;
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
};

const summarize = (values) => {
  const sorted = sortedCopy(values);
  const count = sorted.length;
  if (count === 0) {
    const none = NaN;
    return {
      count: 0,
      min: none,
      mean: none,
      p50: none,
      p90: none,
      p95: none,
      p99: none,
      max: none,
    };
  }
  return {
    count,
    min: sorted[0],
    mean: mean(sorted),
    p50: percentile(sorted, 0.5),
    p90: percentile(sorted, 0.9),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    max: sorted[count - 1],
  };
};

// Розкид між повтореннями одного вимірювання: медіана, мін–макс, стандартне
// відхилення і коефіцієнт варіації (cv = stddev / mean, у відсотках).
const spread = (values) => {
  const clean = values.filter((v) => Number.isFinite(v));
  const n = clean.length;
  if (n === 0) {
    return {
      n: 0,
      min: NaN,
      median: NaN,
      max: NaN,
      mean: NaN,
      stddev: NaN,
      cv: NaN,
    };
  }
  const sorted = sortedCopy(clean);
  const avg = mean(sorted);
  const variance =
    n > 1 ? sorted.reduce((acc, v) => acc + (v - avg) ** 2, 0) / (n - 1) : 0;
  const stddev = Math.sqrt(variance);
  const median =
    n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  return {
    n,
    min: sorted[0],
    median,
    max: sorted[n - 1],
    mean: avg,
    stddev,
    cv: avg === 0 ? 0 : (stddev / avg) * 100,
  };
};

// mulberry32: невеликий детермінований генератор (те саме зерно → та сама послідовність)
const createRng = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// Вага i-го елемента за законом Ціпфа: популярних мало, решта рідкісні.
// exponent = 0 дає рівномірний розподіл.
const zipfWeights = (n, exponent = 1) =>
  Array.from({ length: n }, (_, i) => 1 / (i + 1) ** exponent);

// Повертає функцію, яка вибирає індекс за вагами (бінарний пошук по накопиченій сумі)
const createPicker = (weights, rng) => {
  const cumulative = [];
  let total = 0;
  for (const weight of weights) {
    total += weight;
    cumulative.push(total);
  }
  return () => {
    const target = rng() * total;
    let low = 0;
    let high = cumulative.length - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (cumulative[mid] < target) low = mid + 1;
      else high = mid;
    }
    return low;
  };
};

// Формат для звітів: 0.4 мс → "0.40", 12.34 → "12.3", 1234.5 → "1235"
const formatMs = (value) => {
  if (!Number.isFinite(value)) return 'н/д';
  if (value < 10) return value.toFixed(2);
  if (value < 100) return value.toFixed(1);
  return String(Math.round(value));
};

module.exports = {
  percentile,
  summarize,
  spread,
  mean,
  createRng,
  zipfWeights,
  createPicker,
  formatMs,
};
