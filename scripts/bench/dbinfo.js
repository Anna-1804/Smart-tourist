// Допоміжні функції для роботи з файлом БД поза застосунком: відкрити, порахувати
// рядки, прочитати індекси. БД відкривається тим самим кодом, що й застосунок
// (database/index.js), тобто справжнім sqlite3.
const fs = require('node:fs');
const { openDatabase } = require('../../database');

const all = (db, sql, params = []) =>
  new Promise((resolve, reject) =>
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
  );
const get = (db, sql, params = []) =>
  new Promise((resolve, reject) =>
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)))
  );
const exec = (db, sql) =>
  new Promise((resolve, reject) =>
    db.exec(sql, (err) => (err ? reject(err) : resolve()))
  );
const run = (db, sql, params = []) =>
  new Promise((resolve, reject) =>
    db.run(sql, params, function onDone(err) {
      return err ? reject(err) : resolve({ changes: this.changes });
    })
  );
const close = (db) =>
  new Promise((resolve, reject) =>
    db.close((err) => (err ? reject(err) : resolve()))
  );

// Відкриває БД, виконує work(db), завжди закриває
const withDb = async (filePath, work) => {
  const db = await openDatabase(filePath);
  try {
    await exec(db, 'PRAGMA busy_timeout = 5000;');
    return await work(db);
  } finally {
    await close(db);
  }
};

const TABLES = ['cities', 'tours', 'bookings', 'reviews'];

const readCounts = async (db) => {
  const counts = {};
  for (const table of TABLES) {
    const row = await get(db, `SELECT COUNT(*) AS n FROM ${table}`);
    counts[table] = row.n;
  }
  return counts;
};

// Ідентифікатори для генерації запитів: тури (за зростанням id) і міста
const readIds = async (db) => ({
  tourIds: (await all(db, 'SELECT id FROM tours ORDER BY id')).map((r) => r.id),
  cityIds: (await all(db, 'SELECT id FROM cities ORDER BY id')).map(
    (r) => r.id
  ),
});

// Які індекси є в БД зараз (у вигляді "таблиця: назва (стовпці)")
const readIndexes = async (db) => {
  const result = [];
  for (const table of TABLES) {
    const list = await all(db, `PRAGMA index_list(${table})`);
    for (const index of list) {
      const columns = await all(db, `PRAGMA index_info(${index.name})`);
      result.push({
        table,
        name: index.name,
        unique: Boolean(index.unique),
        columns: columns.map((c) => c.name || '(вираз)'),
      });
    }
  }
  return result;
};

const readSize = async (db, filePath) => {
  const { page_count: pages } = await get(db, 'PRAGMA page_count');
  const { page_size: pageSize } = await get(db, 'PRAGMA page_size');
  let fileBytes = null;
  try {
    fileBytes = fs.statSync(filePath).size;
  } catch {
    // файл може бути відсутній (БД у пам'яті)
  }
  return { pages, pageSize, bytes: pages * pageSize, fileBytes };
};

const readMigrations = async (db) => {
  try {
    return (
      await all(db, 'SELECT name FROM schema_migrations ORDER BY name')
    ).map((r) => r.name);
  } catch {
    return [];
  }
};

module.exports = {
  all,
  get,
  exec,
  run,
  close,
  withDb,
  readCounts,
  readIds,
  readIndexes,
  readSize,
  readMigrations,
  TABLES,
};
