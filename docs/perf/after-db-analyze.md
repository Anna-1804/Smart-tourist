# Аналіз БД

- Файл: `tmp/bench.sqlite` (78.0 МБ)
- Рядків: cities 25, tours 2000, bookings 200000, reviews 300000
- Виконані кроки міграцій: indexes, schema
- Запити для вимірів: найпопулярніший тур id=1, середній тур id=1001, місто з найбільшою кількістю турів id=1

## Індекси

- tours: `ix_tours_city` (city_id)
- bookings: `ux_bookings_idempotency` (idempotency_key), унікальний
- bookings: `ix_bookings_tour` (tour_id)
- reviews: `ix_reviews_tour_created` (tour_id, (вираз), id)
- reviews: `ix_reviews_tour` (tour_id)

## Запити

| Запит                      | Рядків |        p50, мс | p95, мс | max, мс | Розмір, КБ | План (перший рядок)                                                              |
| -------------------------- | -----: | -------------: | ------: | ------: | ---------: | -------------------------------------------------------------------------------- |
| cities_all                 |     25 |           0.22 |    0.32 |    0.34 |          2 | SCAN cities                                                                      |
| tours_all                  |   2000 |           16.6 |    21.1 |    21.1 |       1288 | SCAN tours                                                                       |
| tours_by_city              |    415 |           2.71 |    4.70 |    5.23 |        267 | SEARCH tours USING INDEX ix_tours_city (city_id=?)                               |
| tour_by_id                 |      1 |           0.20 |    0.32 |    0.44 |          1 | SEARCH tours USING INTEGER PRIMARY KEY (rowid=?)                                 |
| tour_with_city             |      1 |           0.21 |    0.33 |    0.51 |          1 | SEARCH tours USING INTEGER PRIMARY KEY (rowid=?)                                 |
| reviews_by_tour_popular    |     20 |           0.25 |    0.43 |    0.60 |          4 | SEARCH reviews USING INDEX ix_reviews_tour_created (tour_id=?)                   |
| reviews_by_tour_median     |     20 |           0.18 |    0.25 |    0.28 |          4 | SEARCH reviews USING INDEX ix_reviews_tour_created (tour_id=?)                   |
| reviews_count_popular      |      1 |           0.94 |    0.99 |    1.04 |          0 | SEARCH reviews USING COVERING INDEX ix_reviews_tour (tour_id=?)                  |
| reviews_all                | 300000 |           2815 |    4903 |    4903 |      59688 | SCAN reviews                                                                     |
| bookings_by_tour_popular   |  24203 |            427 |     443 |     451 |       5089 | SEARCH tours USING INTEGER PRIMARY KEY (rowid=?)                                 |
| bookings_all               | 200000 |           5163 |    5185 |    5185 |      42489 | SCAN bookings USING INDEX ix_bookings_tour                                       |
| booking_idempotency_lookup |      0 |           0.44 |    0.54 |    0.63 |          0 | SEARCH bookings USING COVERING INDEX ux_bookings_idempotency (idempotency_key=?) |
| booking_update_slots       |        | не виконувався |         |         |            | SEARCH tours USING INTEGER PRIMARY KEY (rowid=?)                                 |
| booking_insert             |        | не виконувався |         |         |            |                                                                                  |
| review_insert              |        | не виконувався |         |         |            |                                                                                  |

## Плани і спостереження

### cities_all

Сценарій: GET / , GET /admin. Файл: `repositories/tourRepository.js`.

```sql
SELECT * FROM cities ORDER BY id
```

План:

- SCAN cities

Спостереження:

- повне сканування таблиці: SCAN cities

### tours_all

Сценарій: GET / , GET /admin. Файл: `repositories/tourRepository.js`.

```sql
SELECT * FROM tours ORDER BY id
```

План:

- SCAN tours

Спостереження:

- повне сканування таблиці: SCAN tours
- повертає 2000 рядків без LIMIT

### tours_by_city

Сценарій: GET /?city_id=N. Файл: `repositories/tourRepository.js`.

```sql
SELECT * FROM tours WHERE city_id = ? ORDER BY id
```

План:

- SEARCH tours USING INDEX ix_tours_city (city_id=?)

### tour_by_id

Сценарій: POST book/reviews (перевірка туру). Файл: `repositories/tourRepository.js`.

```sql
SELECT * FROM tours WHERE id = ?
```

План:

- SEARCH tours USING INTEGER PRIMARY KEY (rowid=?)

### tour_with_city

Сценарій: GET /tours/:id. Файл: `repositories/tourRepository.js`.

```sql
SELECT tours.*, cities.name AS city_name FROM tours JOIN cities ON tours.city_id = cities.id WHERE tours.id = ?
```

