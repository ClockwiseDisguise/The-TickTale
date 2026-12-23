import { useEffect,useRef, useState, type ReactNode } from 'react'
import { Check, CirclePlus, ShieldCheck, X } from 'lucide-react'
import { focuses, type Batch,type PanelProps, status, yen, viewName } from './model'

export function Dialog({title,children,close}:{title:string,children:ReactNode,close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close()},[])
  return <dialog ref={ref} onCancel={close} onClick={e=>{if(e.target===ref.current)close()}}>
    <div className="dialog-body"><header><h2>{title}</h2><button type="button" className="icon" aria-label="关闭" onClick={close}><X/></button></header>
      {children}</div></dialog>
}
export function Status({value}:{value:string}){return <span className={'status '+value}><i/>{status[value]}</span>}
export function Blank({title,detail,action}:{title:string,detail:string,action?:ReactNode}){
  return <div className="blank"><div className="seal">时</div><h3>{title}</h3><p>{detail}</p>{action}</div>
}
export function Direction({batch}:{batch?:Batch}){
  return <>
    <label>优化方向<select name="focus" defaultValue={batch?.focus}>{Object.entries(focuses).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    <label>研究问题 <small>选填</small><input name="goal" maxLength={150} defaultValue={batch?.goal} placeholder="例如：为什么昨天没投，今天却主动提名？"/></label>
  </>
}
export function Limits({batch}:{batch?:Batch}){
  return <div className="two">
    <label>最多对局数<input name="maxGames" type="number" defaultValue={batch?.maxGames??4} min={batch?Math.max(2,batch.pairs.length*2):2} max="40" step="2" required/></label>
    <label>批次预算（元）<input name="budget" type="number" defaultValue={batch?batch.budget/100:10} min="0.01" max="10000" step="0.01" required/></label>
  </div>
}
export function NewBatch({snap,act,close}:{close:()=>void}&PanelProps){
  const [live,setLive]=useState(false)
  const b=snap.batch
  const available=snap.profiles.filter(p=>p.hasKey&&p.inputPrice&&p.outputPrice)
  return <Dialog title="新建实验批次" close={close}><form onSubmit={async e=>{
    e.preventDefault()
    const f=new FormData(e.currentTarget)
    if(await act('start',{...Object.fromEntries(f),mode:live?'live':'offline',budget:Math.round(Number(f.get('budget'))*100),
      seed:Number(f.get('seed'))||undefined,minutes:Number(f.get('minutes')),maxGames:Number(f.get('maxGames')),
      subscription:f.has('accept'),confirm:f.has('accept')},'已创建实验批次'))close()
  }}>
    <div className="toggles"><button type="button" className={!live?'selected':''} onClick={()=>setLive(false)}>离线演练</button>
      <button type="button" className={live?'selected':''} disabled={!snap.allowNetwork} onClick={()=>setLive(true)}>真实模型</button></div>
    <p className="hint">{live?'每组先生成策略并做六道短测，达标才开两局。每组最多调用一次 Codex、三次反重力，另计模型接口费用。':'八人《暗流涌动》 · 脚本发言与规则评估，不调用外部模型。每组六道短测、两局同种子对照。'}</p>
    <label>批次名称<input name="name" maxLength={48} defaultValue="八人暗流涌动" required/></label>
    <div className="two">
      <label>起始策略<select name="from"><option value="">当前项目基线</option>
        {b&&!b.invalidated&&b.best!=='v0'&&<option value={b.id}>{viewName(b)} · {b.best.toUpperCase()}</option>}</select></label>
      <label>开局种子 <small>留空随机</small><input name="seed" type="number" min="1" max="99999999" placeholder="同种子可复测"/></label>
    </div>
    <Direction/>
    <Limits/>
    <label>最长运行时间（分钟）<input name="minutes" type="number" min="1" max="1440" defaultValue={live?480:30} required/></label>
    {live&&<>
      <label>玩家和说书人接口<select required name="profile"><option value="">选择配置了密钥和单价的接口</option>
        {available.map(p=><option key={p.id} value={p.id}>{p.name} · {p.model}</option>)}</select></label>
      <label>反重力 CLI 评委模型<input required name="judgeModel" maxLength={128} placeholder="填写 agy 支持的模型 ID"/></label>
      <p className="warning">预算按配置单价预估，真实账单以供应商为准。CLI 用量另计。公开对话交给 agy，判词用于 Codex 优化。真实实验仅用于开发对照。</p>
      <label className="check"><input required name="accept" type="checkbox"/>已确认两项 CLI 仅用订阅额度、不自动扣款，允许本批调用外部模型。</label>
    </>}
    <p className="hint">预算不足或连续两组未提升即停止。实验不会合入代码或上线。</p>
    <footer><button type="button" onClick={close}>取消</button><button className="primary"><CirclePlus/>{live?'确认并启动真实对照':'启动离线批次'}</button></footer>
  </form></Dialog>
}
export function ControlDialog({kind,b,act,close}:{kind:string,b:Batch,act:PanelProps['act'],close:()=>void}){
  const titles:Record<string,string>={limits:'修改批次限额',focus:'指定下一轮方向',stop:'立即停止这批实验？'}
  return <Dialog title={titles[kind]!} close={close}>
    <form onSubmit={async e=>{
      e.preventDefault()
      const f=new FormData(e.currentTarget)
      if(await act('control',{id:b.id,action:kind,...Object.fromEntries(f),...(kind==='limits'&&{
        budget:Math.round(Number(f.get('budget'))*100),maxGames:Number(f.get('maxGames'))})}))close()
    }}>
      {kind==='limits'?<><Limits batch={b}/><p>已占用 {yen(b.spent+b.reserved)}。剩余单局不能单独开局。</p></>:kind==='focus'?<><Direction batch={b}/><p>从下一组开始生效。离线模式记录问题并应用预设策略，真实模式会把问题交给 Codex。</p></>:<p>已完成的对照和进度会保留。中断局无法续跑，已发送的请求可能仍需结算。</p>}
      <footer><button type="button" onClick={close}>取消</button><button className={kind==='stop'?'danger':'primary'}><Check/>{kind==='stop'?'确定停止':'保存'}</button></footer>
    </form>
  </Dialog>
}
export function LockNotice(){return <div className="notice"><ShieldCheck/>离线锁已开启。可保存测试配置，外部调用已禁用。</div>}
