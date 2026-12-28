import { expect, it } from 'vitest';
import { createOfficialRegistry } from '@ticktale/characters';
import { publicRoleAssetId } from '@ticktale/content/roles';
import { loadStorytellerRoles } from '@ticktale/content/storyteller-roles';
import type { AccountId } from '@ticktale/core';
import type { StorytellerContextSnapshot } from '@ticktale/room';
import type { AccountServices } from '../../src/application/accounts/services.js';
import { createRoomLlmStoryteller, loadRoomStorytellerContext } from '../../src/application/storyteller/room-llm-storyteller.js';

const roles = ['zhifu','bingbi','dianxiaoer','daoshi','yinluren','fangshi','zhen','baojun','baojunlegacy','bianlianshi','shusheng',
  'rulianshi','huapi','langzhong','jiubao','taotie','dianyuzhang','banxian','qianke','shijie',
  'hundun','gudiao','heshang','qintianjian','yinyangshi','nichen','yishi','ganshiren','jianning','geling',
  'chongfei','tixingguan','yangguren','shaxing','humeiniang','xuncha','jinyiwei','dagengren','qiongqi',
  'wudaozhe','xionghaizi','niangjiushi','limao','mengpo','guhuoniao','taowu','xizi','jinweijun'];
const snapshot = (): StorytellerContextSnapshot => ({ gameId:'huadeng', phase:'night',day:1,
  players:[],scriptRoles:[],journal:[],releasedJournalSeqs:[] });

it('华灯两季 48 人均可读取主持规则，待撰写的导演卡不阻断加载', async () => {
  const cards = loadStorytellerRoles(createOfficialRegistry().all().map(role => publicRoleAssetId(role.id)));
  for (const roleId of roles) {
    const context = await loadRoomStorytellerContext(snapshot(), {type:'chooseAlignment',roleId,prompt:'请选择阵营'}, undefined, cards);
    expect(context.ruleKnowledge?.sections.map(s => s.section),roleId).toContain('ability');
    expect(context.ruleKnowledge?.sections.every(s => !!s.text.trim()),roleId).toBe(true);
  }
});

it('郎中经真实主持适配器传入角色资料，模拟模型回答仅一个词', async () => {
  const prompts: string[] = [];
  const provider = createRoomLlmStoryteller({
    ownerId:'host' as AccountId, getSnapshot:snapshot,
    services:{
      aiSettings:{credentials:async()=>[{apiKey:'test',baseUrl:'https://test.invalid',model:'test'}]},
      aiTrial:{resolveTrialCredentialForAccount:async()=>({source:'personal'})},
    } as unknown as AccountServices,
    fetch: async (_url, init) => {
      prompts.push(JSON.parse(init.body).messages[1].content);
      return {ok:true,status:200,json:async()=>({choices:[{message:{content:'{"answer":"死亡"}'}}]})};
    },
  });
  const word = await provider.decide({type:'freeform',roleId:'langzhong',prompt:'给出一个词',
    textInput:{label:'提示词',maxLength:64,multiline:false,submitLabel:'告知郎中'},
    schema:{parse: value => { if (value !== '死亡') throw Error('unexpected word'); return value; }} });
  expect(word).toBe('死亡');
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain('一个有意义的词语');
  expect(prompts[0]).toContain('langzhong');
});