План:

- SEARCH tours USING INTEGER PRIMARY KEY (rowid=?)
- SEARCH cities USING INTEGER PRIMARY KEY (rowid=?)

### reviews_by_tour_popular

Сценарій: GET /tours/:id (найпопулярніший тур, одна сторінка відгуків). Файл: `libs/reviews/src/adapters/sqliteStore.js`.

```sql
SELECT * FROM reviews WHERE tour_id = ? ORDER BY datetime(created_at) DESC, id DESC LIMIT ? OFFSET ?
```

План:

- SEARCH reviews USING INDEX ix_reviews_tour_created (tour_id=?)

### reviews_by_tour_median

Сценарій: GET /tours/:id (середній тур, одна сторінка відгуків). Файл: `libs/reviews/src/adapters/sqliteStore.js`.

```sql
SELECT * FROM reviews WHERE tour_id = ? ORDER BY datetime(created_at) DESC, id DESC LIMIT ? OFFSET ?
```

План:

- SEARCH reviews USING INDEX ix_reviews_tour_created (tour_id=?)

### reviews_count_popular

Сценарій: GET /tours/:id (кількість відгуків для пагінації). Файл: `libs/reviews/src/adapters/sqliteStore.js`.

```sql
SELECT COUNT(*) AS total FROM reviews WHERE tour_id = ?
```

План:

- SEARCH reviews USING COVERING INDEX ix_reviews_tour (tour_id=?)

### reviews_all

Сценарій: GET /admin (усі відгуки). Файл: `repositories/reviewRepository.js`.

```sql
SELECT * FROM reviews ORDER BY datetime(created_at) DESC, id DESC
```

План:

- SCAN reviews
- USE TEMP B-TREE FOR ORDER BY

Спостереження:

- повне сканування таблиці: SCAN reviews
- сортування у тимчасовому B-дереві: USE TEMP B-TREE FOR ORDER BY
- повертає 300000 рядків без LIMIT

### bookings_by_tour_popular

Сценарій: GET /admin?tour_id=N (найпопулярніший тур). Файл: `repositories/bookingRepository.js`.

```sql
SELECT bookings.*, tours.title AS tour_title FROM bookings JOIN tours ON bookings.tour_id = tours.id WHERE bookings.tour_id = ? ORDER BY datetime(bookings.created_at) DESC, bookings.id DESC
```

План:

- SEARCH tours USING INTEGER PRIMARY KEY (rowid=?)
- SEARCH bookings USING INDEX ix_bookings_tour (tour_id=?)
- USE TEMP B-TREE FOR ORDER BY

Спостереження:

- сортування у тимчасовому B-дереві: USE TEMP B-TREE FOR ORDER BY
- повертає 24203 рядків без LIMIT

### bookings_all

Сценарій: GET /admin (усі бронювання). Файл: `repositories/bookingRepository.js`.

```sql
SELECT bookings.*, tours.title AS tour_title FROM bookings JOIN tours ON bookings.tour_id = tours.id ORDER BY datetime(bookings.created_at) DESC, bookings.id DESC
```

План:

- SCAN bookings USING INDEX ix_bookings_tour
- SEARCH tours USING INTEGER PRIMARY KEY (rowid=?)
- USE TEMP B-TREE FOR ORDER BY

Спостереження:

- сортування у тимчасовому B-дереві: USE TEMP B-TREE FOR ORDER BY
- повертає 200000 рядків без LIMIT

### booking_idempotency_lookup

Сценарій: POST /tours/:id/book. Файл: `repositories/bookingRepository.js`.

```sql
SELECT id FROM bookings WHERE idempotency_key = ?
```

План:

- SEARCH bookings USING COVERING INDEX ux_bookings_idempotency (idempotency_key=?)

### booking_update_slots

Сценарій: POST /tours/:id/book. Файл: `repositories/bookingRepository.js`.

```sql
UPDATE tours SET available_slots = available_slots - ? WHERE id = ? AND available_slots >= ?
```

План:

- SEARCH tours USING INTEGER PRIMARY KEY (rowid=?)

### booking_insert

Сценарій: POST /tours/:id/book. Файл: `repositories/bookingRepository.js`.

```sql
INSERT INTO bookings (tour_id, user_name, user_email, slots_booked, created_at, idempotency_key) VALUES (?, ?, ?, ?, ?, ?)
```

План:

### review_insert

Сценарій: POST /tours/:id/reviews. Файл: `libs/reviews/src/adapters/sqliteStore.js`.

```sql
INSERT INTO reviews (tour_id, user_name, rating, comment, created_at) VALUES (?, ?, ?, ?, ?)
```

План:
