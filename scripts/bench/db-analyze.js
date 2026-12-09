// Аналіз БД: node scripts/bench/db-analyze.js [--db tmp/bench.sqlite]
//
// Для кожного запиту застосунку показує: план виконання, скільки рядків він
// повертає, скільки часу займає (p50/p95/max за кілька запусків) і які індекси є.
//
// Про «EXPLAIN ANALYZE»: у SQLite його немає (це команда PostgreSQL). Тут його
// заміняє пара: EXPLAIN QUERY PLAN (як SQLite збирається виконувати запит) +
// справжній вимір часу запиту. Запити на запис не виконуються, лише пояснюються.
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { performance } = require('node:perf_hooks');
const { summarize, formatMs } = require('./stats');
const { QUERIES, sqlOf } = require('./queries');
const {
  all,
  get,
  withDb,
  readCounts,
  readIndexes,
  readSize,
  readMigrations,
} = require('./dbinfo');

// Фактичні спостереження за планом (це не висновки: висновки робить людина,
// порівнявши їх із цифрами навантажувального тесту)
const planNotes = (planRows) => {
  const notes = [];
  const details = planRows.map((r) => r.detail);
  for (const detail of details) {
    if (/^SCAN /.test(detail) && !/USING (COVERING )?INDEX/.test(detail)) {
      notes.push(`повне сканування таблиці: ${detail}`);
    }
    if (/TEMP B-TREE/.test(detail)) {
      notes.push(`сортування у тимчасовому B-дереві: ${detail}`);
    }
  }
  return notes;
};

const findInfo = async (db) => {
  const heavy = await get(
    db,
    'SELECT tour_id AS id FROM reviews GROUP BY tour_id ORDER BY COUNT(*) DESC LIMIT 1'
  );
  const medium = await get(
    db,
    'SELECT id FROM tours ORDER BY id LIMIT 1 OFFSET (SELECT COUNT(*) / 2 FROM tours)'
  );
  const city = await get(
    db,
    'SELECT city_id AS id FROM tours GROUP BY city_id ORDER BY COUNT(*) DESC LIMIT 1'
  );
  return {
    heavyTourId: heavy ? heavy.id : 1,
    mediumTourId: medium ? medium.id : 1,
    bigCityId: city ? city.id : 1,
  };
};

// Запускає запит кілька разів (перші запуски прогрівають кеш сторінок SQLite)
const timeQuery = async (db, sql, params, { runs, budgetMs }) => {
  const WARMUP = 2;
  const durations = [];
  let rows = [];
  const startedAll = performance.now();
  for (let i = 0; i < WARMUP + runs; i += 1) {
    const started = performance.now();
    rows = await all(db, sql, params);
    const elapsed = performance.now() - started;
    if (i >= WARMUP) durations.push(elapsed);
    // повільний запит не повторюємо надто багато разів
    if (performance.now() - startedAll > budgetMs && durations.length >= 3) {
      break;
    }
  }
  return {
    rows: rows.length,
    bytes: Buffer.byteLength(JSON.stringify(rows)),
    timing: summarize(durations),
  };
};

const analyze = async (dbPath, { runs = 20, budgetMs = 15000 } = {}) =>
  withDb(dbPath, async (db) => {
    const counts = await readCounts(db);
    const size = await readSize(db, dbPath);
    const indexes = await readIndexes(db);
    const migrations = await readMigrations(db);
    const info = await findInfo(db);

    const queries = [];
    for (const query of QUERIES) {
      const sql = sqlOf(query);
      const params = query.params(info);
      const plan = await all(db, `EXPLAIN QUERY PLAN ${sql}`, params);
      const entry = {
        name: query.name,
        scenario: query.scenario,
        file: query.file,
        sql,
        write: Boolean(query.write),
        plan: plan.map((r) => r.detail),
        notes: planNotes(plan),
      };
      if (!query.write) {
        Object.assign(
          entry,
          await timeQuery(db, sql, params, { runs, budgetMs })
        );
        if (entry.rows >= 1000) {
          entry.notes.push(`повертає ${entry.rows} рядків без LIMIT`);
        }
      }
      queries.push(entry);
    }
    return { dbPath, counts, size, indexes, migrations, info, runs, queries };
  });

const renderMarkdown = (report) => {
  const lines = [];
  const mb = (report.size.bytes / 1024 / 1024).toFixed(1);
  lines.push('# Аналіз БД', '');
  lines.push(`- Файл: \`${report.dbPath}\` (${mb} МБ)`);
  lines.push(
    `- Рядків: cities ${report.counts.cities}, tours ${report.counts.tours}, bookings ${report.counts.bookings}, reviews ${report.counts.reviews}`
  );
  lines.push(
    `- Виконані кроки міграцій: ${report.migrations.join(', ') || 'немає'}`
  );
  lines.push(
    `- Запити для вимірів: найпопулярніший тур id=${report.info.heavyTourId}, середній тур id=${report.info.mediumTourId}, місто з найбільшою кількістю турів id=${report.info.bigCityId}`,
    ''
  );
  lines.push('## Індекси', '');
  if (report.indexes.length === 0) lines.push('Індексів немає.');
  for (const index of report.indexes) {
    lines.push(
      `- ${index.table}: \`${index.name}\` (${index.columns.join(', ')})${index.unique ? ', унікальний' : ''}`
    );
  }
  lines.push('', '## Запити', '');
  lines.push(
    '| Запит | Рядків | p50, мс | p95, мс | max, мс | Розмір, КБ | План (перший рядок) |',
    '| --- | ---: | ---: | ---: | ---: | ---: | --- |'
  );
  for (const q of report.queries) {
    const timing = q.timing
      ? `${formatMs(q.timing.p50)} | ${formatMs(q.timing.p95)} | ${formatMs(q.timing.max)}`
      : 'не виконувався | | ';
    lines.push(
      `| ${q.name} | ${q.rows ?? ''} | ${timing} | ${q.bytes ? (q.bytes / 1024).toFixed(0) : ''} | ${q.plan[0] || ''} |`
    );
  }
  lines.push('', '## Плани і спостереження', '');
  for (const q of report.queries) {
    lines.push(`### ${q.name}`, '');
    lines.push(`Сценарій: ${q.scenario}. Файл: \`${q.file}\`.`, '');
    lines.push('```sql', q.sql, '```', '');
    lines.push('План:', '');
    for (const detail of q.plan) lines.push(`- ${detail}`);
    if (q.notes.length > 0) {
      lines.push('', 'Спостереження:', '');
      for (const note of q.notes) lines.push(`- ${note}`);
    }
    lines.push('');
  }
  return lines.join('\n');
};

const main = async () => {
  const { values } = parseArgs({
    options: {
      db: { type: 'string', default: 'tmp/bench.sqlite' },
      runs: { type: 'string', default: '20' },
      out: { type: 'string', default: '' },
    },
  });
  if (!fs.existsSync(values.db)) {
    throw new Error(
      `Файл БД ${values.db} не знайдено. Спершу: node scripts/bench/seed-bulk.js`
    );
  }
  const report = await analyze(values.db, { runs: Number(values.runs) });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = values.out || path.join('reports', 'bench', `db-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'db-analyze.json'),
    JSON.stringify(report, null, 2)
  );
  const markdown = renderMarkdown(report);
  fs.writeFileSync(path.join(dir, 'db-analyze.md'), markdown);
  console.log(markdown);
  console.log(`\nЗвіт збережено: ${dir}`);
};

if (require.main === module) {
  main().catch((err) => {
    console.error(`Помилка: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { analyze, renderMarkdown, planNotes };
