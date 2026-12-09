// Публічний контракт бібліотеки @smart-tourist/reviews.
// Описує лише те, що експортує src/index.js. Внутрішні файли (core/*, adapters/*)
// не є частиною контракту: імпортувати їх напряму не можна.

/** Рядок таблиці reviews (так її створює database/index.js). */
export interface ReviewRow {
  id: number;
  tour_id: number | null;
  user_name: string;
  rating: number | null;
  comment: string | null;
  created_at: string | null;
}

// ---- Порти: що бібліотеці потрібно ззовні (DI) ----

export interface ReviewStore {
  countByTour(tourId: number): Promise<number>;
  /** Нові відгуки першими. */
  listByTour(query: {
    tourId: number;
    limit: number;
    offset: number;
  }): Promise<ReviewRow[]>;
  insert(review: {
    tourId: number;
    userName: string;
    rating: number;
    comment: string;
    /** 'YYYY-MM-DD HH:MM:SS' (UTC) */
    createdAt: string;
  }): Promise<{ id: number }>;
}

export interface TourLookup {
  exists(tourId: number): Promise<boolean>;
}

export interface Clock {
  now(): Date;
}

export interface Logger {
  info(message: string): void;
}

export interface ReviewsServiceDeps {
  store: ReviewStore;
  tours: TourLookup;
  clock: Clock;
  logger?: Logger;
  /** Розмір сторінки за замовчуванням (DEFAULTS.pageSize). */
  pageSize?: number;
  /** Верхня межа розміру сторінки (DEFAULTS.maxPageSize). */
  maxPageSize?: number;
}

// ---- Сервіс ----

export interface ListOptions {
  /** Нечислове або менше 1 → 1; більше за останню → остання. */
  page?: number | string;
  /** Нечислове → за замовчуванням; обмежується діапазоном 1..maxPageSize. */
  pageSize?: number | string;
}

export interface ReviewsPage {
  items: ReviewRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface NewReview {
  tourId: number | string;
  userName: string;
  /** Ціле від 1 до 5; інакше ReviewsError з кодом VALIDATION. */
  rating: number | string;
  comment: string;
}

export interface ReviewsService {
  /** @throws {ReviewsError} VALIDATION, якщо tourId не додатне ціле. */
  listByTour(
    tourId: number | string,
    options?: ListOptions
  ): Promise<ReviewsPage>;
  /** @throws {ReviewsError} VALIDATION або TOUR_NOT_FOUND. */
  addReview(input: NewReview): Promise<{ id: number }>;
}

/** @throws {TypeError} якщо не передано обов'язковий порт або в ньому немає методу. */
export function createReviewsService(deps: ReviewsServiceDeps): ReviewsService;

export const DEFAULTS: { pageSize: number; maxPageSize: number };

// ---- Помилки ----

export const ERROR_CODES: Readonly<{
  VALIDATION: 'VALIDATION';
  TOUR_NOT_FOUND: 'TOUR_NOT_FOUND';
}>;

export type ReviewsErrorCode = 'VALIDATION' | 'TOUR_NOT_FOUND';

export class ReviewsError extends Error {
  readonly code: ReviewsErrorCode;
  constructor(code: ReviewsErrorCode, message: string);
}

// ---- Адаптер SQLite ----

/** Функції виконання запитів: драйвер у бібліотеку не імпортується. */
export interface SqlExecutor {
  all(sql: string, params?: unknown[]): Promise<any[]>;
  get(sql: string, params?: unknown[]): Promise<any>;
  run(
    sql: string,
    params?: unknown[]
  ): Promise<{ lastID: number; changes: number }>;
}

export function createSqliteReviewStore(db: SqlExecutor): ReviewStore;
