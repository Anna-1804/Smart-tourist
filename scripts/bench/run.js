// Запуск вимірювань: node scripts/bench/run.js [параметри] (або make load / make profile)
//
// Що робить:
//  1. копіює еталонну БД (tmp/bench.sqlite) у робочу, щоб кожен прогін починався
//     з однакових даних;
//  2. запускає застосунок у дочірньому процесі так само, як у контейнері
//     (NODE_ENV=production, MIGRATE_ON_START=false, міграції не виконуються);
//  3. прогріває сервер і вимірює затримки кожного сценарію кількома повторами;
//  4. паралельно знімає метрики сервера (CPU, завантаженість потоку, пам'ять);
//  5. з --profile додатково записує CPU-профіль і розбирає його;
//  6. зберігає звіт у reports/bench/<дата>-<мітка>/.
// З --url вимірює чужий сервер (наприклад, stage): без метрик сервера і без
// запису в БД, якщо не вказано --allow-writes.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fork, execFileSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const { performance } = require('node:perf_hooks');
const { createRng } = require('./stats');
const {
  DEFAULT_MIX,
  parseMix,
  buildMix,
  createContext,
  createScenarioPicker,
} = require('./scenarios');
const { runRepeat } = require('./load');
const { aggregateRepeats, summarizeServerSamples } = require('./aggregate');
const { renderReport } = require('./report');
const {
  analyzeCpuProfile,
  renderProfileMarkdown,
  findProfile,
} = require('./profile');
const {
  withDb,
  readCounts,
  readIds,
  readIndexes,
  readSize,
} = require('./dbinfo');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const gitSha = () => {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'unknown';
  }
};

const fetchJson = async (url) => {
  try {
    const res = await fetch(url);
    return { status: res.status, body: await res.json() };
  } catch (err) {
    return { status: 0, body: null, error: err.message };
  }
};

const waitForHealth = async (baseUrl, timeoutMs = 30000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { status } = await fetchJson(`${baseUrl}/health`);
    if (status === 200) return;
    await sleep(250);
  }
  throw new Error(
    `Сервер ${baseUrl} не відповів на /health за ${timeoutMs} мс`
  );
};

const parseIds = (text, fallback) =>
  text ? text.split(',').map((s) => Number(s.trim())) : fallback;

const parseOptions = () => {
  const { values } = parseArgs({
    options: {
      url: { type: 'string', default: process.env.BASE_URL || '' },
      db: { type: 'string', default: 'tmp/bench.sqlite' },
      port: { type: 'string', default: '3100' },
      duration: { type: 'string', default: '10' },
      warmup: { type: 'string', default: '3' },
      repeats: { type: 'string', default: '5' },
      concurrency: { type: 'string', default: '8' },
      mix: { type: 'string', default: '' },
      seed: { type: 'string', default: '1' },
      label: { type: 'string', default: '' },
      'node-env': { type: 'string', default: 'production' },
      profile: { type: 'boolean', default: false },
      'allow-writes': { type: 'boolean', default: false },
      'tour-ids': { type: 'string', default: '' },
      'city-ids': { type: 'string', default: '' },
      out: { type: 'string', default: 'reports/bench' },
    },
  });
  return {
    external: values.url,
    db: values.db,
    port: Number(values.port),
    durationSec: Number(values.duration),
    warmupSec: Number(values.warmup),
    repeats: Number(values.repeats),
    concurrency: values.concurrency.split(',').map((s) => Number(s.trim())),
    mix: values.mix ? parseMix(values.mix) : DEFAULT_MIX,
    seed: Number(values.seed),
    label: values.label || (values.profile ? 'profile' : 'load'),
    nodeEnv: values['node-env'],
    profile: values.profile,
    allowWrites: !values.url || values['allow-writes'],
    tourIds: parseIds(values['tour-ids'], null),
    cityIds: parseIds(values['city-ids'], null),
    outDir: values.out,
  };
};

