// Розбір CPU-профілю V8 (.cpuprofile, його пише `node --cpu-prof`).
// Показує, куди пішов час головного потоку Node: у ваш код, в бібліотеки
// (ejs, express, sqlite3), у збирач сміття чи в очікування (idle).
//
// Головний потік лише чекає, поки sqlite3 виконує запит у фонових потоках, тому:
//  - багато idle при великій затримці = сервер чекає (БД, черга, блокування);
//  - мало idle = сервер зайнятий JavaScript (шаблони, обробка даних).
const path = require('node:path');

const ROOT_NAMES = new Set(['(root)']);

const toPath = (url) => {
  if (!url) return '';
  let value = url.replace(/^"(.*)"$/, '$1'); // ejs пише ім'я шаблону в лапках
  if (value.startsWith('file://')) {
    value = decodeURIComponent(value.slice('file://'.length));
    // Windows: /C:/... → C:/...
    if (/^\/[A-Za-z]:/.test(value)) value = value.slice(1);
  }
  return value.replace(/\\/g, '/');
};

// Категорія: до якого модуля віднести витрати часу цієї функції
const categoryOf = (callFrame, appRoot) => {
  const name = callFrame.functionName;
  if (name === '(idle)') return 'очікування (idle)';
  if (name === '(garbage collector)') return 'збирач сміття (GC)';
  if (name === '(program)') return 'native-код поза JS (program)';
  const file = toPath(callFrame.url);
  if (!file) return 'native-код без файлу';
  if (file.startsWith('node:')) return 'Node.js (вбудовані модулі)';
  const modules = file.match(/node_modules\/(@[^/]+\/[^/]+|[^/]+)/);
  if (modules) return `пакет ${modules[1]}`;
  const root = toPath(appRoot).replace(/\/$/, '');
  if (root && file.startsWith(`${root}/`)) return file.slice(root.length + 1);
  return file;
};

const functionKey = (callFrame, appRoot) => {
  const name = callFrame.functionName || '(анонімна)';
  const file = categoryOf(callFrame, appRoot);
  return `${name} [${file}:${callFrame.lineNumber + 1}]`;
};

const top = (map, limit, total) =>
  [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name, micros]) => ({
      name,
      ms: micros / 1000,
      percent: total > 0 ? (micros / total) * 100 : 0,
    }));

const analyzeCpuProfile = (
  profile,
  { appRoot = process.cwd(), limit = 15 } = {}
) => {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const node of profile.nodes) {
    for (const child of node.children || []) parent.set(child, node.id);
  }

  // Час, який припадає на кожен вузол (самого вузла, без дочірніх викликів).
  // Вибірка i триває до наступної, тому беремо timeDeltas[i + 1].
  const selfMicros = new Map();
  const { samples, timeDeltas } = profile;
  for (let i = 0; i < samples.length; i += 1) {
    const duration = timeDeltas[i + 1] ?? timeDeltas[i] ?? 0;
    selfMicros.set(samples[i], (selfMicros.get(samples[i]) || 0) + duration);
  }

  let total = 0;
  const byCategory = new Map();
  const selfByFunction = new Map();
  const inclusiveByFunction = new Map();
  const ancestorKeys = new Map(); // кеш: вузол → унікальні функції від кореня

  const keysFor = (id) => {
    if (ancestorKeys.has(id)) return ancestorKeys.get(id);
    const keys = new Set();
    for (
      let current = id;
      current !== undefined;
      current = parent.get(current)
    ) {
      const { callFrame } = nodes.get(current);
      if (ROOT_NAMES.has(callFrame.functionName)) continue;
      if (callFrame.functionName.startsWith('(')) continue;
      keys.add(functionKey(callFrame, appRoot));
    }
    ancestorKeys.set(id, keys);
    return keys;
  };

  let idle = 0;
  let gc = 0;
  let program = 0;
  for (const [id, micros] of selfMicros) {
    const { callFrame } = nodes.get(id);
    total += micros;
    const category = categoryOf(callFrame, appRoot);
    byCategory.set(category, (byCategory.get(category) || 0) + micros);
    if (callFrame.functionName === '(idle)') {
      idle += micros;
      continue;
    }
    if (callFrame.functionName === '(garbage collector)') gc += micros;
    if (callFrame.functionName === '(program)') program += micros;
    if (ROOT_NAMES.has(callFrame.functionName)) continue;
    const key = functionKey(callFrame, appRoot);
    selfByFunction.set(key, (selfByFunction.get(key) || 0) + micros);
    for (const ancestor of keysFor(id)) {
      inclusiveByFunction.set(
        ancestor,
        (inclusiveByFunction.get(ancestor) || 0) + micros
      );
    }
  }

  const busy = total - idle;
  return {
    totalMs: total / 1000,
    idleMs: idle / 1000,
    busyMs: busy / 1000,
    busyPercent: total > 0 ? (busy / total) * 100 : 0,
    gcMs: gc / 1000,
    programMs: program / 1000,
    byCategory: top(byCategory, limit, total),
    topSelf: top(selfByFunction, limit, busy),
    topInclusive: top(inclusiveByFunction, limit, busy),
  };
};

const renderProfileMarkdown = (summary) => {
  const row = (item) =>
    `| ${item.name.replace(/\|/g, '\\|')} | ${item.ms.toFixed(0)} | ${item.percent.toFixed(1)} |`;
  const lines = [];
  lines.push('# CPU-профіль сервера', '');
  lines.push(
    `- Усього: ${summary.totalMs.toFixed(0)} мс, головний потік зайнятий ${summary.busyPercent.toFixed(1)}% часу, очікує ${(100 - summary.busyPercent).toFixed(1)}%`
  );
  lines.push(
    `- Збирач сміття: ${summary.gcMs.toFixed(0)} мс; native-код поза JS: ${summary.programMs.toFixed(0)} мс`,
    ''
  );
  lines.push(
    '## За модулями (частка від усього часу)',
    '',
    '| Модуль | мс | % |',
    '| --- | ---: | ---: |'
  );
  for (const item of summary.byCategory) lines.push(row(item));
  lines.push(
    '',
    '## Власний час функцій (частка від зайнятого часу)',
    '',
    '| Функція | мс | % |',
    '| --- | ---: | ---: |'
  );
  for (const item of summary.topSelf) lines.push(row(item));
  lines.push(
    '',
    '## Сумарний час разом із викликаними (частка від зайнятого часу)',
    '',
    '| Функція | мс | % |',
    '| --- | ---: | ---: |'
  );
  for (const item of summary.topInclusive) lines.push(row(item));
  return lines.join('\n');
};

// Знаходить найновіший .cpuprofile у каталозі
const findProfile = (fs, dir) => {
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.cpuprofile'))
    .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  return files.length > 0 ? path.join(dir, files[0].f) : null;
};

module.exports = {
  analyzeCpuProfile,
  renderProfileMarkdown,
  findProfile,
  categoryOf,
};
