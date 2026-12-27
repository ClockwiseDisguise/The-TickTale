import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { formatNoticeTime, noticeCategories, type AdminNotice, type NoticeInput } from '@ticktale/protocol';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';

type Release = Extract<NoticeInput, { kind: 'release' }>;
type Section = Release['sections'][number];

function moved<T>(items: T[], from: number, to: number) {
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

function OrderButtons({ name, index, total, move, remove }: {
  name: string; index: number; total: number; move(to: number): void; remove(): void;
}) {
  return <div className="notice-edit-order">
    <button type="button" className="icon-button" aria-label={'上移' + name} disabled={!index} onClick={() => move(index - 1)}><ArrowUp size={16} /></button>
    <button type="button" className="icon-button" aria-label={'下移' + name} disabled={index === total - 1} onClick={() => move(index + 1)}><ArrowDown size={16} /></button>
    <button type="button" className="icon-button" aria-label={'移除' + name} onClick={remove}><Trash2 size={16} /></button>
  </div>;
}

export function ReleaseFields({ input, notices, now, change }: {
  input: Release; notices: AdminNotice[]; now: number; change(data: Release): void;
}) {
  const { sections } = input;
  const [removal, setRemoval] = useState<{ name: string; run(): void }>();
  const maintenance = notices.filter(item => item.kind === 'maintenance')
    .filter(item => item.state === 'published' && item.publishAt !== null && item.publishAt <= now);
  const unused = noticeCategories.filter(category => !sections.some(group => group.category === category));
  function update(next: Section[]) { change({ ...input, sections: next }); }
  function confirm(name: string, hasContent: boolean, run: () => void) {
    if (hasContent) setRemoval({ name, run });
    else run();
  }

  return <>
    <div className="notice-edit-pair">
      <Field label="版本号" hint="默认使用当前工程版本，可手动修改。">
        <input value={input.version} maxLength={64} placeholder="0.1.0" onChange={e => change({ ...input, version: e.target.value })} />
      </Field>
      <Field label="关联维护">
        <select value={input.maintenanceId ?? ''} onChange={e => change({ ...input, maintenanceId: e.target.value || null })}>
          <option value="">不关联</option>
          {input.maintenanceId && !maintenance.some(item => item.id === input.maintenanceId) &&
            <option value={input.maintenanceId} disabled>原维护公告已撤下，请重新选择</option>}
          {maintenance.map(item => <option key={item.id} value={item.id}>{formatNoticeTime(item.startsAt)} · {item.title}</option>)}
        </select>
      </Field>
    </div>
    <div className="notice-edit-sections">
      <h3>更新内容</h3>
      {sections.map((section, index) => {
        const { items, category } = section;
        const patch = (fields: Partial<Section>) => update(sections.map((item, i) => i === index ? { ...item, ...fields } : item));
        const name = category + '分组';
        return <div key={index} className="notice-edit-group">
          <div className="notice-edit-line">
            <select aria-label={'第 ' + (index + 1) + ' 组分类'} value={category}
              onChange={e => patch({ category: e.target.value as Section['category'] })}>
              {noticeCategories.map(value => <option key={value} disabled={value !== category && !unused.includes(value)}>{value}</option>)}
            </select>
            <OrderButtons name={name} index={index} total={sections.length} move={to => update(moved(sections, index, to))}
              remove={() => confirm(name + '及其中的全部条目', items.some(item => !!item.trim()), () => update(sections.filter((_, i) => i !== index)))} />
          </div>
          {items.map((text, i) => {
            const label = category + '第 ' + (i + 1) + ' 条';
            return <div className="notice-edit-line" key={i}>
              <textarea rows={2} aria-label={label} maxLength={300} placeholder="用一句话描述玩家能感受到的变化"
                value={text} onChange={e => patch({ items: items.map((value, n) => n === i ? e.target.value : value) })} />
              <OrderButtons name={label} index={i} total={items.length} move={to => patch({ items: moved(items, i, to) })}
                remove={() => confirm(label, !!text.trim(), () => patch({ items: items.filter((_, n) => n !== i) }))} />
            </div>;
          })}
          <button className="text-button" type="button" disabled={items.length >= 40} onClick={() => patch({ items: [...items, ''] })}>
            <Plus size={15} />添加条目
          </button>
        </div>;
      })}
      {unused.length > 0 && <button className="button button--ghost button--small" type="button"
        onClick={() => update([...sections, { category: unused[0]!, items: [''] }])}><Plus size={16} />添加分组</button>}
    </div>
    {removal && <Modal title="移除更新内容？" onClose={() => setRemoval(undefined)} footer={<>
      <button type="button" className="button button--secondary" onClick={() => setRemoval(undefined)}>保留</button>
      <button type="button" className="button button--danger" onClick={() => { removal.run(); setRemoval(undefined); }}>确认移除</button>
    </>}>将从本次编辑中移除「{removal.name}」。</Modal>}
  </>;
}
