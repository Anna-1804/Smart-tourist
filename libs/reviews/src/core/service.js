const sqlite3 = require('sqlite3');
const { ReviewsError, ERROR_CODES } = require('./errors');
const { assertPorts } = require('./ports');
const {
  normalizePageSize,
  normalizePage,
  countPages,
} = require('./pagination');

const DEFAULTS = { pageSize: 20, maxPageSize: 100 };

// 'YYYY-MM-DD HH:MM:SS' (UTC): формат, у якому застосунок зберігає час у БД
const formatTimestamp = (date) =>
  date.toISOString().slice(0, 19).replace('T', ' ');

const noopLogger = { info: () => {} };

const validationError = (message) =>
  new ReviewsError(ERROR_CODES.VALIDATION, message);

// Створює сервіс відгуків. Усе зовнішнє приходить аргументами:
//   store, tours, clock (обов'язкові), logger, pageSize, maxPageSize (необов'язкові).
const createReviewsService = ({
  store,
  tours,
  clock,
  logger = noopLogger,
  pageSize = DEFAULTS.pageSize,
  maxPageSize = DEFAULTS.maxPageSize,
} = {}) => {
  assertPorts({ store, tours, clock });
  const limits = { defaultPageSize: pageSize, maxPageSize };

  // Одна сторінка відгуків туру (нові першими) і загальна кількість
  const listByTour = async (tourId, options = {}) => {
    const id = Number(tourId);
    if (!Number.isInteger(id) || id <= 0) {
      throw validationError('Номер екскурсії має бути додатним цілим числом.');
    }
    const size = normalizePageSize(options.pageSize, limits);
    const total = await store.countByTour(id);
    const totalPages = countPages(total, size);
    const page = normalizePage(options.page, totalPages);
    const items =
      total === 0
        ? []
        : await store.listByTour({
            tourId: id,
            limit: size,
            offset: (page - 1) * size,
          });
    return { items, total, page, pageSize: size, totalPages };
  };

  const addReview = async ({ tourId, userName, rating, comment } = {}) => {
    if (!userName || !rating || !comment) {
      throw validationError("Заповніть ім'я, оцінку та текст коментаря.");
    }
    const numRating = Number(rating);
    if (!Number.isInteger(numRating) || numRating < 1 || numRating > 5) {
      throw validationError('Оцінка відгуку має бути від 1 до 5.');
    }
    const id = Number(tourId);
    if (!(await tours.exists(id))) {
      throw new ReviewsError(
        ERROR_CODES.TOUR_NOT_FOUND,
        'Екскурсію не знайдено.'
      );
    }
    const created = await store.insert({
      tourId: id,
      userName,
      rating: numRating,
      comment,
      createdAt: formatTimestamp(clock.now()),
    });
    logger.info(`відгук ${created.id} до туру ${id}`);
    return { id: created.id };
  };

  return { listByTour, addReview };
};

module.exports = { createReviewsService, DEFAULTS };
