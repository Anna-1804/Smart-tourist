# Аналіз БД

- Файл: `tmp/bench.sqlite` (68.2 МБ)
- Рядків: cities 25, tours 2000, bookings 200000, reviews 300000
- Виконані кроки міграцій: indexes, schema
- Запити для вимірів: найпопулярніший тур id=1, середній тур id=1001, місто з найбільшою кількістю турів id=1

## Індекси

- tours: `ix_tours_city` (city_id)
- bookings: `ux_bookings_idempotency` (idempotency_key), унікальний
- bookings: `ix_bookings_tour` (tour_id)
- reviews: `ix_reviews_tour` (tour_id)

## Запити

| Запит                      | Рядків |        p50, мс | p95, мс | max, мс | Розмір, КБ | План (перший рядок)                                                              |
| -------------------------- | -----: | -------------: | ------: | ------: | ---------: | -------------------------------------------------------------------------------- |
| cities_all                 |     25 |           0.30 |    0.52 |    0.54 |          2 | SCAN cities                                                                      |
| tours_all                  |   2000 |           14.6 |    23.0 |    23.0 |       1288 | SCAN tours                                                                       |
| tours_by_city              |    415 |           2.89 |    3.56 |    3.88 |        267 | SEARCH tours USING INDEX ix_tours_city (city_id=?)                               |
| tour_by_id                 |      1 |           0.20 |    0.27 |    0.32 |          1 | SEARCH tours USING INTEGER PRIMARY KEY (rowid=?)                                 |
| tour_with_city             |      1 |           0.17 |    0.23 |    0.26 |          1 | SEARCH tours USING INTEGER PRIMARY KEY (rowid=?)                                 |
| reviews_by_tour_popular    |  36710 |            249 |     343 |     421 |       7268 | SEARCH reviews USING INDEX ix_reviews_tour (tour_id=?)                           |
| reviews_by_tour_median     |     40 |           0.40 |    0.59 |    0.68 |          8 | SEARCH reviews USING INDEX ix_reviews_tour (tour_id=?)                           |
| reviews_all                | 300000 |           3948 |    5092 |    5092 |      59688 | SCAN reviews                                                                     |
| bookings_by_tour_popular   |  24203 |            439 |     455 |     467 |       5089 | SEARCH tours USING INTEGER PRIMARY KEY (rowid=?)                                 |
| bookings_all               | 200000 |           1940 |    2219 |    2219 |      42489 | SCAN bookings USING INDEX ix_bookings_tour                                       |
| booking_idempotency_lookup |      0 |           0.52 |    0.69 |    0.74 |          0 | SEARCH bookings USING COVERING INDEX ux_bookings_idempotency (idempotency_key=?) |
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

Сценарій: GET /tours/:id (найпопулярніший тур). Файл: `repositories/reviewRepository.js`.

```sql
SELECT * FROM reviews WHERE tour_id = ? ORDER BY datetime(created_at) DESC, id DESC
```

План:

- SEARCH reviews USING INDEX ix_reviews_tour (tour_id=?)
- USE TEMP B-TREE FOR ORDER BY

Спостереження:

- сортування у тимчасовому B-дереві: USE TEMP B-TREE FOR ORDER BY
- повертає 36710 рядків без LIMIT

### reviews_by_tour_median

Сценарій: GET /tours/:id (середній тур). Файл: `repositories/reviewRepository.js`.

```sql
SELECT * FROM reviews WHERE tour_id = ? ORDER BY datetime(created_at) DESC, id DESC
```

План:

- SEARCH reviews USING INDEX ix_reviews_tour (tour_id=?)
- USE TEMP B-TREE FOR ORDER BY

Спостереження:

- сортування у тимчасовому B-дереві: USE TEMP B-TREE FOR ORDER BY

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

Сценарій: POST /tours/:id/reviews. Файл: `repositories/reviewRepository.js`.

```sql
INSERT INTO reviews (tour_id, user_name, rating, comment, created_at) VALUES (?, ?, ?, ?, ?)
```

План:
