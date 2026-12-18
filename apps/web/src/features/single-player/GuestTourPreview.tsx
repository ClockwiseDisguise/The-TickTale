import { ArrowRight, Check, Eye, Hand, LockKeyhole, Sun, Vote } from 'lucide-react';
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
import { RoleName } from '../game/text/GameText';
import { LiveSeatButton } from './live-storytelling/LiveSeatButton';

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
  const index = groups.findIndex(group => group.cards.some(item => item.id === card));
  const current = { groupId: groups[index]!.id, cardId: card };
  const deck = useActionDeck(groups, current);
  const choosing = card === 'poison' || card === 'pick';
  const showing = card === 'show';
  return <div className="game-panel-body game-stack decisions-panel">
    <div className="night-actions__heading">
      <div className="night-actions__title-row"><h2>夜晚行动</h2><span>{dawn ? groups.length : index}/{groups.length}</span></div>
      <div className="live-night-tools">
        <button type="button" className="live-tool"><Eye size={16} />玩家信息</button>
        {dawn && <button className="button button--primary button--small"><Sun size={16} />进入白天</button>}
      </div>
    </div>
    <ActionDeckView label="说书人行动队列" groups={groups} deck={deck} current={current} pagingUnit="card"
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
              options={(card === 'empathy' ? ['0', '1', '2'] : ['有', '无']).map(label => ({
                id: label, label, truthful: label === '1' || label === '有',
              }))} />}
        footer={showing ? <div className="live-show">
          <button type="button" className="live-transfer"><LockKeyhole size={14} />交由玩家查看</button>
          <button type="button" className="live-hold"><Eye size={16} />按住给 2 号看</button>
        </div> : <span className="button button--primary">{choosing ? '记录选择' : '确认信息'}</span>}
      />} />
  </div>;
}

type Scene = 'script' | 'seats' | 'table' | 'deal' | 'identity' | CardId | 'dawn' | 'chat' | 'nominations' | 'vote' | 'execution';

export function previewSnapshot(scene: Scene, { roles, network, times, deliveryDelay, aiSpeech }: RoomSnapshot): StorytellerSnapshot {
  const setup = ['script', 'seats', 'table', 'deal', 'identity'].includes(scene);
  const day = scene === 'chat' || scene === 'nominations' || scene === 'vote' || scene === 'execution';
  const dealt = !setup || scene === 'identity';
  const preset = scene !== 'script' && scene !== 'seats';
  const counts = { townsfolk: 3, outsider: 0, minion: 1, demon: 1 };
  return {
    viewer: 'storyteller', storytellerKind: 'human', phase: setup ? 'setup' : day ? 'day' : 'night',
    lifecycle: setup ? 'ready' : 'running', rolesDealt: dealt, manualProgression: true,
    round: 1, dayStage: day ? scene : 'chat', network, roles, times, deliveryDelay, aiSpeech,
    script: { ...script, roles: [...script.roles] }, scriptId: script.id,
    seats, secretSeats: seats.map(({ roleId, id, number }) => ({
      id, trueFaction: number > 3 ? 'evil' : 'good', drunk: false, poisoned: !setup && scene !== 'poison' && number === 1,
      presetRole: preset ? roleId : undefined, trueRole: dealt ? roleId : undefined,
    })),
    distribution: { target: counts, current: preset ? counts : { townsfolk: 0, outsider: 0, minion: 0, demon: 0 } },
    setupChoices: [], checklist: [{ text: '预设角色', done: preset }], roomMembers: [], personas: [],
    paused: false, startedAt: 0, queue: [], journal: [], voteResults: [], nominated: [], nominators: [],
    candidateId: scene === 'execution' ? '5' : null,
    nomination: scene === 'vote' ? {
      actorId: '2', targetId: '5', order: seats.map(seat => seat.id), cursor: 0, votes: {},
      hands: Object.fromEntries(seats.slice(0, 3).map(seat => [seat.id, { raised: true, useDeadVote: false }])),
    } : undefined,
  };
}

export function GuestTourPanel({ scene, snapshot, room }: { scene: Scene; snapshot: StorytellerSnapshot; room: RoomEntry }) {
  switch (scene) {
    case 'script': case 'seats': case 'table': case 'deal':
      return <SettingsPanel snapshot={snapshot} room={room} now={0} begin={() => {}} send={() => false}
        confirm={() => {}} distribute={() => {}} />;
    case 'identity':
      return <div className="game-panel-body game-stack decisions-panel">
        <button type="button" className="live-tool"><Eye size={16} />给玩家看</button>
        <FirstNightControl snapshot={snapshot} send={() => false} />
      </div>;
    case 'chat': case 'nominations': case 'vote': case 'execution':
      return <div className="game-panel-body voting-panel" data-live="true" data-stage={scene}>
        <header className="voting-heading"><h2>提名投票</h2>
          <span className="voting-stage">{{ chat: '自由讨论', nominations: '开放提名', vote: '计票', execution: '处决' }[scene]}</span>
        </header>
        <section className="voting-session">
          {scene === 'chat' && <>
            <div className="live-voting-start"><Vote size={44} /><strong>第 1 天 · 自由讨论</strong>
              <p>讨论结束后开放提名，依次记录提名人和被提名人。</p>
            </div>
            <div className="voting-action-controls"><button className="button button--primary">开放提名</button></div>
          </>}
          {scene === 'nominations' && <>
            <div className="voting-pair live-nomination">
              <div className="live-nomination__pick" data-selected="true">
                <span>提名人</span><span className="live-seat__number">2</span><strong>玩家2</strong>
              </div>
              <ArrowRight size={18} />
              <div className="live-nomination__pick" data-selected="true">
                <span>被提名人</span><span className="live-seat__number">5</span><strong>玩家5</strong>
              </div>
            </div>
            <button className="button button--primary"><Check size={16} />确认提名</button>
            <div className="voting-action-controls"><button className="button button--ghost">结束提名</button></div>
          </>}
          {scene === 'vote' && <VotePreview />}
          {scene === 'execution' && <>
            <div className="voting-candidate voting-candidate--active"><strong>待处决 · 5 号 玩家5 · 3 票</strong></div>
            <div className="voting-action-controls"><button className="button button--danger">确认处决</button></div>
          </>}
        </section>
      </div>;
    default: return <NightPreview card={scene === 'dawn' ? 'show' : scene} dawn={scene === 'dawn'} />;
  }
}

function VotePreview() {
  return <>
    <div className="voting-round">第 1 次提名</div>
    <div className="voting-pair"><strong>2 号 玩家2</strong><ArrowRight size={18} /><strong>5 号 玩家5</strong></div>
    <div className="live-tally">
      <div><span>暂记票数</span><output>3 票</output></div>
      <div><span>处决门槛</span><strong>3 票</strong></div>
      <div><span>已计座位</span><strong>0 / 5</strong></div>
      <progress value={0} max={5} />
    </div>
    <div className="live-seats live-ballots">
      {seats.map(seat => <div className="live-ballot" key={seat.id}>
        <LiveSeatButton seat={seat} aria-pressed={seat.number <= 3}>
          <small>{seat.number <= 3 ? <><Hand size={13} />1 票</> : '未举手'}</small>
        </LiveSeatButton>
      </div>)}
    </div>
    <div className="voting-action-controls">
      <button className="button button--secondary">计入下一席</button>
      <button className="button button--primary">完成计票</button>
    </div>
  </>;
}
