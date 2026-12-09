// Одноразово додає команди вимірювань у package.json і Makefile.
// Запуск: node scripts/bench/_apply.js (можна повторювати: дублів не буде).
// Після запуску цей файл можна видалити.
const fs = require('node:fs');

const NPM_SCRIPTS = {
  'bench:seed': 'node scripts/bench/seed-bulk.js',
  'bench:db': 'node scripts/bench/db-analyze.js',
  'bench:load': 'node scripts/bench/run.js',
  'bench:profile': 'node scripts/bench/run.js --profile',
};

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
for (const [name, command] of Object.entries(NPM_SCRIPTS)) {
  pkg.scripts[name] = command;
}
fs.writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`);

const MAKE_BLOCK = `
# --- Лабораторна 5: вимірювання ---
# Приклади: make bench-seed | make db-analyze | make load | make profile
#           make load URL=https://stage.example.com ARGS="--repeats 3"
URL ?=
ARGS ?=
URL_ARG = $(if $(URL),--url $(URL),)

bench-seed:
	npm run bench:seed -- $(ARGS)

db-analyze:
	npm run bench:db -- $(ARGS)

load:
	npm run bench:load -- $(URL_ARG) $(ARGS)

profile:
	npm run bench:profile -- $(ARGS)
`;

let makefile = fs.readFileSync('Makefile', 'utf8');
if (!makefile.includes('bench-seed:')) {
  makefile = makefile.replace(
    /^\.PHONY:(.*)$/m,
    (_, rest) => `.PHONY:${rest} bench-seed db-analyze load profile`
  );
  makefile = `${makefile.replace(/\s*$/, '\n')}${MAKE_BLOCK}`;
  fs.writeFileSync('Makefile', makefile);
}
console.log('Готово: package.json і Makefile оновлено');
