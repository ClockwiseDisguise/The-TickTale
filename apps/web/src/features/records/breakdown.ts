import type { GameRecordListQuery } from '@ticktale/protocol';

export const stageLabels: Record<string, string> = {
  ready: '已发牌未入夜', night: '首夜', first: '第 1 天', deep: '第 2 天及以后', unknown: '阶段未知',
  day: '已到第 1 天或以后', nominated: '有提名', finalThree: '曾剩 3 人', openThree: '剩 3 人未结算',
  settledLong: '已结算且满 30 分钟', withVoice: '使用过语音',
} satisfies Record<NonNullable<GameRecordListQuery['stage']>, string>;

export const spanLabels: Record<string, string> = {
  short: '不足 5 分钟', brief: '5 至不足 15 分钟', medium: '15 至不足 30 分钟',
  long: '30 至不足 60 分钟', extended: '1 至不足 2 小时', marathon: '2 小时及以上', unknown: '时长未知',
} satisfies Record<NonNullable<GameRecordListQuery['span']>, string>;

export const activityLabels: Record<string, string> = {
  none: '无有效操作', once: '仅 1 个时段有操作', multiple: '多个时段有操作', unknown: '操作分布未知',
} satisfies Record<NonNullable<GameRecordListQuery['activity']>, string>;
