// Дочірній процес для вимірювань: запускає застосунок (index.js) і на запит
// батьківського процесу віддає метрики самого сервера:
//  - elu: завантаженість головного потоку (0..1). Близько 1 означає, що сервер
//    зайнятий JavaScript; низьке значення при великій затримці означає очікування;
//  - cpuPercent: CPU усього процесу (включно з фоновими потоками sqlite3);
//  - rss/heap: пам'ять;
//  - eld: затримка циклу подій (наскільки «підвисає» сервер).
// Запускається через child_process.fork (див. run.js), не вручну.
const { performance, monitorEventLoopDelay } = require('node:perf_hooks');

const histogram = monitorEventLoopDelay({ resolution: 10 });
histogram.enable();

let previousElu = performance.eventLoopUtilization();
let previousCpu = process.cpuUsage();
let previousTime = process.hrtime.bigint();

const toMb = (bytes) => bytes / 1024 / 1024;
const toMs = (nanos) => nanos / 1e6;

const sample = () => {
  const now = process.hrtime.bigint();
  const wallMs = Number(now - previousTime) / 1e6;
  const elu = performance.eventLoopUtilization(previousElu);
  const cpu = process.cpuUsage(previousCpu);
  const memory = process.memoryUsage();
  const result = {
    t: Date.now(),
    wallMs,
    elu: elu.utilization,
    cpuPercent: ((cpu.user + cpu.system) / 1000 / wallMs) * 100,
    cpuUserMs: cpu.user / 1000,
    cpuSystemMs: cpu.system / 1000,
    rssMb: toMb(memory.rss),
    heapUsedMb: toMb(memory.heapUsed),
    heapTotalMb: toMb(memory.heapTotal),
    externalMb: toMb(memory.external),
    eldP50Ms: toMs(histogram.percentile(50)),
    eldP99Ms: toMs(histogram.percentile(99)),
    eldMaxMs: toMs(histogram.max),
  };
  previousElu = performance.eventLoopUtilization();
  previousCpu = process.cpuUsage();
  previousTime = now;
  histogram.reset();
  return result;
};

process.on('message', (message) => {
  if (message.type === 'sample') {
    process.send({ type: 'sample', id: message.id, sample: sample() });
  }
  // process.exit дає змогу `--cpu-prof` записати профіль у файл
  if (message.type === 'stop') process.exit(0);
});

require('../../index.js');
process.send({ type: 'started' });
