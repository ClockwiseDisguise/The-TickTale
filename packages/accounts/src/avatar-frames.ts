import { AVATAR_FRAME_ID_PATTERN } from '@ticktale/core';
import { createAssetService } from './asset-service.js';
import { avatarFrameUrl, avatarVersion } from './avatar-url.js';
import type { AvatarImage } from './avatar-url.js';
import { AccountError } from './errors.js';
import { normalizeAvatarFrameImage } from './policies/avatar.js';
import { normalizeAvatarFrameName } from './policies/avatar-frame.js';
import type { AccountRepository, AvatarFrameRecord, AvatarFrameRepository } from './ports.js';

/** 目录条目：停用素材仍然输出，交给选择器按 disabled 过滤。 */
export interface AvatarFrame {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly disabled: boolean;
}

/** 管理端投影：带时间戳，便于排序与排查。 */
export interface AdminAvatarFrame extends AvatarFrame {
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly disabledAt: number | null;
}

export interface AvatarFrameInput {
  readonly name: string;
  readonly image: string;
}

export interface AvatarFrameUpdateInput {
  readonly name?: string;
  readonly disabled?: boolean;
}

export interface AvatarFrameServiceDeps {
  readonly repository: AvatarFrameRepository;
  /** 删除素材时要清空账号引用，保证内存与数据库两种存储行为一致。 */
  readonly accounts: Pick<AccountRepository, 'clearAvatarFrameReferences'>;
  readonly now: () => number;
  readonly frameId?: () => string;
}

export interface AvatarFrameService {
  /**
   * 用户目录：返回所有未删除素材，停用条目保留 disabled 标志，
   * 让已入房成员冻结的 id 仍能解析出图片。
   */
  list(): Promise<readonly AvatarFrame[]>;
  /** 管理端列表：含停用条目与时间戳。 */
  listAdmin(): Promise<readonly AdminAvatarFrame[]>;
  /** 单个素材的用户视图；账号选择时据此判断存在与停用。 */
  find(id: string): Promise<AvatarFrame | undefined>;
  create(input: AvatarFrameInput): Promise<AdminAvatarFrame>;
  /** 改名称与停用状态；停用只影响新选择，不清除账号引用。 */
  update(id: string, input: AvatarFrameUpdateInput): Promise<AdminAvatarFrame>;
  /** 换图：内容摘要变化即换 URL，旧 URL 仍输出当前图。 */
  replaceImage(id: string, image: string): Promise<AdminAvatarFrame>;
  /**
   * 物理删除：先删记录，再清空引用该素材的账号字段；返回删除前快照。
   * 数据库外键会在删记录时原子置空，显式清理保证内存适配器同语义。
   * 未关闭房间里已冻结的 id 解析不到图片，前端按无框处理。
   */
  delete(id: string): Promise<AdminAvatarFrame>;
  /** 图片本体；调用方负责按路径中的版本决定缓存头。 */
  getImage(id: string): Promise<AvatarImage | undefined>;
}

export function createAvatarFrameService(deps: AvatarFrameServiceDeps): AvatarFrameService {
  return createAssetService<AvatarFrameRecord, AvatarFrame, AvatarFrameInput, AvatarFrameUpdateInput, string, string>({
    repository: deps.repository,
    now: deps.now,
    idPattern: AVATAR_FRAME_ID_PATTERN,
    invalidIdMessage: 'avatar frame id generator returned an invalid id',
    idGenerator: deps.frameId,
    notFound: () => new AccountError('avatar-frame-not-found', 'avatar frame not found'),
    clearReferences: (id) => deps.accounts.clearAvatarFrameReferences(id),
    view: avatarFrameView,
    isEmptyUpdate: (input) => input.name === undefined && input.disabled === undefined,
    emptyUpdateError: () => new AccountError('invalid-avatar-frame', 'avatar frame update is empty'),
    prepareCreate: (input) => normalizeAvatarFrameImage(input.image),
    buildCreate: (input, image) => ({
      name: normalizeAvatarFrameName(input.name),
      image,
      version: avatarVersion(image),
    }),
    updateFields: (current, input) => ({
      name: input.name === undefined ? current.name : normalizeAvatarFrameName(input.name),
    }),
    replaceImageFields: (_current, image) => {
      const normalized = normalizeAvatarFrameImage(image);
      return { image: normalized, version: avatarVersion(normalized) };
    },
  });
}

function avatarFrameView(record: AvatarFrameRecord): AvatarFrame {
  return {
    id: record.id,
    name: record.name,
    url: avatarFrameUrl(record.id, record.image, record.version),
    disabled: record.disabledAt !== null,
  };
}
