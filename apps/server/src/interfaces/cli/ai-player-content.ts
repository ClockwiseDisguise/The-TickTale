import { parseArgs } from 'node:util';
import { createOfficialRegistry } from '@ticktale/characters';
import { buildFixedPrompt, buildPlayerMessages, createInitialPlayerState, type PlayerContext, type PlayerTask } from '@ticktale/llm/player';
import { loadRoomPlayerContent, playerPublicRoleCards, roomPlayerBundle } from '../../application/ai-player/runtime/player-content.js';
import { playerTiming } from '../../application/ai-player/runtime/player-timing.js';

const usage = 'Usage: content:check | content:preview --role ID --alignment good|evil|unknown --persona ID --task KIND';
const previewTasks = {
  speech: { kind: 'speech', channel: 'public', trigger: 'opening' },
  choosePlayers: { kind: 'choosePlayers', candidates: [2], min: 1, max: 1 },
  chooseRole: { kind: 'chooseRole', candidates: ['soldier', 'imp'] },
  chooseAlignment: { kind: 'chooseAlignment', candidates: ['good', 'evil'] },
  nominate: { kind: 'nominate', candidates: [2] },
  vote: { kind: 'vote', nominator: 1, nominee: 2, canRaise: true, isDead: false, deadVoteAvailable: false },
  ability: { kind: 'ability', options: [{ id: 'slayer-2', description: '2 号' }], allowSkip: true },
  teamGuess: { kind: 'teamGuess', candidates: [1, 2, 3, 4, 5], allowSkip: true },
  confirm: { kind: 'confirm' },
} satisfies { [K in PlayerTask['kind']]: Extract<PlayerTask, { kind: K }> };

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command !== 'preview' && (command !== 'check' || args.length)) throw Error(usage);
  const scriptRoleIds = createOfficialRegistry().all().map(role => role.id);
  const content = await loadRoomPlayerContent(scriptRoleIds);
  const metadata = {
    protocolVersion: content.prompts.protocolVersion,
    promptVersion: content.prompts.contentVersion,
    promptDigest: content.prompts.digest,
    contentVersion: content.strategies.version,
    contentDigest: content.strategies.digest,
    rulesVersion: content.rulesSource.version,
    rulesDigest: content.rulesSource.digest,
  };
  if (command === 'check') {
    console.log(JSON.stringify({ ...metadata, ...roomPlayerBundle(content, playerTiming), roleCount: scriptRoleIds.length, personaIds: Object.keys(content.personas.cards), timing: playerTiming }, null, 2));
    return;
  }
  const { values } = parseArgs({ args, options: {
    role: { type: 'string' }, alignment: { type: 'string' }, persona: { type: 'string' }, task: { type: 'string' },
  } });
  const { role, alignment, persona, task } = values;
  if (!role || !alignment || !persona || !task) throw Error(usage);
  if (role !== 'unknown' && !scriptRoleIds.includes(role)) throw Error('Unsupported preview role: ' + role);
  if (alignment !== 'good' && alignment !== 'evil' && alignment !== 'unknown') throw Error('Unsupported preview alignment: ' + alignment);
  if (!Object.hasOwn(content.personas.cards, persona)) throw Error('Unknown preview persona: ' + persona);
  if (!Object.hasOwn(previewTasks, task)) throw Error('Unsupported preview task: ' + task);

  const perceivedRole = role === 'unknown' ? null : role;
  const perceivedAlignment = alignment === 'unknown' ? null : alignment;
  const card = content.personas.cards[persona]!;
  const board = ['一号', '二号', '三号', '四号', '五号'].map((name, index) => ({
    seat: index + 1, name, ...(index === 0 ? { isSelf: true as const } : {}),
    alive: true, deadVoteUsed: false, nominatedToday: false, wasNominatedToday: false,
  }));
  const context: PlayerContext = {
    day: 1, phase: 'day', dayStage: 'chat',
    self: { seat: 1, name: '一号', role: perceivedRole, alignment: perceivedAlignment, alive: true, deadVoteAvailable: true },
    board, publicLedger: { days: [] }, publicChat: [], privateChat: [],
    information: [], actions: [], ...createInitialPlayerState(board.slice(1).map(row => row.seat), { cardId: card.id }),
  };
  const fixed = buildFixedPrompt(content, { perceivedRole, perceivedAlignment, bluffRoleId: null, scriptRoleIds,
    scriptRoles: playerPublicRoleCards(scriptRoleIds), playerCount: board.length });
  const messages = buildPlayerMessages(content, fixed, context, previewTasks[task as keyof typeof previewTasks]);
  console.log(JSON.stringify({ ...metadata, messages }, null, 2));
}

void main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
