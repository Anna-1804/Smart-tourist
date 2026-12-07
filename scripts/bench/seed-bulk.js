// Створює велику тестову БД для вимірювань: node scripts/bench/seed-bulk.js
//
// Чому окремий файл БД: на 2 турах і 1 відгуку з seedIfEmpty жоден запит не буде
// повільним, і боттлнеки не видно. Тут дані схожі на реальні: популярні тури мають
// набагато більше відгуків і бронювань, ніж решта (розподіл Ціпфа).
//
// Скрипт використовує справжній sqlite3 і ту саму схему, що й застосунок
// (крок міграції `schema`). Індекси створює окремий крок `indexes`, як у контейнері;
// з --no-indexes можна отримати БД без них і виміряти різницю.
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const {
  openDatabase,
  prepareConnection,
  runMigrationStep,
} = require('../../database');
const { createRng, createPicker, zipfWeights } = require('./stats');
const { exec, run, close, readCounts, readSize } = require('./dbinfo');

const CITY_NAMES = [
  'Львів',
  'Київ',
  'Одеса',
  'Харків',
  'Дніпро',
  'Івано-Франківськ',
  'Чернівці',
  'Ужгород',
  "Кам'янець-Подільський",
  'Луцьк',
  'Тернопіль',
  'Вінниця',
  'Житомир',
  'Полтава',
  'Чернігів',
  'Суми',
  'Черкаси',
  'Запоріжжя',
  'Миколаїв',
  'Херсон',
  'Рівне',
  'Хмельницький',
  'Кропивницький',
  'Біла Церква',
  'Умань',
];
const FIRST_NAMES = ['Олена', 'Андрій', 'Марія', 'Іван', 'Ірина', 'Петро'];
const COMMENTS = [
  'Чудова екскурсія, гід розповідав цікаво й без поспіху.',
  'Непогано, але було забагато людей у групі.',
  'Маршрут добре продуманий, встигли побачити все заплановане.',
  'Рекомендую брати зручне взуття, багато ходити пішки.',
  'Дуже сподобалось, обов’язково повернемось ще раз.',
  'Організація на високому рівні, зустріч вчасно.',
];
const IMAGE_URL = 'https://example.com/images/tour.jpg';

// Скільки значень у INSERT: SQLite за замовчуванням дозволяє не більше 999
// параметрів в одному запиті (у нових версіях більше, але тримаємо запас).
const MAX_VARIABLES = 900;

const pad = (n) => String(n).padStart(2, '0');
const formatIso = (date) =>
  `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
  `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;

// Вставка пачками: INSERT ... VALUES (...),(...),... в одній транзакції
const insertRows = async (db, table, columns, count, makeRow) => {
  const rowsPerStatement = Math.max(
    1,
    Math.floor(MAX_VARIABLES / columns.length)
  );
  const placeholder = `(${columns.map(() => '?').join(', ')})`;
  await run(db, 'BEGIN');
  try {
    for (let from = 0; from < count; from += rowsPerStatement) {
      const to = Math.min(count, from + rowsPerStatement);
      const params = [];
      for (let i = from; i < to; i += 1) params.push(...makeRow(i));
      await run(
        db,
        `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${Array(to - from)
          .fill(placeholder)
          .join(', ')}`,
        params
      );
    }
    await run(db, 'COMMIT');
  } catch (err) {
    await run(db, 'ROLLBACK').catch(() => {});
    throw err;
  }
};

