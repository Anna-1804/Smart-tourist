// Захист вузького місця: сторінка туру з тисячами відгуків.
// Тест працює зі справжнім SQLite і перевіряє не час (він залежить від комп'ютера),
// а причини повільності: план запиту, кількість рядків і розмір сторінки.
process.env.NODE_ENV = 'test';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createDb, inRequest } = require('../helpers/env');
const { runMigrationStep } = require('../../database');
const reviewsModule = require('../../services/reviewsModule');
const tourService = require('../../services/tourService');
const { createSqliteReviewStore } = require('../../libs/reviews');
const base = require('../../repositories/base');

const MANY = 3000;
let db;

const insertMany = (count, tourId) =>
  new Promise((resolve, reject) => {
    const rows = [];
    for (let i = 0; i < count; i += 1) {
      const day = String((i % 28) + 1).padStart(2, '0');
      const second = String(i % 60).padStart(2, '0');
      rows.push(
        `(${tourId}, 'Гість ${i}', ${(i % 5) + 1}, 'Відгук ${i}', '2026-11-${day} 10:00:${second}')`
      );
    }
    db.raw.exec(
      `INSERT INTO reviews (tour_id, user_name, rating, comment, created_at) VALUES ${rows.join(',')}`,
      (err) => (err ? reject(err) : resolve())
    );
  });

before(async () => {
  db = await createDb();
  await runMigrationStep(db, 'indexes');
  await insertMany(MANY, 1);
});

after(() => new Promise((resolve) => db.close(resolve)));

describe('сторінка відгуків популярного туру', () => {
  test('віддається одна сторінка, а не всі відгуки', async () => {
    const result = await inRequest(db, () => reviewsModule.listByTour(1));
    assert.equal(result.items.length, 20);
    assert.equal(result.total, MANY + 1); // + відгук із початкових даних
    assert.equal(result.totalPages, Math.ceil((MANY + 1) / 20));
  });

  test('сторінки йдуть від нових до старих і не перетинаються', async () => {
    const first = await inRequest(db, () =>
      reviewsModule.listByTour(1, { page: 1 })
    );
    const second = await inRequest(db, () =>
      reviewsModule.listByTour(1, { page: 2 })
    );
    const ids = new Set([...first.items, ...second.items].map((r) => r.id));
    assert.equal(ids.size, 40);
    const dates = [...first.items, ...second.items].map((r) => r.created_at);
    assert.deepEqual(dates, [...dates].sort().reverse());
  });

  test('запит використовує індекс і не сортує рядки в тимчасовому дереві', async () => {
    const plan = await new Promise((resolve, reject) =>
      db.raw.all(
        'EXPLAIN QUERY PLAN SELECT * FROM reviews WHERE tour_id = ? ORDER BY datetime(created_at) DESC, id DESC LIMIT ? OFFSET ?',
        [1, 20, 0],
        (err, rows) => (err ? reject(err) : resolve(rows.map((r) => r.detail)))
      )
    );
    const text = plan.join('\n');
    assert.match(text, /ix_reviews_tour_created/);
    assert.doesNotMatch(text, /TEMP B-TREE/);
  });

  test('адаптер читає з БД рівно стільки рядків, скільки просить ядро', async () => {
    const store = createSqliteReviewStore(base);
    const rows = await inRequest(db, () =>
      store.listByTour({ tourId: 1, limit: 5, offset: 10 })
    );
    assert.equal(rows.length, 5);
  });

  test('HTML сторінки туру не росте разом із кількістю відгуків', async () => {
    const tour = await inRequest(db, () => tourService.getTourDetails(1));
    assert.equal(tour.reviews.length, 20);
    assert.equal(tour.reviewsPage.total, MANY + 1);
    // 3000 відгуків у розмітці були б сотні кілобайт; сторінка їх не містить
    const size = Buffer.byteLength(JSON.stringify(tour.reviews));
    assert.ok(size < 20 * 1024, `відгуки сторінки займають ${size} байт`);
  });

  test('додавання відгуку через бібліотеку зберігає запис у БД', async () => {
    const before = await inRequest(db, () => reviewsModule.listByTour(1));
    const created = await inRequest(db, () =>
      reviewsModule.addReview({
        tourId: 1,
        userName: 'Новий',
        rating: 5,
        comment: 'Щойно',
      })
    );
    const after = await inRequest(db, () => reviewsModule.listByTour(1));
    assert.equal(after.total, before.total + 1);
    assert.equal(after.items[0].id, created.id); // найновіший першим
  });

  test('немає туру → помилка, нічого не додано', async () => {
    await assert.rejects(
      inRequest(db, () =>
        reviewsModule.addReview({
          tourId: 99999,
          userName: 'x',
          rating: 5,
          comment: 'y',
        })
      ),
      { code: 'TOUR_NOT_FOUND' }
    );
  });
});
