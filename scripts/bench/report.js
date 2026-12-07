// Markdown-звіт за результатами run.js. Звіт лише показує цифри й попередження
// про достовірність вимірів; висновки про боттлнеки робить людина.
const { SCENARIOS } = require('./scenarios');
const { formatMs } = require('./stats');

// "12.3 [11.8–14.9]": медіана між повторами і мін–макс
const range = (s) =>
  `${formatMs(s.median)} [${formatMs(s.min)}–${formatMs(s.max)}]`;

const warningsFor = (level) => {
  const warnings = [];
  if (level.errors > 0) {
    warnings.push(
      `є помилкові відповіді (${level.errors}): перевірте колонку «Помилок» і статуси в result.json`
    );
  }
  if (level.clientElu.median > 0.8) {
    warnings.push(
      `генератор навантаження сам завантажений на ${(level.clientElu.median * 100).toFixed(0)}%: його ліміт міг обмежити результат; запустіть його з іншої машини або зменшіть паралельність`
    );
  }
  if (level.overall.p95.cv > 20) {
    warnings.push(
      `розкид p95 між повторами великий (cv ${level.overall.p95.cv.toFixed(0)}%): збільшіть --repeats або --duration`
    );
  }
  return warnings;
};

const renderLevel = (level) => {
  const lines = [];
  lines.push(
    `## Паралельність ${level.concurrency}`,
    '',
    `Повторів: ${level.repeats}. Запитів усього: ${level.completed}, помилок: ${level.errors}.`,
    ''
  );
  lines.push(
    `- Пропускна здатність: ${formatMs(level.rps.median)} запитів/с [${formatMs(level.rps.min)}–${formatMs(level.rps.max)}], cv ${level.rps.cv.toFixed(1)}%`
  );
  lines.push(
    `- Усі запити разом, мс (медіана між повторами [мін–макс]): p50 ${range(level.overall.p50)}, p95 ${range(level.overall.p95)}, p99 ${range(level.overall.p99)}`
  );
  lines.push(
    `- Завантаженість самого генератора: ${(level.clientElu.median * 100).toFixed(0)}%`,
    ''
  );
  lines.push(
    '| Сценарій | Запитів | Помилок | Відповідь, КБ | p50, мс | p95, мс | p99, мс | cv p95, % |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'
  );
  for (const [name, item] of Object.entries(level.perScenario)) {
    lines.push(
      `| ${SCENARIOS[name].label} | ${item.completed} | ${item.errors} | ${(item.avgBytes / 1024).toFixed(1)} | ${range(item.latency.p50)} | ${range(item.latency.p95)} | ${range(item.latency.p99)} | ${Number.isFinite(item.latency.p95.cv) ? item.latency.p95.cv.toFixed(0) : 'н/д'} |`
    );
  }
  lines.push('');
  if (level.server) {
    const s = level.server;
    lines.push(
      'Сервер (процес застосунку, середнє по повторах):',
      '',
      `- Завантаженість головного потоку (ELU): ${(s.eluMean.median * 100).toFixed(0)}%, максимум ${(s.eluMax.max * 100).toFixed(0)}%`,
      `- CPU процесу: ${s.cpuPercentMean.median.toFixed(0)}% (100% це одне ядро; значення вище 100% означає, що працюють і фонові потоки sqlite3), максимум ${s.cpuPercentMax.max.toFixed(0)}%`,
      `- Пам'ять RSS: на початку ${s.rssMbStart.min.toFixed(0)} МБ, максимум ${s.rssMbMax.max.toFixed(0)} МБ, наприкінці ${s.rssMbEnd.max.toFixed(0)} МБ; heap до ${s.heapUsedMbMax.max.toFixed(0)} МБ`,
      `- Затримка циклу подій: p99 до ${s.eldP99MsMax.max.toFixed(1)} мс, максимум ${s.eldMaxMs.max.toFixed(1)} мс`,
      ''
    );
  } else {
    lines.push('Метрики сервера недоступні (зовнішня ціль).', '');
  }
  const warnings = warningsFor(level);
  if (warnings.length > 0) {
    lines.push('Попередження про достовірність:', '');
    for (const w of warnings) lines.push(`- ${w}`);
    lines.push('');
  }
  return lines.join('\n');
};

const renderReport = (result) => {
  const m = result.meta;
  const lines = [];
  lines.push(`# Звіт вимірювання: ${m.label}`, '');
  lines.push(`- Дата: ${m.startedAt}`);
  lines.push(
    `- Код: коміт \`${m.gitSha}\`; /version цілі: \`${m.targetSha}\`${m.gitSha !== m.targetSha ? ' (НЕ збігається з комітом: переконайтесь, що вимірюєте потрібну версію)' : ''}`
  );
  lines.push(`- Ціль: ${m.target}`);
  lines.push(
    `- Середовище: Node ${m.node}, ${m.os}, ${m.cpu} × ${m.cores} ядер, ${m.memoryGb} ГБ RAM`
  );
  if (m.dataset) {
    const c = m.dataset.counts;
    lines.push(
      `- Дані: cities ${c.cities}, tours ${c.tours}, bookings ${c.bookings}, reviews ${c.reviews}; БД ${(m.dataset.bytes / 1024 / 1024).toFixed(1)} МБ`
    );
    lines.push(
      `- Індекси: ${m.dataset.indexes.map((i) => i.name).join(', ') || 'немає'}`
    );
  }
  lines.push(
    `- Кроки міграцій (/health): ${m.migrations.length > 0 ? m.migrations.join(', ') : 'н/д'}`
  );
  lines.push(
    `- Параметри: тривалість ${m.params.durationSec} с, прогрів ${m.params.warmupSec} с, повторів ${m.params.repeats}, паралельність ${m.params.concurrency.join(', ')}, зерно ${m.params.seed}`
  );
  lines.push(
    `- Суміш запитів, %: ${m.mix.map((e) => `${e.name}=${e.weight}`).join(', ')}`,
    ''
  );
  for (const level of result.levels) lines.push(renderLevel(level));
  lines.push(
    '## Як читати',
    '',
    '- p95 означає, що 95% запитів були швидшими за це значення; p99 показує «хвіст» повільних запитів.',
    '- Значення у квадратних дужках — мінімум і максимум між повторами. Якщо вони далеко одне від одного, одному виміру вірити не можна.',
    '- Високий ELU разом із високими затримками: сервер зайнятий JavaScript (шаблони, обробка). Низький ELU при великих затримках: сервер чекає (БД, черга запитів).',
    '- Затримка циклу подій показує, наскільки довго один запит блокує всі інші.',
    ''
  );
  return lines.join('\n');
};

module.exports = { renderReport };
