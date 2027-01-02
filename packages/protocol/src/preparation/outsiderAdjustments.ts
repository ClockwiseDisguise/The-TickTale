interface OutsiderAdjustmentItem {
  seat: number;
  options: readonly number[];
}

export interface MergedOutsiderOption {
  total: number;
  assignments: { seat: number; value: number }[];
}

export function mergeOutsiderOptions(items: readonly OutsiderAdjustmentItem[]): MergedOutsiderOption[] {
  if (!items.length) return [];
  let combos: MergedOutsiderOption[] = [{ total: 0, assignments: [] }];
  for (const { seat, options } of items) {
    const byTotal = new Map<number, MergedOutsiderOption>();
    for (const combo of combos) {
      for (const value of options) {
        const total = combo.total + value;
        if (!byTotal.has(total)) byTotal.set(total, { total, assignments: [...combo.assignments, { seat, value }] });
      }
    }
    combos = [...byTotal.values()];
  }
  return combos.sort((a, b) => a.total - b.total);
}
