import { confirmationFixtureAnswer } from '@ticktale/core/testing';
import type {
  GameInformation,
  IdentityReading,
  NightContext,
  PlayerRef,
  PluginState,
  RoleId,
  StorytellerQuestion,
  Team,
} from '@ticktale/core';
import { fixtureJournal, fixturePlayer, fixtureRegistration, fixtureInformationPlanAnswer, memorySnapshot, memoryUpdate } from './effect-fixture.js';

export interface FixturePlayerSpec {
  readonly seat: number;
  readonly alive?: boolean;
  readonly role?: RoleId;
  /** 登记结果里的队伍；不写时按 townsfolk。 */
  readonly team?: Team;
  readonly alignment?: 'good' | 'evil';
}

export interface TownsfolkHarnessOptions {
  readonly seat: number;
  readonly role: RoleId;
  readonly players: readonly FixturePlayerSpec[];
  readonly playerAnswers?: readonly number[];
  readonly roleAnswers?: readonly string[];
  readonly freeformAnswers?: readonly unknown[];
  readonly poisoned?: boolean;
}

export interface TownsfolkHarness {
  readonly ctx: NightContext;
  readonly learned: readonly GameInformation[];
  readonly kills: readonly PlayerRef[];
  readonly decided: readonly StorytellerQuestion[];
}

const SCRIPT_ROLES: readonly { id: RoleId; team: Team }[] = [
  { id: 'monk', team: 'townsfolk' },
  { id: 'imp', team: 'demon' },
  { id: 'poisoner', team: 'minion' },
  { id: 'recluse', team: 'outsider' },
];

/**
 * 信息类镇民的最小钩子夹具：负责登记结果、说书人选人/选角色、信息确认与
 * 击杀记录；行动与状态走真实的 context 与 effect 运行时。
 */
export function townsfolkHarness(options: TownsfolkHarnessOptions): TownsfolkHarness {
  const state: PluginState = {};
  const learned: GameInformation[] = [];
  const kills: PlayerRef[] = [];
  const decided: StorytellerQuestion[] = [];
  const playerAnswers = [...(options.playerAnswers ?? [])];
  const roleAnswers = [...(options.roleAnswers ?? [])];
  const freeformAnswers = [...(options.freeformAnswers ?? [])];
  const bySeat = new Map(options.players.map(player => [player.seat, player]));
  const journal = fixtureJournal({
    seat: options.seat, role: options.role, mode: 'actual'
  });

  const identity = async (target: PlayerRef, _reading: IdentityReading) => {
    const spec = bySeat.get(target.seat);
    if (!spec) {
      throw new Error(`no player at seat ${target.seat}`);
    }
    const team = spec.team ?? 'townsfolk';
    const alignment = spec.alignment ?? (team === 'minion' || team === 'demon' ? 'evil' : 'good');
    return {
      seat: spec.seat, role: spec.role ?? 'washerwoman', team, alignment
    };
  };

  const ctx = {
    ...journal,
    ability: { ...journal.ability, impaired: options.poisoned ?? false },
    self: fixturePlayer({
      status: {
        alive: true, drunk: false, poisoned: options.poisoned ?? false
      },
      seat: options.seat,
      alive: true,
      role: options.role,
      team: 'townsfolk',
      alignment: 'good',
    }),
    players: options.players.map(player => fixturePlayer(player)),
    scriptRoles: SCRIPT_ROLES,
    get state() {
      return memorySnapshot(state);
    },
    update: memoryUpdate(state),
    registration: fixtureRegistration(target => identity(target, 'role')),
    storyteller: {
      decide: async (question: StorytellerQuestion) => {
        decided.push(question);
        const fixture = confirmationFixtureAnswer(question);
        if (fixture) {
          return fixture.answer;
        }
        if (question.type === 'choosePlayer') {
          const seat = playerAnswers.shift() ?? question.candidates[0]?.seat;
          const picked = question.candidates.filter(candidate => candidate.seat === seat);
          if (!picked.length) {
            throw new Error(`seat ${String(seat)} is not a candidate`);
          }
          return question.count.max === 1 ? [picked[0]] : picked;
        }
        if (question.type === 'chooseRole') {
          const id = roleAnswers.shift();
          const picked = question.candidates.find(candidate => candidate.id === id) ?? question.candidates[0];
          if (!picked) {
            throw new Error('no role candidate');
          }
          return picked;
        }
        if (question.type === 'freeform') {
          const answer = freeformAnswers.shift();
          const plan = fixtureInformationPlanAnswer(question, answer);
          if (plan !== undefined) return question.schema.parse(plan);
          if (answer === undefined) {
            throw new Error('unexpected freeform question');
          }
          return question.schema.parse(answer);
        }
        throw new Error(`unexpected storyteller question ${question.type}`);
      },
    },
    inform: async (info: GameInformation) => {
      learned.push(info);
      await journal.inform(info);
    },
    kill: async (target: PlayerRef) => {
      kills.push(target);
      return {
        actuallyDied: [{
            seat: target.seat, alive: false
          }],
        preventedBy: [],
        chainTriggered: [],
      };
    },
  } as unknown as NightContext;

  return {
    ctx, learned, kills, decided
  };
}
