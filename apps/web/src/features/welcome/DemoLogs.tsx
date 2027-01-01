import { useCopy } from '../../shared/i18n';
/** 欢迎页演示日志：静态条目，复用真实日志时间线外观。 */
export function DemoLogs() {
  const { tour } = useCopy();
  const groups = [
    { title: tour.firstNight, rows: [tour.nightLog] },
    { title: tour.firstDay, rows: [tour.deathLog, tour.voteLog] },
  ];
  return <div className="game-panel-body welcome-demo-logs">
    <div className="journal-view">
      {groups.map(group => <div key={group.title} className="journal-phase-group">
        <h4 className="journal-phase">{group.title}</h4>
        <div className="game-timeline">
          {group.rows.map(row => <div key={row} className="journal-row">
            <span className="timeline-dot" aria-hidden="true" />
            <div className="journal-row-content"><p className="journal-summary">{row}</p></div>
          </div>)}
        </div>
      </div>)}
    </div>
  </div>;
}
