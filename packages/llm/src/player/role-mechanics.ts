import type { PlayerRoleMechanic } from './types.js';

export interface SpeechRoleCard {
  readonly id: string;
  readonly name: string;
  readonly ability?: string;
  readonly category?: string;
  readonly mechanics?: PlayerRoleMechanic;
  readonly ruleStatus?: 'full' | 'base' | 'missing' | 'omitted';
}

const ownReport = /^(?:(?:昨晚|昨夜|首夜|第一夜|每晚|每夜|第[二三四五六七八九2-9][晚夜])?我|(?:昨晚|昨夜|首夜|每晚|每夜)(?:主动|自行|自己|选|查|验|得到|得知))/u;
const correctionOrDeduction = /(?:不是|没|并非)说|口误|说错|撤回|退水|收回|澄清|更正|可能|推测|我猜|我怀疑|我觉得|也许|不确定|好像/u;
const deniedAction = /(?:不能|不会|并非|并不|没有|没|不是|从未|并未)(?:用(?:过)?(?:技能|能力))?(?:主动|自己|自行|得到|得知|查|验|选|每晚|每夜|夜死|夜里|被杀|输)/u;
const socialAction = /私聊|当面|发言|聊天|核对说法|盘逻辑|找人核对/u;
const choseTarget = /(?:主动|自行|自己)(?:用技能)?(?:查验|查|验)(?:了|过|的)?\s*\d+号|(?:选(?:择)?|点)(?:了|中|的是)?\s*\d+号[^，。]{0,25}(?:查|验|看身份)|(?:查验|验)(?:了)?\s*\d+号/u;
const repeatedReading = /(?:每[晚夜天]|夜夜|每天晚上|第[二三四五六七八九2-9][晚夜]又)[^，。]{0,24}(?:得到|获得|得知|收到|能查|能验|查到|验到|查出|验出|获取|看到|学到|知道)/u;
const reading = /(?:查到|验到|查出|验出|得知|获知|看到|告诉我|给我的信息是)/u;
const category = /^(?:镇民|外来者|爪牙|恶魔)/u;
const pairCategory = { 'first-night-pair-townsfolk': '镇民', 'first-night-pair-outsider': '外来者', 'first-night-pair-minion': '爪牙' };

function readsExactIdentity(clause: string, roles: readonly SpeechRoleCard[], names: readonly string[]) {
  const result = /(?:查到|验到|查出|验出|得知|获知|看到|技能告诉我|我的信息是)(?:了)?\s*(.+)/u.exec(clause)?.[1];
  if (!result) return false;
  const subject = /^\d+号(?:玩家)?/u.exec(result)?.[0] ?? names.find(name => result.startsWith(name));
  if (!subject) return false;
  const identity = /^(?:的(?:身份|角色|阵营))?(?:就是|是|为)(.+)/u.exec(result.slice(subject.length))?.[1];
  return !!identity && (roles.some(role => identity.startsWith(role.name)) || /^(?:好人|坏人|善良|邪恶|爪牙|恶魔|镇民|外来者)/u.test(identity));
}

function conflictsWithReading(mechanic: PlayerRoleMechanic, clause: string, roles: readonly SpeechRoleCard[], names: readonly string[]) {
  if (deniedAction.test(clause) || socialAction.test(clause)) return false;
  const active = choseTarget.test(clause) || /(?:昨晚|昨夜|首夜|用(?:技能|能力))(?:我)?(?:主动|自行|自己)选(?:择)?(?:了)?\s*\d+号/u.test(clause);
  const selectsForReading = /(?:主动|自行|自己)选(?:择)?[一二两三123](?:个|名|位)?人(?:来|去)?(?:查|验|看)(?:善恶|阵营|身份|角色)/u.test(clause);
  if (mechanic.startsWith('first-night-') && (active || selectsForReading || repeatedReading.test(clause))) return true;
  const direct = readsExactIdentity(clause, roles, names);
  const seatCount = new Set([...clause.matchAll(/(\d+)号/gu)].map(m => m[1])).size;
  switch (mechanic) {
    case 'first-night-pair-townsfolk':
    case 'first-night-pair-outsider':
    case 'first-night-pair-minion': {
      const alternative = /(?:查到|验到|查出|验出|得知|获知|看到|技能告诉我)(?:了)?\s*(\d+)号(?:玩家)?是(.+?)(?:或者|或是|或)(\d+)号(?:玩家)?是\2[。！!；;]?$/u.exec(clause);
      if (alternative && seatCount === 2 && alternative[1] !== alternative[3]) {
        const role = roles.find(card => card.name === alternative[2]);
        if (role) return role.category !== undefined && role.category !== pairCategory[mechanic];
      }
      if (direct) return true;
      if (!reading.test(clause)) return false;
      const claimed = /(?:中有|其中有|里有|中|里面有)(?:一(?:人|个|位)(?:人)?)是(.+)/u.exec(clause)?.[1];
      if (!claimed) return false;
      const reportedCategory = category.exec(claimed)?.[0] ?? roles.find(card => claimed.startsWith(card.name))?.category;
      return seatCount > 2 || (reportedCategory !== undefined && reportedCategory !== pairCategory[mechanic]);
    }
    case 'first-night-count': return direct;
    case 'first-night-single-role': return reading.test(clause) && seatCount > 1 && /分别|中有|之一/u.test(clause);
    case 'living-neighbor-count': return active || direct ||
      /(?:邻座|邻居|相邻存活玩家)[^，。]{0,12}(?:有|为|是)[三四五六七八九3-9](?:名|个|位)邪恶/u.test(clause);
    case 'two-player-demon': return direct || (/(?:选(?:择)?|查验|验了|查了)\s*(?:了)?\d+号/u.test(clause) &&
      (seatCount > 2 || /只(?:选|查|验)[^，。]*一(?:人|个)/u.test(clause)));
    case 'executed-role': return active || (reading.test(clause) && /(?:夜里被杀|被恶魔杀死|死于夜间)的\d+号/u.test(clause));
    case 'night-death-role': return repeatedReading.test(clause);
    case 'execution-loss': return false;
  }
}

