import { SelectionAction, type SelectionActionProps } from './SelectionAction';

export function DirectTargetAction(props: SelectionActionProps) {
  return <SelectionAction {...props} playerCount={1} />;
}
