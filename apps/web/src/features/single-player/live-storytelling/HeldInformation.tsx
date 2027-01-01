import { useCopy, getCopy } from '../../../shared/i18n';
import type { ReactNode } from 'react';
import { isAmnesiacInformation, unhandledInformation } from '@ticktale/characters/reference';
import { GuessResult, isGuessFeedback } from '../../game/amnesiac/Feedback';
import type { GameInformation } from '@ticktale/core';
import { ROOM_CATEGORY_NAMES, roomRoleById } from '../../../shared/roles/roomCatalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import type { Seat } from '../../game/model';
import type { NightInformation } from '../../game/night/types';

type Props = { info: NightInformation; message: GameInformation; seats: Seat[]; showAbility?: boolean };

const player = (seats: Seat[], id: string) => seats.find(seat => seat.id === id || seat.number === Number(id));

function Players({ ids, seats, marionettes }: { ids: string[]; seats: Seat[]; marionettes?: string[] }) {
  if (!ids.length) return null;
  return <ul className="held-players" data-compact={ids.length > 4}>
    {ids.map((id, index) => {
      const seat = player(seats, id);
      const name = seat?.name?.trim();
      const number = seat?.number ?? id;
      return <li key={index}>
        <span className="held-number">{number}<small>号</small></span>
        {name && name !== '玩家' + number && name !== number + '号' && <span className="held-name">{name}</span>}
        {marionettes?.includes(id) && <span className="held-mark">提线木偶</span>}
      </li>;
    })}
  </ul>;
}

function Roles({ ids }: { ids: string[] }) {
  if (ids.length > 6) return <div className="held-role-list">{ids.map(id => roomRoleById(id)?.name ?? id).join('、')}</div>;
  return <ul className="held-roles" data-count={ids.length}>
    {ids.map((id, index) => {
      const role = roomRoleById(id);
      return <li key={index}>
        <RoleIcon role={role} size={144} />
        <strong>{role?.name ?? id}</strong>
      </li>;
    })}
  </ul>;
}

const bySeat = (seats: Seat[]) => (a: string, b: string) =>
  (player(seats, a)?.number ?? Number(a)) - (player(seats, b)?.number ?? Number(b));

function Recognition({ team, seats }: { team: NonNullable<NightInformation['recognition']>; seats: Seat[] }) {
  const { t } = useCopy();
  const demons = team.demonIds ?? (team.demonId ? [team.demonId] : []);
  const demonView = team.audience === 'demon';
  return <>
    {!team.demonOnly && (team.minionIds.length ? <>
      <span>爪牙玩家为</span>
      <Players ids={[...team.minionIds].sort(bySeat(seats))} seats={seats} marionettes={demonView ? team.marionetteIds : undefined} />
    </> : <span>本次未展示爪牙</span>)}
    {!demonView && <div className="held-demons">
      {demons.length ? <>
        <span>{demons.length > 1 ? '恶魔候选为' : '恶魔玩家为'}</span>
        <Players ids={[...demons].sort(bySeat(seats))} seats={seats} />
      </> : <span>{t('本次未展示恶魔')}</span>}
    </div>}
  </>;
}

function Conclusion({ children }: { children: string }) {
  return <strong className="held-conclusion" data-long={children.length > 24}>{children}</strong>;
}

function Count({ children, value, unit }: { children: ReactNode; value: number; unit: string }) {
  return <><span>{children}</span><strong className="held-count">{value} <small>{unit}</small></strong></>;
}

