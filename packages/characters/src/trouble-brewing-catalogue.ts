import type { Team } from '@ticktale/core';

/** 展示/伪装候选目录，不注册未实现角色的运行时能力。 */
export const troubleBrewingCatalogue: readonly {id:string;name:string;team:Team}[] = [
  {id:'washerwoman',name:'洗衣妇',team:'townsfolk'},
  {id:'librarian',name:'图书管理员',team:'townsfolk'},
  {id:'investigator',name:'调查员',team:'townsfolk'},
  {id:'chef',name:'厨师',team:'townsfolk'},
  {id:'empath',name:'共情者',team:'townsfolk'},
  {id:'fortune-teller',name:'占卜师',team:'townsfolk'},
  {id:'undertaker',name:'送葬者',team:'townsfolk'},
  {id:'monk',name:'僧侣',team:'townsfolk'},
  {id:'ravenkeeper',name:'守鸦人',team:'townsfolk'},
  {id:'virgin',name:'贞洁者',team:'townsfolk'},
  {id:'slayer',name:'猎手',team:'townsfolk'},
  {id:'soldier',name:'士兵',team:'townsfolk'},
  {id:'mayor',name:'镇长',team:'townsfolk'},
  {id:'butler',name:'管家',team:'outsider'},
  {id:'drunk',name:'酒鬼',team:'outsider'},
  {id:'recluse',name:'陌客',team:'outsider'},
  {id:'saint',name:'圣徒',team:'outsider'},
  {id:'poisoner',name:'投毒者',team:'minion'},
  {id:'spy',name:'间谍',team:'minion'},
  {id:'scarlet-woman',name:'红唇女郎',team:'minion'},
  {id:'baron',name:'男爵',team:'minion'},
  {id:'imp',name:'小恶魔',team:'demon'},
];
