import { CARD_BACK_ID_PATTERN } from '@ticktale/core';
import { createAssetService } from './asset-service.js';
import { avatarVersion, cardBackUrl } from './avatar-url.js';
import type { AvatarImage } from './avatar-url.js';
import { AccountError } from './errors.js';
import { normalizeCardBackImage, normalizeCardBackName } from './policies/card-back.js';
import type { NormalizedCardBackImage } from './policies/card-back.js';
import type { AccountRepository, CardBackRecord, CardBackRepository } from './ports.js';

/** 目录条目：停用素材仍然输出，交给选择器按 disabled 过滤。 */
export interface CardBack {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  /** 源图像素尺寸；发牌动画据此等比显示。 */
  readonly width: number;
  readonly height: number;
  readonly disabled: boolean;
}

/** 管理端投影：带时间戳，便于排序与排查。 */
export interface AdminCardBack extends CardBack {
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly disabledAt: number | null;
}

export interface CardBackInput {
  readonly name: string;
  readonly image: string;
}

export interface CardBackUpdateInput {
  readonly name?: string;
  readonly disabled?: boolean;
}

export interface CardBackImageInput {
  readonly image: string;
}

export interface CardBackServiceDeps {
  readonly repository: CardBackRepository;
  /** 删除素材时要清空账号引用，保证内存与数据库两种存储行为一致。 */
  readonly accounts: Pick<AccountRepository, 'clearCardBackReferences'>;
  readonly now: () => number;
  readonly cardBackId?: () => string;
}

export interface CardBackService {
  /**
   * 用户目录：返回所有未删除素材，停用条目保留 disabled 标志，
   * 让已入房成员冻结的 id 仍能解析出图片。
   */
  list(): Promise<readonly CardBack[]>;
  /** 管理端列表：含停用条目与时间戳。 */
  listAdmin(): Promise<readonly AdminCardBack[]>;
  /** 单个素材的用户视图；账号选择时据此判断存在与停用。 */
  find(id: string): Promise<CardBack | undefined>;
  create(input: CardBackInput): Promise<AdminCardBack>;
  /** 改名称与停用状态；停用只影响新选择，不清除账号引用。 */
  update(id: string, input: CardBackUpdateInput): Promise<AdminCardBack>;
  /** 换图并重算宽高；内容摘要变化即换 URL。 */
  replaceImage(id: string, input: CardBackImageInput): Promise<AdminCardBack>;
  /** 物理删除：先删记录，再清空引用该素材的账号字段；返回删除前快照。 */
  delete(id: string): Promise<AdminCardBack>;
  /** 图片本体；调用方负责按路径中的版本决定缓存头。 */
  getImage(id: string): Promise<AvatarImage | undefined>;
}

export function createCardBackService(deps: CardBackServiceDeps): CardBackService {
  return createAssetService<
    CardBackRecord,
    CardBack,
    CardBackInput,
    CardBackUpdateInput,
    CardBackImageInput,
    NormalizedCardBackImage
  >({
    repository: deps.repository,
    now: deps.now,
    idPattern: CARD_BACK_ID_PATTERN,
    invalidIdMessage: 'card back id generator returned an invalid id',
    idGenerator: deps.cardBackId,
    notFound: () => new AccountError('card-back-not-found', 'card back not found'),
    clearReferences: (id) => deps.accounts.clearCardBackReferences(id),
    view: cardBackView,
    isEmptyUpdate: (input) => input.name === undefined && input.disabled === undefined,
    emptyUpdateError: () => new AccountError('invalid-card-back', 'card back update is empty'),
    prepareCreate: (input) => normalizeCardBackImage(input.image),
    buildCreate: (input, image) => ({
      name: normalizeCardBackName(input.name),
      image: image.image,
      version: avatarVersion(image.image),
      width: image.width,
      height: image.height,
    }),
    updateFields: (current, input) => ({
      name: input.name === undefined ? current.name : normalizeCardBackName(input.name),
    }),
    replaceImageFields: (_current, input) => {
      const image = normalizeCardBackImage(input.image);
      return {
        image: image.image,
        version: avatarVersion(image.image),
        width: image.width,
        height: image.height,
      };
    },
  });
}

function cardBackView(record: CardBackRecord): CardBack {
  return {
    id: record.id,
    name: record.name,
    url: cardBackUrl(record.id, record.image, record.version),
    width: record.width,
    height: record.height,
    disabled: record.disabledAt !== null,
  };
}