// Запускає застосунок у дочірньому процесі й збирає його метрики
const startServer = ({ port, dbFile, nodeEnv, sha, profileDir }) => {
  const execArgv = profileDir
    ? [
        '--cpu-prof',
        '--cpu-prof-dir',
        profileDir,
        '--cpu-prof-interval',
        '1000',
      ]
    : [];
  const child = fork(path.join(__dirname, 'server-child.js'), [], {
    env: {
      ...process.env,
      PORT: String(port),
      DB_PATH: dbFile,
      MIGRATE_ON_START: 'false',
      NODE_ENV: nodeEnv,
      GIT_SHA: sha,
    },
    execArgv,
    // логи застосунку відкидаємо (у контейнері вони йдуть у docker logs)
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });

  const samples = [];
  let exited = false;
  child.on('exit', () => {
    exited = true;
  });
  child.on('message', (message) => {
    if (message.type === 'sample') samples.push(message.sample);
  });

  let sequence = 0;
  const timer = setInterval(() => {
    if (!exited) child.send({ type: 'sample', id: (sequence += 1) });
  }, 1000);

  const stop = async () => {
    clearInterval(timer);
    if (exited) return;
    child.send({ type: 'stop' });
    for (let i = 0; i < 100 && !exited; i += 1) await sleep(100);
    if (!exited) child.kill('SIGKILL');
  };
  return { child, samples, stop, hasExited: () => exited };
};

