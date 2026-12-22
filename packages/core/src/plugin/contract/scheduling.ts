import { add, isRecord, type CharacterContractIssue } from './shared.js';

const NIGHT_HOOK_ORDERS: readonly (readonly [string, string])[] = [
  ['onFirstNight', 'firstNightOrder'],
  ['onNight', 'order'],
];

export function validateOrderField(
  plugin: Record<string, unknown>,
  field: 'order' | 'firstNightOrder',
  path: string,
  issues: CharacterContractIssue[],
): void {
  const order = plugin[field];
  if (order === undefined) {
    return;
  }
  if (!isActionOrder(order)) {
    add(
      issues,
      `${path}.${field}`,
      'invalid-order',
      `${field} must be a non-negative safe integer`,
    );
  }
}

export function validateScheduling(
  plugin: Record<string, unknown>,
  path: string,
  issues: CharacterContractIssue[],
): void {
  if (!isRecord(plugin.hooks)) {
    return;
  }
  if (isRecord(plugin.setup) && plugin.setup.initialization === 'firstNight' && typeof plugin.hooks.onFirstNight !== 'function') {
    add(issues, `${path}.hooks.onFirstNight`, 'unscheduled-hook', 'firstNight initialization requires onFirstNight');
  }

  for (const [hook, orderField] of NIGHT_HOOK_ORDERS) {
    if (typeof plugin.hooks[hook] !== 'function') {
      continue;
    }
    if (plugin[orderField] === undefined) {
      add(
        issues,
        `${path}.hooks.${hook}`,
        'unscheduled-hook',
        `${hook} requires ${orderField}; otherwise this character never runs on that night`,
      );
    }
  }

  if (typeof plugin.hooks.onNightResolve === 'function' && plugin.order === undefined && plugin.firstNightOrder === undefined) {
    add(issues, `${path}.hooks.onNightResolve`, 'unscheduled-hook',
      'onNightResolve requires order or firstNightOrder; otherwise this character never resolves');
  }

  // 反过来是允许的：只有时段、没有钩子的角色是存在的。酒鬼的首夜时段只是
  // 施加醉酒层的占位符，伪装角色的行动由 `onNightSchedule` 每夜补插；陌客
  // 则是查询时走感知层完成登记，自己并不占时段。
}

export function registerNightSlot(
  plugin: Record<string, unknown>,
  index: number,
  field: 'order' | 'firstNightOrder',
  owners: Map<number, number>,
  plugins: readonly unknown[],
  issues: CharacterContractIssue[],
): void {
  const order = plugin[field];
  if (!isActionOrder(order)) {
    return;
  }

  const owner = owners.get(order);
  if (owner === undefined) {
    owners.set(order, index);
    return;
  }

  const ownerPlugin = plugins[owner];
  const ownerLabel =
    isRecord(ownerPlugin) && typeof ownerPlugin.id === 'string'
      ? JSON.stringify(ownerPlugin.id)
      : `at index ${owner}`;

  add(
    issues,
    `characters[${index}].${field}`,
    'order-conflict',
    `${field} ${order} is already used by character ${ownerLabel}; night slots must be unique`,
  );
}

function isActionOrder(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}
