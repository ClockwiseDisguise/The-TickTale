import { buildUI,serve } from './server.mjs';
import { parseArgs } from 'node:util';

const {values}=parseArgs({options:{'enable-external':{type:'boolean'},'enable-tests':{type:'boolean'},port:{type:'string',default:'5196'}}});
const files=await buildUI();
const arena=async options=>(await import('./arena.ts')).runArena(options);
const probes=async options=>(await import('./arena.ts')).runProbes(options);
const allowNetwork=!!values['enable-external'],allowTests=!!values['enable-tests'];
const app=await serve({port:Number(values.port),files,arena,probes,pace:85,allowNetwork,allowTests});
console.log('The TickTale · AI 发言实验室  '+app.origin+'  '+(allowNetwork?'外部连接可用，需逐项确认':allowTests?'仅允许手动测试接口':'离线锁定'));
async function close(){await app.close();process.exit(0)}
process.once('SIGINT',close);
process.once('SIGTERM',close);
