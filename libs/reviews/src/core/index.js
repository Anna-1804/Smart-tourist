const { createReviewsService, DEFAULTS } = require('./service');
const { ReviewsError, ERROR_CODES } = require('./errors');

module.exports = { createReviewsService, DEFAULTS, ReviewsError, ERROR_CODES };
