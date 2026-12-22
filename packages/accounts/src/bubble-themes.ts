import { BUBBLE_THEME_ID_PATTERN } from '@ticktale/core';
import { createAssetService } from './asset-service.js';
import { avatarVersion, bubbleThemeUrl } from './avatar-url.js';
import type { AvatarImage } from './avatar-url.js';
import { AccountError } from './errors.js';
import {
  normalizeBubbleThemeImage, normalizeBubbleThemeLayout, normalizeBubbleThemeName,
} from './policies/bubble-theme.js';
import type {
  BubbleThemeLayout, BubbleThemeSlice, NormalizedBubbleThemeImage,
} from './policies/bubble-theme.js';
import type { AccountRepository, BubbleThemeRecord, BubbleThemeRepository } from './ports.js';

/** 目录条目：停用素材仍然输出，交给选择器按 disabled 过滤。 */
export interface BubbleTheme {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  /** 源图像素尺寸；渲染最小气泡宽高与切片校验都以它为准。 */
  readonly width: number;
  readonly height: number;
  readonly slice: BubbleThemeSlice;
  /** 渲染缩放，整数千分比（620 = 0.62）。 */
  readonly scaleBp: number;
  readonly textColor: string;
  readonly disabled: boolean;
}

/** 管理端投影：带时间戳，便于排序与排查。 */
export interface AdminBubbleTheme extends BubbleTheme {
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly disabledAt: number | null;
}

export interface BubbleThemeInput {
  readonly name: string;
  readonly image: string;
  readonly slice: BubbleThemeSlice;
  readonly scaleBp: number;
  readonly textColor: string;
}

export interface BubbleThemeUpdateInput {
  readonly name?: string;
  readonly slice?: BubbleThemeSlice;
  readonly scaleBp?: number;
  readonly textColor?: string;
  readonly disabled?: boolean;
}

/** 换图时允许同时提交新的布局，避免切片随新尺寸失效后需要两次写入。 */
export interface BubbleThemeImageInput {
  readonly image: string;
  readonly slice?: BubbleThemeSlice;
  readonly scaleBp?: number;
  readonly textColor?: string;
}

export interface BubbleThemeServiceDeps {
  readonly repository: BubbleThemeRepository;
  /** 删除素材时要清空账号引用，保证内存与数据库两种存储行为一致。 */
  readonly accounts: Pick<AccountRepository, 'clearBubbleThemeReferences'>;
  readonly now: () => number;
  readonly themeId?: () => string;
}

export interface BubbleThemeService {
  /**
   * 用户目录：返回所有未删除素材，停用条目保留 disabled 标志，
   * 让已入房成员冻结的 id 仍能解析出图片。
   */
  list(): Promise<readonly BubbleTheme[]>;
  /** 管理端列表：含停用条目与时间戳。 */
  listAdmin(): Promise<readonly AdminBubbleTheme[]>;
  /** 单个素材的用户视图；账号选择时据此判断存在与停用。 */
  find(id: string): Promise<BubbleTheme | undefined>;
  create(input: BubbleThemeInput): Promise<AdminBubbleTheme>;
  /** 改名称、停用状态与布局；停用只影响新选择，不清除账号引用。 */
  update(id: string, input: BubbleThemeUpdateInput): Promise<AdminBubbleTheme>;
  /** 换图并重算宽高；可同时提交布局，否则按新尺寸校验旧布局。 */
  replaceImage(id: string, input: BubbleThemeImageInput): Promise<AdminBubbleTheme>;
  /** 物理删除：先删记录，再清空引用该素材的账号字段；返回删除前快照。 */
  delete(id: string): Promise<AdminBubbleTheme>;
  /** 图片本体；调用方负责按路径中的版本决定缓存头。 */
  getImage(id: string): Promise<AvatarImage | undefined>;
}

interface BubbleThemeCreatePrepared {
  readonly image: NormalizedBubbleThemeImage;
  readonly layout: BubbleThemeLayout;
}

export function createBubbleThemeService(deps: BubbleThemeServiceDeps): BubbleThemeService {
  return createAssetService<
    BubbleThemeRecord,
    BubbleTheme,
    BubbleThemeInput,
    BubbleThemeUpdateInput,
    BubbleThemeImageInput,
    BubbleThemeCreatePrepared
  >({
    repository: deps.repository,
    now: deps.now,
    idPattern: BUBBLE_THEME_ID_PATTERN,
    invalidIdMessage: 'bubble theme id generator returned an invalid id',
    idGenerator: deps.themeId,
    notFound: () => new AccountError('bubble-theme-not-found', 'bubble theme not found'),
    clearReferences: (id) => deps.accounts.clearBubbleThemeReferences(id),
    view: bubbleThemeView,
    isEmptyUpdate: (input) => input.name === undefined && input.slice === undefined && input.scaleBp === undefined
      && input.textColor === undefined && input.disabled === undefined,
    emptyUpdateError: () => new AccountError('invalid-bubble-theme', 'bubble theme update is empty'),
    prepareCreate: (input) => {
      const image = normalizeBubbleThemeImage(input.image);
      const layout = normalizeBubbleThemeLayout(input, image.width, image.height);
      return { image, layout };
    },
    buildCreate: (input, { image, layout }) => ({
      name: normalizeBubbleThemeName(input.name),
      image: image.image,
      version: avatarVersion(image.image),
      width: image.width,
      height: image.height,
      sliceTop: layout.slice.top,
      sliceRight: layout.slice.right,
      sliceBottom: layout.slice.bottom,
      sliceLeft: layout.slice.left,
      scaleBp: layout.scaleBp,
      textColor: layout.textColor,
    }),
    updateFields: (current, input) => {
      const layout = normalizeBubbleThemeLayout({
        slice: input.slice ?? sliceOf(current),
        scaleBp: input.scaleBp ?? current.scaleBp,
        textColor: input.textColor ?? current.textColor,
      }, current.width, current.height);
      return {
        name: input.name === undefined ? current.name : normalizeBubbleThemeName(input.name),
        sliceTop: layout.slice.top,
        sliceRight: layout.slice.right,
        sliceBottom: layout.slice.bottom,
        sliceLeft: layout.slice.left,
        scaleBp: layout.scaleBp,
        textColor: layout.textColor,
      };
    },
    replaceImageFields: (current, input) => {
      const image = normalizeBubbleThemeImage(input.image);
      const layout = normalizeBubbleThemeLayout({
        slice: input.slice ?? sliceOf(current),
        scaleBp: input.scaleBp ?? current.scaleBp,
        textColor: input.textColor ?? current.textColor,
      }, image.width, image.height);
      return {
        image: image.image,
        version: avatarVersion(image.image),
        width: image.width,
        height: image.height,
        sliceTop: layout.slice.top,
        sliceRight: layout.slice.right,
        sliceBottom: layout.slice.bottom,
        sliceLeft: layout.slice.left,
        scaleBp: layout.scaleBp,
        textColor: layout.textColor,
      };
    },
  });
}

function sliceOf(record: BubbleThemeRecord): BubbleThemeSlice {
  return {
    top: record.sliceTop,
    right: record.sliceRight,
    bottom: record.sliceBottom,
    left: record.sliceLeft,
  };
}

function bubbleThemeView(record: BubbleThemeRecord): BubbleTheme {
  return {
    id: record.id,
    name: record.name,
    url: bubbleThemeUrl(record.id, record.image, record.version),
    width: record.width,
    height: record.height,
    slice: sliceOf(record),
    scaleBp: record.scaleBp,
    textColor: record.textColor,
    disabled: record.disabledAt !== null,
  };
}
