// Ядро бібліотеки відгуків перевіряється з підставними реалізаціями портів.
// Це тест контракту портів: що ядро просить у сховища й як рахує сторінки.
// Робота зі справжньою БД перевіряється в tests/data-layer/reviewsStore.test.js.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
  createReviewsService,
  ReviewsError,
  ERROR_CODES,
} = require('../../libs/reviews');
const { checkBoundaries } = require('../../scripts/check-boundaries');

// Підставне сховище: запам'ятовує, що в нього просили
const fakeStore = ({ total = 0, rows = [] } = {}) => {
  const calls = { list: [], insert: [], count: [] };
  return {
    calls,
    countByTour: async (tourId) => {
      calls.count.push(tourId);
      return total;
    },
    listByTour: async (query) => {
      calls.list.push(query);
      return rows;
    },
    insert: async (review) => {
      calls.insert.push(review);
      return { id: 77 };
    },
  };
};

const build = ({ store = fakeStore(), exists = true, ...rest } = {}) => {
  const logs = [];
  const service = createReviewsService({
    store,
    tours: { exists: async () => exists },
    clock: { now: () => new Date('2026-12-07T10:20:30.999Z') },
    logger: { info: (m) => logs.push(m) },
    ...rest,
  });
  return { service, store, logs };
};

const VALID = {
  tourId: '2',
  userName: 'Олена',
  rating: '5',
  comment: 'Чудово!',
};

const rejectsWithCode = (promise, code) =>
  assert.rejects(promise, (err) => {
    assert.ok(err instanceof ReviewsError);
    assert.equal(err.code, code);
    return true;
  });

describe('межа модуля', () => {
  test('ядро не імпортує драйвери, логер проєкту, process.env і файли поза ядром', () => {
    const core = path.join(
      __dirname,
      '..',
      '..',
      'libs',
      'reviews',
      'src',
      'core'
    );
    const { files, violations } = checkBoundaries(core);
    assert.ok(files >= 5);
    assert.deepEqual(violations, []);
  });

  test('адаптер SQLite не імпортує sqlite3: функції запитів передаються ззовні', () => {
    const adapters = path.join(
      __dirname,
      '..',
      '..',
      'libs',
      'reviews',
      'src',
      'adapters'
    );
    assert.deepEqual(checkBoundaries(adapters).violations, []);
  });
});

describe('складання сервісу (DI)', () => {
  test('без обов’язкової залежності → зрозуміла помилка', () => {
    assert.throws(() => createReviewsService(), /"store"/);
    assert.throws(
      () => createReviewsService({ store: fakeStore() }),
      /"tours"/
    );
    assert.throws(
      () =>
        createReviewsService({
          store: fakeStore(),
          tours: { exists: async () => true },
        }),
      /"clock"/
    );
  });

  test('залежність без потрібного методу відхиляється', () => {
    assert.throws(
      () =>
        createReviewsService({
          store: { countByTour: async () => 0 },
          tours: { exists: async () => true },
          clock: { now: () => new Date() },
        }),
      /listByTour\(\)/
    );
  });

  test('логер необов’язковий', async () => {
    const service = createReviewsService({
      store: fakeStore(),
      tours: { exists: async () => true },
      clock: { now: () => new Date() },
    });
    assert.deepEqual(await service.addReview(VALID), { id: 77 });
  });
});

