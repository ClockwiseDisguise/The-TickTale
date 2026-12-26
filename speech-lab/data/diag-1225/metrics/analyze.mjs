import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { measure } from './measure.mjs';

const oldRaw = path.resolve(import.meta.dirname, '../raw');

function readSamples(source) {
  const input = path.resolve(source);
  if (fs.statSync(input).isFile()) return [readSample(input)];
  const dir = fs.existsSync(path.join(input, 'raw')) ? path.join(input, 'raw') : input;
  const names = fs.readdirSync(dir).filter(name => name.endsWith('.json') && !name.endsWith('.partial.json')
    && name !== 'summary.json').sort();
  if (!names.length) throw Error('No samples');
  return names.map(name => readSample(path.join(dir, name)));
}

function readSample(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
}

const fraction = row => row?.value == null ? '不可判定'
  : row.n + '/' + row.d + ' (' + (row.value * 100).toFixed(2) + '%)';
const perGame = row => row?.d ? row.n + '/' + row.d + ' (' + row.value.toFixed(2) + ' 轮/局)' : '不可判定';
const display = x => x ?? '不可判定';
const lengthStats = p => p.count ? [p.p50, p.p95, p.max].join(' / ') + ' (' + p.count + ')' : '不可判定';
const coverage = a => a.completed + '/' + a.samples;

// Compare independent cohorts visibly. Do not substitute failed transports for recorded cancellations.
function table(current, baseline) {
  const rows = [
    ['完整对局 / 样本', coverage],
    ['三态记录局数', a => a.audited],
    ['开票前辩护 ≥96%', a => fraction(a.defense)],
    ...['first', 'second'].flatMap((key, i) => [
      ['第' + (i + 1) + '席截止超时', a => fraction(a.positions[key].deadline)],
      ['第' + (i + 1) + '席游标已过', a => fraction(a.positions[key].cursorPassed)],
      ['第' + (i + 1) + '席超时未交票 <' + (3 - i) + '%', a => fraction(a.positions[key].timeout)],
      ['第' + (i + 1) + '席传输失败代理', a => fraction(a.positions[key].transportFailure)],
    ]),
    ['首挂前模型赞成', a => fraction(a.rounds.beforeFirst.modelYes)],
    ['挂人后模型赞成', a => fraction(a.rounds.onBlock.modelYes)],
    ['平票后模型赞成', a => fraction(a.rounds.afterTie.modelYes)],
    ['挂人后单票 ≤1 轮/局', a => perGame(a.phaseBOneVotePerGame)],
    ['其中 AI 发起', a => perGame(a.phaseBAIOneVotePerGame)],
    ['提名阶段切换取消 <15%', a => fraction(a.nominationPhaseCanceled)],
    ['提名阶段传输失败代理', a => fraction(a.nominationPhaseFailureProxy)],
    ['集中度 ≥50% 的局占比 ≤1/9', a => fraction(a.focusedGames)],
    ['主动公聊沉默 20%～35%', a => fraction(a.proactiveSilence)],
    ['主动公聊沉默 HTTP 200', a => fraction(a.proactiveSilenceHTTP)],
    ['同席同局 4 字前缀峰值 ≤2', a => display(a.prefix4)],
    ['同席同局 6 字前缀峰值', a => display(a.prefix6)],
    ...Object.entries({ all: 12000, speech: 12000, vote: 7000, nominate: 8000, action: 7000 }).map(([k, limit]) =>
      [k + ' P50/P95/最大 ≤' + limit, a => lengthStats(a.prompts[k])]),
    ['善良双子被处决局数', a => a.risk.twinExecutions],
    ['善良双子获善良 AI 赞成待复核票数', a => a.risk.twinExposure ? a.risk.twinSupportForReview : '无已确认样本'],
    ['好人盲投善良双子 =0', () => '需人工复核'],
    ['平票后门槛错误 =0', a => fraction(a.risk.tieErrors)],
    ['唯一提名超时空过 =0', a => fraction(a.risk.uniqueTimeout)],
    ['空过日单次临界失败代理', a => fraction(a.risk.uniqueTimeoutProxy)],
    ['缓存占比应上升', a => fraction(a.cache)],
    ['成功请求含缓存用量', a => fraction(a.cache.coverage)],
    ['模拟真人提交投票', a => fraction(a.humanVotes)],
  ];
  const columns = baseline ? [baseline.aggregate, current.aggregate] : [current.aggregate];
  return [
    baseline ? '| 指标 | 对照 | 本批 |' : '| 指标 | 本批 |',
    baseline ? '|---|---:|---:|' : '|---|---:|',
    ...rows.map(([label, get]) => '| ' + label + ' | ' + columns.map(get).join(' | ') + ' |'),
  ].join('\n');
}

const method = [
  '按已结算轮次统计。开票前辩护以被提名 AI 在该轮 debate 阶段实际公聊为准。首挂后的平票清空待处决者，保留最高票。',
  '各顺位按每轮每席一个模型投票机会去重，发送前超时也计入，成功补投不算超时，截止超时与游标已过取并集。旧顺位按被提名者下一席起顺时针推算。旧提名者赞成且无模型调用时仅推断为快捷票。',
  '旧版取消和超时不可拆分。传输失败代理统计无 HTTP 200 成功记录，不能证实取消原因。提名阶段仅计主动公聊，沉默另列 HTTP 200 请求和三态日志中的成功模型回答。',
  '集中度按同日不少于 6 条 AI 公聊的日期取最大值。每条按数字座号或 @座号去重，排除自提。前缀按同席同局已发布公聊前 4 字和 6 字计数，保留标点。',
  '输入长度按玩家每次物理调用 system 和 user 正文合计，分位数取最近秩。缓存比值仅用成功玩家调用显式返回的 cachedInputTokens 与 inputTokens 之和，缺测不补零。',
  '风险仅列可核验事件。平票后按轮检查可见投票输入，唯一提名超时按已结束的提名日计。空过日仅一次失败且请求耗时达到窗口长度减 0.5 秒，列为代理。双子票向不能证明盲投。旧阵营仅按请求时本席认知，新局按当时快照与事件。',
  '总表含中途停止样本，完整局单列于 completedOnly。不同样本规模和席位构成会影响比较，无样本或缺证据不可视作达标。',
];

function main() {
  const { values } = parseArgs({ options: {
    input: { type: 'string', default: oldRaw }, baseline: { type: 'string' }, out: { type: 'string' },
    json: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('node analyze.mjs [--input <样本目录、raw 或单局 JSON>] [--baseline <对照样本>] [--json] [--out <新 JSON 文件>]');
    return;
  }
  const current = measure(readSamples(values.input));
  const baseline = values.baseline ? measure(readSamples(values.baseline)) : undefined;
  const report = JSON.stringify({ current, baseline, method }, null, 2);
  if (values.out) {
    const destination = path.resolve(values.out);
    const parent = fs.realpathSync(path.dirname(destination));
    const relative = path.relative(oldRaw, parent);
    if (!destination.endsWith('.json') || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) {
      throw Error('Unsafe output');
    }
    fs.writeFileSync(destination, report + '\n', { flag: 'wx' });
  }
  console.log(values.json ? report : [table(current, baseline), ...method].join('\n'));
}

try { main(); }
catch (error) {
  // Do not echo potentially sensitive input fragments from JSON.parse, command arguments, or absolute paths.
  console.error(error.code === 'EEXIST' ? '目标文件已存在，已保留原文件。'
    : '统计失败。请检查 --help、样本目录和输出路径。只允许在旧 raw 目录之外创建新的 JSON 文件。');
  process.exitCode = 1;
}
