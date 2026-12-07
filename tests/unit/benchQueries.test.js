const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { QUERIES, sqlOf } = require('../../scripts/bench/queries');
const { planNotes } = require('../../scripts/bench/db-analyze');

const normalize = (text) => text.replace(/\s+/g, ' ');

describe('запити для аналізу БД збігаються з кодом репозиторіїв', () => {
  for (const query of QUERIES) {
    test(`${query.name}: усі фрагменти SQL є у ${query.file}`, () => {
      const source = normalize(
        fs.readFileSync(path.join(__dirname, '..', '..', query.file), 'utf8')
      );
      for (const part of query.parts) {
        assert.ok(
          source.includes(normalize(part)),
          `у ${query.file} немає фрагмента: ${part}`
        );
      }
      assert.ok(sqlOf(query).length > 0);
    });
  }
});

describe('planNotes', () => {
  test('помічає повне сканування і тимчасове сортування', () => {
    const notes = planNotes([
      { detail: 'SCAN reviews' },
      { detail: 'USE TEMP B-TREE FOR ORDER BY' },
      { detail: 'SEARCH tours USING INDEX ix_tours_city (city_id=?)' },
      { detail: 'SCAN tours USING COVERING INDEX ix' },
    ]);
    assert.equal(notes.length, 2);
    assert.match(notes[0], /повне сканування/);
    assert.match(notes[1], /TEMP B-TREE|тимчасовому/);
  });
});
