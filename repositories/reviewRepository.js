const { all } = require('./base');

const ORDER = 'ORDER BY datetime(created_at) DESC, id DESC';

// Читання відгуків туру і додавання відгуку переїхали в libs/reviews.
// Тут лишився список для адмін-панелі (tourId = null → усі відгуки).
exports.list = (tourId) =>
  tourId
    ? all(`SELECT * FROM reviews WHERE tour_id = ? ${ORDER}`, [tourId])
    : all(`SELECT * FROM reviews ${ORDER}`);
