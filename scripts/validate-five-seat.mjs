import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { parseArgs, parseEnv } from 'node:util';
// The old implementation is loaded only when an explicit, pinned checkout is supplied.
const { values } = parseArgs({
  options: {
    baseline: { type: 'string' },
    live: { type: 'boolean', default: false },
    'env-file': { type: 'string' },
    'wiki-cache': { type: 'string' },
    output: { type: 'string' },
  },
});
const workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = values.baseline ? path.resolve(values.baseline) : workspace;
const variant = values.baseline ? 'old' : 'new';
const dry = !values.live;
const network = dry ? 'dry' : 'live';
const location = path.resolve(values.output ?? path.join(workspace, 'artifacts', 'five-seat-comparison'));
const suppliedEnvPath = values['env-file'];
if (!dry && !suppliedEnvPath)
  throw Error('Live mode requires --env-file.');
if (variant === 'old' && !values['wiki-cache'])
  throw Error('The baseline requires --wiki-cache with the frozen wiki pages.');
const revision = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (variant === 'old' && revision !== '2a0072c701ba84f806eb0b3c11007a09f926ab30')
  throw Error('Unexpected baseline revision.');
const loadSource = name => import(pathToFileURL(path.join(root, name + '.ts')).href);
mkdirSync(location, { recursive: true });
const stem = path.join(location, variant + '-' + network);
const model = 'deepseek-flash';
const report = {
  variant, mode: network, revision, model, seed: 20261121, stepMs: 1000, postLimit: 200, events: [], actions: [], warnings: [], roles: {}, calls: [], status: 'starting'
};
let clock = 1800000000000;
const start = clock;
const now = () => clock;
const save = () => writeFileSync(stem + '.json', JSON.stringify(report, null, 2) + '\n');
const log = (kind, data) => appendFileSync(stem + '.jsonl', JSON.stringify({ kind, ...data }) + '\n');
const active = new Set();
const nativeFetch = globalThis.fetch;
const tickEventLoop = () => new Promise(resolve => setImmediate(resolve));
function makeRandom(seed) {
  const next = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo));
  const pick = rows => rows[int(0, rows.length)];
  const shuffle = rows => {
    const r = [...rows];
    for (let i = r.length - 1; i > 0; --i) {
      const j = int(0, i + 1);
      [r[i], r[j]] = [r[j], r[i]];
    }
    return r;
  };
  return { next, int, pick, shuffle };
}
let key = 'synthetic', endpoint = 'https://api.deepseek.com/chat/completions';
if (!dry) {
  const rows = readFileSync(suppliedEnvPath, 'utf8').split(/\r?\n/).filter(line => /^(?:\s*export\s+)?\s*TICKTALE_QUALITY_(BASE_URL|MODEL|API_KEY)\s*=/.test(line));
  const env = parseEnv(rows.join('\n'));
  const url = new URL(env.TICKTALE_QUALITY_BASE_URL);
  const officialEndpoint = url.origin === 'https://api.deepseek.com'
    && /^\/(?:v1\/)?chat\/completions\/?$/.test(url.pathname)
    && !url.username && !url.password && !url.search && !url.hash;
  if (!officialEndpoint || env.TICKTALE_QUALITY_MODEL !== model || !env.TICKTALE_QUALITY_API_KEY)
    throw Error('Quality configuration mismatch.');
  key = env.TICKTALE_QUALITY_API_KEY;
  endpoint = url.href;
}
writeFileSync(stem + '.jsonl', '', dry ? undefined : { flag: 'wx' });
const harnessHash = createHash('sha256').update(readFileSync(fileURLToPath(import.meta.url))).digest('hex');
report.harnessSha256 = harnessHash;
// Hash the exact local bytes, including uncommitted rules and character data.
const sources = [];
function collectSources(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, item.name);
    if (item.isDirectory())
      collectSources(file);
    else if (item.isFile())
      sources.push(path.relative(root, file).replaceAll(path.sep, '/'));
  }
}
collectSources(path.join(root, 'apps/server/src'));
for (const pkg of readdirSync(path.join(root, 'packages'))) {
  const src = path.join(root, 'packages', pkg, 'src');
  if (existsSync(src))
    collectSources(src);
}
const sourceHash = createHash('sha256');
for (const file of sources.sort()) {
  sourceHash.update(file + '\0');
  sourceHash.update(createHash('sha256').update(readFileSync(path.join(root, file))).digest('hex') + '\n');
}
report.sourceFileCount = sources.length;
report.sourceSha256 = sourceHash.digest('hex');
save();
// Task labels follow the production model observer for reconciliation with the room ledger.
function wireTask(content) {
  if (!content.startsWith('{'))
    return { action: 'storyteller' };
  const { task, context, contract } = JSON.parse(content);
  if (!task)
    return { action: 'storyteller' };
  const action = { public: 'public-chat', reply: 'reply', direct: 'direct', nominate: 'nomination', vote: 'vote' }[task.kind] || 'ability';
  return { action, task, context, contract };
}
function syntheticAnswer(content, classified) {
  const { task, context } = classified;
  if (!task)
    return JSON.parse(content.split('示例信封：\n')[1].split('\n')[0]).answer;
  switch (task.kind) {
    case 'public':
    case 'direct':
    case 'reply': return { kind: 'silent' };
    case 'choosePlayers': {
      const living = context.players.filter(p => p.alive && p.seat !== context.seat).map(p => p.seat);
      const first = task.candidates.filter(n => living.includes(n));
      return { kind: task.kind, seats: [...new Set([...first, ...task.candidates])].slice(0, task.min) };
    }
    case 'chooseRole': return { kind: task.kind, roleId: task.candidates[0] };
    case 'chooseAlignment': return { kind: task.kind, alignment: task.candidates[0] };
    case 'nominate': {
      const targetSeat = Math.max(...context.players.filter(p => p.alive).map(p => p.seat));
      return task.candidates.includes(targetSeat) ? { kind: task.kind, targetSeat } : { kind: 'skip' };
    }
    case 'vote': return { kind: 'vote', raised: task.canRaise, useDeadVote: task.canRaise && task.isDead };
    case 'ability': return { kind: 'skip' };
    case 'confirm': return { kind: 'confirm' };
    default: throw Error('Unknown synthetic task');
  }
}
globalThis.fetch = async (url, init) => {
  if (String(url) !== endpoint || init.method !== 'POST')
    throw Error('External destination blocked.');
  const body = JSON.parse(init.body);
  if (body.model !== model || new Headers(init.headers).get('Authorization') !== 'Bearer ' + key)
    throw Error('Request configuration mismatch.');
  if (report.calls.length >= 200 || ['finished', 'cap'].includes(report.status))
    throw Error('Physical call limit.');
  if (init.signal?.aborted)
    throw Error('Already aborted at transport.');
  const content = body.messages[1].content;
  const parsed = wireTask(content);
  const context = parsed.context;
  const action = parsed.action === 'reply' ? 'human-private-chat' : parsed.action === 'direct' ? 'ai-private-chat' : parsed.action;
  // Count the attempt before handing it to the provider, including failures with no receipt.
  const row = {
    n: report.calls.length + 1, atMs: clock - start, day: context?.day ?? report.last?.day ?? 0, action, task: parsed.task?.kind ?? 'storyteller', attempt: body.messages.length > 2 ? 'repair' : 'initial', seat: context?.seat ?? null, status: 'pending', usage: null
  };
  if (context?.seat && context.self?.role)
    report.roles[context.seat] = context.self.role;
  report.calls.push(row);
  log('start', row);
  let resolve;
  const settled = new Promise(done => {
    resolve = done;
  });
  active.add(settled);
  try {
    let data;
    if (dry) {
      row.http = 200;
      data = {
        usage: { prompt_tokens: 3, completion_tokens: 1 }, choices: [{ message: { content: JSON.stringify({ answer: syntheticAnswer(content, parsed) }) } }]
      };
    }
    else {
      const response = await nativeFetch(url, { ...init, redirect: 'error' });
      row.http = response.status;
      if (response.ok)
        data = await response.json();
      else
        data = await response.json().catch(() => ({}));
    }
    row.usage = Number.isSafeInteger(data?.usage?.prompt_tokens) && Number.isSafeInteger(data?.usage?.completion_tokens) ? { input: data.usage.prompt_tokens, output: data.usage.completion_tokens } : null;
    if (row.usage && Number.isSafeInteger(data.usage.prompt_cache_hit_tokens) && Number.isSafeInteger(data.usage.prompt_cache_miss_tokens)) {
      row.usage.cacheHit = data.usage.prompt_cache_hit_tokens;
      row.usage.cacheMiss = data.usage.prompt_cache_miss_tokens;
    }
    row.status = row.http >= 200 && row.http < 300 ? 'response' : 'http-error';
    return { ok: row.status === 'response', status: row.http, json: async () => data };
  }
  catch (err) {
    row.status = init.signal?.aborted ? 'cancelled' : 'transport-error';
    throw err;
  }
  finally {
    active.delete(settled);
    resolve();
    log('finish', row);
  }
};
async function settle() {
  // Provider work may be scheduled by dispatcher continuations after tick returns.
  for (let quiet = 0; quiet < 4;) {
    await tickEventLoop();
    if (active.size) {
      await Promise.all([...active]);
      quiet = 0;
    }
    else
      quiet++;
  }
}
const logger = {
  info() { },
  warn(message) {
    if (!String(message).includes('TICKTALE_STORAGE'))
      report.warnings.push(String(message).slice(0, 200));
  },
  error() {
    report.warnings.push('server error');
  },
};
let close;
async function main() {
  const baseline = variant === 'old';
  const { createAccountContainer } = await loadSource(baseline
    ? 'apps/server/src/composition/container' : 'apps/server/src/infrastructure/account-container');
  const { createApplication } = await loadSource('apps/server/src/application/create-application');
  const { readServerConfig } = await loadSource(baseline
    ? 'apps/server/src/config/env' : 'apps/server/src/infrastructure/env');
  const { createPlayerWikiKnowledge } = await loadSource(baseline
    ? 'apps/server/src/application/services/player-wiki-knowledge' : 'apps/server/src/application/ai-player/player-wiki-knowledge');
  const { clientRequestSchema, PROTOCOL_VERSION } = await loadSource('packages/protocol/src/index');
  const { createLlmPlayer } = await loadSource('packages/llm/src/index');
  const { troubleBrewingCatalogue } = await loadSource('packages/characters/src/index');
  // These accounts, room, votes and histories exist only in this process.
  const config = readServerConfig({ TICKTALE_STORAGE: 'memory', TICKTALE_AI_CREDENTIAL_KEY: Buffer.alloc(32, 7).toString('base64') });
  const container = await createAccountContainer(config, logger, { now });
  const owner = {
    id: 'synthetic-human', username: 'synthetic', displayName: '测试玩家', email: 'human@example.invalid', avatar: null, createdAt: clock, recordsVisibility: 'private', role: 'user'
  };
  const preset = await container.aiPresets.create({ name: '受控测试', baseUrl: endpoint });
  await container.aiSettings.update(owner.id, [{ id: 'only', presetId: preset.id, model, apiKey: key }]);
  const wikiFiles = values['wiki-cache'];
  const manifest = variant === 'old' ? JSON.parse(readFileSync(path.join(wikiFiles, 'manifest.json'), 'utf8').replace(/^\uFEFF/, '')) : [];
  report.wikiSources = {};
  const wiki = createPlayerWikiKnowledge({
    now, fetch: async (url) => {
      const title = new URL(String(url)).searchParams.get('page');
      const entry = manifest.find(row => row.title === title || row.name === title);
      if (!entry || !/^[a-z0-9-]+$/i.test(entry.id))
        return new Response(null, { status: 404 });
      const bytes = readFileSync(path.join(wikiFiles, entry.id + '.json'));
      report.wikiSources[entry.id] = { revision: entry.revision, sha256: createHash('sha256').update(bytes).digest('hex') };
      return new Response(bytes, { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });
  const gameRandom = makeRandom(report.seed), playerRandom = makeRandom(report.seed + 1);
  let instance, read, dispatch, tick, id, sendNumber = 0;
  const req = (type, payload) => clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: 'test-' + ++sendNumber, type, payload });
  if (variant === 'old') {
    const { createSoloGameService } = await loadSource('apps/server/src/application/services/solo-game');
    instance = createSoloGameService({
      now, manualClock: true, random: playerRandom.next, onFailure: logger.warn, onUsage: s => {
        report.ledger = s;
      },
      createRuntime: (now, usage) => createApplication(container, config.cookieName, {
        now, random: gameRandom, manualClock: true, recordGame: false, logger, onModelRequest: usage.onRequest, storytellerSignal: usage.signal
      }),
      createPlayer: (_, now, usage) => createLlmPlayer({
        now, fetch: globalThis.fetch, onRequest: usage.onRequest, loadRoleAdvice: wiki.load, loadCredentials: () => container.aiSettings.credentials(owner.id)
      })
    });
    const state = (await instance.create(owner)).state;
    id = state.snapshot.room.id;
    dispatch = async (type, data = {}) => instance.operate(owner, state.id, { type: 'request', request: req(type, { roomId: id, ...data }) });
    read = async () => (await instance.mine(owner)).state.snapshot;
  }
  else {
    const { createRoomPlayerModel } = await loadSource('apps/server/src/application/ai-player/runtime/room-player-model');
    instance = createApplication(container, config.cookieName, {
      now, manualClock: true, logger, random: gameRandom, playerRandom: playerRandom.next, onRoomUsage: s => {
        report.ledger = s;
      },
      createRoomPlayer: binding => createRoomPlayerModel({
        now, fetch: globalThis.fetch, onRequest: binding.onRequest, reserveAttempt: binding.reserveAttempt, loadCredentials: () => container.aiSettings.credentials(binding.ownerId)
      }, wiki)
    });
    const app = instance.application;
    app.subscribeFailures(failure => logger.warn('room operation ' + failure.error.code));
    id = (await app.request(owner, req('room.create', { title: '五人对照', roomKey: 'Fixture', memberLimit: 64, seatCount: 5 }))).id;
    dispatch = (type, data = {}) => app.request(owner, req(type, { roomId: id, ...data }));
    read = () => app.snapshot(owner, id);
    await dispatch('room.chooseStoryteller', { kind: 'ai' });
    await dispatch('room.sit', { seat: 1 });
    const snapshot = await read();
    const roles = snapshot.roles.filter(role => role.enabled && troubleBrewingCatalogue.some(x => x.id === role.id)).map(x => x.id);
    await dispatch('room.setScript', { script: { id: 'trouble-brewing', name: '暗流涌动', minPlayers: 5, maxPlayers: 15, roles } });
    await dispatch('room.fillAiSeats');
  }
  tick = () => instance.tick();
  close = async () => {
    instance.dispose();
    wiki.dispose();
    await container.close();
  };
  // All other policies and timings come from the version being exercised.
  const times = { night: 45, chat: 60, nomination: 30, debate: 15, vote: 5 };
  for (const [key, value] of Object.entries(times))
    await dispatch('room.setTime', { key, value });
  await dispatch('room.setDeliveryDelay', { minSeconds: 0, maxSeconds: 0 });
  const pre = await read();
  report.seats = pre.room.members.filter(m => m.seat !== null).length;
  if (report.seats !== 5 || pre.room.storyteller.kind !== 'ai')
    throw Error('Invalid table.');
  report.settings = { times, roles: pre.setup.script.roles, deliveryDelay: { minSeconds: 0, maxSeconds: 0 } };
  report.status = 'running';
  save();
  await dispatch('game.start');
  const spoke = new Set(), votes = new Set();
  let lastEvent = '';
  for (let step = 0; step < 3600; step++) {
    await settle();
    await tick();
    await settle();
    const snapshot = await read();
    const game = snapshot.game;
    if (!game)
      throw Error('Game did not start.');
    if (game.self?.role)
      report.roles[1] = game.self.role;
    const state = {
      day: game.dayNumber, phase: game.phase, stage: game.dayStage ?? null, lifecycle: game.lifecycle, living: game.players.filter(p => p.alive).map(p => p.seat), nominees: game.nominations.map(n => [n.nominator, n.nominee, n.result]), voting: game.voting ? [game.voting.nominator, game.voting.nominee] : null
    };
    const signature = JSON.stringify(state);
    report.last = state;
    if (signature !== lastEvent) {
      const event = { atMs: clock - start, posts: report.calls.length, ...state };
      report.events.push(event);
      log('state', event);
      lastEvent = signature;
      save();
    }
    if (game.verdict) {
      report.status = 'finished';
      report.verdict = game.verdict;
      break;
    }
    if (report.calls.length >= 200) {
      report.status = 'cap';
      break;
    }
    if (game.storytellerControl?.status === 'failed')
      throw Error('Storyteller paused.');
    // The human seat reads only its authorized snapshot and the legal answers.
    for (const decision of game.decisions.filter(row => row.canAnswer)) {
      let answer;
      switch (decision.type) {
        case 'choosePlayer':
          answer = decision.candidates.slice(0, decision.min);
          break;
        case 'chooseRole':
          answer = decision.roles[0];
          break;
        case 'chooseAlignment':
          answer = 'good';
          break;
        case 'recognition':
          answer = true;
          break;
        case 'confirmation':
          answer = { confirmed: true };
          break;
        default: throw Error('Unsupported human decision ' + decision.type);
      }
      await dispatch('decision.answer', { decisionId: decision.id, answer });
      report.actions.push({ atMs: clock - start, type: decision.type });
    }
    if (game.grimoire?.id) {
      if (game.grimoire.state !== 'viewing')
        await dispatch('grimoire.open', { grantId: game.grimoire.id });
      await dispatch('grimoire.finish', { grantId: game.grimoire.id });
    }
    if (game.phase === 'day' && game.dayStage === 'chat' && !spoke.has(game.dayNumber)) {
      spoke.add(game.dayNumber);
      await dispatch('chat.send', { channel: 'public', body: '2号，你有什么线索？我先听大家核对信息。' });
      report.actions.push({ atMs: clock - start, type: 'public-question', day: game.dayNumber });
    }
    const vote = game.voting;
    if (vote && !votes.has(vote.id) && vote.order.slice(vote.cursor).includes(1) && !vote.writePaused) {
      const humanSeat = game.players.find(player => player.seat === 1);
      if (humanSeat.alive) {
        await dispatch('vote.set', { voteId: vote.id, raised: true, useDeadVote: false });
        report.actions.push({ atMs: clock - start, type: 'vote', nominee: vote.nominee });
      }
      votes.add(vote.id);
    }
    await settle();
    clock += 1000;
  }
  if (report.status === 'running')
    throw Error('Virtual watchdog.');
}
try {
  await main();
}
catch (e) {
  report.status = 'error';
  report.error = String(e?.code ?? e?.message ?? 'error').replaceAll(key, '[redacted]').slice(0, 260);
}
finally {
  await close?.();
  await settle();
  report.atMs = clock - start;
  save();
}
console.log(JSON.stringify({
  variant, mode: network, status: report.status, verdict: report.verdict, posts: report.calls.length, last: report.last, error: report.error
}));
process.exitCode = ['cap', 'finished'].includes(report.status) ? 0 : 1;
