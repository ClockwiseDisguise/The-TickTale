import { getCopy } from '../../../shared/i18n';
const copy = {
  'player.choose.submit': '确认选择',
  'player.choose.pass': '本次不使用',
  'player.sending': '正在提交…',
  'player.accepted': '已提交',
  'player.content.accepted': '已提交',
  'player.night.complete': '已完成',
  'player.information.delivered': '已收到',
  'player.wait': '等待行动或信息…',
  'player.idle': '当前无需操作',
  'host.wait.player': '等待{actor}选择…',
  'host.wait.submit': '等待玩家提交',
  'host.effect.submit': '确认行动',
  'host.information.submit': '确认发送',
  'host.protection.submit': '确认保护',
  'host.no.effects': '当前行动不受任何特殊效果影响',
  'host.unresolved.effects': '当前行动不受任何特殊效果影响',
  'history.confirmed': '已确认',
  'history.settled': '已结算',
  'history.sent': '已发送',
  'history.effective': '已完成',
  'history.skipped': '已跳过',
  'history.failed': '未完成',
  'history.protected': '已保护',
  'history.noChange': '已结算',
  'host.delivery.pending': '等待送达',
  'navigation.current': '回到当前行动',
  'navigation.current.phase': '回到当前阶段',
} as const;

const liveCopy: Partial<Record<ActionCopyKey, string>> = {
  'player.sending': '正在记录…',
  'player.accepted': '已记录',
  'player.content.accepted': '已记录',
  'player.information.delivered': '已告知',
  'host.wait.player': '待{actor}选择',
  'host.wait.submit': '待记录选择',
  'host.information.submit': '确认信息',
  'history.sent': '已告知',
  'host.delivery.pending': '待告知',
};

export type ActionCopyKey = keyof typeof copy;
/** Variables must already belong to the viewer's authorized projection. */
export function formatActionCopy(key: ActionCopyKey, variables: Record<string, string | number> = {}, live = false): string {
  const template = getCopy().label((live ? liveCopy[key] : undefined) ?? copy[key]);
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(variables[name] ?? ''));
}
