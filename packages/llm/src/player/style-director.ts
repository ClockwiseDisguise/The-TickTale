import type { PersonaCard } from '@ticktale/content/personas';
import { extractRecentOpenings } from './history.js';
import { detectVisibleRiskFlags, knownTwinPartner } from './risk-guard.js';
import type { PlayerContext, PlayerSpeechTask } from './types.js';

// Directions describe what the next line should do, without handing the model a line to repeat.
const angles = {
  casual_banter: '接个轻松话头，顺便探探大家的倾向',
  light_observation: '随口提个观察，点到为止',
  early_check: '用一条能公开的线索破冰',
  sharp_question: '问清一个关键细节，不连环追问',
  side_poke: '从没被解释的地方轻轻反问',
  short_echo_and_pivot: '接半句就换个方向，给没说话的人留机会',
  concise_summary: '把两处线索拼起来，给个新判断',
  cross_check: '找旁证，核查带头指控的人',
  compare_claims: '指出冲突双方哪一句没对上',
  test_alternative: '补一个能解释矛盾的可能',
  identify_gap: '点出唯一最难解释的缺口',
  show_cost: '比较今天放过或处决对方的代价',
  explain_vote: '讲明这轮该支持谁及原因',
  calm_receipts: '用一条能核实的事实自辩',
  indignant_pushback: '反问指控里最站不住脚的一点',
  pivot_defense: '说清错杀代价和更值得核查的方向',
  rule_out: '排除一条不成立的恶魔线',
  narrow_down: '缩到一两个嫌疑人，明确票向',
  vote_check: '从关键一票看谁在保人',
  shift_focus: '把话题引向另一处公开矛盾',
  counterclaim: '质疑指控依据，避免暴露关系',
  seek_tie: '从公开理由争取平票或改挂',
  trade_clues: '只交换本次核实需要的一条信息',
  seek_support: '私下确认对方愿意支持哪个判断',
  soft_probe: '轻问一个只有对方能补的细节',
  split_bluffs: '用收到的三个不在场角色协调伪装，避免撞车',
  check_cover: '简短确认自己的伪装或缺口',
  coordinate_votes: '简短确认今天的票向',
  night_plan: '商量一个今晚优先处理的目标',
  play_dumb_bait: '装糊涂试探一次，别编造客观记录',
  half_joking_claim: '半开玩笑卖个破绽，看谁接话',
  dramatic_bluff_bait: '小演一下试探反应，不篡改客观事实',
  wry_humor: '自嘲化解压力，顺带交出反证',
  dramatic_plea: '带点表演感，拿真实疑点争取留人',
} as const;
type Angle = keyof typeof angles;
const pools = {
  d1_icebreak: ['casual_banter', 'light_observation', 'early_check'],
  info_sync: ['sharp_question', 'side_poke', 'short_echo_and_pivot', 'concise_summary', 'cross_check'],
  catch_contradiction: ['compare_claims', 'test_alternative', 'cross_check'],
  prosecute: ['identify_gap', 'show_cost', 'explain_vote'],
  defense: ['calm_receipts', 'indignant_pushback', 'pivot_defense'],
  endgame_tension: ['rule_out', 'narrow_down', 'vote_check'],
  teammate_crisis: ['shift_focus', 'counterclaim', 'seek_tie'],
  private_whisper: ['trade_clues', 'seek_support', 'soft_probe'],
  evil_huddle: ['check_cover', 'coordinate_votes', 'night_plan'],
} as const satisfies Record<string, readonly Angle[]>;
type Scene = keyof typeof pools;

function sceneOf(context: PlayerContext, task: PlayerSpeechTask, alive: number): Scene {
  const { dayCourt, self, publicChat } = context;
  if (task.channel === 'evil') return 'evil_huddle';
  if (task.channel === 'direct') return 'private_whisper';
  if (task.trigger === 'defense' || task.trigger === 'prosecute') return task.trigger;
  const block = dayCourt?.onBlock;
  const recognized = self.recognition;
  if (self.alignment === 'evil' && recognized && block != null && block !== self.seat
    && (recognized.minions.includes(block) || ('demon' in recognized ? recognized.demon === block : recognized.demons.includes(block)))) {
    return 'teammate_crisis';
  }
  if (alive <= 5 || (dayCourt?.onBlock === null && dayCourt.highestVotesToBeat !== null)) return 'endgame_tension';
  if (publicChat.slice(-3).some(row => row.day === context.day && /对跳|矛盾|改口|对不上/u.test(row.text))) return 'catch_contradiction';
  if (context.day === 1 && (task.trigger === 'opening' || publicChat.length < 4)) return 'd1_icebreak';
  return 'info_sync';
}

