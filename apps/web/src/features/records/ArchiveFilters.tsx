import { isRoomCode, ROOM_CODE_LENGTH } from '@ticktale/core';
import { gameRecordListQuerySchema } from '@ticktale/protocol';
import { stringFields } from '../../shared/pageState';
import { periods } from '../admin/activity';
import { activityLabels, spanLabels, stageLabels } from './breakdown';
import { SelectFilter, roomReuseNote } from './controls';

export const emptyCriteria = {
  period: '', fromDate: '', toDate: '', roomId: '', stage: '', minDay: '', alive: '', span: '', activity: '',
};
export type Criteria = typeof emptyCriteria;
const hasFields = stringFields(emptyCriteria);

export function criteriaError({ period, fromDate, toDate, roomId, minDay, alive }: Criteria) {
  if (fromDate || toDate) {
    if (!fromDate || !toDate) return '请同时选择起始日期和结束日期。';
    if (period) return '请只选择一个日期范围。';
    if (!gameRecordListQuerySchema.safeParse({ fromDate, toDate }).success) return '请填写有效的日期。';
    const span = Date.parse(toDate) - Date.parse(fromDate);
    if (span < 0) return '结束日期不能早于起始日期。';
    if (span >= 90 * 86_400_000) return '日期范围最多为 90 天（含首尾两天）。';
  }
  if (roomId && !isRoomCode(roomId)) return '请输入 ' + ROOM_CODE_LENGTH + ' 位数字房号。';
  if (minDay && !/^\d{1,4}$/.test(minDay)) return '最少天数应为 0 到 9999 的整数。';
  if (alive && (!/^\d+$/.test(alive) || Number(alive) > 20)) return '剩余人数应为 0 到 20 的整数。';
}

export function validCriteria(value: unknown): value is Criteria {
  return hasFields(value) && !criteriaError(value)
    && gameRecordListQuerySchema.safeParse(Object.fromEntries(Object.entries(value).filter(([, v]) => v))).success;
}

export function activeCriteria(c: Criteria) {
  return [c.period && periods[c.period as keyof typeof periods], c.fromDate && c.fromDate + ' 至 ' + c.toDate,
    c.roomId && '#' + c.roomId, stageLabels[c.stage], c.minDay && '至少 ' + c.minDay + ' 天',
    c.alive && '剩余 ' + c.alive + ' 人', spanLabels[c.span], activityLabels[c.activity]].filter(Boolean);
}

export function ArchiveFilters({ value, change }: { value: Criteria; change(next: Criteria): void }) {
  const error = criteriaError(value);
  const select = (label: string, field: keyof Criteria, options: Record<string, string>) =>
    <SelectFilter label={label} value={value[field]} options={options} change={next => change({ ...value, [field]: next })} />;
  return <div className="archive-extra">
    <div className="archive-dates">
      <SelectFilter label="快捷日期" value={value.period} options={periods}
        change={period => change({ ...value, period, fromDate: '', toDate: '' })} />
      <label className="field"><span className="field__label">起始日期</span>
        <input type="date" max="9999-12-31" value={value.fromDate}
          onChange={event => change({ ...value, period: '', fromDate: event.target.value })} /></label>
      <label className="field"><span className="field__label">结束日期</span>
        <input type="date" max="9999-12-31" value={value.toDate}
          onChange={event => change({ ...value, period: '', toDate: event.target.value })} /></label>
      <label className="field"><span className="field__label">房号</span>
        <input type="text" inputMode="numeric" placeholder="精确匹配" maxLength={ROOM_CODE_LENGTH + 1} value={value.roomId}
          onChange={event => change({ ...value, roomId: event.target.value.trim().replace(/^#/, '') })} /></label>
    </div>
    <div className="archive-progress-filters">
      {select('阶段', 'stage', stageLabels)}
      <label className="field"><span className="field__label">最少天数</span>
        <input type="number" inputMode="numeric" min={0} max={9999} value={value.minDay} placeholder="不限"
          onChange={event => change({ ...value, minDay: event.target.value })} /></label>
      <label className="field"><span className="field__label">剩余人数</span>
        <input type="number" inputMode="numeric" min={0} max={20} value={value.alive} placeholder="不限"
          onChange={event => change({ ...value, alive: event.target.value })} /></label>
      {select('时长', 'span', spanLabels)}
      {select('操作分布', 'activity', activityLabels)}
    </div>
    {error && <p role="alert">{error}筛选尚未生效。</p>}
    <p>日期按北京时间计算，最多 90 天。每 5 分钟为一个时段。未结算对局的时长只计至最后一次有效操作。{value.roomId && roomReuseNote}</p>
  </div>;
}
