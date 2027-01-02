import type { RuleArticle } from '@ticktale/content/knowledge/full';

// Original explanations for this client. Reference pages are linked in the reader.
const articles = {
  rules: {
    title: 'How to play',
    sections: [
      ['Before the first night',
        'One player runs the game as the Storyteller. Everyone else takes a seat in a circle. Read the script together. It lists possible characters, not necessarily the ones in this game.',
        'The Storyteller checks the distribution for the number of players, applies setup changes, then deals a secret character to each player. Townsfolk and Outsiders usually start good. Minions and Demons usually start evil. Your alignment determines which team you want to win.'],
      ['Night',
        'Only act when prompted. At the table, close your eyes and follow the Storyteller’s silent instructions. Online, open your character panel. Select the required players or characters and confirm the choice. The Storyteller follows night order, resolves effects and delivers information privately.',
        'The first night has its own order. In a standard game with at least seven players the evil team learns who their allies are and the Demon receives three characters to bluff as. Small games and certain characters change these introductions.',
        'At dawn the Storyteller announces deaths and returns to life without generally revealing the characters or the causes. A night with no announced deaths can have several explanations.'],
      ['Discussion and claims',
        'Talk to the group or compare clues privately. Anyone may lie about their character, information or motives. Decide which claims to trust and who should be executed. Use the appropriate public action for a character whose ability requires a public statement.'],
      ['Nominations',
        'Normally only a living player can nominate, and they can do so once each day. A player can be nominated only once that day. You can nominate yourself or a dead player. The accuser and the nominee should each have a chance to speak.',
        'Once nominations open, choose a seat and confirm. After the discussion the Storyteller starts the vote. A nomination can itself trigger an ability before the vote.'],
      ['Voting',
        'The count starts after the nominee and proceeds clockwise, ending at the nominee. Your hand must be raised when your vote is counted. Living players can vote on any number of nominations. A dead player normally has one vote left for the rest of the game.',
        'A nomination needs at least half the living players, rounded up. With seven alive it takes four votes. If someone already has five votes, a new tally of five creates a tie. Six puts the new nominee on the block. A smaller tally cannot displace the leader.'],
      ['Execution and death',
        'At the end of nominations, execute the unique leader who reached the threshold. A tie for the lead or no qualifying tally means no execution. Normally only one execution occurs per day.',
        'An execution and a death are distinct events. A protected player can survive execution. A dead player can still talk, share information and win with their team. They normally lose their ability, cannot nominate and have one remaining vote.'],
      ['Winning',
        'Normally good wins when no living Demon remains. Evil wins when only two players remain alive with a Demon still alive. Travellers do not count towards this living-player win condition. Check character exceptions before declaring the result.',
        'If good and evil simultaneously meet their win conditions, good normally wins. A special condition can change whether a win is possible or which team receives it. Review the Grimoire together after the result.'],
      ['Playing online',
        'Timers and the order of screens help the Storyteller run the game. A pending ruling, private response or public claim can pause the normal flow. Watch for a confirmation before moving on. The log only shows events your current perspective is allowed to see.'],
    ],
  },
  details: {
    title: 'Rules in detail',
    sections: [
      ['Which rule applies?',
        'Start with the ordinary rules, then apply the characters in this game. A character’s explicit exception can override an ordinary restriction. Check the script for jinxes, which explain how specific pairs of characters interact. Ask the Storyteller privately if a choice could expose hidden information.'],
      ['Character, type and alignment',
        'A character is the role on a token. Its type is Townsfolk, Outsider, Minion, Demon or Traveller. Alignment is good or evil. A good Minion can exist. Changing character does not automatically change alignment, and changing alignment does not grant a new ability.',
        'A player who changes character normally loses the former ability and gains a fresh instance of the new one. Follow the new ability’s timing. The Storyteller informs a player of their own changes unless a rule explicitly conceals them.'],
      ['Registration',
        'When an ability checks a player, it may see something different from that player’s actual character, type or alignment. Registration changes what that interaction sees. It does not transfer abilities or change teams.',
        'For example, a Recluse can register as a Demon to a Slayer and die from the shot. That same Recluse can register as good to an Empath. Decide each permitted registration separately and record the result that actually applied.'],
      ['Using an ability',
        'A choice is not a guarantee that its effect happens. Check valid targets when the choice is made. At resolution consider the order of events, protection, interference and whether the ability works. A once-per-game choice can be spent even when the effect fails.',
        'A first-night instruction normally applies when a player first gains that character. A night marked with an asterisk skips the first night of the game. When effects occur at the same time the Storyteller determines their order subject to any explicit instructions.'],
      ['Drunkenness and poisoning',
        'Sober is the opposite of drunk. Healthy is the opposite of poisoned. A player can be both drunk and poisoned. Removing one condition does not remove the other. Neither condition changes the character token or alignment.',
        'A drunk or poisoned player normally has no working ability. Continue the expected routine so that the condition stays hidden. Accept the player’s choices, but do not let the disabled ability cause its normal effects. Information can be correct or incorrect unless another rule imposes a restriction.',
        'For example, a poisoned Monk still chooses a player. The Demon can kill that player if nothing else protects them. A poisoned information role can receive an accurate number, so an accurate answer alone does not establish that the player was healthy.',
        'The Vortox is different. Information produced by Townsfolk abilities must be false while its effect applies. Giving an arbitrary answer that happens to be true is insufficient.'],
      ['Life, death and protection',
        'Death normally removes an ability immediately. Abilities triggered by death, and abilities explicitly active after death, are exceptions. Dying does not change your alignment. A resurrected player is alive again and normally has a fresh use of their character’s ability.',
        'Protection can be limited by cause or time. Being safe from the Demon does not make you safe from an Assassin, a vote or every night death. An attack that fails to kill is still an attempted attack.'],
      ['Madness',
        'Madness asks someone to make a genuine effort to convince others of something. It is judged from what they do and say in context. A particular sentence is not a magic formula, and the audience does not have to believe the claim.',
        'A player may choose to break madness and risk the stated consequence. The Storyteller decides whether a discretionary consequence happens. For example, announcing that a Cerenovus forced your claim can undermine the required effort.'],
      ['Travellers and exile',
        'A Traveller’s character is public, but their alignment can be secret. They count for ordinary voting thresholds while alive. Exile is a separate process from nomination and execution. Dead players may support exile without spending their remaining vote.'],
      ['Rulings at the table',
        'Keep hidden causes private. Record which player acted, which ability was actually used and what the recipient learnt. Explain unusual interactions after the game so players can distinguish a false reading from a changed character or alignment.'],
    ],
  },
  guide: {
    title: 'Player and Storyteller manual',
    sections: [
      ['Sign in or play as a guest',
        'Use an account to keep a profile and saved games. A guest can choose a display name and join an available room. Use the language selector in the header to switch languages. The browser remembers that preference.'],
      ['Find your game',
        'In the lobby, choose online play to create or join a room. You can also open the character wiki, practise in the simulator or run a game in person. The account menu opens settings, friends and your profile.'],
      ['Create a room',
        'Enter a room name, choose an optional password and create the room. Share the six-digit room number or an invitation with your group. Treat a password-free invitation like a key. Reset it if you no longer want that link to work.'],
      ['Join and take a seat',
        'Follow a shared link or enter the room number. Enter the password when prompted. Choose an empty seat to play. An unseated spectator sees public information only. The host can manage membership and select the Storyteller.'],
      ['Prepare the Grimoire',
        'As Storyteller, choose a script and set the number of seats. Check the player distribution, setup changes and any conflicts. Assign characters manually or randomise, review the result and deal. Make sure each player can see only their own character.'],
      ['Follow the action queue',
        'Use the character tabs to find an action. Previous and Next move through that action’s steps. Select a player on the table or a character from the list, review the choice and confirm. Use Current action to return after reviewing an earlier card.',
        'A private information card separates the result to be sent from any Storyteller-only explanation. Resolve registration or impairment first. Check the recipient and preview before sending. Finish any pending actions before confirming dawn.'],
      ['Play your character',
        'Read your private character panel and wait for an available action. A required choice shows how many targets are still needed. Review the selected seats in order before submitting. Use the timeline to check earlier information without resubmitting.'],
      ['Speak and vote',
        'Check the destination before sending a message. A room message is public. A private conversation goes to the selected participant. For voice, grant microphone access when requested and check the current channel and mute control.',
        'Make nominations and public claims in their own panels. During a vote, raise or lower your hand before the count reaches you. If you are dead, check the remaining-vote confirmation carefully.'],
      ['Connection and return',
        'When disconnected, wait for the room to synchronise before trying another action. Check whether your last choice was accepted. If an unfinished room is available, use the return option in the lobby. Leaving a room and closing it for everyone are different actions.'],
      ['Results and records',
        'After the game, review the winning team, characters and event sequence. Use the game log export where available. Account holders can check past games and statistics on their profile. Privacy settings control who can see these details.'],
      ['Practice and in-person play',
        'In the simulator, use the different perspectives to rehearse choices and outcomes. For an in-person game, keep the Grimoire private, record what players choose, show only the intended messages and return to the current step.'],
      ['Friends and preferences',
        'Search by username or display name, send a friend request and check invitations. Settings include appearance, reduced motion, privacy and account controls. A display name is separate from the sign-in name.'],
      ['Script workshop',
        'Create or import a script. Select characters, inspect the player distribution, arrange the order, then preview the sheet. Save locally or to your account where available. Clearing site data removes local drafts. A script ID identifies a saved script, not a room.'],
    ],
  },
};

export function englishArticle(source: RuleArticle): RuleArticle {
  const { title, sections } = articles[source.id];
  const blocks: RuleArticle['blocks'] = [];
  for (const [heading, ...paragraphs] of sections) {
    blocks.push({ kind: 'heading', level: 2, text: heading! });
    for (const text of paragraphs) blocks.push({ kind: 'p', text });
  }
  return { ...source, title, summary: sections[0]![1]!, blocks };
}
