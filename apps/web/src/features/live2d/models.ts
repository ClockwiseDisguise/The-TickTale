export type Live2DModelId = '1' | '2' | '3';

export interface Live2DModelOption {
  id: Live2DModelId;
  label: string;
  path: string;
  aspect: number;
  scale: number;
}

// 占位名称，待用户提供正式名。
export const LIVE2D_MODELS: readonly Live2DModelOption[] = [
  { id: '1', label: '模型 1', path: '/live2d/1/1.model3.json', aspect: 6 / 5, scale: 1.15 },
  { id: '2', label: '模型 2', path: '/live2d/2/2.model3.json', aspect: 4464 / 3285, scale: 1 },
  { id: '3', label: '模型 3', path: '/live2d/3/3.model3.json', aspect: 4464 / 3285, scale: 1 },
];

export const DEFAULT_MODEL_ID: Live2DModelId = '1';

export function isLive2DModelId(value: unknown): value is Live2DModelId {
  return typeof value === 'string' && LIVE2D_MODELS.some(model => model.id === value);
}

export function getLive2DModelOption(id: Live2DModelId): Live2DModelOption {
  const model = LIVE2D_MODELS.find(option => option.id === id);
  if (!model) throw new Error(`unknown Live2D model: ${id}`);
  return model;
}