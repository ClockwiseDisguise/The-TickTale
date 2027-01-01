const GROUPS = [
  {
    title: '第 1 夜',
    rows: ['你查验了3号 小夏和4号 老周，得知其中没有恶魔。'],
  },
  {
    title: '第 1 天',
    rows: [
      '天亮了，昨夜4号 老周死亡。',
      '2号 阿哲提名7号 小雨点。你、2号 阿哲和3号 小夏举手赞成，共3票，达到3票门槛。',
    ],
  },
] as const;

/** 欢迎页演示日志：静态条目，复用真实日志时间线外观。 */
export function DemoLogs() {
  return <div className="game-panel-body welcome-demo-logs">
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
