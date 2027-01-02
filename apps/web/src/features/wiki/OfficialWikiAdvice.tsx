import { useCopy } from '../../shared/i18n';
import { useEffect, useState } from 'react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import { KNOWLEDGE_VERSION, readFull, readRoleDocument, type FullSection, type Purpose, type RoleWikiListItem } from '@ticktale/content/knowledge/full';
import type { Role } from '../../shared/roles/catalog';
import { WikiText } from './WikiText';

function ListItem({ item, roleId, onOpenRole }: { item: RoleWikiListItem; roleId: string; onOpenRole?: (roleId: string) => void }) {
  if (typeof item === 'string') return <li><WikiText text={item} currentRoleId={roleId} onOpenRole={onOpenRole} /></li>;
  return <li>
    <WikiText text={item.text} currentRoleId={roleId} onOpenRole={onOpenRole} />
    {item.children.length > 0 && <ul>
      {item.children.map((child, idx) => <li key={idx}><WikiText text={child} currentRoleId={roleId} onOpenRole={onOpenRole} /></li>)}
    </ul>}
  </li>;
}

export function RoleFlavor({ role }: { role: Role }) {
  const { label } = useCopy();
  const [flavor, setFlavor] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void readRoleDocument(KNOWLEDGE_VERSION, role.id).then(doc => {
      if (active) setFlavor(doc?.flavor ?? null);
    }, () => { if (active) setFlavor(null); });
    return () => { active = false; };
  }, [role.id]);
  if (!flavor) return null;
  return <blockquote className="wiki-role-flavor">{label(flavor)}</blockquote>;
}

export function OfficialWikiAdvice({ role, section, onOpenRole }: { role: Role; section: Purpose; onOpenRole?: (roleId: string) => void }) {
  const { t } = useCopy();
  const [data, setData] = useState<FullSection | null | undefined>();
  useEffect(() => {
    let active = true;
    void readFull(KNOWLEDGE_VERSION, role.id, section).then(value => {
      if (active) setData(value ?? null);
    }, () => { if (active) setData(null); });
    return () => { active = false; };
  }, [role.id, section]);
  if (data === undefined) return <LoadingDots label={t('正在读取章节…')} className="loading-state--compact" />;
  if (!data || data.status === 'source-link') return <p className="muted">{t('本节全文暂未收录，可点击“原文”链接前往阅读。')}</p>;
  if (data.status === 'absent') return <p className="muted">{t('本节暂未收录正文。')}</p>;
  return <div className="wiki-official-advice" data-source-revision={data.source.revisionId}>
    {data.blocks.map((block, index) => {
      if (block.kind === 'list') return <ul key={index}>{block.items.map((item, i) => <ListItem key={i} item={item} roleId={role.id} onOpenRole={onOpenRole} />)}</ul>;
      const Tag = block.kind === 'heading' ? 'h3' : 'p';
      return <Tag key={index}><WikiText text={block.text} currentRoleId={role.id} onOpenRole={onOpenRole} /></Tag>;
    })}
  </div>;
}
