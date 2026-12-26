import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, ArrowUpRight, BookOpen, RotateCcw } from 'lucide-react';
import { simulationResponseSchema, type SimulationOperation } from '@ticktale/protocol';
import { roleById } from '../../src/shared/roles/catalog';
import { http } from '../../src/shared/network';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';
import { scriptsApi } from '../../src/features/scripts/transport';
import { GameRoom } from '../../src/features/game/GameRoom';
import { createRemoteAdapter } from '../../src/features/game/adapter/createRemoteAdapter';
import { SimulationSession } from '../../src/features/single-player/session';
import { LiveProvider } from '../../src/features/single-player/live-storytelling/context';
import { rehearsals, scriptOf, type Rehearsal, type Start } from './scripts';
import '../../src/styles/app.css';
import '../../src/styles/full-fonts.css';
import '../../src/features/single-player/single-player.css';
import './index.css';

const home = '/storyteller-preview.html';
const local = !!document.querySelector('meta[name="local-rehearsal"]');
const jump = (key: Start) => home + '?start=' + key;
const selected = new URLSearchParams(location.search).get('start');
const script = rehearsals.find(row => row.starts.some(([id]) => id === selected));
const start = script?.starts.find(([id]) => id === selected);

function SaveScript({ item }: { item: Rehearsal }) {
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  async function save() {
    setStatus('正在检查剧本库…');
    setError('');
    try {
      const input = scriptOf(item);
      const existing = (await scriptsApi.list()).filter(row => row.name === input.name);
      if (existing.length) {
        if (!existing.some(row => row.minPlayers === input.minPlayers && row.maxPlayers === input.maxPlayers
          && row.roles.length === input.roles.length && input.roles.every(role => row.roles.includes(role)))) {
          throw new Error('已有不同配置的同名剧本，已保留原剧本。');
        }
      } else await scriptsApi.create(input);
      setStatus('已在剧本工坊');
    } catch (e) {
      setStatus('');
      setError(e instanceof Error ? e.message : '请登录后重试');
    }
  }
  return <div><button className="button button--secondary" disabled={!!status} onClick={save}>{status || '保存到我的剧本工坊'}</button>
    {error && <p role="alert">{error}</p>}</div>;
}

function Index() {
  return <main className="rehearsal">
    <header>
      <p><BookOpen size={18} />说书助手　/　五人剧本</p>
      <h1>从哪一步开始？</h1>
      <div>{local ? '点行动直接开练。每次进入或刷新都会重开该片段，与账号对局隔离。'
        : '登录本地账号后可逐套保存。工坊保存角色池，演练座次按下方从左至右排列。'}</div>
    </header>
    {rehearsals.map(item => <section key={item.id}>
      <div className="rehearsal-title">
        <h2>{item.name}</h2><span>{item.modes}</span>
      </div>
      <div className="rehearsal-detail">
        <ol>{item.seats.map((id, i) => {
          const role = roleById(id)!;
          return <li key={id}><img src={role.icon} alt="" /><span>{i+1}</span>{role.name}</li>;
        })}</ol>
        <p>{item.hint}</p>
        {local ? <nav aria-label={item.name}>{item.starts.map(([id, name]) =>
          <a key={id} href={jump(id)}>{name}<ArrowUpRight size={15} /></a>)}
        </nav> : <SaveScript item={item} />}
      </div>
    </section>)}
  </main>;
}

async function execute(id: string, operation: SimulationOperation) {
  return simulationResponseSchema.parse(await http('/rehearsal/' + id, operation));
}

function Room({ session, title, entry }: { session: SimulationSession; title: string; entry: Start }) {
  const { state, error } = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { hostId } = state;
  const adapterFactory = useCallback<typeof createRemoteAdapter>((room, onRemoved) =>
    createRemoteAdapter(room, onRemoved, { connectionFactory: session.connectionFactory(hostId), now: session.now, liveStorytelling: true }),
  [session, hostId]);
  useEffect(() => {
    const timer = setInterval(() => void session.refresh().catch(() => {}), 1500);
    return () => { clearInterval(timer); session.dispose(); };
  }, [session]);
  const leave = () => location.assign(home);
  const profile = { id: hostId, username: 'rehearsal', displayName: '说书人', email: '', createdAt: state.clockNow };
  return <LiveProvider session={session} state={state}>
    <div className="single-player-app">
      <nav className="rehearsal-bar">
        <a href={home}><ArrowLeft size={16} />剧本</a>
        <strong>{title}</strong>
        <a href={jump(entry)}><RotateCcw size={15} />重试</a>
      </nav>
      {error && <p role="alert">{error}</p>}
      <div className="single-player-layout" data-live="true"><div className="single-player-stage"><div className="single-player-identity-panel">
        <GameRoom room={{ id: state.snapshot.room.id, title, profile, viewer: 'storyteller', mode: 'created' }}
          simulation hideHeader roomManagement={false} adapterFactory={adapterFactory} now={session.now}
          onLeave={leave} onProfile={leave} onRestart={() => location.reload()}
          focusPanel={{ key: -1, tab: entry === 'vote' || entry === 'visit' ? 'vote' : 'decisions' }} />
      </div></div></div>
    </div>
  </LiveProvider>;
}

const root = createRoot(document.getElementById('root')!);
if (local && start && script) {
  const [key, label] = start;
  root.render(<p className="rehearsal">正在准备{label}…</p>);
  http('/rehearsal/start', { start: key }).then(result => {
    const { state } = simulationResponseSchema.parse(result);
    if (!state) throw new Error('未创建演练');
    root.render(<><Room session={new SimulationSession(state, execute)} entry={key} title={script.name + ' · ' + label} /><ToastViewport /></>);
  }).catch(error => root.render(<main className="rehearsal"><p role="alert">{error.message}</p><a href={home}>返回剧本</a></main>));
} else root.render(<Index />);
