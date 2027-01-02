import { useCopy, getCopy } from '../../shared/i18n';
import { ArrowRight, BookOpen, Check, ChevronRight, Circle, Eye, ListTodo, Sun, Undo2, Users, Vote } from 'lucide-react';
import { LivePair } from '../game/day/LiveVoting';
import { BASE_SCRIPTS, roleById } from '../../shared/roles/catalog';
import type { RoomEntry } from '../../shared/types';
import { ActionCardShell } from '../game/actions/ActionCardShell';
import { ActionDeckView } from '../game/actions/ActionDeck';
import { useActionDeck } from '../game/actions/useActionDeck';
import type { RoomSnapshot, StorytellerSnapshot } from '../game/model';
import { ActionIcon } from '../game/night/ActionIcon';
import { ChoiceResultCard } from '../game/night/NightInformation';
import { RoundOptions } from '../game/night/RoundOptions';
import { FirstNightControl } from '../game/preparation/FirstNightControl';
import { SettingsPanel } from '../game/preparation/SettingsPanel';
import { AllocationCounts } from '../game/preparation/SetupFeedback';
import { RoleName } from '../game/text/GameText';
import { LiveSeatButton } from './live-storytelling/LiveSeatButton';
import { SeatTimeline } from './live-storytelling/SeatHistory';
import { useLive } from './live-storytelling/context';
import { useGuestExit } from './guest';

// 从同一桌示例身份生成圆桌、行动队列和投票座位，实局的玩家和进度不参与演示。
const seats = ['Soldier', 'Fortuneteller', 'Empath', 'Imp', 'Poisoner'].map((roleId, i) => ({
  id: String(i + 1), number: i + 1, name: `玩家${i + 1}`, playerId: String(i + 1), roleId,
  online: true, alive: true, deadVoteUsed: false,
}));
const script = BASE_SCRIPTS.find(item => item.id === 'tb')!;

const queue = [
  { seat: 5, cards: [{ id: 'poison', prompt: '请让玩家指认一名今晚下毒的玩家。' }] },
  { seat: 3, cards: [{ id: 'empathy', prompt: '两名存活邻座中有几名邪恶玩家？' }] },
  { seat: 2, cards: [
    { id: 'pick', prompt: '请让玩家指认两名要占卜的玩家。' },
    { id: 'confirm', prompt: '1 号和 4 号中有恶魔吗？' },
    { id: 'show', prompt: '请告知 2 号 玩家2：1 号和 4 号中有恶魔。' },
  ] },
] as const;

type CardId = typeof queue[number]['cards'][number]['id'];
const groups = queue.map(({ seat, cards }) => {
  const { roleId } = seats[seat - 1]!;
  return { id: roleId, roleId, label: roleById(roleId)!.name, cards: cards.map(card => ({ ...card, seat, roleId })) };
});

function NightPreview({ card, dawn }: { card: CardId; dawn: boolean }) {
  const { t } = useCopy();
  const live = useLive();
  const index = groups.findIndex(group => group.cards.some(item => item.id === card));
  const current = { groupId: groups[index]!.id, cardId: card };
  const deck = useActionDeck(groups, current);
  const choosing = card === 'poison' || card === 'pick';
  const showing = card === 'show';
  return <div className="game-panel-body game-stack decisions-panel">
    <div className="night-actions__heading">
      <div className="night-actions__title-row"><h2>{t('夜晚行动')}</h2><span>{dawn ? groups.length : index}/{groups.length}</span></div>
      {live && dawn && <button className="button button--primary button--small"><Sun size={16} />{t('进入白天')}</button>}
    </div>
    <ActionDeckView label={t('说书人行动队列')} groups={groups} deck={deck} current={current} pagingUnit="card"
      render={({ id, roleId, seat, prompt }) => id === card && <ActionCardShell viewer="storyteller" effects={null}
        header={<div className="action-shell__role">
          <ActionIcon roleId={roleId} size={40} />
          <div className="action-shell__identity"><h3><RoleName id={roleId} /></h3>
            <span className="action-shell__source">{choosing && '唤醒'}{seat} 号 玩家{seat}</span>
          </div>
        </div>}
        abilityRoleId={roleId} prompt={prompt}
        choice={choosing || showing
          ? <ChoiceResultCard seats={seats} playerIds={card === 'poison' ? ['1'] : ['1', '4']} roleIds={[]}
              messageType="demonAmongTwo" value={showing ? true : undefined} />
          : <RoundOptions label="待告知的信息" disabled compact onChange={() => {}} selected={card === 'empathy' ? '1' : '有'}
              options={(card === 'empathy' ? ['0', '1', '2'] : ['有', t('无')]).map(label => ({
                id: label, label, truthful: label === '1' || label === '有',
              }))} />}
        footer={showing ? <div className="live-show">
          <button type="button" className="live-hold"><Eye size={16} />点击给 2 号看</button>
        </div> : <span className="button button--primary">{choosing ? '记录选择' : t('确认信息')}</span>}
      />} />
  </div>;
}

