// Перевірка межі модуля: node scripts/check-boundaries.js <каталог> [--allow пакет1,пакет2]
//
// Базовий модуль (ядро бібліотеки) не повинен знати, чим саме він користується:
// sqlite3, логером, express чи process.env. Усе це йому передають ззовні (DI).
// Скрипт шукає в ядрі порушення цього правила:
//  - імпорт стороннього пакета (require('sqlite3'), import ... from 'express');
//  - імпорт відносного шляху, який виходить за межі каталогу ядра;
//  - читання process.env.
// Вбудовані модулі Node (`node:...`) дозволені, крім файлової системи, мережі й
// БД-драйверів нижче. Код виходу 1, якщо є порушення (можна ставити в CI).
const fs = require('node:fs');
const path = require('node:path');

const FORBIDDEN_BUILTINS = new Set([
  'fs',
  'fs/promises',
  'net',
  'http',
  'https',
  'child_process',
]);

const IMPORT_PATTERNS = [
  /require\(\s*['"]([^'"]+)['"]\s*\)/g,
  /import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
  /import\(\s*['"]([^'"]+)['"]\s*\)/g,
];

const listFiles = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(full);
    return /\.(js|mjs|cjs|ts)$/.test(entry.name) ? [full] : [];
  });

const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const lineOf = (source, index) => source.slice(0, index).split('\n').length;

const checkFile = (file, coreDir, allow) => {
  const source = stripComments(fs.readFileSync(file, 'utf8'));
  const violations = [];
  for (const pattern of IMPORT_PATTERNS) {
    for (const match of source.matchAll(pattern)) {
      const target = match[1];
      const line = lineOf(source, match.index);
      if (target.startsWith('.')) {
        const resolved = path.resolve(path.dirname(file), target);
        const relative = path.relative(coreDir, resolved);
        if (relative.startsWith('..') || path.isAbsolute(relative)) {
          violations.push({
            file,
            line,
            message: `імпорт виходить за межі ядра: ${target}`,
          });
        }
        continue;
      }
      const builtin = target.replace(/^node:/, '');
      if (target.startsWith('node:') || FORBIDDEN_BUILTINS.has(builtin)) {
        if (FORBIDDEN_BUILTINS.has(builtin)) {
          violations.push({
            file,
            line,
            message: `ядро використовує ${target} (ресурс має приходити через DI)`,
          });
        }
        continue;
      }
      const packageName = target.startsWith('@')
        ? target.split('/').slice(0, 2).join('/')
        : target.split('/')[0];
      if (!allow.includes(packageName)) {
        violations.push({
          file,
          line,
          message: `ядро імпортує сторонній пакет "${packageName}" (реалізація має передаватися ззовні)`,
        });
      }
    }
  }
  for (const match of source.matchAll(/process\.env/g)) {
    violations.push({
      file,
      line: lineOf(source, match.index),
      message:
        'ядро читає process.env (налаштування мають передаватися ззовні)',
    });
  }
  return violations;
};

const checkBoundaries = (dir, { allow = [] } = {}) => {
  const coreDir = path.resolve(dir);
  if (!fs.existsSync(coreDir)) {
    throw new Error(`Каталог ${dir} не знайдено`);
  }
  const files = listFiles(coreDir);
  const violations = files.flatMap((file) => checkFile(file, coreDir, allow));
  return { files: files.length, violations };
};

const main = () => {
  const args = process.argv.slice(2);
  const dir = args.find((a) => !a.startsWith('--'));
  const allowIndex = args.indexOf('--allow');
  const allow =
    allowIndex >= 0 && args[allowIndex + 1]
      ? args[allowIndex + 1].split(',')
      : [];
  if (!dir) {
    console.error(
      'Вкажіть каталог ядра: node scripts/check-boundaries.js <каталог>'
    );
    process.exit(2);
  }
  try {
    const { files, violations } = checkBoundaries(dir, { allow });
    for (const v of violations) {
      console.error(
        `${path.relative(process.cwd(), v.file)}:${v.line}: ${v.message}`
      );
    }
    console.log(
      `Перевірено файлів: ${files}, порушень межі: ${violations.length}`
    );
    process.exit(violations.length > 0 ? 1 : 0);
  } catch (err) {
    console.error(`Помилка: ${err.message}`);
    process.exit(2);
  }
};

if (require.main === module) main();

module.exports = { checkBoundaries };
