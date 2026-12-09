const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { checkBoundaries } = require('../../scripts/check-boundaries');

describe('перевірка межі ядра', () => {
  let root;
  const write = (name, text) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'boundary-'));
    write(
      'clean/index.js',
      "const { a } = require('./util');\nmodule.exports = { a };\n"
    );
    write(
      'clean/util.js',
      "const assert = require('node:assert');\nexports.a = 1;\n"
    );
    write(
      'dirty/index.js',
      "const db = require('sqlite3');\nconst x = process.env.DB;\n"
    );
    write(
      'dirty/leak.js',
      "const repo = require('../outside/repo');\nrequire('node:fs');\n"
    );
    write(
      'dirty/comment.js',
      "// require('express')\n/* require('ejs') */\nmodule.exports = 1;\n"
    );
    write(
      'ts/index.ts',
      "import { Pool } from 'pg';\nimport type { A } from './types';\n"
    );
    write('ts/types.ts', 'export type A = string;\n');
    write('allowed/index.js', "require('zod');\nrequire('@scope/pkg/sub');\n");
    write('outside/repo.js', 'module.exports = 1;\n');
  });

  after(() => fs.rmSync(root, { recursive: true, force: true }));

  test('чисте ядро: порушень немає', () => {
    const result = checkBoundaries(path.join(root, 'clean'));
    assert.equal(result.files, 2);
    assert.deepEqual(result.violations, []);
  });

  test('знаходить пакет, process.env, вихід за межі й node:fs', () => {
    const { violations } = checkBoundaries(path.join(root, 'dirty'));
    const text = violations.map((v) => v.message).join('\n');
    assert.match(text, /sqlite3/);
    assert.match(text, /process\.env/);
    assert.match(text, /виходить за межі/);
    assert.match(text, /node:fs/);
  });

  test('коментарі не рахуються порушенням', () => {
    const { violations } = checkBoundaries(path.join(root, 'dirty'));
    assert.ok(!violations.some((v) => /comment\.js$/.test(v.file)));
  });

  test('TypeScript: пакет pg — порушення, import type із сусіднього файлу — ні', () => {
    const { violations } = checkBoundaries(path.join(root, 'ts'));
    assert.equal(violations.length, 1);
    assert.match(violations[0].message, /"pg"/);
  });

  test('allow дозволяє вказані пакети', () => {
    const dir = path.join(root, 'allowed');
    assert.equal(checkBoundaries(dir).violations.length, 2);
    assert.equal(
      checkBoundaries(dir, { allow: ['zod', '@scope/pkg'] }).violations.length,
      0
    );
  });

  test('неіснуючий каталог → помилка', () => {
    assert.throws(() => checkBoundaries(path.join(root, 'nope')));
  });
});
