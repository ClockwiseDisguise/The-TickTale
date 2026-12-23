import { buildUI,serve } from './server.mjs';
import { parseArgs } from 'node:util';

const {values}=parseArgs({options:{'enable-external':{type:'boolean'},port:{type:'string',default:'5196'}}});
const files=await buildUI();
const arena=async options=>(await import('./arena.ts')).runArena(options);
const probes=async options=>(await import('./arena.ts')).runProbes(options);
const app=await serve({port:Number(values.port),files,arena,probes,pace:85,allowNetwork:!!values['enable-external']});
console.log('The TickTale · AI 发言实验室  '+app.origin+'  '+(values['enable-external']?'外部连接可用，需逐项确认':'离线锁定'));
async function close(){await app.close();process.exit(0)}
process.once('SIGINT',close);
process.once('SIGTERM',close);
