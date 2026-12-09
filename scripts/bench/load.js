// Навантажувальний клієнт без залежностей: N паралельних «користувачів», кожен
// у циклі надсилає запит, чекає повну відповідь і одразу надсилає наступний
// (замкнена модель). Затримка = від відправки до кінця тіла відповіді.
//
// Обмеження, про які варто пам'ятати при читанні результатів:
//  - у замкненій моделі повільний сервер зменшує кількість запитів, а не збільшує
//    чергу (так званий coordinated omission), тому p99 тут оптимістичніший, ніж
//    при реальному потоці запитів;
//  - сам генератор теж споживає CPU: у звіті є його завантаженість (clientElu).
const http = require('node:http');
const https = require('node:https');
const { performance } = require('node:perf_hooks');
const { summarize } = require('./stats');
const { SCENARIOS } = require('./scenarios');

const REQUEST_TIMEOUT_MS = 30000;

const sendRequest = (target, agent, req) =>
  new Promise((resolve) => {
    const started = performance.now();
    const transport = target.protocol === 'https:' ? https : http;
    const headers = { ...(req.headers || {}) };
    if (req.body) headers['content-length'] = Buffer.byteLength(req.body);

    const clientRequest = transport.request(
      {
        hostname: target.hostname,
        port: target.port || undefined,
        path: req.path,
        method: req.method,
        headers,
        agent,
      },
      (res) => {
        let bytes = 0;
        res.on('data', (chunk) => {
          bytes += chunk.length;
        });
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            ms: performance.now() - started,
            bytes,
          })
        );
        res.on('error', (err) =>
          resolve({ error: err.code || err.message, ms: 0, bytes })
        );
      }
    );
    clientRequest.setTimeout(REQUEST_TIMEOUT_MS, () =>
      clientRequest.destroy(new Error('timeout'))
    );
    clientRequest.on('error', (err) =>
      resolve({ error: err.code || err.message, ms: 0, bytes: 0 })
    );
    if (req.body) clientRequest.write(req.body);
    clientRequest.end();
  });

// Один етап: concurrency «користувачів» працюють durationMs.
// record = false для прогріву (JIT, кеші, з'єднання): результати відкидаються.
const runPhase = async ({
  target,
  agent,
  mix,
  pickScenario,
  context,
  concurrency,
  durationMs,
  record,
}) => {
  const stats = new Map(
    mix.map((entry) => [
      entry.name,
      { latencies: [], errors: 0, statuses: {}, bytes: 0, completed: 0 },
    ])
  );
  const eluStart = performance.eventLoopUtilization();
  const started = performance.now();
  const deadline = started + durationMs;

  const worker = async () => {
    while (performance.now() < deadline) {
      const name = pickScenario();
      const result = await sendRequest(
        target,
        agent,
        SCENARIOS[name].build(context)
      );
      if (!record) continue;
      const entry = stats.get(name);
      entry.completed += 1;
      const key = result.error ? `err:${result.error}` : String(result.status);
      entry.statuses[key] = (entry.statuses[key] || 0) + 1;
      if (result.error || result.status !== 200) {
        entry.errors += 1;
      } else {
        entry.latencies.push(result.ms);
        entry.bytes += result.bytes;
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));

  return {
    stats,
    elapsedMs: performance.now() - started,
    clientElu: performance.eventLoopUtilization(eluStart).utilization,
  };
};

// Один повтор вимірювання: прогрів → вимірювання. Повертає цифри по кожному сценарію.
const runRepeat = async ({
  baseUrl,
  mix,
  pickScenario,
  context,
  concurrency,
  durationMs,
  warmupMs,
}) => {
  const target = new URL(baseUrl);
  const Agent = target.protocol === 'https:' ? https.Agent : http.Agent;
  const agent = new Agent({ keepAlive: true, maxSockets: concurrency });
  const common = { target, agent, mix, pickScenario, context, concurrency };
  try {
    if (warmupMs > 0) {
      await runPhase({ ...common, durationMs: warmupMs, record: false });
    }
    const measuredStart = Date.now();
    const phase = await runPhase({ ...common, durationMs, record: true });
    const measuredEnd = Date.now();

    const perScenario = {};
    const allLatencies = [];
    let completed = 0;
    let errors = 0;
    for (const [name, entry] of phase.stats) {
      allLatencies.push(...entry.latencies);
      completed += entry.completed;
      errors += entry.errors;
      perScenario[name] = {
        completed: entry.completed,
        errors: entry.errors,
        statuses: entry.statuses,
        avgBytes:
          entry.latencies.length > 0 ? entry.bytes / entry.latencies.length : 0,
        latency: summarize(entry.latencies),
      };
    }
    const seconds = phase.elapsedMs / 1000;
    return {
      concurrency,
      measuredStart,
      measuredEnd,
      elapsedSec: seconds,
      completed,
      errors,
      rps: completed / seconds,
      clientElu: phase.clientElu,
      overall: summarize(allLatencies),
      perScenario,
    };
  } finally {
    agent.destroy();
  }
};

module.exports = { runRepeat, runPhase, sendRequest };
