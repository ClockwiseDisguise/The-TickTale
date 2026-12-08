import { roleById } from '../../../shared/roles/catalog';
import { isStoryteller, type NightAction, type RoomSnapshot, type SecretSeat } from '../model';

const normalize = (id?: string) => (id ?? '').replaceAll('-', '').toLowerCase();
const NON_ABILITY_NOTICES = new Set([
  'identity', 'alignment', 'evilRecognition', 'teamRecognition', 'demonBluffs',
  'madness', 'kingKnown', 'nightwatchmanKnown', 'lunaticChoice', 'abilityState', 'preacherChosen', 'abilityGrant',
]);

export interface AbilityOwnership {
  /** Role displayed on card header and queue tab (always the original role when using a gained ability). */
  headerRoleId: string;
  /** Set only when the actor is exercising another role's ability different from their original role. */
  usingAbilityRoleId?: string;
}

export function resolveOwnerRoleId(action: NightAction, secretSeats?: readonly SecretSeat[], selfRoleId?: string): string | undefined {
  if (!action.roleId || action.roleId.startsWith('__') || action.grantedByOther) return undefined;
  if (action.information && NON_ABILITY_NOTICES.has(action.information.messageType)) return undefined;
  if (!roleById(action.roleId)) return undefined;
  const ownerRoleId = secretSeats
    ? secretSeats.find(seat => seat.id === action.actorId)?.trueRole
    : selfRoleId;
  if (!ownerRoleId || !roleById(ownerRoleId) || normalize(ownerRoleId) === normalize(action.roleId)) return undefined;
  return ownerRoleId;
}

export function resolveAbilityOwnership(action: NightAction, snapshot: RoomSnapshot): AbilityOwnership {
  const ownerRoleId = resolveOwnerRoleId(
    action,
    isStoryteller(snapshot) ? snapshot.secretSeats : undefined,
    isStoryteller(snapshot) ? undefined : snapshot.myRole?.roleId,
  );
  if (!ownerRoleId) return { headerRoleId: action.roleId };
  return {
    headerRoleId: ownerRoleId,
    usingAbilityRoleId: roleById(action.roleId)?.id ?? action.roleId,
  };
}