// 只按本条回执解说。除互认名单外，座号和角色均沿用送达顺序。
function result({ info, message, seats, showAbility }: Props): ReactNode {
  const { playerIds, roleId, roleIds, alignment, text } = info;
  const players = <Players ids={playerIds} seats={seats} />;
  const roles = roleId ? [roleId] : roleIds;
  const characters = roles?.length ? <Roles ids={roles} /> : null;
  const faction = alignment === 'evil' ? getCopy().t('邪恶阵营') : getCopy().t('善良阵营');
  if (isAmnesiacInformation(message)) return isGuessFeedback(message) ? <GuessResult message={message} held /> : <Conclusion>{text}</Conclusion>;
  switch (message.type) {
    case 'identity': {
      const role = roomRoleById(roleId);
      return <>
        <span>{info.channel === 'setup' ? '您的身份是' : '您的新身份是'}</span>{characters}
        <span className="held-faction" data-alignment={alignment}>{faction}{role && ' · ' + ROOM_CATEGORY_NAMES[role.category]}</span>
        {showAbility && role?.text && <div className="held-ability">{role.text}</div>}
      </>;
    }
    case 'teamRecognition':
    case 'evilRecognition':
      if (info.recognition) return <Recognition team={info.recognition} seats={seats} />;
      // 军团收到的是同组玩家，不能从通用互认文案中补出其他名单。
      return <><span>与您同组的军团玩家为</span><Players ids={[...playerIds].sort(bySeat(seats))} seats={seats} /></>;
    case 'demonBluffs': return characters
      ? <><span>以下角色不在场，您可以伪装成他们</span>{characters}</>
      : <Conclusion>本次没有可供伪装的角色</Conclusion>;
    case 'demonAmongTwo': return <>
      <span>您今晚查验的玩家是</span>{players}
      <Conclusion>{message.yes ? '他们当中有恶魔' : '他们当中没有恶魔'}</Conclusion>
    </>;
    case 'evilNeighborCount': return <Count value={message.count} unit="名">您两侧最近的存活邻居中<br />邪恶玩家有</Count>;
    case 'evilNeighborPairs': return <Count value={message.count} unit="对">场上相邻的邪恶玩家共有</Count>;
    case 'deadEvilCount': return <Count value={message.count} unit="名">已死亡的玩家中，邪恶玩家有</Count>;
    case 'demonMinionDistance': return <Count value={message.count} unit="步">恶魔与最近的爪牙相距</Count>;
    case 'wokeCount': return <Count value={message.count} unit="名">您选择的玩家中<br />当晚因自身能力醒来的有</Count>;
    case 'jugglerCount': return <Count value={message.count} unit="次">您的公开猜测中，猜对了</Count>;
    case 'abilityMalfunctionCount': return <Count value={message.count} unit="名">自上个黎明起，能力受其他角色影响而未正常生效的玩家有</Count>;
    case 'twoPlayersOneRole': return <>{players}<span>这两名玩家中有一人是</span>{characters}</>;
    case 'dreamerRoles': return <>{players}<span>这名玩家的身份是以下角色之一</span>{characters}</>;
    case 'playerRole': return <>{players}<span>这名玩家的身份是</span>{characters}</>;
    case 'executedRole': return <>{players}<span>今天被处决而死的这名玩家是</span>{characters}</>;
    case 'sameAlignment': return <>{players}<Conclusion>{message.yes ? '他们属于同一阵营' : '他们属于不同阵营'}</Conclusion></>;
    case 'demonKillerAmongTwo': return <>{players}
      <Conclusion>{message.trigger === 'selection' ? '其中一人是选中您的恶魔' : '其中一人是杀死您的恶魔'}</Conclusion></>;
    case 'noblePlayers': return <>{players}<Conclusion>其中恰有一名邪恶玩家</Conclusion></>;
    case 'knightPlayers': return <>{players}<Conclusion>这两人都不是恶魔</Conclusion></>;
    case 'dianxiaoerGuests': return <>{players}<Conclusion>两位熟客中有一人醉酒</Conclusion></>;
    case 'villageIdiotAlignment': return <>{players}<Conclusion>{'这名玩家属于' + faction}</Conclusion></>;
    case 'puzzlemasterDemon': return <><span>您得知的恶魔是</span>{players}</>;
    case 'bountyHunterPlayer': return <><span>您得知的邪恶玩家是</span>{players}</>;
    case 'stewardPlayer': return <><span>您得知的善良玩家是</span>{players}</>;
    case 'bingbiPlayer':
    case 'balloonistPlayer': return <><span>您得知的玩家是</span>{players}</>;
    case 'choirboyDemon': return <><span>杀死国王的恶魔是</span>{players}</>;
    case 'kingKnown': return <><span>国王是</span>{players}</>;
    case 'nightwatchmanKnown': return <><span>守夜人是</span>{players}</>;
    case 'highPriestessPlayer': return <><span>说书人建议您与这名玩家交谈</span>{players}</>;
    case 'nightWake': return <><span>您看到这名玩家醒来</span>{players}</>;
    case 'kingRole': return <><span>您得知仍然存活的角色是</span>{characters}</>;
    case 'tixingguanRole': return <><span>您首次提名的玩家是</span>{characters}</>;
    case 'gudiaoRole': return <><span>本次蛊毒标记移至</span>{characters}</>;
    case 'yishiAnswer': return <>{characters}<Conclusion>{message.yes ? '您声明时，该角色在场' : '您声明时，该角色不在场'}</Conclusion></>;
    case 'abilityGrant': return <><span>{message.direction === 'given' ? '您授予了以下角色的能力' : '您获得了以下角色的能力'}</span>{characters}</>;
    case 'abilityChoice': return <><span>{roomRoleById(message.role)?.name ?? message.role}本次的选择</span>
      {playerIds.length ? players : <Conclusion>未选择玩家</Conclusion>}</>;
    case 'lunaticChoice': return <>
      <Players ids={playerIds.slice(0, 1)} seats={seats} />
      <span>这名玩家是疯子{characters || message.targets.length ? '，本次选择了' : ''}</span>
      {characters ?? <Players ids={playerIds.slice(1)} seats={seats} />}
    </>;
    case 'outsiderRoles': return characters ? <><span>在场的外来者是</span>{characters}</> : <Conclusion>没有外来者在场</Conclusion>;
    case 'fangshiRoles': return characters ? <><span>您得知的在场角色是</span>{characters}</> : <Conclusion>本次未展示在场角色</Conclusion>;
    case 'yinyangshiRoles': return <><span>以下四个角色中有两个在场</span>{characters}</>;
    case 'alignment': return <><span>您的阵营变为</span><Conclusion>{faction}</Conclusion></>;
    case 'alignmentPlayers': return playerIds.length ? <><span>{faction}的玩家为</span>{players}</>
      : <Conclusion>{'本次未展示' + faction + '的玩家'}</Conclusion>;
    case 'madnessAlignment': return <>
      <span>您需疯狂地证明这名玩家属于{message.alignment === 'good' ? getCopy().t('善良') : getCopy().t('邪恶')}{getCopy().t('阵营')}</span>
      {players}<span>直到该能力来源再次行动</span>
    </>;
    case 'shugenjaDirection':
    case 'qintianjianDirection': return <>
      <span>距离您最近的邪恶玩家</span>
      <Conclusion>{message.direction === 'equal' ? '左右两侧距离相同' : message.direction === 'clockwise' ? '在顺时针方向' : '在逆时针方向'}</Conclusion>
    </>;
    case 'generalAdvantage': return <><span>说书人认为当前局势是</span>
      <Conclusion>{message.advantage === 'neither' ? '双方均势' : message.advantage === 'good' ? '善良阵营领先' : '邪恶阵营领先'}</Conclusion></>;
    case 'secretWord': return <><span>您的秘密词是</span><Conclusion>{text}</Conclusion></>;
    case 'langzhongWord': return <><span>您得知的词语是</span><Conclusion>{text}</Conclusion></>;
    case 'secretPhrase': return <><span>您的秘密短语是</span><Conclusion>{text}</Conclusion></>;
    case 'fishermanAdvice': return <><span>说书人给您的建议</span><Conclusion>{text}</Conclusion></>;
    case 'artistAnswer': return <>
      <span>您问的是</span><span className="held-quote">{message.question}</span>
      <Conclusion>{{ yes: '是', no: '否', unknown: '我不知道' }[message.answer]}</Conclusion>
    </>;
    case 'savantStatements': return message.statements.map((statement, index) =>
      <div className="held-statement" key={index}><span>{index === 0 ? '第一条' : '第二条'}</span><Conclusion>{statement}</Conclusion></div>);
    // 已经完整描述条件、时限或结果的消息复用玩家可见文案。
    case 'tableNotice': case 'roleInPlay': case 'madness': case 'abilityState': case 'permanentCaretaker': case 'preacherChosen':
    case 'demonVoted': case 'minionNominated': case 'zhifuDeath': case 'yinlurenHit':
    case 'chongfeiException': case 'heshangTriggered': case 'noExecutionToday':
    case 'noTownsfolk': case 'noOutsiders': case 'noMinions':
      return <>{characters}<Conclusion>{text}</Conclusion></>;
    default: return unhandledInformation(message);
  }
}

export function HeldInformation(props: Props) {
  return <div className="held-info">{result(props)}</div>;
}