const seedDatabase = async ({
  out,
  cities = 25,
  tours = 2000,
  bookings = 200000,
  reviews = 300000,
  seed = 1,
  indexes = true,
  zipfExponent = 1,
  log = () => {},
}) => {
  const rng = createRng(seed);
  // Фіксована «поточна» дата: набір даних не залежить від дня запуску
  const nowMs = Date.UTC(2026, 10, 1);
  const randomDate = () =>
    formatIso(new Date(nowMs - Math.floor(rng() * 730 * 86400) * 1000));

  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    fs.rmSync(out + suffix, { force: true });
  }

  const db = await openDatabase(out);
  try {
    await prepareConnection(db);
    // Лише на час наповнення: без перевірки ключів і зайвих синхронізацій
    // (налаштування не зберігаються у файлі БД)
    await exec(db, 'PRAGMA foreign_keys = OFF; PRAGMA synchronous = OFF;');
    await runMigrationStep(db, 'schema');

    const started = Date.now();
    const tourPicker = createPicker(zipfWeights(tours, zipfExponent), rng);
    const cityPicker = createPicker(zipfWeights(cities, 0.8), rng);

    await insertRows(db, 'cities', ['name', 'description'], cities, (i) => [
      CITY_NAMES[i] || `Місто ${i + 1}`,
      `Опис міста ${i + 1}.`,
    ]);
    log(`міста: ${cities}`);

    await insertRows(
      db,
      'tours',
      [
        'city_id',
        'title',
        'description',
        'program',
        'price',
        'available_slots',
        'image_url',
      ],
      tours,
      (i) => [
        cityPicker() + 1,
        `Екскурсія ${i + 1}`,
        `Пішохідна екскурсія №${i + 1}: історія, архітектура й місцеві легенди. `.repeat(
          3
        ),
        '1. Збір групи. 2. Основна частина маршруту. 3. Вільний час. 4. Повернення.',
        200 + Math.floor(rng() * 56) * 50,
        // Багато місць, щоб бронювання під час навантаження не вичерпали туру
        1000000,
        IMAGE_URL,
      ]
    );
    log(`тури: ${tours}`);

    await insertRows(
      db,
      'bookings',
      [
        'tour_id',
        'user_name',
        'user_email',
        'slots_booked',
        'created_at',
        'idempotency_key',
      ],
      bookings,
      (i) => [
        tourPicker() + 1,
        FIRST_NAMES[i % FIRST_NAMES.length],
        `user${i + 1}@example.com`,
        1 + Math.floor(rng() * 4),
        randomDate(),
        `seed-booking-${i + 1}`,
      ]
    );
    log(`бронювання: ${bookings}`);

    await insertRows(
      db,
      'reviews',
      ['tour_id', 'user_name', 'rating', 'comment', 'created_at'],
      reviews,
      (i) => [
        tourPicker() + 1,
        FIRST_NAMES[(i + 3) % FIRST_NAMES.length],
        // більше оцінок 4–5, як у життєвих відгуках
        Math.min(5, 1 + Math.floor(rng() ** 0.5 * 5)),
        COMMENTS[i % COMMENTS.length],
        randomDate(),
      ]
    );
    log(`відгуки: ${reviews}`);

    if (indexes) {
      const indexStarted = Date.now();
      await runMigrationStep(db, 'indexes');
      log(`індекси: ${Date.now() - indexStarted} мс`);
    } else {
      log('індекси НЕ створено (--no-indexes)');
    }

    const counts = await readCounts(db);
    const size = await readSize(db, out);
    return { counts, size, ms: Date.now() - started, indexes };
  } finally {
    await close(db);
  }
};

const main = async () => {
  const { values } = parseArgs({
    options: {
      out: { type: 'string', default: 'tmp/bench.sqlite' },
      cities: { type: 'string', default: '25' },
      tours: { type: 'string', default: '2000' },
      bookings: { type: 'string', default: '200000' },
      reviews: { type: 'string', default: '300000' },
      seed: { type: 'string', default: '1' },
      'no-indexes': { type: 'boolean', default: false },
    },
  });
  const options = {
    out: values.out,
    cities: Number(values.cities),
    tours: Number(values.tours),
    bookings: Number(values.bookings),
    reviews: Number(values.reviews),
    seed: Number(values.seed),
    indexes: !values['no-indexes'],
  };
  console.log(`Створюю ${options.out}:`, JSON.stringify(options));
  const result = await seedDatabase({ ...options, log: console.log });
  const mb = (result.size.bytes / 1024 / 1024).toFixed(1);
  console.log(
    `Готово за ${(result.ms / 1000).toFixed(1)} с. Рядків: ${JSON.stringify(result.counts)}, розмір: ${mb} МБ`
  );
};

if (require.main === module) {
  main().catch((err) => {
    console.error(`Помилка: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { seedDatabase };
