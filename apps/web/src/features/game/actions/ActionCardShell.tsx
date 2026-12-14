import type { ReactNode } from 'react';
import { formatActionCopy } from './actionCopy';
import './action-cards.css';

type Props = {
  header: ReactNode;
  prompt: ReactNode;
  choice: ReactNode;
  footer: ReactNode;
  contentMode?: 'standard' | 'editor';
  className?: string;
} & ({ viewer: 'player'; effects?: never; hasEffects?: never } | { viewer: 'storyteller'; effects: ReactNode; hasEffects?: boolean });

/** Player cards have no effects slot: private ruling details belong to the host projection. */
export function ActionCardShell(props: Props) {
  const merged = props.viewer === 'storyteller' && props.effects === null;
  const prompt = props.choice == null ? null : props.prompt;
  const classes = ['action-card', 'action-shell', `action-shell--${props.viewer}`, `action-shell--${props.contentMode ?? 'standard'}`,
    prompt == null && 'action-shell--no-prompt', props.footer == null && 'action-shell--no-footer', props.className];
  return <section className={classes.filter(Boolean).join(' ')}>
    <header className="action-shell__header">{props.header}</header>
    {prompt != null && <div className="action-shell__prompt"><div>{prompt}</div></div>}
    <div className={`action-shell__choice game-stack${merged ? ' action-shell__choice--merged' : ''}`}>{props.choice ?? <div className="action-shell__waiting">{props.prompt}</div>}</div>
    {props.viewer === 'storyteller' && !merged && <aside className={`action-shell__effects action-shell__effects--${props.hasEffects === false ? 'empty' : 'notes'}`} aria-label="特殊提示">
      {props.hasEffects === false ? <p>{formatActionCopy('host.no.effects')}</p> : props.effects}
    </aside>}
    {props.footer != null && <footer className="action-shell__footer">{props.footer}</footer>}
  </section>;
}
