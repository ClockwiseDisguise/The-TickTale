import { randomUUID } from 'node:crypto';
import { avatarImage } from './avatar-url.js';
import type { AvatarImage } from './avatar-url.js';
import type { AccountError } from './errors.js';
import type { AssetRecordBase, AssetRepository } from './ports.js';

/** 素材更新入参共同携带的启停开关。 */
export interface AssetUpdateToggle {
  readonly disabled?: boolean;
}

/** 管理端视图在用户视图上附加时间戳，便于排序与排查。 */
export type AssetAdminView<TView> = TView & {
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly disabledAt: number | null;
};

export interface AssetService<TView, TCreateInput, TUpdateInput, TImageInput> {
  list(): Promise<readonly TView[]>;
  listAdmin(): Promise<readonly AssetAdminView<TView>[]>;
  find(id: string): Promise<TView | undefined>;
  create(input: TCreateInput): Promise<AssetAdminView<TView>>;
  update(id: string, input: TUpdateInput): Promise<AssetAdminView<TView>>;
  replaceImage(id: string, input: TImageInput): Promise<AssetAdminView<TView>>;
  delete(id: string): Promise<AssetAdminView<TView>>;
  getImage(id: string): Promise<AvatarImage | undefined>;
}

export interface AssetServiceConfig<
  TRecord extends AssetRecordBase,
  TView,
  TCreateInput,
  TUpdateInput extends AssetUpdateToggle,
  TImageInput,
  TPrepared,
> {
  readonly repository: AssetRepository<TRecord>;
  readonly now: () => number;
  readonly idPattern: RegExp;
  readonly invalidIdMessage: string;
  /** 缺省使用 randomUUID；各素材服务从自己的 deps 字段注入。 */
  readonly idGenerator?: () => string;
  readonly notFound: () => AccountError;
  /** 物理删除记录后清理账号引用，保证内存与数据库适配器行为一致。 */
  readonly clearReferences: (id: string) => Promise<void>;
  /** 用户视图；管理视图由公共层附加 createdAt/updatedAt/disabledAt。 */
  readonly view: (record: TRecord) => TView;
  /** 更新入参全为 undefined 时返回 true；在查询记录前报错，保持原错误优先级。 */
  readonly isEmptyUpdate: (input: TUpdateInput) => boolean;
  readonly emptyUpdateError: () => AccountError;
  /** 读取时钟前完成的图片/布局校验与规范化。 */
  readonly prepareCreate: (input: TCreateInput) => TPrepared;
  /** 在读取时钟后构造记录字段（不含公共生命周期字段）。 */
  readonly buildCreate: (
    input: TCreateInput,
    prepared: TPrepared,
  ) => Omit<TRecord, 'id' | 'createdAt' | 'updatedAt' | 'disabledAt'>;
  /** 更新时变化的字段（不含 disabledAt/updatedAt，由公共层统一计算）。 */
  readonly updateFields: (current: TRecord, input: TUpdateInput) => Partial<TRecord>;
  /** 换图时变化的字段（不含 updatedAt）。 */
  readonly replaceImageFields: (current: TRecord, input: TImageInput) => Partial<TRecord>;
}

/** 三种装扮素材服务的公共生命周期：目录/管理列表、增改、换图、删除与图片读取。 */
export function createAssetService<
  TRecord extends AssetRecordBase,
  TView,
  TCreateInput,
  TUpdateInput extends AssetUpdateToggle,
  TImageInput,
  TPrepared,
>(
  config: AssetServiceConfig<TRecord, TView, TCreateInput, TUpdateInput, TImageInput, TPrepared>,
): AssetService<TView, TCreateInput, TUpdateInput, TImageInput> {
  const generateId = config.idGenerator ?? (() => randomUUID());

  function adminView(record: TRecord): AssetAdminView<TView> {
    return {
      ...config.view(record),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      disabledAt: record.disabledAt,
    };
  }

  async function requireRecord(id: string): Promise<TRecord> {
    const record = await config.repository.find(id);
    if (!record) throw config.notFound();
    return record;
  }

  return {
    async list() {
      const records = await config.repository.list(true);
      return sorted(records).map((record) => config.view(record));
    },

    async listAdmin() {
      const records = await config.repository.list(true);
      return sorted(records).map(adminView);
    },

    async find(id) {
      const record = await config.repository.find(id);
      return record ? config.view(record) : undefined;
    },

    async create(input) {
      const id = generateId();
      if (!config.idPattern.test(id)) throw new Error(config.invalidIdMessage);
      const prepared = config.prepareCreate(input);
      const now = config.now();
      const record = {
        id,
        ...config.buildCreate(input, prepared),
        createdAt: now,
        updatedAt: now,
        disabledAt: null,
      } as TRecord;
      await config.repository.insert(record);
      return adminView(record);
    },

    async update(id, input) {
      if (config.isEmptyUpdate(input)) throw config.emptyUpdateError();
      const current = await requireRecord(id);
      const fields = config.updateFields(current, input);
      const disabledAt = input.disabled === undefined
        ? current.disabledAt
        : input.disabled ? current.disabledAt ?? config.now() : null;
      const record: TRecord = {
        ...current,
        ...fields,
        disabledAt,
        updatedAt: config.now(),
      };
      await config.repository.update(record);
      return adminView(record);
    },

    async replaceImage(id, input) {
      const current = await requireRecord(id);
      const fields = config.replaceImageFields(current, input);
      const record: TRecord = {
        ...current,
        ...fields,
        updatedAt: config.now(),
      };
      await config.repository.update(record);
      return adminView(record);
    },

    async delete(id) {
      const current = await requireRecord(id);
      await config.repository.delete(id);
      await config.clearReferences(id);
      return adminView(current);
    },

    async getImage(id) {
      const record = await config.repository.find(id);
      return record ? avatarImage(record.image, record.version) : undefined;
    },
  };
}

function sorted<T extends AssetRecordBase>(records: readonly T[]): readonly T[] {
  return [...records].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
