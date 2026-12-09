// Публічний контракт бібліотеки (усе, що можна імпортувати ззовні).
const core = require('./core');
const { createSqliteReviewStore } = require('./adapters/sqliteStore');

module.exports = { ...core, createSqliteReviewStore };
