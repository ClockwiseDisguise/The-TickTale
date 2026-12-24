import { Pager } from '../records/controls';
import { historyPageSize, type Activity, type Explore } from './activity';
import './activity.css';

export function Actor({ item, explore }: { item: Activity; explore: Explore }) {
  const { actor, codes } = item;
  return actor && codes.includes(actor)
    ? <button className="text-button" type="button" onClick={() => explore({ view: 'games', code: actor })}>游客 #{actor}</button>
    : <span>{actor}</span>;
}

export function GuestLinks({ codes, explore }: { codes: string[]; explore: Explore }) {
  return <span className="activity-guests">{codes.map(code => <button type="button" key={code} className="text-button"
    aria-label={'查看游客 #' + code + ' 的关联对局'} onClick={() => explore({ view: 'games', code })}>#{code}</button>)}</span>;
}

export function RoomLink({ roomId, explore }: { roomId: string; explore: Explore }) {
  return <button type="button" className="text-button" onClick={() => explore({ view: 'spaces', roomId })}>房号 #{roomId}</button>;
}

export function ActivityPager({ offset, more, loading, change }: {
  offset: number; more: boolean; loading: boolean; change(offset: number): void;
}) {
  return <Pager index={offset / historyPageSize} more={more} busy={loading}
    previous={() => change(offset - historyPageSize)} next={() => change(offset + historyPageSize)} />;
}