describe('listByTour: пагінація', () => {
  test('порожній тур: сховище за списком не питають', async () => {
    const { service, store } = build();
    const result = await service.listByTour(1);
    assert.deepEqual(result, {
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    });
    assert.equal(store.calls.list.length, 0);
  });

  test('перша сторінка: limit = розмір сторінки, offset = 0', async () => {
    const store = fakeStore({ total: 45, rows: [{ id: 1 }] });
    const { service } = build({ store });
    const result = await service.listByTour('7');
    assert.deepEqual(store.calls.list[0], { tourId: 7, limit: 20, offset: 0 });
    assert.equal(result.totalPages, 3);
    assert.deepEqual(result.items, [{ id: 1 }]);
  });

  test('третя сторінка: offset = 40', async () => {
    const store = fakeStore({ total: 45, rows: [] });
    const { service } = build({ store });
    const result = await service.listByTour(7, { page: '3' });
    assert.equal(store.calls.list[0].offset, 40);
    assert.equal(result.page, 3);
  });

  test('сторінка за межами → остання; сміття → перша', async () => {
    const store = fakeStore({ total: 45, rows: [] });
    const { service } = build({ store });
    assert.equal((await service.listByTour(7, { page: '999' })).page, 3);
    assert.equal((await service.listByTour(7, { page: '-4' })).page, 1);
    assert.equal((await service.listByTour(7, { page: 'abc' })).page, 1);
    assert.equal((await service.listByTour(7, { page: '1.5' })).page, 1);
  });

  test('розмір сторінки обмежено зверху: один запит не поверне тисячі рядків', async () => {
    const store = fakeStore({ total: 36710, rows: [] });
    const { service } = build({ store });
    await service.listByTour(1, { pageSize: 1000000 });
    assert.equal(store.calls.list[0].limit, 100);
    await service.listByTour(1, { pageSize: 0 });
    assert.equal(store.calls.list[1].limit, 1);
    await service.listByTour(1, { pageSize: 'abc' });
    assert.equal(store.calls.list[2].limit, 20);
  });

  test('власні ліміти з налаштувань сервісу', async () => {
    const store = fakeStore({ total: 500, rows: [] });
    const { service } = build({ store, pageSize: 5, maxPageSize: 10 });
    await service.listByTour(1);
    await service.listByTour(1, { pageSize: 50 });
    assert.equal(store.calls.list[0].limit, 5);
    assert.equal(store.calls.list[1].limit, 10);
  });

  for (const bad of ['abc', 0, -1, 1.5, undefined]) {
    test(`некоректний номер туру (${String(bad)}) → помилка валідації`, async () => {
      const { service } = build();
      await rejectsWithCode(service.listByTour(bad), ERROR_CODES.VALIDATION);
    });
  }
});

describe('addReview', () => {
  test('зберігає відгук з числовою оцінкою і часом з годинника', async () => {
    const { service, store, logs } = build();
    assert.deepEqual(await service.addReview(VALID), { id: 77 });
    assert.deepEqual(store.calls.insert[0], {
      tourId: 2,
      userName: 'Олена',
      rating: 5,
      comment: 'Чудово!',
      createdAt: '2026-12-07 10:20:30',
    });
    assert.deepEqual(logs, ['відгук 77 до туру 2']);
  });

  for (const field of ['userName', 'rating', 'comment']) {
    test(`без поля ${field} → валідація`, async () => {
      const { service, store } = build();
      await rejectsWithCode(
        service.addReview({ ...VALID, [field]: '' }),
        ERROR_CODES.VALIDATION
      );
      assert.equal(store.calls.insert.length, 0);
    });
  }

  test('без аргументів → валідація', async () => {
    const { service } = build();
    await rejectsWithCode(service.addReview(), ERROR_CODES.VALIDATION);
  });

  for (const rating of ['0', '6', '2.5', 'abc', '-1']) {
    test(`оцінка ${rating} поза шкалою → валідація`, async () => {
      const { service } = build();
      await rejectsWithCode(
        service.addReview({ ...VALID, rating }),
        ERROR_CODES.VALIDATION
      );
    });
  }

  for (const rating of ['1', '5', 3]) {
    test(`гранична або коректна оцінка ${rating} допустима`, async () => {
      const { service, store } = build();
      await service.addReview({ ...VALID, rating });
      assert.equal(store.calls.insert[0].rating, Number(rating));
    });
  }

  test('немає туру → TOUR_NOT_FOUND, відгук не зберігається', async () => {
    const { service, store } = build({ exists: false });
    await rejectsWithCode(service.addReview(VALID), ERROR_CODES.TOUR_NOT_FOUND);
    assert.equal(store.calls.insert.length, 0);
  });
});
