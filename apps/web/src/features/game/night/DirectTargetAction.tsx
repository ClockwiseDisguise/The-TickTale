import { SelectionAction, type SelectionActionProps } from './SelectionAction';

export function DirectTargetAction(props: SelectionActionProps) {
  return <SelectionAction {...props} playerCount={props.action.decision?.min === 0 ? undefined : 1} />;
}
