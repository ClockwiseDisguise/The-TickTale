import { useEffect, useState } from 'react';
import type { Role } from '../../shared/roles/catalog';
import { loadOfficialWikiSection } from './officialWikiSource';
import type { OfficialWikiNode, OfficialWikiSection } from './officialWikiSource';

function SourceNodes({ nodes }: { nodes: OfficialWikiNode[] }) {
  return <>{nodes.map((node, index) => {
    if (node.kind === 'text') return node.text;
    if (node.tag === 'a') return <a key={index} href={node.href} target={node.href?.startsWith('#wiki/') ? undefined : '_blank'} rel={node.href?.startsWith('#wiki/') ? undefined : 'noopener noreferrer'}><SourceNodes nodes={node.children} /></a>;
    if (node.tag === 'br') return <br key={index} />;
    const Tag = node.tag;
    return <Tag key={index}><SourceNodes nodes={node.children} /></Tag>;
  })}</>;
}

type SourceState = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; section: OfficialWikiSection };
export function OfficialWikiAdvice({ role, anchor }: { role: Role; anchor: string }) {
  const [state, setState] = useState<SourceState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setState({ status: 'loading' });
    const timer = setTimeout(() => { controller.abort(); if (active) setState({ status: 'failed' }); }, 12_000);
    void loadOfficialWikiSection(role, anchor, controller.signal, attempt > 0)
      .then(section => { if (active) setState({ status: 'ready', section }); })
      .catch(() => { if (active) setState({ status: 'failed' }); })
      .finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [role.id, role.name, anchor, attempt]);
  if (state.status === 'loading') return <p className="muted" role="status">正在读取钟楼百科原文…</p>;
  if (state.status === 'failed') return <div className="wiki-source-error"><p role="status">暂时无法读取来源原文，可先通过本节的“原文”链接阅读。</p><button type="button" className="button button--secondary" onClick={() => setAttempt(value => value + 1)}>重新读取原文</button></div>;
  return <div className="wiki-official-advice" data-source-revision={state.section.revisionId}><SourceNodes nodes={state.section.nodes} /></div>;
}