type Scene = 'script' | 'seats' | 'table' | 'deal' | 'identity' | CardId | 'dawn' | 'chat' | 'nominations' | 'vote' | 'execution'
  | 'actors' | 'tasks' | 'dayTasks' | 'history';

export function previewSnapshot(scene: Scene, { roles, network, times, deliveryDelay, aiSpeech }: RoomSnapshot): StorytellerSnapshot {
  const setup = ['script', 'seats', 'table', 'deal', 'identity', 'actors'].includes(scene);
  const dayStage = scene === 'dayTasks' ? 'vote' : scene === 'history' ? 'chat' : scene;
  const day = dayStage === 'chat' || dayStage === 'nominations' || dayStage === 'vote' || dayStage === 'execution';
  const dealt = !setup || scene === 'identity' || scene === 'actors';
  const preset = scene !== 'script' && scene !== 'seats';
  const counts = { townsfolk: 3, outsider: 0, minion: 1, demon: 1 };
  return {
    viewer: 'storyteller', storytellerKind: 'human', phase: setup ? 'setup' : day ? 'day' : 'night',
    lifecycle: setup ? 'ready' : 'running', rolesDealt: dealt, manualProgression: true,
    round: 1, dayStage: day ? dayStage : 'chat', network, roles, times, deliveryDelay, aiSpeech,
    script: scene === 'script' ? null : { ...script, roles: [...script.roles] },
    scriptId: scene === 'script' ? '' : script.id,
    seats, secretSeats: seats.map(({ roleId, id, number }) => ({
      id, trueFaction: number > 3 ? 'evil' : 'good', drunk: false, poisoned: !setup && scene !== 'poison' && number === 1,
      presetRole: preset ? roleId : undefined, trueRole: dealt ? roleId : undefined,
    })),
    distribution: { target: counts, current: preset ? counts : { townsfolk: 0, outsider: 0, minion: 0, demon: 0 } },
    setupChoices: [], checklist: [{ text: getCopy().t('预设角色'), done: preset }], roomMembers: [], personas: [],
    paused: false, startedAt: 0, queue: [], journal: [], voteResults: [], nominated: [], nominators: [],
    candidateId: scene === 'execution' ? '5' : null,
    nomination: dayStage === 'vote' ? {
      actorId: '2', targetId: '5', order: seats.map(seat => seat.id), cursor: 0, votes: {},
      hands: Object.fromEntries(seats.slice(0, 3).map(seat => [seat.id, { raised: true, useDeadVote: false }])),
    } : undefined,
  };
}

