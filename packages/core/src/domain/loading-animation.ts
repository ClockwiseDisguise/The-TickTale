/** 账号只保存选择，随机模式由客户端在每次加载时抽取具体动画。 */
export const LOADING_ANIMATIONS = ['book', 'raven', 'moon', 'glass', 'rose', 'eye', 'watch', 'random'] as const;
export type LoadingAnimation = (typeof LOADING_ANIMATIONS)[number];
export const DEFAULT_LOADING_ANIMATION = 'book';