const executionLoss = /^(?:如果|只要|要是)?我(?:只要|如果|要是)?(?:在)?(?:夜里|夜晚|夜间|晚上)?(?:被杀|死(?:亡|了)?|一死|被刀|吃刀|夜死)[，,\s]*(?:那|那么)?(?:善良(?:阵营)?|好人(?:阵营)?|我们)(?:就|都|一定|会)*(?:输|落败|失败)/u;

// An immediate correction can qualify the preceding clause. A withdrawal naming a different accusation cannot.
const correctsPrevious = /^(?:(?:我)?(?:刚才|先前)?(?:这|那)(?:句(?:话)?|个说法|一条)|刚才(?:的)?(?:说法|那句)|这(?:是|算)|那(?:是|算)|是(?:我)?(?:的)?(?:口误|误报))[^，。]{0,12}(?:口误|说错|错了|误报|收回|撤回)|^(?:是(?:我)?(?:的)?口误|我(?:收回|撤回)(?:刚才)?这句(?:话)?)[。！!]?$/u;

const confirmationTag = /^(?:对吗|对吧|对不对|是吗|是吧|是不是)[？?]$/u;

function qualified(clause: string, next = '') {
  return /[？?]$/u.test(clause) || correctionOrDeduction.test(clause) || correctsPrevious.test(next) || confirmationTag.test(next);
}

export function reportsSpecificReading(words: string): boolean {
  return words.split(/[。；;！!]/u).some(sentence => {
    return sentence.split(/[，,]/u).some(clause => {
      const value = clause.trim();
      if (qualified(value) || deniedAction.test(value) || socialAction.test(value)) return false;
      if (/^\d+号(?:和|与|、)\d+号(?:玩家)?(?:中|里|之中|之内|之一)[^。]{0,9}(?:是|有)(?:一名|一个|一位|一人)?/u.test(value)) return true;
      return /^(?:(?:昨晚|昨夜|首夜|第一夜|夜里|当晚)?我|昨晚|昨夜|首夜|夜里|说书人告诉我|(?:读数|技能结果)[是为])/u.test(value) &&
        /(?:得知|获知|验[出了到]|查[出了到]|查验了|(?:看到|看到了|看到的是|看见)\s*\d+号|读数[是为]|(?:信息|数字|结果)[是为]|说书人告诉我)/u.test(value);
    });
  });
}

/** Apply only to a speaker's attributed words under an explicitly claimed role. */
export function validateSkillReport(words: string, role: SpeechRoleCard, roles: readonly SpeechRoleCard[], names: readonly string[]) {
  if (!role.mechanics) return;
  for (const [sentence] of words.matchAll(/[^。；;！？!?]+[。；;！？!?]?/gu)) {
    const clauses = sentence.split(/[，,]/u).map(clause => clause.trim());
    for (let i = 0; i < clauses.length; i++) {
      const clause = clauses[i]!, next = clauses[i + 1] ?? '';
      if (role.mechanics === 'execution-loss') {
        const joined = !executionLoss.test(clause) && next !== '';
        const condition = joined ? clause + '，' + next : clause;
        if (executionLoss.test(condition) && !qualified(condition, clauses[i + (joined ? 2 : 1)]))
          throw new Error('圣徒的落败条件是被处决，请核对触发时机或撤回该说法');
        continue;
      }
      // A contrast can introduce a second affirmative predicate with the same first-person subject.
      const predicates = clause.split(/(?:但是|但|然而|而是|不过|随后|然后|却)(?=我|昨[晚夜]|主动|自行|自己|选择|查验|得知|验了|查到)/u);
      let own = predicates[0] === '' && ownReport.test(clauses[i - 1] ?? '');
      for (const [index, predicate] of predicates.entries()) {
        if (!predicate) continue;
        own = ownReport.test(predicate) || (own && /^(?:主动|自行|自己|选择|查验|得知|验了|查到)/u.test(predicate));
        if (own && !qualified(predicate, predicates[index + 1] ?? next) && conflictsWithReading(role.mechanics, predicate, roles, names))
          throw new Error('本人技能报告与自称角色的公开能力不符，请核对选人、时机和信息范围，或撤回该报告');
      }
    }
  }
}