export function GuestTourPanel({ scene, snapshot, room }: { scene: Scene; snapshot: StorytellerSnapshot; room: RoomEntry }) {
  const { t } = useCopy();
  const guest = useGuestExit();
  const live = useLive();
  switch (scene) {
    case 'script': case 'seats': case 'table': case 'deal':
      // 账号演示不挂载真实剧本库和常用剧本请求。
      if (!guest && scene === 'script') return <div className="game-panel-body game-stack settings-panel">
        <section className="game-section pick-quick">
          <button type="button" className="pick-current pick-current--empty">
            <BookOpen size={20} /><span>{t('选择剧本')}</span><ChevronRight size={17} />
          </button>
        </section>
      </div>;
      if (!guest) return <div className="game-panel-body game-stack settings-panel">
        <section className="game-section"><h3>{t('选择剧本')}</h3><strong>{script.name}</strong></section>
        <section className="game-section setup-seats">
          <h3>座位与角色</h3><AllocationCounts snapshot={snapshot} />
        </section>
        <section className="setup-readiness"><button className="button button--primary button--wide">{live ? t('核对与分发') : t('核对并分发角色')}<ChevronRight size={17} /></button></section>
      </div>;
      return <SettingsPanel snapshot={snapshot} room={room} now={0} begin={() => {}} send={() => false}
        confirm={() => {}} distribute={() => {}} />;
    case 'actors': case 'tasks': case 'dayTasks':
      return <div className="game-panel-body game-stack">
        <section>
          <h3><Users size={16} /> {t('切换身份')}</h3>
          <div className="single-player-actor-list">
            <button className="single-player-actor is-selected"><span className="single-player-seat is-storyteller"><BookOpen size={16} /></span>说书人视角</button>
            {seats.slice(0, 3).map(seat => <button key={seat.id} className="single-player-actor">
              <span className="single-player-seat">{seat.number}</span>{seat.name}{t('视角')}
            </button>)}
          </div>
        </section>
        <section className="single-player-tasks">
          <h3><ListTodo size={16} /> {t('待办')}</h3>
          <ul>{(scene === 'actors' ? ['进入首夜'] : scene === 'tasks' ? ['玩家2 · 请选择两名玩家']
            : ['玩家1 · 确认本次投票选择', '确认 1 号投票并推进']).map(label =>
            <li key={label}><button>{label}<ArrowRight size={14} /></button></li>)}</ul>
        </section>
      </div>;
    case 'identity':
      return <div className="game-panel-body game-stack decisions-panel">
        <FirstNightControl snapshot={snapshot} send={() => false} />
      </div>;
    case 'history':
      return <div className="game-panel-body seat-history">
        <h2>2号 玩家2 · 信息回看</h2>
        <div className="seat-history__role"><ActionIcon roleId="Fortuneteller" size={44} />
          <div><h3>占卜师</h3><span>{t('善良阵营')}</span></div>
          <div className="live-show"><button type="button" className="live-hold" disabled>
            <Eye size={18} aria-hidden="true" />点击展示身份
          </button></div>
        </div>
        <SeatTimeline demo phase="N1" entries={[{ sessionId: 'demo', seats, seat: 2, info: {
          id: 'example', phaseKey: 'N1', round: 1, channel: 'ability', messageType: 'demonAmongTwo',
          playerIds: ['1', '4'], value: true, text: t('是'), sourceRoleId: 'Fortuneteller', sourceLabel: '收到的信息',
        } }]} />
      </div>;
    case 'chat': case 'nominations': case 'vote': case 'execution':
      return <div className="game-panel-body voting-panel" data-live="true" data-stage={scene}>
        <header className="voting-heading"><h2>{t('提名投票')}</h2>
          <span className="voting-stage">{{ chat: '自由讨论', nominations: '开放提名', vote: '计票', execution: '处决' }[scene]}</span>
        </header>
        <section className="voting-session">
          {scene === 'chat' && <>
            <div className="live-voting-start"><Vote size={44} /><strong>第 1 天 · 自由讨论</strong>
              <p>讨论结束后开放提名，依次记录提名人和被提名人。</p>
            </div>
            <div className="voting-action-controls"><button className="button button--primary">{t('开放提名')}</button></div>
          </>}
          {(scene === 'nominations' || scene === 'vote') && <VotePreview voting={scene === 'vote'} />}
          {scene === 'execution' && <>
            <div className="voting-candidate voting-candidate--active"><strong>待处决 · 5 号 玩家5 · 3 票</strong></div>
            <div className="voting-action-controls"><button className="button button--danger">确认处决</button></div>
          </>}
        </section>
      </div>;
    default: return <NightPreview card={scene === 'dawn' ? 'show' : scene} dawn={scene === 'dawn'} />;
  }
}

function VotePreview({ voting }: { voting: boolean }) {
  const { t } = useCopy();
  return <>
    <LivePair actor={seats[1]} target={seats[4]} />
    <div className="live-ballot-tools">
      {voting ? <><span>{t('当前')} <output>3 票</output></span><span>门槛 3 票</span>
        <button className="text-button"><Undo2 size={15} />撤销</button></> : '请核对提名双方'}
    </div>
    <div className="live-vote-list">
      {seats.map(seat => <LiveSeatButton key={seat.id} seat={seat} aria-pressed={voting && seat.number <= 3}>
        <small>{voting ? seat.number <= 3 ? <Check size={18} /> : <Circle size={15} />
          : seat.number === 2 ? t('提名人') : seat.number === 5 ? t('被提名人') : ''}</small>
      </LiveSeatButton>)}
    </div>
    {voting ? <button className="button button--primary">完成计票 · 3 票</button>
      : <div className="voting-action-controls">
        <button className="button button--ghost">{t('结束提名')}</button>
        <button className="button button--primary"><Check size={16} />{t('确认提名')}</button>
      </div>}
  </>;
}
