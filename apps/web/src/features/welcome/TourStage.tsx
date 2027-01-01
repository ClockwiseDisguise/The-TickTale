import { useCopy } from '../../shared/i18n';
import { useMemo } from 'react';
import type { AvatarFrameDto, BubbleThemeDto } from '@ticktale/protocol';
import type { UserProfile } from '../../shared/types';
import { SeatRing } from '../game/seats/SeatRing';
import { MyRolePanel } from '../game/panels/MyRolePanel';
import { VotingPanel } from '../game/day/VotingPanel';
import { DemoChat } from './DemoChat';
import { DemoLogs } from './DemoLogs';
import { welcomeRoom, welcomeSnapshot } from './welcomeSnapshot';

export type TourPanel = 'role' | 'vote' | 'chat' | 'logs';

/** 与真实房间的玩家页签同名同序；公开声明在向导里只列名，不做演示面板。 */
const PANELS = ['role', 'vote', 'chat', 'logs', 'declaration'] as const;

/**
 * 欢迎页的对局舞台：注入静态快照复用真实面板，只读展示。
 * 不使用 `.game-app`，避免全局滚动锁与房间外壳副作用。
 */
export function TourStage({ profile, panel, theme, frame, compact, ownChatFirst }: {
  profile: UserProfile; panel: TourPanel; theme?: BubbleThemeDto; frame?: AvatarFrameDto; compact?: boolean; ownChatFirst?: boolean;
}) {
  const { tour } = useCopy();
  const snapshot = useMemo(() => welcomeSnapshot(profile), [profile]);
  const room = useMemo(() => welcomeRoom(profile), [profile]);
  const send = () => false;
  const begin = () => {};
  const noop = () => {};

  return <div className={`welcome-stage${compact ? ' welcome-stage--compact' : ''}`} inert>
    <div className="welcome-stage__grid">
      <section className="game-box welcome-stage__table" data-tour="seats" aria-label={tour.demoTable}>
        <div className="game-box__heading">
          <div className="game-tabs game-tabs--table" role="tablist" aria-label={tour.demoView}>
            <button type="button" role="tab" aria-selected className="is-active">{tour.statusTab}</button>
            <button type="button" role="tab" aria-selected={false}>{tour.manageTab}</button>
            <button type="button" role="tab" aria-selected={false}>{tour.scriptTab}</button>
          </div>
        </div>
        <div className="game-box__content welcome-stage__ring">
          <SeatRing snapshot={snapshot} selection={null} onChoose={noop} onSeat={noop} onManage={noop} now={0} />
        </div>
      </section>
      <section className="game-box welcome-stage__panel" data-tour={panel} aria-label={tour.demoActions}>
        <div className="game-tabs game-tabs--dynamic" role="tablist" aria-label={tour.actions} data-tour="tabs">
          {PANELS.map(tab => <button key={tab} type="button" role="tab" aria-selected={tab === panel}
            className={tab === panel ? 'is-active' : ''}>{tour[tab]}</button>)}
        </div>
        <div className={`game-box__content welcome-stage__panel-body${panel === 'chat' ? ' welcome-stage__panel-body--chat' : ''}`}>
          {panel === 'role' && <MyRolePanel room={room} snapshot={snapshot} send={send} begin={begin} now={0} />}
          {panel === 'vote' && <VotingPanel room={room} snapshot={snapshot} send={send} begin={begin} now={0} />}
          {panel === 'chat' && <DemoChat profile={profile} theme={theme} frame={frame} ownFirst={ownChatFirst} />}
          {panel === 'logs' && <DemoLogs />}
        </div>
      </section>
    </div>
  </div>;
}
