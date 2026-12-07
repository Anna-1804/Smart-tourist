// Реалізація порту ReviewStore для SQLite. Сам драйвер сюди не імпортується:
// застосунок передає три функції виконання запитів, і адаптер не знає, звідки
// береться з'єднання (у цьому проєкті воно живе в контексті запиту).
//
//   all(sql, params) → Promise<рядки>
//   get(sql, params) → Promise<рядок>
//   run(sql, params) → Promise<{ lastID, changes }>
const createSqliteReviewStore = ({ all, get, run }) => ({
  async countByTour(tourId) {
    const row = await get(
      'SELECT COUNT(*) AS total FROM reviews WHERE tour_id = ?',
      [tourId]
    );
    return row.total;
  },

  // Сортування збігається з індексом ix_reviews_tour_created, тому SQLite
  // читає лише потрібні рядки й не сортує їх у тимчасовому дереві.
  listByTour({ tourId, limit, offset }) {
    return all(
      'SELECT * FROM reviews WHERE tour_id = ? ORDER BY datetime(created_at) DESC, id DESC LIMIT ? OFFSET ?',
      [tourId, limit, offset]
    );
  },

  async insert({ tourId, userName, rating, comment, createdAt }) {
    const result = await run(
      'INSERT INTO reviews (tour_id, user_name, rating, comment, created_at) VALUES (?, ?, ?, ?, ?)',
      [tourId, userName, rating, comment, createdAt]
    );
    return { id: result.lastID };
  },
});

module.exports = { createSqliteReviewStore };
