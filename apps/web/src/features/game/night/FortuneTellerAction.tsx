import { SelectionAction, type SelectionActionProps } from './SelectionAction';

export function FortuneTellerAction(props: SelectionActionProps) {
  return <SelectionAction {...props} playerCount={2} />;
}
