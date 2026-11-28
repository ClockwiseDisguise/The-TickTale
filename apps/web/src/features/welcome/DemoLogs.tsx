const GROUPS = [
  {
    title: '第一夜 · 夜晚',
    rows: [
      '占卜师选择查看 3 号与 4 号。',
      '4 号被恶魔杀害，天亮后公布。',
    ],
  },
  {
    title: '第 1 天 · 白天',
    rows: [
      '2 号提名 7 号，逐座投票开始。',
      '1 号举手，2 号举手，3 号举手。',
      '本轮票数为 3 票，未达到处决线。',
    ],
  },
] as const;

const FILTERS = ['全部', '公开', '私密', '说书人'] as const;

/** 欢迎页演示日志：静态条目，复用真实日志时间线外观。 */
export function DemoLogs() {
  return <div className="game-panel-body welcome-demo-logs">
    <div className="log-filters" aria-label="日志分类">
      {FILTERS.map((filter, index) => <button key={filter} type="button" aria-pressed={index === 0} className={index === 0 ? 'is-active' : ''} tabIndex={-1}>{filter}</button>)}
    </div>
    <div className="journal-view">
      {GROUPS.map(group => <div key={group.title} className="journal-phase-group">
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