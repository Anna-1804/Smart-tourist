// Корінь складання (composition root): єдине місце, де бібліотека відгуків
// отримує свої залежності. Бібліотека нічого не знає про sqlite3, репозиторії
// чи логер проєкту, лише про порти, які тут реалізовано.
const tourRepo = require('../repositories/tourRepository');
const { all, get, run } = require('../repositories/base');
const logger = require('../lib/logger');
const {
  createReviewsService,
  createSqliteReviewStore,
} = require('../libs/reviews');

// Скільки відгуків показуємо на сторінці туру за раз
const REVIEWS_PAGE_SIZE = 20;

module.exports = createReviewsService({
  store: createSqliteReviewStore({ all, get, run }),
  tours: { exists: async (id) => Boolean(await tourRepo.findTour(id)) },
  clock: { now: () => new Date() },
  logger,
  pageSize: REVIEWS_PAGE_SIZE,
});
