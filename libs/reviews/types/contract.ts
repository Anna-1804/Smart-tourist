// Перевірка типізованого контракту: код нижче пишемо так, як це робив би
// споживач бібліотеки. `tsc --noEmit` має пройти. Рядки з @ts-expect-error
// доводять, що контракт справді ловить неправильне використання: якщо
// помилки немає, сам tsc упаде.
import {
  createReviewsService,
  createSqliteReviewStore,
  ReviewsError,
  ERROR_CODES,
  DEFAULTS,
  type ReviewStore,
  type ReviewsPage,
} from '../src';

const store: ReviewStore = createSqliteReviewStore({
  all: async () => [],
  get: async () => ({ total: 0 }),
  run: async () => ({ lastID: 1, changes: 1 }),
});

const service = createReviewsService({
  store,
  tours: { exists: async () => true },
  clock: { now: () => new Date() },
  logger: { info: (message) => void message },
  pageSize: DEFAULTS.pageSize,
});

export async function usage(): Promise<void> {
  const page: ReviewsPage = await service.listByTour('5', { page: 2 });
  const total: number = page.total;
  const author: string | undefined = page.items[0]?.user_name;
  const created = await service.addReview({
    tourId: 5,
    userName: 'Анна',
    rating: 5,
    comment: 'Чудово',
  });
  const id: number = created.id;
  void [total, author, id];

  try {
    await service.listByTour(0);
  } catch (err) {
    if (err instanceof ReviewsError && err.code === ERROR_CODES.VALIDATION) {
      return;
    }
    throw err;
  }
}

// --- Неправильне використання має бути помилкою компіляції ---

// @ts-expect-error clock — обов'язковий порт
createReviewsService({ store, tours: { exists: async () => true } });

// @ts-expect-error store.insert має повертати { id }
const badStore: ReviewStore = { ...store, insert: async () => 1 };

// @ts-expect-error код помилки може бути лише з ERROR_CODES
new ReviewsError('SOMETHING_ELSE', 'повідомлення');

// @ts-expect-error сервіс не має такого методу
service.deleteReview(1);

void badStore;
