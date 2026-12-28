import type { RolePresentation } from '../actions/roleCopy';

export const atheistPresentation: RolePresentation = {
  name: '无神论者', path: 'passive', contentMode: 'editor',
  hostPrompt: '选择说书人本夜持有的能力', historyPrompt: '说书人本夜的能力',
  waitingPrompt: '等待说书人处理…',
};
