// Запити застосунку, які аналізує db-analyze.js. Кожен запит складений із тих
// самих фрагментів SQL, що лежать у репозиторіях; тест tests/unit/benchQueries.test.js
// перевіряє, що фрагменти справді є у файлах (щоб аналіз не розійшовся з кодом).
//
// params(info): параметри запиту; info містить найпопулярніший і середній тури
// та місто з найбільшою кількістю турів (їх знаходить db-analyze.js).
// write: запит змінює дані, тому його не виконують, а лише пояснюють (EXPLAIN).
const REVIEW_ORDER = 'ORDER BY datetime(created_at) DESC, id DESC'; // список відгуків в адмінці (reviewRepository.js)
const BOOKING_BASE =
  'SELECT bookings.*, tours.title AS tour_title FROM bookings JOIN tours ON bookings.tour_id = tours.id';
const BOOKING_ORDER =
  'ORDER BY datetime(bookings.created_at) DESC, bookings.id DESC';

const QUERIES = [
  {
    name: 'cities_all',
    scenario: 'GET / , GET /admin',
    file: 'repositories/tourRepository.js',
    parts: ['SELECT * FROM cities ORDER BY id'],
    params: () => [],
  },
  {
    name: 'tours_all',
    scenario: 'GET / , GET /admin',
    file: 'repositories/tourRepository.js',
    parts: ['SELECT * FROM tours ORDER BY id'],
    params: () => [],
  },
  {
    name: 'tours_by_city',
    scenario: 'GET /?city_id=N',
    file: 'repositories/tourRepository.js',
    parts: ['SELECT * FROM tours WHERE city_id = ? ORDER BY id'],
    params: (info) => [info.bigCityId],
  },
  {
    name: 'tour_by_id',
    scenario: 'POST book/reviews (перевірка туру)',
    file: 'repositories/tourRepository.js',
    parts: ['SELECT * FROM tours WHERE id = ?'],
    params: (info) => [info.heavyTourId],
  },
  {
    name: 'tour_with_city',
    scenario: 'GET /tours/:id',
    file: 'repositories/tourRepository.js',
    parts: [
      'SELECT tours.*, cities.name AS city_name FROM tours JOIN cities ON tours.city_id = cities.id WHERE tours.id = ?',
    ],
    params: (info) => [info.heavyTourId],
  },
  {
    name: 'reviews_by_tour_popular',
    scenario: 'GET /tours/:id (найпопулярніший тур, одна сторінка відгуків)',
    file: 'libs/reviews/src/adapters/sqliteStore.js',
    parts: [
      'SELECT * FROM reviews WHERE tour_id = ? ORDER BY datetime(created_at) DESC, id DESC LIMIT ? OFFSET ?',
    ],
    params: (info) => [info.heavyTourId, 20, 0],
  },
  {
    name: 'reviews_by_tour_median',
    scenario: 'GET /tours/:id (середній тур, одна сторінка відгуків)',
    file: 'libs/reviews/src/adapters/sqliteStore.js',
    parts: [
      'SELECT * FROM reviews WHERE tour_id = ? ORDER BY datetime(created_at) DESC, id DESC LIMIT ? OFFSET ?',
    ],
    params: (info) => [info.mediumTourId, 20, 0],
  },
  {
    name: 'reviews_count_popular',
    scenario: 'GET /tours/:id (кількість відгуків для пагінації)',
    file: 'libs/reviews/src/adapters/sqliteStore.js',
    parts: ['SELECT COUNT(*) AS total FROM reviews WHERE tour_id = ?'],
    params: (info) => [info.heavyTourId],
  },
  {
    name: 'reviews_all',
    scenario: 'GET /admin (усі відгуки)',
    file: 'repositories/reviewRepository.js',
    parts: ['SELECT * FROM reviews', REVIEW_ORDER],
    params: () => [],
  },
  {
    name: 'bookings_by_tour_popular',
    scenario: 'GET /admin?tour_id=N (найпопулярніший тур)',
    file: 'repositories/bookingRepository.js',
    parts: [BOOKING_BASE, 'WHERE bookings.tour_id = ?', BOOKING_ORDER],
    params: (info) => [info.heavyTourId],
  },
  {
    name: 'bookings_all',
    scenario: 'GET /admin (усі бронювання)',
    file: 'repositories/bookingRepository.js',
    parts: [BOOKING_BASE, BOOKING_ORDER],
    params: () => [],
  },
  {
    name: 'booking_idempotency_lookup',
    scenario: 'POST /tours/:id/book',
    file: 'repositories/bookingRepository.js',
    parts: ['SELECT id FROM bookings WHERE idempotency_key = ?'],
    params: () => ['no-such-key-0000'],
  },
  {
    name: 'booking_update_slots',
    scenario: 'POST /tours/:id/book',
    file: 'repositories/bookingRepository.js',
    write: true,
    parts: [
      'UPDATE tours SET available_slots = available_slots - ?',
      'WHERE id = ? AND available_slots >= ?',
    ],
    params: (info) => [1, info.heavyTourId, 1],
  },
  {
    name: 'booking_insert',
    scenario: 'POST /tours/:id/book',
    file: 'repositories/bookingRepository.js',
    write: true,
    parts: [
      'INSERT INTO bookings (tour_id, user_name, user_email, slots_booked, created_at, idempotency_key)',
      'VALUES (?, ?, ?, ?, ?, ?)',
    ],
    params: (info) => [
      info.heavyTourId,
      'x',
      'x@example.com',
      1,
      '2026-01-01 00:00:00',
      'explain-only-key',
    ],
  },
  {
    name: 'review_insert',
    scenario: 'POST /tours/:id/reviews',
    file: 'libs/reviews/src/adapters/sqliteStore.js',
    write: true,
    parts: [
      'INSERT INTO reviews (tour_id, user_name, rating, comment, created_at) VALUES (?, ?, ?, ?, ?)',
    ],
    params: (info) => [info.heavyTourId, 'x', 5, 'x', '2026-01-01 00:00:00'],
  },
];

const sqlOf = (query) => query.parts.join(' ');

module.exports = { QUERIES, sqlOf };
