/** 卡背与气泡主题的图片约束一致：仅静态 PNG / WebP、解码后不超过 2MB、尺寸从文件头解析。 */
export {
  BUBBLE_THEME_MAX_BYTES as CARD_BACK_MAX_BYTES,
  measureBubbleThemeImage as measureCardBackImage,
  readBubbleThemeFile as readCardBackFile,
  validateBubbleThemeFile as validateCardBackFile,
} from './bubbleThemeImage';
