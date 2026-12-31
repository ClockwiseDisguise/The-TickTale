import { canReserveMinion, outsiderAdjustmentAlternatives, randomSetupPresets, scriptPlayerLimit } from '@ticktale/core';
import type { RandomSource } from '@ticktale/core';
import { TIME_FIELDS } from '@ticktale/protocol';
import type { ScriptDto, SnapshotDto, StartConfigurationDto } from '@ticktale/protocol';
import { inspectPreparation, preparationChoices, preparationRegistry, prunePreparationChoices } from './rules';
import type { PreparationDraft } from './rules';

const random: RandomSource = {
  next: () => Math.random(),
  int: (min, max) => min + Math.floor(Math.random() * (max - min)),
  pick: items => items[Math.floor(Math.random() * items.length)]!,
  shuffle: items => {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [result[i], result[j]] = [result[j]!, result[i]!];
    }
    return result;
  },
};

/** Owns preparation only. Incoming room snapshots update occupancy and capability
 * limits, but never overwrite the storyteller's local script/role/time edits. */
export function createPreparationDraft(initial: SnapshotDto, restored?: PreparationDraft, followMembers = false) {
  let latest = initial;
  let registry = preparationRegistry(initial.roles);
  // 服务端存档用成员 ID 映射预设，便于重放后恢复座位与角色。
  const memberSeatKeys = ({ room }: SnapshotDto) => Array.from({ length: room.seatCount }, (_, i) =>
    room.members.find(member => member.seat === i + 1)?.accountId
      ?? room.seatIds?.[i] ?? `seat-${i + 1}`);
  const draft: PreparationDraft = restored ? structuredClone(restored) : {
    seatCount: initial.room.seatCount,
    seatIds: followMembers ? memberSeatKeys(initial) : initial.room.seatIds ? [...initial.room.seatIds] : undefined,
    script: initial.setup.script ? structuredClone(initial.setup.script) : null,
    ...(initial.configuration?.reservedMinion ? { reservedMinion: initial.configuration.reservedMinion } : {}),
    times: initial.setup.times ? { ...initial.setup.times } : { night: 45, chat: 300, nomination: 30, debate: 60, vote: 5 },
    rolePresets: (initial.configuration?.rolePresets ?? []).map(({ seat, role, choices, outsiderAdjustment }) => ({
      seat, role, ...(choices ? { choices: { ...choices } } : {}), ...(outsiderAdjustment === undefined ? {} : { outsiderAdjustment }),
    })),
  };
  if (draft.script) {
    const limit = scriptPlayerLimit(draft.script, registry);
    if (limit !== null) draft.script.maxPlayers = limit;
  }
  const inspect = () => ({
    ...inspectPreparation(draft, latest.room.members.flatMap(member => member.seat === null ? [] : [member.seat]), registry, latest.room.extras?.fabled),
    deliveryDelay: latest.setup.deliveryDelay,
    aiSpeech: structuredClone(latest.setup.aiSpeech),
  });
  function sync(next: SnapshotDto) {
    latest = next; registry = preparationRegistry(next.roles);
    // Track the seats themselves, including empty seats and changes missed while
    // disconnected. Composition errors belong to inspect(), not to draft edits.
    const previousIds = draft.seatIds ?? Array.from({ length: draft.seatCount }, (_, i) => `seat-${i + 1}`);
    const nextIds = followMembers ? memberSeatKeys(next) : next.room.seatIds ?? Array.from({ length: next.room.seatCount }, (_, i) => `seat-${i + 1}`);
    const nextSeats = new Map(nextIds.map((id, i) => [id, i + 1]));
    draft.rolePresets = draft.rolePresets.flatMap(preset => {
      const id = previousIds[preset.seat - 1];
      const seat = id === undefined ? undefined : nextSeats.get(id);
      if (seat === undefined) return [];
      const choices = { ...preset.choices };
      for (const requirement of registry.get(preset.role)?.setup?.requirements ?? []) {
        const value = choices[requirement.id];
        if (requirement.kind !== 'seat' || !value) continue;
        const target = previousIds[Number(value) - 1];
        const next = target && nextSeats.get(target);
        if (next) choices[requirement.id] = String(next);
        else delete choices[requirement.id];
      }
      return [{ ...preset, seat, choices }];
    });
    draft.seatIds = [...nextIds];
    draft.seatCount = next.room.seatCount;
    draft.rolePresets = draft.rolePresets.filter(preset => registry.has(preset.role) && draft.script?.roles.includes(preset.role));
    if (draft.reservedMinion && (!draft.script || !canReserveMinion(draft.script, draft.seatCount, draft.rolePresets, registry, draft.reservedMinion))) {
      delete draft.reservedMinion;
    }
    prunePreparationChoices(draft, registry);
  }
  sync(initial);
  return {
    inspect, sync,
    read: () => structuredClone(draft),
    script(script: ScriptDto) {
      draft.script = structuredClone(script);
      draft.rolePresets = [];
      delete draft.reservedMinion;
    },
    reserveMarionette(enabled: boolean) {
      if (!enabled) delete draft.reservedMinion;
      else if (draft.script && canReserveMinion(draft.script, draft.seatCount, draft.rolePresets, registry, 'marionette')) {
        draft.reservedMinion = 'marionette';
      }
    },
    preset(seat: number, role?: string) {
      if (!draft.script || seat < 1 || seat > draft.seatCount) return;
      if (role && !inspect().presetCandidates?.find(item => item.seat === seat)?.roles.includes(role)) return;
      const previous = draft.rolePresets.find(item => item.seat === seat);
      if (previous?.role === role) return;
      draft.rolePresets = draft.rolePresets.filter(item => item.seat !== seat);
      if (role) draft.rolePresets.push({ seat, role });
      draft.rolePresets.sort((a, b) => a.seat - b.seat);
      prunePreparationChoices(draft, registry);
    },
    choice(seat: number, key: string, value: string) {
      const preset = draft.rolePresets.find(item => item.seat === seat);
      const requirement = preparationChoices(draft, registry).find(item => item.seat === seat)?.requirements.find(item => item.id === key);
      if (!preset || !requirement) return;
      if (!value && requirement.optional) {
        const { [key]: _, ...remaining } = preset.choices ?? {};
        preset.choices = remaining;
      } else if (requirement.candidates.includes(value)) {
        preset.choices = { ...preset.choices, [key]: value };
      } else return;
      prunePreparationChoices(draft, registry);
    },
    outsiderAdjustment(seat: number, value: number) {
      const index = draft.rolePresets.findIndex(item => item.seat === seat);
      const preset = draft.rolePresets[index];
      const view = { scriptRoles: draft.script?.roles ?? [], seats: draft.rolePresets, registry };
      if (!preset || !outsiderAdjustmentAlternatives(preset.role, registry, view, preset.choices)?.includes(value)) return;
      draft.rolePresets[index] = { ...preset, outsiderAdjustment: value };
    },
    time(key: string, value: number) {
      const field = TIME_FIELDS.find(field => field.key === key);
      if (field && Number.isInteger(value) && value >= field.min && value <= field.max) draft.times[field.key] = value;
    },
    randomize() {
      if (!draft.script) return;
      const presets = randomSetupPresets(draft.script, draft.seatCount, registry, random, draft.reservedMinion, latest.room.extras?.fabled);
      if (presets) draft.rolePresets = presets;
    },
    submission(): StartConfigurationDto {
      const { readiness, rolePresets } = inspect();
      if (!readiness.canStart || !draft.script) throw new Error('请先完成开场检查');
      return structuredClone({ seatCount: draft.seatCount, script: draft.script, times: draft.times,
        ...(draft.reservedMinion ? { reservedMinion: draft.reservedMinion } : {}),
        rolePresets: rolePresets.map(({ requirements: _, outsiderAdjustmentOptions: __, ...preset }) => preset),
      });
    },
  };
}
