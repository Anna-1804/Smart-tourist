// Пагінація: скільки відгуків віддавати за раз. Межі потрібні, щоб один запит
// не міг повернути десятки тисяч рядків (так було до винесення модуля).
const toInteger = (value) => {
  const number = Number(value);
  return Number.isInteger(number) ? number : NaN;
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Розмір сторінки: не менше 1 і не більше maxPageSize; нечислове → за замовчуванням
const normalizePageSize = (value, { defaultPageSize, maxPageSize }) => {
  const size = toInteger(value);
  if (Number.isNaN(size)) return defaultPageSize;
  return clamp(size, 1, maxPageSize);
};

// Номер сторінки: нечислове або менше 1 → 1; більше за останню → остання
const normalizePage = (value, totalPages) => {
  const page = toInteger(value);
  if (Number.isNaN(page)) return 1;
  return clamp(page, 1, totalPages);
};

const countPages = (total, pageSize) =>
  Math.max(1, Math.ceil(total / pageSize));

module.exports = { normalizePageSize, normalizePage, countPages };
