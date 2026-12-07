// Сценарії навантаження: що саме робить «типовий» відвідувач і адміністратор.
// Це код-версія розділу «Навантаження» зі spec.md: вагу кожного сценарію
// (частку запитів у загальному потоці) можна змінити параметром --mix.
const crypto = require('node:crypto');
const { createPicker, zipfWeights } = require('./stats');

const FORM = { 'content-type': 'application/x-www-form-urlencoded' };
const form = (fields) => new URLSearchParams(fields).toString();

// writes: сценарій змінює дані (на чужому середовищі його вимкнено за замовчуванням)
const SCENARIOS = {
  home: {
    label: 'GET / (усі тури)',
    writes: false,
    build: () => ({ method: 'GET', path: '/' }),
  },
  city: {
    label: 'GET /?city_id=N',
    writes: false,
    build: (ctx) => ({ method: 'GET', path: `/?city_id=${ctx.pickCity()}` }),
  },
  tour: {
    label: 'GET /tours/:id',
    writes: false,
    build: (ctx) => ({ method: 'GET', path: `/tours/${ctx.pickTour()}` }),
  },
  book: {
    label: 'POST /tours/:id/book',
    writes: true,
    build: (ctx) => ({
      method: 'POST',
      path: `/tours/${ctx.pickTour()}/book`,
      headers: FORM,
      body: form({
        user_name: 'Навантаження',
        user_email: `load${ctx.next()}@example.com`,
        slots_booked: '1',
        idempotency_key: crypto.randomUUID(),
      }),
    }),
  },
  review: {
    label: 'POST /tours/:id/reviews',
    writes: true,
    build: (ctx) => ({
      method: 'POST',
      path: `/tours/${ctx.pickTour()}/reviews`,
      headers: FORM,
      body: form({
        user_name: 'Навантаження',
        rating: '5',
        comment: 'Відгук, створений навантажувальним тестом.',
      }),
    }),
  },
  admin_tour: {
    label: 'GET /admin?tour_id=N',
    writes: false,
    build: (ctx) => ({
      method: 'GET',
      path: `/admin?tour_id=${ctx.pickTour()}`,
      headers: { 'x-user-role': 'admin' },
    }),
  },
  admin_all: {
    label: 'GET /admin (усі записи)',
    writes: false,
    build: () => ({
      method: 'GET',
      path: '/admin',
      headers: { 'x-user-role': 'admin' },
    }),
  },
};

// Частки запитів у відсотках (сума 100). Це припущення про «типову роботу»:
// більшість відвідувачів дивляться, бронюють і пишуть відгуки значно рідше,
// адміністратор заходить нечасто. Обґрунтування і зміни: spec.md, розділ 8.
const DEFAULT_MIX = {
  home: 28,
  city: 20,
  tour: 34,
  book: 5,
  review: 5,
  admin_tour: 6,
  admin_all: 2,
};

// "home=30,city=20" → { home: 30, city: 20 }
const parseMix = (text) => {
  const mix = {};
  for (const part of text.split(',')) {
    const [name, weight] = part.split('=').map((s) => s.trim());
    if (!SCENARIOS[name]) {
      throw new Error(
        `Невідомий сценарій "${name}". Доступні: ${Object.keys(SCENARIOS).join(', ')}`
      );
    }
    const value = Number(weight);
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`Вага сценарію "${name}" має бути числом ≥ 0`);
    }
    mix[name] = value;
  }
  return mix;
};

// Список { name, weight } для запуску. Якщо писати в БД не можна
// (чужий стенд), сценарії з записом вимикаються.
const buildMix = (mix = DEFAULT_MIX, { allowWrites = true } = {}) => {
  const entries = Object.entries(mix)
    .filter(([name]) => SCENARIOS[name])
    .map(([name, weight]) => ({
      name,
      weight: !allowWrites && SCENARIOS[name].writes ? 0 : weight,
    }))
    .filter((entry) => entry.weight > 0);
  if (entries.length === 0) {
    throw new Error('У суміші сценаріїв немає жодного запиту');
  }
  return entries;
};

// Контекст генерації запитів: популярні тури й міста вибираються частіше
// (закон Ціпфа), як і в наборі даних із seed-bulk.js.
const createContext = ({ tourIds, cityIds, rng, zipfExponent = 1 }) => {
  const tourPicker = createPicker(
    zipfWeights(tourIds.length, zipfExponent),
    rng
  );
  const cityPicker = createPicker(zipfWeights(cityIds.length, 0.8), rng);
  let counter = 0;
  return {
    pickTour: () => tourIds[tourPicker()],
    pickCity: () => cityIds[cityPicker()],
    next: () => {
      counter += 1;
      return counter;
    },
  };
};

// Вибір сценарію за вагами
const createScenarioPicker = (mix, rng) => {
  const picker = createPicker(
    mix.map((entry) => entry.weight),
    rng
  );
  return () => mix[picker()].name;
};

module.exports = {
  SCENARIOS,
  DEFAULT_MIX,
  parseMix,
  buildMix,
  createContext,
  createScenarioPicker,
};
