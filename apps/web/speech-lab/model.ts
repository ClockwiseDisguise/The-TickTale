export type EventRow={kind:string,day:number,seat?:number,target?:number,text:string,at:number,voters?:number[]}
export type Game={id:string,number:number,version:string,status:string,day:number,seed:number,pair:number,events:EventRow[],requests?:number}
export type Version={id:string,focus:string,guide:string,hypothesis:string,parent?:string,rejected?:boolean,digest?:string}
type Metrics={messages:number,speakers:number,repeats:number,questions:number,replies:number,replyRate:number|null}
export type Verdict={choice:string,reason:string,evidence:{side:'left'|'right',index:number,note:string}[],left:Metrics,right:Metrics,
  reference?:{games:number,measured:number,replyRate:number|null}}
export type Pair={id:string,number:number,seed:number,base:string,candidate:Version,ready:boolean,leftId:string,rightId:string,
  baseGame:string,candidateGame:string,consistent?:boolean,winner?:string,review?:{choice:string,winner:string,note:string},
  leftBase?:boolean,report?:Verdict,reverse?:string,hash?:string}
export type Batch={id:string,seq:number,revision:string,name:string,focus:string,seed:number,goal:string,mode:string,status:string,reason:string,
  trials?:{version:string,changed:number,pass:boolean,cases:{title:string,prefix:EventRow[],a:EventRow[],b:EventRow[]}[],votes?:{winner:string,reason:string}[]}[],
  maxGames:number,budget:number,spent:number,reserved:number,created:number,ended?:number,profile?:string,model?:string,judgeModel?:string,
  deadline:number,cli:{agy:number,codex:number},calls:number,log:{at:number,text:string}[],games:Game[],pairs:Pair[],versions:Version[],best:string,
  pinned:{game:string,index:number,note:string}[],sampleIds:string[],freeze?:boolean,drain?:boolean,invalidated?:boolean}
export type Profile={id:string,name:string,url:string,model:string,hasKey:boolean,inputPrice:number|null,outputPrice:number|null}
export type Sample={id:string,title:string,bvid:string,accepted:boolean,excluded:boolean,group:string,count:number,reason:string,events?:EventRow[]}
export type Snapshot={active?:string,revision:string,testing:boolean,allowNetwork:boolean,canTest:boolean,batches:Pick<Batch,'id'|'name'|'seq'|'status'>[],
  batch:Batch|null,profiles:Profile[],samples:Sample[],tests:{created:number,spent:number,reserved:number,status:string,budget:number,
    model?:string,message?:string,usage?:{prompt_tokens:number,completion_tokens:number}}[]}
export type Action=(path:string,data:object,notice?:string)=>Promise<boolean>
export type PanelProps={snap:Snapshot,act:Action}
export const focuses:Record<string,string>={auto:'自动选题',reply:'点名回应',memory:'跨日记忆',style:'座位辨识'}
export const status:Record<string,string>={running:'运行中',stopping:'正在停止',paused:'已暂停',stopped:'已停止',failed:'未完成',completed:'已完成',interrupted:'中断'}
export const choices:Record<string,string>={left:'更喜欢左桌',right:'更喜欢右桌',tie:'差不多',both_bad:'两边都差',unknown:'证据不足'}
export const result:Record<string,string>={candidate:'候选胜',base:'基线胜',tie:'平局',unknown:'需复核',both_bad:'都不好'}
export const pad=(n:number)=>String(n).padStart(2,'0')
export const yen=(n:number)=>'¥'+(n/100).toFixed(2)
export const clock=(n:number)=>new Date(n).toLocaleTimeString('zh-CN',{hour12:false})
export const elapsed=(n:number)=>pad(Math.floor(n/60000))+':'+pad(Math.floor(n/1000)%60)
export const pct=(n:number|null|undefined)=>n==null?'—':Math.round(n*100)+'%'
export const viewName=(b:Pick<Batch,'seq'|'name'>)=>'#'+String(b.seq).padStart(3,'0')+'  '+b.name
export async function api(path:string,data?:object){
  const r=await fetch('/api/'+path,data?{method:'POST',headers:{'content-type':'application/json','x-lab-action':'1'},body:JSON.stringify(data)}:{})
  const value=await r.json()
  if(!r.ok)throw new Error(value.error)
  return value
}
