export type CharacterContractIssueCode =
  | 'invalid-value'
  | 'missing-field'
  | 'unexpected-field'
  | 'invalid-id'
  | 'duplicate-id'
  | 'invalid-team'
  | 'invalid-order'
  | 'invalid-acts-while-dead'
  | 'unscheduled-hook'
  | 'invalid-hook'
  | 'unexpected-hook'
  | 'invalid-passive'
  | 'unexpected-passive-hook'
  | 'invalid-setup'
  | 'unexpected-setup-field'
  | 'invalid-setup-delta'
  | 'invalid-setup-rule'
  | 'invalid-setup-requirement'
  | 'invalid-extra-roles'
  | 'duplicate-extra-role'
  | 'self-extra-role'
  | 'order-conflict'
  | 'invalid-uses-remaining'
  | 'invalid-day-abilities';

export interface CharacterContractIssue {
  /** 出问题的值在哪，用点分路径表示，比如 `characters[2].hooks.onNight`。 */
  readonly path: string;
  readonly code: CharacterContractIssueCode;
  readonly message: string;
}

export interface CharacterContractResult {
  readonly ok: boolean;
  readonly issues: readonly CharacterContractIssue[];
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isValidIdentifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value === value.trim()
  );
}

export function add(
  issues: CharacterContractIssue[],
  path: string,
  code: CharacterContractIssueCode,
  message: string,
): void {
  issues.push({ path, code, message });
}
