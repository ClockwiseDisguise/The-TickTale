import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { GameRoom } from '../src/features/game/GameRoom';
import type { NightAction, RoomSnapshot } from '../src/features/game/model';
import type { DecisionDto } from '@ticktale/protocol';
import { hostSnapshot, playerSnapshot, room, snapshotStore, targetAction } from '../test/fixtures/snapshots';
import '../src/styles/app.css';
import './action-cards.css';

// Development-only fixtures use the shipped GameRoom and its actual card components.
// This entry is intentionally absent from the production build inputs.
const scenes = ['信息登记', '折返选择', '多刀历史', '长文本信息', '玩家时间线', '声明审核', '统一揭示', '声明私密裁量', '教父角色列表', '组合信息', '角色队列', '顺序选择', '保护待裁量', '说书人衔接', '说书人送达', '首夜双子互认', '双子送达回看'] as const;
function decision(type: DecisionDto['type'], form: Partial<DecisionDto> = {}): DecisionDto {
  return { id: 'preview-decision', kind: 'storyteller', actorSeat: 1, roleId: 'empath', type,
    prompt: '请告知共情者相邻两名存活玩家中的邪恶数量：', canAnswer: true,
    candidates: [], min: 1, max: 1, roles: [], pairs: [], allowNone: false, ...form };
}
function active(d: DecisionDto, patch: Partial<NightAction> = {}): NightAction {
  return { id: 'preview-card', cardId: 'preview-card', actionId: 'preview-action', groupId: 'preview-group', phaseKey: 'N2',
    stepIndex: 0, revision: 1, actorId: 's1', roleId: 'Empath', round: 2, mode: 'M3', stage: 'decision', status: 'active',
    canAnswer: true, targets: [], roleTargets: [], targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [], decision: d, ...patch };
}
function fixture(scene: number): RoomSnapshot {
  const base = hostSnapshot({ round: 2, rolesDealt: true, unifiedActions: true, gameId: 'action-preview', lifecycle: 'running' });
  base.roles = [...base.roles, { id: 'slayer', name: '猎手', icon: 'Slayer', team: 'townsfolk', enabled: true }, { id: 'recluse', name: '陌客', icon: 'Recluse', team: 'outsider', enabled: true }];
  base.seats[0] = { ...base.seats[0]!, name: '角色名较长时的说书人验收玩家' };
  const plan = { id: 'preview-plan', revision: 1, actionId: 'preview-action', defaultOptionId: 'o0', defaultVariantByOption: { o0: 'v0', o1: 'v1' },
    options: [{ id: 'o0', message: { type: 'evilNeighborCount' as const, count: 0 }, registrationVariantIds: ['v0'] },
      { id: 'o1', message: { type: 'evilNeighborCount' as const, count: 1 }, registrationVariantIds: ['v1'] }] };
  if (scene === 16) {
    Object.assign(base.secretSeats[3]!, { trueRole: 'Eviltwin', perceivedRole: 'Eviltwin', trueFaction: 'evil' });
    Object.assign(base.secretSeats[5]!, { trueRole: 'Savant', perceivedRole: 'Savant', trueFaction: 'good' });
    const pair: NightAction = { ...active(decision('choosePlayer')), id: 'pair', cardId: 'pair', decision: undefined,
      roleId: 'Eviltwin', actorId: 's4', round: 1, phaseKey: 'N1', stage: 'complete', status: 'done', canAnswer: false,
      decisionType: 'choosePlayer', decisionKind: 'storyteller', targets: ['s6'], cardStage: 'accepted' };
    const notice = (seat: number, other: number, roleId: string, name: string): NightAction => ({
      ...pair, id: 'notice-' + seat, cardId: 'notice-' + seat, decisionKind: undefined, decisionType: undefined,
      actorId: seat === 4 ? 's4' : '', roleId: seat === 4 ? 'Eviltwin' : '', stepIndex: seat === 4 ? 1 : 2,
      cardStage: 'delivered', cardRecipientId: 's' + seat, targets: [],
      information: { id: 'notice-' + seat, channel: 'ability', sourceRoleId: seat === 4 ? 'Eviltwin' : '', round: 1,
        messageType: 'playerRole', playerIds: ['s' + other], roleId, text: other + '号 玩家' + other + '的角色是' + name + '。' },
    });
    return { ...base, round: 1, queue: [pair, notice(4, 6, 'Savant', '博学者'), notice(6, 4, 'Eviltwin', '邪恶双子')] };
  }
  if (scene === 15) {
    Object.assign(base.secretSeats[1]!, { trueRole: 'Puzzlemaster', perceivedRole: 'Puzzlemaster' });
    Object.assign(base.secretSeats[3]!, { trueRole: 'Eviltwin', perceivedRole: 'Eviltwin', trueFaction: 'evil' });
    const pair = decision('choosePlayer', { roleId: 'eviltwin', actorSeat: 4, candidates: [1, 2, 3, 5],
      prompt: '请选择一名对立阵营的玩家成为双子。' });
    const opening = active(pair, { actorId: 's4', roleId: 'Eviltwin', round: 1, phaseKey: 'N1',
      groupId: 'pair', targetCount: 1, eligiblePlayers: pair.candidates.map(seat => 's' + seat) });
    return { ...base, phase: 'night', lifecycle: 'running', round: 1, queue: [
      { ...opening, id: 'first', cardId: 'first', preparation: true, groupId: 'drunk', roleId: 'Puzzlemaster', actorId: 's2',
        decision: undefined, decisionType: 'choosePlayer', stage: 'complete', status: 'done', targets: ['s3'], canAnswer: false },
      opening,
    ] };
  }
  if (scene === 0) return { ...base, queue: [active(decision('informationPlan', { informationPlan: {
    type: 'informationPlan', plan, registrationVariants: [{ id: 'v0', changes: [] }, { id: 'v1', changes: [{ targetSeat: 2, reading: 'alignment', role: 'recluse', team: 'outsider', alignment: 'evil' }] }],
  } }), { effects: ['2号·玩家2登记为邪恶，计数由0变为1。'] })] };
  if (scene === 1) return { ...base, queue: [{ ...targetAction('Fortuneteller'), cardId: 'target-card', phaseKey: 'N2', groupId: 'preview-group', round: 2 }] };
  if (scene === 2) return { ...base, phaseCompletions: [{ phaseKey: 'N2', publicationId: 'preview-N2-complete', completedAt: 1900 }], queue: [2, 3, 4].map((target, i) => ({
    ...active(decision('confirmation')), id: `knife-${i}`, cardId: `knife-${i}`, stepIndex: i, roleId: 'Po',
    stage: 'complete', status: 'done', cardStage: 'settled', canAnswer: false, decision: undefined,
    targets: [`s${target}`], result: '已结算', content: { type: 'selection', seats: [target], roles: [] },
    ...(i === 0 ? { effects: ['2号玩家的保护阻止了本次死亡。'] } : { outcomes: [target + '号死亡'] }),
  })) };
  if (scene === 3) return { ...base, queue: [active(decision('savantInformation', { roleId: 'savant', prompt: '请编写并核定博学者的两条信息：',
    savantInformation: { type: 'savantInformation', truthPolicy: 'oneTrue' } }), { roleId: 'Savant' })] };
  if (scene === 4) return playerSnapshot({ round: 2, phase: 'night', rolesDealt: true, unifiedActions: true, gameId: 'action-preview', lifecycle: 'running', myRole: { roleId: 'Fortuneteller', faction: 'good' },
    myAction: { ...targetAction('Fortuneteller'), cardId: 'player-target', phaseKey: 'N2', groupId: 'N2', round: 2 },
    actionHistory: [{ ...targetAction('Fortuneteller'), id: 'old-choice', cardId: 'old-choice', actionId: 'player-fortune-n1', phaseKey: 'N1', groupId: 'N1', round: 1,
      stage: 'complete', status: 'done', canAnswer: false, decision: undefined, cardStage: 'completed', targets: ['s2', 's3'] }],
    nightInformation: [{ id: 'old-information', actionId: 'player-fortune-n1', channel: 'ability', phaseKey: 'N1', sourceRoleId: 'Fortuneteller', round: 1, playerIds: ['s2', 's3'], value: false, text: '你选择的两名玩家中没有恶魔。', messageType: 'demonAmongTwo' }],
  });
  if (scene === 11) return playerSnapshot({ round: 2, phase: 'night', rolesDealt: true, unifiedActions: true, gameId: 'action-preview', lifecycle: 'running', myRole: { roleId: 'Gambler', faction: 'good' },
    actionHistory: [{ ...targetAction('Gambler'), id: 'gambler-player', actionId: 'gambler-n2', phaseKey: 'N2', round: 2,
      stage: 'complete', status: 'done', cardStage: 'accepted', decision: undefined, canAnswer: false, targets: ['s2'] }],
    myAction: active(decision('chooseRole', { id: 'gambler-role-question', kind: 'choose', ownerSeat: 1, roleId: 'gambler', prompt: '赌徒：猜测所选玩家的角色', roles: ['chef', 'empath'] }), {
      id: 'gambler-role', cardId: 'gambler-role', actionId: 'gambler-n2', roleId: 'Gambler', stage: 'choose', cardStage: 'editing', roleCount: 1, eligibleRoles: ['Chef', 'Empath'],
    }),
  });
  if (scene === 12) return { ...base, queue: [active(decision('confirmation', { roleId: 'imp', prompt: '请核对小恶魔本次选择的袭击目标：',
    reference: { action: 'kill', targets: [2], impaired: false, state: 'needsRuling', reasons: [], protected: false } }), { roleId: 'Imp', cardStage: 'editing' })] };
  if (scene === 13 || scene === 14) {
    base.seats = base.seats.map(seat => ({ ...seat, id: String(seat.number) }));
    base.secretSeats = base.secretSeats.map(seat => ({ ...seat, id: seat.id.slice(1) }));
    const choice = { ...targetAction('Fortuneteller'), id: 'fortune-choice', cardId: 'fortune-choice', actionId: 'fortune-n2', groupId: 'fortune-n2', phaseKey: 'N2' as const, stepIndex: 1, round: 2,
      stage: 'complete' as const, status: 'done' as const, cardStage: 'settled' as const, canAnswer: false, decision: undefined,
      actorId: '1', decisionKind: 'choose' as const, decisionType: 'choosePlayer', targets: ['2', '3'] };
    const message = { type: 'demonAmongTwo' as const, players: [{ seat: 2 }, { seat: 3 }] as [{seat:number},{seat:number}], yes: false };
    const information = active(decision('informationPlan', { roleId: 'fortuneteller', prompt: '请告知占卜师选择的两名玩家中有无恶魔：', informationPlan: {
      type: 'informationPlan', plan: { id: 'fortune-plan', revision: 1, actionId: 'fortune-n2', defaultOptionId: 'no', defaultVariantByOption: {}, options: [
        { id: 'no', message, registrationVariantIds: [] }, { id: 'yes', message: { ...message, yes: true }, registrationVariantIds: [] },
      ] }, registrationVariants: [] }, }), { id: 'fortune-information', cardId: 'fortune-information', actionId: 'fortune-n2', groupId: 'fortune-n2', stepIndex: 2,
      actorId: '1', roleId: 'Fortuneteller', decisionKind: 'storyteller', decisionType: 'informationPlan', cardStage: 'editing' });
    if (scene === 13) return { ...base, queue: [choice, information] };
    const sent = { ...information, decision: undefined, stage: 'complete' as const, status: 'done' as const, cardStage: 'settled' as const, content: { type: 'information' as const, message } };
    const receipt = { ...sent, id: 'fortune-receipt', cardId: 'fortune-receipt', stepIndex: 3, cardStage: 'delivered' as const,
      decisionKind: undefined, decisionType: undefined, information: { id: 'fortune-receipt', channel: 'ability' as const, actionId: 'fortune-n2', messageType: 'demonAmongTwo' as const,
        sourceRoleId: 'Fortuneteller', round: 2, phaseKey: 'N2' as const, playerIds: ['2', '3'], value: false, text: '所选两人中没有恶魔。' } };
    return { ...base, queue: [choice, sent, receipt] };
  }
  if (scene === 5) return { ...base, phase: 'day', pendingDeclarationReview: { id: 'preview-claim', actor: 1, day: 2, claim: { type: 'slayer', target: 2, intentId: 'preview-claim' } },
    declarationReviewDetails: { id: 'preview-claim', actor: 1, day: 2, stage: 'review', actualRole: 'slayer', alive: true, drunk: false, poisoned: false, remaining: 1, eligible: true,
      registrationPlan: { id: 'preview-registration', revision: 1, authorityRevision: 'preview-authority', queries: [{ id: 'preview-query', targetSeat: 2, reading: 'role', purpose: 'slayerShot',
        actual: { seat: 2, role: 'recluse', team: 'outsider', alignment: 'good' }, candidates: [{ seat: 2, role: 'recluse', team: 'outsider', alignment: 'good' }, { seat: 2, role: 'imp', team: 'demon', alignment: 'good' }],
        scope: { queryId: 'preview-registration', authorityRevision: 'preview-authority', actionId: 'preview-execution', askerSeat: 1, targetSeat: 2, reading: 'role', purpose: 'slayerShot' } }] },
    } };
  if (scene === 7) return { ...base, phase: 'day', declarationReviewDetails: { id: 'preview-claim', actor: 1, day: 2, stage: 'settling', actualRole: 'slayer', alive: true, drunk: false, poisoned: false, remaining: 0, eligible: true },
    queue: [active(decision('booleanRuling', { roleId: 'slayer', prompt: '受保护的目标需要说书人裁定是否继续结算。', booleanRuling: { type: 'booleanRuling', yesLabel: '继续结算', noLabel: '本次不生效' } }), { roleId: 'Slayer' })] };
  if (scene === 8) return { ...base, queue: [active(decision('roleListInformation', { roleId: 'godfather', prompt: '教父醉酒或中毒：请编辑要告知的外来者角色列表',
    roleListInformation: { type: 'roleListInformation', allowedRoleIds: ['drunk', 'butler', 'recluse'], minCount: 0, maxCount: 3, value: { type: 'outsiderRoles', roles: [] } } }), { roleId: 'Godfather' })] };
  if (scene === 9) return { ...base, queue: [active(decision('informationPlan', { roleId: 'washerwoman', prompt: '请告知洗衣妇两名玩家与其中一人的镇民角色：', informationPlan: { type: 'informationPlan',
    plan: { id: 'pair-plan', revision: 1, actionId: 'preview-action', defaultOptionId: 'pair-23', defaultVariantByOption: {}, options: [
      { id: 'pair-23', message: { type: 'twoPlayersOneRole', players: [{ seat: 2 }, { seat: 3 }], role: 'librarian' }, registrationVariantIds: [] },
      { id: 'pair-34', message: { type: 'twoPlayersOneRole', players: [{ seat: 3 }, { seat: 4 }], role: 'investigator' }, registrationVariantIds: [] },
    ] }, registrationVariants: [] } }), { roleId: 'Washerwoman' })] };
  if (scene === 10) {
    const history = ['Poisoner', 'Monk', 'Spy', 'Imp', 'Ravenkeeper', 'Fortuneteller'].map((roleId, index): NightAction => ({
      ...active(decision('confirmation')), id: `past-${index}`, cardId: `past-${index}`, groupId: `past-group-${index}`, actorId: `s${index + 1}`, roleId,
      stage: 'complete', status: 'done', cardStage: 'settled', canAnswer: false, decision: undefined,
      targets: [`s${(index + 1) % 7 + 1}`], content: { type: 'selection', seats: [(index + 1) % 7 + 1], roles: [] }, result: '已结算',
    }));
    return { ...base, queue: [...history, active(decision('informationPlan', { informationPlan: { type: 'informationPlan', plan: { ...plan, options: plan.options.map(option => ({ ...option, registrationVariantIds: [] })), defaultVariantByOption: {} }, registrationVariants: [] } }))] };
  }
  return { ...base, phase: 'day', declarationPresentation: { id: 'preview-claim', actor: 1, claim: { type: 'slayer', target: 2, intentId: 'preview-claim' },
    stage: 'revealing', startedAt: 1000, revealAt: 3250 } };
}
function Surface({ scene }: { scene: number }) {
  const store = useMemo(() => snapshotStore(fixture(scene)), [scene]);
  return <GameRoom key={scene} room={{ ...room, viewer: scene === 4 || scene === 11 ? 'player' : 'storyteller' }} onLeave={() => {}} onProfile={() => {}}
    adapterFactory={() => store.adapter} now={() => 2000} hideHeader roomManagement={false}
    mobileAccount={{ profile: room.profile, onProfile: () => {}, onLogout: () => {} }}
    focusPanel={{ key: scene, tab: scene === 4 || scene === 11 ? 'role' : 'decisions' }} />;
}
function Preview() {
  const params = new URLSearchParams(location.search);
  const [scene, setScene] = useState(Number(params.get('scene') ?? 0));
  const [width, setWidth] = useState(params.get('width') ?? '1280');
  const [zoom, setZoom] = useState(params.get('zoom') ?? '1');
  useEffect(() => {
    if (!params.has('embed')) history.replaceState(null, '', `?scene=${scene}&width=${width}&zoom=${zoom}`);
  }, [scene, width, zoom]);
  if (params.has('embed')) return <div className="action-preview-embedded" style={{ zoom: Number(params.get('zoom') ?? 1) }}><Surface scene={scene} /></div>;
  return <main className="action-preview">
    <header className="action-preview-controls"><strong>行动卡实施验收</strong><span>开发固定场景 · 实际 GameRoom 组件</span>
      <label>场景<select value={scene} onChange={event => setScene(Number(event.target.value))}>{scenes.map((text, index) => <option key={text} value={index}>{text}</option>)}</select></label>
      <label>视口<select value={width} onChange={event => setWidth(event.target.value)}><option value="1280">桌面 1280px</option><option value="390">手机 390px</option></select></label>
      <label>缩放<select value={zoom} onChange={event => setZoom(event.target.value)}><option value="1">100%</option><option value="2">200%</option></select></label>
    </header>
    <iframe title="实际行动卡界面" style={{ width: Number(width), height: zoom === '2' ? 1600 : 960 }} src={`/action-cards-preview.html?embed=1&scene=${scene}&zoom=${zoom}`} />
  </main>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
