import { expect,it } from 'vitest';
import { projectInformationMessage } from '../src/storyteller/prompts/information.js';

it('projects only the Balloonist notification fields from trusted storyteller metadata',()=>{
  expect(projectInformationMessage({type:'balloonistPlayer',player:{seat:2,role:'imp',team:'demon'},previousType:'minion'}))
    .toEqual({type:'balloonistPlayer',player:{seat:2}});
});
