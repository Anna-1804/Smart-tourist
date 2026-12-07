const reviewsModule = require('./reviewsModule');
const { ReviewsError, ERROR_CODES } = require('../libs/reviews');
const { ValidationError, NotFoundError } = require('../lib/errors');

// Помилки бібліотеки → помилки застосунку (з HTTP-статусами)
const toAppError = (err) => {
  if (!(err instanceof ReviewsError)) return err;
  if (err.code === ERROR_CODES.TOUR_NOT_FOUND) {
    return new NotFoundError(err.message);
  }
  return new ValidationError(err.message);
};

exports.addReview = async (tourId, body = {}) => {
  try {
    return await reviewsModule.addReview({
      tourId,
      userName: body.user_name,
      rating: body.rating,
      comment: body.comment,
    });
  } catch (err) {
    throw toAppError(err);
  }
};
