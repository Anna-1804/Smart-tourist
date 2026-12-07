// Тонкий шар застосунку над бібліотекою відгуків: перетворює тіло форми на
// вхід бібліотеки, а її помилки на помилки з HTTP-статусами.
// Правила валідації й пагінації перевіряє tests/unit/reviewsCore.test.js.
const { test, describe, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

const reviewsModule = require('../../services/reviewsModule');
const reviewService = require('../../services/reviewService');
const { ReviewsError, ERROR_CODES } = require('../../libs/reviews');

const VALID = { user_name: 'Олена', rating: '5', comment: 'Чудово!' };

afterEach(() => mock.restoreAll());

describe('reviewService.addReview', () => {
  test('поля форми передаються в бібліотеку, id повертається', async () => {
    const add = mock.method(reviewsModule, 'addReview', async () => ({
      id: 9,
    }));
    assert.deepEqual(await reviewService.addReview('2', VALID), { id: 9 });
    assert.deepEqual(add.mock.calls[0].arguments[0], {
      tourId: '2',
      userName: 'Олена',
      rating: '5',
      comment: 'Чудово!',
    });
  });

  test('порожнє тіло не падає на деструктуризації', async () => {
    const add = mock.method(reviewsModule, 'addReview', async () => ({
      id: 1,
    }));
    await reviewService.addReview('2');
    assert.equal(add.mock.calls[0].arguments[0].userName, undefined);
  });

  test('помилка валідації бібліотеки → 400', async () => {
    mock.method(reviewsModule, 'addReview', async () => {
      throw new ReviewsError(ERROR_CODES.VALIDATION, 'Заповніть поля');
    });
    await assert.rejects(reviewService.addReview('2', {}), (err) => {
      assert.equal(err.status, 400);
      assert.match(err.message, /Заповніть/);
      return true;
    });
  });

  test('немає туру → 404', async () => {
    mock.method(reviewsModule, 'addReview', async () => {
      throw new ReviewsError(
        ERROR_CODES.TOUR_NOT_FOUND,
        'Екскурсію не знайдено.'
      );
    });
    await assert.rejects(reviewService.addReview('999', VALID), (err) => {
      assert.equal(err.status, 404);
      return true;
    });
  });

  test('чужа помилка проходить без змін', async () => {
    const boom = new Error('БД недоступна');
    mock.method(reviewsModule, 'addReview', async () => {
      throw boom;
    });
    await assert.rejects(reviewService.addReview('2', VALID), (err) => {
      assert.equal(err, boom);
      return true;
    });
  });
});
