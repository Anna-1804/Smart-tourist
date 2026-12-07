// Одноразово додає в package.json команду перевірки межі і бібліотеку в покриття.
// Запуск: node scripts/bench/_apply2.js (можна повторювати). Потім файл можна видалити.
const fs = require('node:fs');

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
pkg.scripts['check:boundaries'] =
  'node scripts/check-boundaries.js libs/reviews/src/core && node scripts/check-boundaries.js libs/reviews/src/adapters';
const include = '--test-coverage-include="libs/reviews/src/core/**"';
if (!pkg.scripts['test:coverage'].includes(include)) {
  pkg.scripts['test:coverage'] = pkg.scripts['test:coverage'].replace(
    '--test-coverage-include="lib/**"',
    `--test-coverage-include="lib/**" ${include}`
  );
}
fs.writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`);
console.log('Готово: package.json оновлено');
