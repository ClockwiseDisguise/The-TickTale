import { useState } from 'react';
import type { LiveDecisionDto, LiveSnapshotDto } from '@ticktale/protocol';
import type { Selection } from '../game/StaticPanels';
import { CharacterToken, PlayerToken } from '../game/night/InformationTokens';
import { projectedSeats, roleAsset, roleName } from './liveView';

export type BeginLiveSelection = (selection: Selection) => void;
export function LiveDecisionCard({ decision, snapshot, disabled, begin, answer }: {
  decision: LiveDecisionDto; snapshot: LiveSnapshotDto; disabled: boolean;
  begin: BeginLiveSelection; answer(value: unknown): Promise<void>;
}) {
  const [players, setPlayers] = useState<number[]>([]);
  const [roles, setRoles] = useState<string[]>([]);
  const [none, setNone] = useState(false);
  const [raw, setRaw] = useState('');
  const [error, setError] = useState('');
  const seats = projectedSeats(snapshot);
  const blocked = disabled || !decision.canAnswer;
  const paired = decision.type === 'pairInformation' || decision.pairs.length > 0;
  const reference = decision.reference && typeof decision.reference === 'object' && !Array.isArray(decision.reference) ? decision.reference as Record<string, unknown> : null;
  function choosePlayer(index: number) {
    const other = players[index === 0 ? 1 : 0];
    const eligible = decision.candidates.filter(seat => seat !== other && (!paired || decision.pairs.some(pair =>
      (pair.first === seat || pair.second === seat) && (other === undefined || pair.first === other || pair.second === other)
      && (!roles[0] || pair.roles.includes(roles[0])))));
    begin({ kind: 'players', eligible: eligible.map(String), count: 1, selected: [], title: `选择第${index + 1}名玩家`, complete(ids) {
      setNone(false); setPlayers(current => { const next = [...current]; next[index] = Number(ids[0]); return next; });
    } });
  }
  function chooseRole() {
    const eligible = decision.roles.filter(role => !paired || decision.pairs.some(pair => pair.roles.includes(role)
      && players.every(seat => pair.first === seat || pair.second === seat)));
    begin({ kind: 'roles', eligible: eligible.map(role => roleAsset(snapshot.roles, role) ?? role), count: 1, selected: [], title: '选择告知的角色', complete(ids) {
      const role = snapshot.roles.find(role => role.icon === ids[0] || role.id === ids[0]);
      if (role) { setNone(false); setRoles([role.id]); }
    } });
  }
  const readyPair = players.length === 2 && players.every(Number.isInteger) && !!roles[0] && decision.pairs.some(pair =>
    pair.roles.includes(roles[0]!) && players.includes(pair.first) && players.includes(pair.second));
  async function send(value: unknown) { setError(''); try { await answer(value); } catch (error) { setError(error instanceof Error ? error.message : '提交失败，请重试。'); } }
  function submitPair() {
    const value = none ? { type: decision.noneType } : { type: 'twoPlayersOneRole', players: players.map(seat => ({ seat, alive: snapshot.game?.players.find(player => player.seat === seat)?.alive ?? true })), role: roles[0] };
    void send(value);
  }
  return <section className="action-card live-decision" aria-label="待处理决策">
    <h3>{decision.ownerSeat ? `${decision.ownerSeat}号 · ` : ''}{decision.type === 'bluffs' ? '选择三个恶魔伪装' : paired ? '组合两名玩家与角色' : decision.type === 'choosePlayer' ? '选择行动目标' : '能力决策'}</h3>
    <p className="ability-description">{decision.prompt}</p>
    {paired ? <>
      <div className="information-tokens" aria-label="两名玩家和一个角色">
        {[0, 1].map(index => <div className="information-slot" key={index}>
          <button type="button" className="information-choice" disabled={blocked || none} onClick={() => choosePlayer(index)} aria-label={`选择第${index + 1}名玩家`}>
            <PlayerToken seat={seats.find(seat => seat.number === players[index])} /><span>{players[index] ? `${players[index]}号 · ${seats.find(seat => seat.number === players[index])?.name}` : `第${index + 1}名玩家`}</span>
          </button>
          {players[index] && <button type="button" className="information-clear" disabled={blocked} onClick={() => setPlayers(current => { const next = [...current]; next.splice(index, 1); return next; })}>清除</button>}
        </div>)}
        <div className="information-slot"><button type="button" className="information-choice" disabled={blocked || none} onClick={chooseRole} aria-label="选择角色">
          <CharacterToken roleId={roleAsset(snapshot.roles, roles[0])} /><span>{roles[0] ? roleName(snapshot.roles, roles[0]) : '选择角色'}</span>
        </button>{roles[0] && <button type="button" className="information-clear" disabled={blocked} onClick={() => setRoles([])}>清除</button>}</div>
      </div>
      {decision.allowNone && decision.noneType && <label className="live-check"><input type="checkbox" checked={none} disabled={blocked} onChange={event => setNone(event.target.checked)} />{['noOutsiders', 'noOutsider'].includes(decision.noneType) ? '没有外来者在场' : '发送无人符合的信息'}</label>}
      <button className="button button--primary button--wide" disabled={blocked || (!none && !readyPair)} onClick={submitPair}>发送信息</button>
    </> : decision.type === 'choosePlayer' ? <>
      <p className="muted">选择 {decision.min === decision.max ? decision.min : `${decision.min}–${decision.max}`} 名玩家</p>
      <div className="live-targets">{decision.candidates.map(seat => <button type="button" key={seat} className={`button ${players.includes(seat) ? 'button--primary' : 'button--secondary'}`} disabled={blocked || (!players.includes(seat) && players.length >= decision.max)} aria-pressed={players.includes(seat)} onClick={() => setPlayers(current => current.includes(seat) ? current.filter(item => item !== seat) : [...current, seat])}>{seat}号 · {seats.find(player => player.number === seat)?.name}</button>)}</div>
      <button className="button button--secondary" disabled={blocked} onClick={() => begin({ kind: 'players', eligible: decision.candidates.map(String), count: decision.max, selected: players.map(String), title: '选择行动目标', complete: ids => setPlayers(ids.map(Number)) })}>从圆桌选择</button>
      <button className="button button--primary" disabled={blocked || players.length < decision.min || players.length > decision.max} onClick={() => void send(players)}>确认目标</button>
    </> : decision.type === 'chooseRole' || decision.type === 'bluffs' ? <>
      <p className="muted">选择 {decision.min === decision.max ? decision.min : `${decision.min}–${decision.max}`} 个角色</p>
      <div className="live-targets">{decision.roles.map(role => <button type="button" key={role} className={`button ${roles.includes(role) ? 'button--primary' : 'button--secondary'}`} disabled={blocked || (!roles.includes(role) && roles.length >= decision.max)} aria-pressed={roles.includes(role)} onClick={() => setRoles(current => current.includes(role) ? current.filter(item => item !== role) : [...current, role])}>{roleName(snapshot.roles, role)}</button>)}</div>
      <button className="button button--primary" disabled={blocked || roles.length < decision.min || roles.length > decision.max} onClick={() => void send(decision.type === 'bluffs' || decision.max > 1 ? roles : roles[0])}>{decision.type === 'bluffs' ? '发送三个伪装角色' : '确认角色'}</button>
    </> : decision.type === 'chooseAlignment' ? <div className="button-row"><button className="button button--secondary" disabled={blocked} onClick={() => void send('good')}>善良</button><button className="button button--danger" disabled={blocked} onClick={() => void send('evil')}>邪恶</button></div> : <>
      {reference && <pre className="live-reference">{JSON.stringify(reference, null, 2)}</pre>}
      <label className="field"><span className="field__label">结构化答复（JSON）</span><textarea rows={4} value={raw} disabled={blocked} onChange={event => setRaw(event.target.value)} placeholder="按问题要求填写 JSON 答复" /></label>
      <button className="button button--primary" disabled={blocked || !raw.trim()} onClick={() => { try { void send(JSON.parse(raw)); } catch { setError('请输入有效的 JSON 答复。'); } }}>提交答复</button>
    </>}
    {!decision.canAnswer && <p className="muted">等待获授权的玩家或说书人处理</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </section>;
}
