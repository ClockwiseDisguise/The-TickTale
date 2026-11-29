import type { CardBackDto } from '@ticktale/protocol';
import { BUILT_IN_CARD_BACK } from '../../shared/cardBack';
import { HttpFailure } from '../../shared/network';

export function cardBackSaveError(error: unknown) {
  if (!(error instanceof HttpFailure)) return '卡背更换失败，请检查网络后重试。';
  if (error.code === 'card-back-disabled') return '这张卡背已停用，请选择其他卡背。';
  if (error.code === 'card-back-not-found') return '这张卡背已不存在，请重新选择。';
  return '卡背更换失败，请稍后重试。';
}

export function CardBackOptions({ cardBacks, selected, busy, onChoose }: {
  cardBacks: readonly CardBackDto[]; selected: string | null; busy: boolean; onChoose(next: string | null): void;
}) {
  return <>
    <div className="card-back-options" role="radiogroup" aria-label="卡背">
      <button type="button" role="radio" aria-checked={selected === null} disabled={busy}
        className="card-back-option" onClick={() => onChoose(null)}>
        <span className="card-back-option__preview"><img src={BUILT_IN_CARD_BACK} alt="" loading="lazy" /></span>
        <span>内置卡背</span>
        {selected === null && <small className="card-back-option__badge">使用中</small>}
      </button>
      {cardBacks.map(cardBack => <button key={cardBack.id} type="button" role="radio" aria-checked={selected === cardBack.id}
        disabled={busy || cardBack.disabled} className="card-back-option" onClick={() => onChoose(cardBack.id)}>
        <span className="card-back-option__preview"><img src={cardBack.url} alt="" loading="lazy" /></span>
        <span>{cardBack.name}</span>
        {cardBack.disabled
          ? <small className="card-back-option__badge card-back-option__badge--off">已停用</small>
          : selected === cardBack.id && <small className="card-back-option__badge">使用中</small>}
      </button>)}
    </div>
    {cardBacks.length === 0 && <p className="muted">管理员还没有上传可用的卡背。</p>}
  </>;
}
