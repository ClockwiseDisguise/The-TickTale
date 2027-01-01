import { useCopy } from '../../shared/i18n';
import type { CardBackDto } from '@ticktale/protocol';
import { BUILT_IN_CARD_BACK } from '../../shared/cardBack';
import { AssetOptions, createAssetSaveError } from './AssetOptions';

export const cardBackSaveError = createAssetSaveError({
  codePrefix: 'card-back',
  network: '卡背更换失败，请检查网络后重试。',
  disabled: '这张卡背已停用，请选择其他卡背。',
  notFound: '这张卡背已不存在，请重新选择。',
  fallback: '卡背更换失败，请稍后重试。',
});

export function CardBackOptions({ cardBacks, selected, busy, onChoose, limit }: {
  cardBacks: readonly CardBackDto[]; selected: string | null; busy: boolean;
  onChoose(next: string | null): void; limit?: number;
}) {
  const { t } = useCopy();
  return <AssetOptions items={cardBacks} selected={selected} busy={busy} onChoose={onChoose} limit={limit}
    prefix="card-back" groupLabel={t('卡背')} nativeLabel={t('内置卡背')} emptyText={t('管理员还没有上传可用的卡背。')}
    renderNativePreview={() => <img src={BUILT_IN_CARD_BACK} alt="" loading="lazy" />}
    renderItemPreview={cardBack => <img src={cardBack.url} alt="" loading="lazy" />} />;
}
