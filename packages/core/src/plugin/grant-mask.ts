import type { DayAbilityActualStatus, DayAbilityKnowledgeInput, DayPrivateVisitRequest, KnownDayAbility } from '../day/ability-types.js';
import type { RoleId } from '../domain/role.js';
import type { GameInformation } from '../journal/index.js';
import type { PublicClaimEvent } from './hooks.js';
import type { PluginContext } from './plugin-context.js';

/** The provider owns the public vocabulary. The bound plugin only sees its real inputs. */
export interface GrantMask {
  information(message: GameInformation, role: RoleId, owner: boolean): GameInformation;
  announcement(text: string, role: RoleId, seat: number): string;
  factKey?(key: string): string | undefined;
  option?(role: RoleId, id: string, label: string): string | undefined;
  day?(role: RoleId, input: DayAbilityKnowledgeInput): KnownDayAbility | undefined;
  invitation?(input: DayAbilityKnowledgeInput): KnownDayAbility | undefined;
  actual?(ctx: PluginContext, id: string): DayAbilityActualStatus | undefined;
  visit?(ctx: PluginContext, request: DayPrivateVisitRequest): DayPrivateVisitRequest | undefined;
  declare?(ctx: PluginContext, event: PublicClaimEvent): Promise<void>;
}
