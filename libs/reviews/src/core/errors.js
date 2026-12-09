// Помилки бібліотеки. Вона не знає про HTTP і про помилки застосунку:
// застосунок сам перетворює код помилки на свій тип (див. services/reviewService.js).
const ERROR_CODES = Object.freeze({
  VALIDATION: 'VALIDATION',
  TOUR_NOT_FOUND: 'TOUR_NOT_FOUND',
});

class ReviewsError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ReviewsError';
    this.code = code;
  }
}

module.exports = { ReviewsError, ERROR_CODES };