const main = async () => {
  const options = parseOptions();
  const sha = gitSha();
  const startedAt = new Date();
  const stamp = startedAt.toISOString().replace(/[:.]/g, '-');
  const reportDir = path.join(options.outDir, `${stamp}-${options.label}`);
  fs.mkdirSync(reportDir, { recursive: true });

  let baseUrl;
  let server = null;
  let dataset = null;
  let tourIds = options.tourIds;
  let cityIds = options.cityIds;
  let profileDir = null;
  const runDb = path.join(path.dirname(options.db), 'bench-run.sqlite');

  if (options.external) {
    baseUrl = options.external.replace(/\/$/, '');
    tourIds = tourIds || [1, 2];
    cityIds = cityIds || [1, 2];
  } else {
    if (!fs.existsSync(options.db)) {
      throw new Error(
        `Еталонну БД ${options.db} не знайдено. Спершу: node scripts/bench/seed-bulk.js`
      );
    }
    for (const suffix of ['', '-journal', '-wal', '-shm']) {
      fs.rmSync(runDb + suffix, { force: true });
    }
    fs.copyFileSync(options.db, runDb);
    await withDb(runDb, async (db) => {
      const ids = await readIds(db);
      tourIds = tourIds || ids.tourIds;
      cityIds = cityIds || ids.cityIds;
      const size = await readSize(db, runDb);
      dataset = {
        counts: await readCounts(db),
        indexes: await readIndexes(db),
        bytes: size.bytes,
      };
    });
    if (options.profile) {
      profileDir = path.join(reportDir, 'cpuprofile');
      fs.mkdirSync(profileDir, { recursive: true });
    }
    baseUrl = `http://127.0.0.1:${options.port}`;
    server = startServer({
      port: options.port,
      dbFile: path.resolve(runDb),
      nodeEnv: options.nodeEnv,
      sha,
      profileDir,
    });
  }

  let result;
  try {
    await waitForHealth(baseUrl);
    const health = await fetchJson(`${baseUrl}/health`);
    const version = await fetchJson(`${baseUrl}/version`);
    console.log(
      `Сервер готовий: ${baseUrl}, /version → ${version.body ? version.body.sha : 'н/д'}`
    );

    const mix = buildMix(options.mix, { allowWrites: options.allowWrites });
    const rng = createRng(options.seed);
    const context = createContext({ tourIds, cityIds, rng });
    const pickScenario = createScenarioPicker(mix, rng);

    const levels = [];
    for (const concurrency of options.concurrency) {
      const repeats = [];
      for (let i = 1; i <= options.repeats; i += 1) {
        process.stdout.write(
          `паралельність ${concurrency}, повтор ${i}/${options.repeats}... `
        );
        const repeat = await runRepeat({
          baseUrl,
          mix,
          pickScenario,
          context,
          concurrency,
          durationMs: options.durationSec * 1000,
          warmupMs: options.warmupSec * 1000,
        });
        if (server) {
          // дати підтягнутися останнім вибіркам метрик
          await sleep(1100);
          repeat.server = summarizeServerSamples(
            server.samples,
            repeat.measuredStart,
            repeat.measuredEnd
          );
        }
        repeats.push(repeat);
        console.log(
          `${repeat.rps.toFixed(0)} запитів/с, p95 ${repeat.overall.p95.toFixed(1)} мс, помилок ${repeat.errors}`
        );
        await sleep(500);
      }
      const level = aggregateRepeats(repeats);
      level.repeatsRaw = repeats.map((r) => ({
        rps: r.rps,
        completed: r.completed,
        errors: r.errors,
        overall: r.overall,
        perScenario: Object.fromEntries(
          Object.entries(r.perScenario).map(([name, s]) => [
            name,
            {
              completed: s.completed,
              errors: s.errors,
              statuses: s.statuses,
              latency: s.latency,
            },
          ])
        ),
        server: r.server || null,
      }));
      if (server) {
        const windows = repeats.map((r) => r.server).filter(Boolean);
        const spreadOf = (key) => ({
          median: median(windows.map((w) => w[key])),
          min: Math.min(...windows.map((w) => w[key])),
          max: Math.max(...windows.map((w) => w[key])),
        });
        level.server = windows.length
          ? {
              eluMean: spreadOf('eluMean'),
              eluMax: spreadOf('eluMax'),
              cpuPercentMean: spreadOf('cpuPercentMean'),
              cpuPercentMax: spreadOf('cpuPercentMax'),
              rssMbStart: spreadOf('rssMbStart'),
              rssMbMax: spreadOf('rssMbMax'),
              rssMbEnd: spreadOf('rssMbEnd'),
              heapUsedMbMax: spreadOf('heapUsedMbMax'),
              eldP99MsMax: spreadOf('eldP99MsMax'),
              eldMaxMs: spreadOf('eldMaxMs'),
            }
          : null;
      }
      levels.push(level);
    }

    result = {
      meta: {
        label: options.label,
        startedAt: startedAt.toISOString(),
        gitSha: sha,
        targetSha: version.body ? version.body.sha : 'н/д',
        target: options.external
          ? `зовнішній сервер ${baseUrl}`
          : `локальний процес ${baseUrl} (NODE_ENV=${options.nodeEnv}, MIGRATE_ON_START=false, БД ${runDb})`,
        node: process.version,
        os: `${os.type()} ${os.release()}`,
        cpu: os.cpus()[0] ? os.cpus()[0].model.trim() : 'н/д',
        cores: os.cpus().length,
        memoryGb: (os.totalmem() / 1024 ** 3).toFixed(1),
        dataset,
        migrations:
          health.body && health.body.migrations ? health.body.migrations : [],
        params: {
          durationSec: options.durationSec,
          warmupSec: options.warmupSec,
          repeats: options.repeats,
          concurrency: options.concurrency,
          seed: options.seed,
        },
        mix,
      },
      levels,
      serverSamples: server ? server.samples : [],
    };
  } finally {
    if (server) await server.stop();
  }

  fs.writeFileSync(
    path.join(reportDir, 'result.json'),
    JSON.stringify(result, null, 2)
  );
  let markdown = renderReport(result);

  if (profileDir) {
    const file = findProfile(fs, profileDir);
    if (file) {
      const profile = JSON.parse(fs.readFileSync(file, 'utf8'));
      const summary = analyzeCpuProfile(profile, { appRoot: process.cwd() });
      fs.writeFileSync(
        path.join(reportDir, 'cpu-profile-summary.json'),
        JSON.stringify(summary, null, 2)
      );
      const profileMd = renderProfileMarkdown(summary);
      fs.writeFileSync(
        path.join(reportDir, 'cpu-profile-summary.md'),
        profileMd
      );
      markdown += `\n${profileMd}\n\nПрофіль можна відкрити у Chrome DevTools (вкладка Performance → Load profile): \`${file}\`\n`;
    } else {
      markdown += '\nCPU-профіль не знайдено (сервер завершився без запису).\n';
    }
  }
  fs.writeFileSync(path.join(reportDir, 'report.md'), markdown);
  console.log(`\n${markdown}\nЗвіт збережено: ${reportDir}`);
};

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

if (require.main === module) {
  const started = performance.now();
  main()
    .then(() => {
      console.log(
        `Готово за ${((performance.now() - started) / 1000).toFixed(0)} с`
      );
      process.exit(0);
    })
    .catch((err) => {
      console.error(`Помилка: ${err.message}`);
      process.exit(1);
    });
}
