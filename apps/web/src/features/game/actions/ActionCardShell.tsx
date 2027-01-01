import { useCopy } from '../../../shared/i18n';
import { createContext, useContext, type ReactNode } from 'react';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { AbilityInfo } from './AbilityInfo';
import { formatActionCopy } from './actionCopy';
import './action-cards.css';

export const HostWakeReminder = createContext<string | undefined>(undefined);

type Props = {
  header: ReactNode;
  /** Only pass the ability identified to this viewer by the card. */
  abilityRoleId?: string;
  prompt: ReactNode;
  choice: ReactNode;
  footer: ReactNode;
  contentMode?: 'standard' | 'editor';
  className?: string;
} & ({ viewer: 'player'; effects?: never; hasEffects?: never } | { viewer: 'storyteller'; effects: ReactNode; hasEffects?: boolean });

/** Player cards have no effects slot: private ruling details belong to the host projection. */
export function ActionCardShell(props: Props) {
  const { t } = useCopy();
  const reminder = useContext(HostWakeReminder);
  const wake = props.viewer === 'storyteller' && reminder;
  const ability = roomRoleById(props.abilityRoleId);
  const merged = props.viewer === 'storyteller' && props.effects === null;
  const prompt = props.choice == null ? null : props.prompt;
  const classes = ['action-card', 'action-shell', `action-shell--${props.viewer}`, `action-shell--${props.contentMode ?? 'standard'}`,
    prompt == null && !wake && 'action-shell--no-prompt', props.footer == null && 'action-shell--no-footer', props.className];
  return <section className={classes.filter(Boolean).join(' ')}>
    <header className="action-shell__header">
      {props.header}
      {ability?.text && <AbilityInfo key={ability.id} role={ability} />}
    </header>
    {(prompt != null || wake) && <div className="action-shell__prompt"><div>
      {wake && <strong className="live-wake-reminder">{wake}</strong>}{prompt}
    </div></div>}
    <div className={`action-shell__choice game-stack${merged ? ' action-shell__choice--merged' : ''}`}>{props.choice ?? <div className="action-shell__waiting">{props.prompt}</div>}</div>
    {props.viewer === 'storyteller' && !merged && <aside className={`action-shell__effects action-shell__effects--${props.hasEffects === false ? 'empty' : 'notes'}`} aria-label={t('特殊提示')}>
      {props.hasEffects === false ? <p>{formatActionCopy('host.no.effects')}</p> : props.effects}
    </aside>}
    {props.footer != null && <footer className="action-shell__footer">{props.footer}</footer>}
  </section>;
}
