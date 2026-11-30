import type { Purpose, RoleWikiBlock } from './types.js';

interface RepositoryRoleArticle {
  source: { url: string; revisionId: number };
  sections: Partial<Record<Purpose | 'overview', RoleWikiBlock[]>>;
}

export const repositoryRoleArticles: Readonly<Record<string, RepositoryRoleArticle | undefined>> = {
  Balloonist: {
    source: { url: 'https://wiki.bloodontheclocktower.com/index.php?title=Balloonist&oldid=3392', revisionId: 3392 },
    sections: {
      overview: [{ kind: 'p', text: '气球驾驶员是实验性镇民，靠逐夜收集的玩家名单推断角色类型。' }],
      rules: [
        { kind: 'p', text: '首次可以告知任意一名玩家。之后以上次告知的玩家在本次结算时的角色类型为比较基准，较早出现过的类型可以再次出现。说书人只告知玩家，死者和气球驾驶员自己也可以被告知。' },
        { kind: 'p', text: '说书人可以分别裁定上次告知的玩家和本次候选玩家的登记。涡流能力生效时，首条信息仍可告知任意玩家，之后每次告知的玩家都必须与上次告知的玩家同类。' },
        { kind: 'p', text: '醉酒或中毒时收到的信息可能打破类型限制。恢复后继续以上一次实际收到的信息为比较基准。开局时，说书人可以把一个镇民名额换成外来者，也可以维持基础配比。' },
      ],
      play: [
        { kind: 'p', text: '按收到信息的顺序记下座位，再把玩家自称的角色类型写在旁边。若确定名单中间的一人是镇民，可以用这条信息同时核对其前后两次读数。' },
        { kind: 'p', text: '两名连续出现的玩家都自称镇民时，先核对换角、醉毒和登记能力，再判断宣称是否冲突。人数推理时保留外来者增加零名或一名这两种配比。' },
      ],
    },
  },
};