const playful: Partial<Record<Scene, readonly Angle[]>> = {
  d1_icebreak: ['play_dumb_bait', 'half_joking_claim'],
  info_sync: ['dramatic_bluff_bait'],
  defense: ['wry_humor', 'dramatic_plea'],
};

export function directSpeechStyle(
  context: PlayerContext, task: PlayerSpeechTask, card: PersonaCard, scriptRoleIds: readonly string[],
): { styleCue: string; angle: string; avoidOpeningPrefixes: readonly string[] } {
  const { self, publicChat, board, dayCourt } = context;
  const alive = dayCourt?.aliveCount ?? board.filter(row => row.alive).length;
  const scene = sceneOf(context, task, alive);
  const recent = task.recentAngles?.slice(-2) ?? [];
  const turn = publicChat.filter(row => row.from === self.seat).length;
  const offset = self.seat + turn;
  const madness = self.madnessConstraint ?? (self.role === 'mutant' ? '切勿暗示自己是外来者，违背疯狂可能被处决。' : '');
  // Announce a personal loss condition once per day, and repeat it in defense
  // even when the first warning has already been published. Claims alone never
  // entitle another seat to describe themselves as a twin.
  if (task.channel === 'public' && task.trigger !== 'prosecute' && self.alive
    && self.alignment === 'good' && scriptRoleIds.includes('eviltwin')) {
    const partner = knownTwinPartner(context);
    const defense = task.trigger === 'defense';
    const warned = publicChat.some(row => row.from === self.seat && row.day === context.day
      && row.text.includes('双子') && /处决|投我|票我|出我|输|败/u.test(row.text));
    if (partner !== undefined && board.some(row => row.seat === partner && row.alive) && (defense || !warned)) {
      const priority = defense ? '辩护先请大家放手，' : '主动提醒大家别投我，';
      const cue = madness + (madness ? '别点破疯狂要求。' : '') + priority
        + '说清我跟' + partner + '号有双子风险，处决我好人会立刻输。别泄露真身份或私密来源，别编查验。';
      return {
        styleCue: [...cue].slice(0, 90).join(''), angle: defense ? 'twin_defense' : 'twin_warning',
        avoidOpeningPrefixes: extractRecentOpenings(publicChat, self.seat),
      };
    }
  }
  // Only published lines advance the cadence, so a retry cannot reroll a performance.
  const interval = { low: 6, mid: 5, high: 4 }[card.dramaLevel];
  const drama = playful[scene];
  const canPerform = drama && alive > 5 && !madness && task.trigger !== 'reply'
    && offset % interval === 0 && !detectVisibleRiskFlags(context,
      { kind: 'nominate', candidates: board.map(row => row.seat) }, scriptRoleIds,
      dayCourt?.stage === 'nominations' || dayCourt?.stage === 'debate').length;
  const choose = (items: readonly Angle[], index: number) => {
    const start = index % items.length;
    return items.slice(start).concat(items.slice(0, start)).find(value => !recent.includes(value));
  };
  const perform = canPerform ? choose(drama, Math.floor(offset / interval)) : undefined;
  let angle = perform ?? choose(pools[scene], offset)!;
  if (scene === 'evil_huddle' && context.day === 1 && task.trigger !== 'reply') {
    const known = self.recognition;
    const demon = known && ('audience' in known ? known.audience === 'demon' : known.demon === self.seat);
    angle = demon ? 'split_bluffs' : 'check_cover';
  }
  const intent = task.trigger === 'proactive' && task.channel === 'public'
    ? '找旁证、说改票条件或接茬，只剩复述才选 silent。'
    : task.channel === 'evil' ? '只说一句，20至40字。'
      : task.channel === 'direct' ? '围绕私聊目的说一句。' : '直接回应，一句说清。';
  const tone = perform ? card.dramaFlavor : scene === 'defense' ? card.underPressure : card.rhythm;
  const cue = [madness, intent, angles[angle] + '。', tone].join('');
  return { styleCue: [...cue].slice(0, 90).join(''), angle, avoidOpeningPrefixes: extractRecentOpenings(publicChat, self.seat) };
}
