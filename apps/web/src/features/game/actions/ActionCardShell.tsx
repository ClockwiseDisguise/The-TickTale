import type { ReactNode } from 'react';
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
  return <section className={`action-card action-shell action-shell--${props.viewer} action-shell--${props.contentMode ?? 'standard'} ${props.className ?? ''}`}>
    <header className="action-shell__header">{props.header}</header>
    <div className="action-shell__prompt"><div>{props.prompt}</div></div>
    <div className={`action-shell__choice game-stack${merged ? ' action-shell__choice--merged' : ''}`}>{props.choice}</div>
    {props.viewer === 'storyteller' && !merged && <aside className={`action-shell__effects action-shell__effects--${props.hasEffects === false ? 'empty' : 'notes'}`} aria-label="特殊提示">{props.effects}</aside>}
    <footer className="action-shell__footer">{props.footer}</footer>
  </section>;
}
