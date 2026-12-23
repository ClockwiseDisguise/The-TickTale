import { useCallback,useEffect,useRef,useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Activity,AppWindow,BookOpen,ChartNoAxesCombined,ChevronDown,ChevronRight,CirclePause,CirclePlay,Dot,
   Ellipsis,FlaskConical,GitFork,KeyRound,Lock,MessagesSquare,Monitor,PanelLeft,Plus,Scale,Square, X } from 'lucide-react'
import { api,focuses,type Snapshot,type Action,viewName,yen } from './model'
import { Status,NewBatch,ControlDialog,Blank } from './parts'
import { Watch } from './watch'
import { Blind,Trends,Versions } from './review'
import { Providers,Samples } from './settings'
import './styles.css'
import './panels.css'

const nav=[
  {key:'watch',title:'对局观测',icon:MessagesSquare},{key:'blind',title:'匿名盲评',icon:Scale},
  {key:'trends',title:'迭代趋势',icon:ChartNoAxesCombined},{key:'versions',title:'策略版本',icon:GitFork},
  {key:'samples',title:'真人样本',icon:BookOpen},{key:'api',title:'API 配置',icon:KeyRound}
]
function App(){
  const [page,setPage]=useState(location.hash.slice(1)||'watch')
  const [snap,update]=useState<Snapshot>()
  const [dialog,open]=useState('')
  const [menu,toggle]=useState(false)
  const [options,more]=useState(false)
  const [notice,toast]=useState('')
  const [online,connect]=useState(true)
  const selected=useRef('')
  const serial=useRef(0)
  const busy=useRef(false)
  const current=nav.find(n=>n.key===page)??nav[0]!
  const refresh=useCallback(async()=>{
    const s=++serial.current
    try{
      const data=await api('state'+(selected.current?'?id='+selected.current:''))
      if(s===serial.current){update(data);connect(true)}
    }catch{if(s===serial.current)connect(false)}
  },[])
  useEffect(()=>{
    void refresh()
    const source=new EventSource('/api/events')
    source.onmessage=()=>void refresh()
    source.onerror=()=>connect(false)
    const onHash=()=>{setPage(location.hash.slice(1));toggle(false);more(false)}
    window.addEventListener('hashchange',onHash)
    return ()=>{source.close();window.removeEventListener('hashchange',onHash)}
  },[refresh])
  useEffect(()=>{if(notice){const t=window.setTimeout(()=>toast(''),4800);return()=>clearTimeout(t)}},[notice])
  const act:Action=async(path,data,message)=>{
    if(busy.current)return false
    busy.current=true
    try{
      const output=await api(path,data)
      if(path==='start'){selected.current=output.id;location.hash='watch'}
      if(message||output.message)toast(message||output.message)
      await refresh()
      return true
    }catch(error){
      const msg=error instanceof Error?error.message:'未完成操作'
      if(dialog||['provider','sample','test','remove'].includes(path)){
        const el=document.querySelector('dialog[open] .dialog-body')
        if(el){
          let a=el.querySelector<HTMLElement>('.error-msg')
          if(!a){a=document.createElement('p');a.className='error-msg';a.role='alert';el.appendChild(a)}
          a.textContent=msg;a.scrollIntoView({block:'nearest'})
          return false
        }
      }
      toast(msg);return false
    }finally{busy.current=false}
  }
  if(!snap)return <div className="loading"><FlaskConical/>{online?'正在打开本机实验室':'无法连接，请确认本机实验室正在运行'}<button onClick={refresh}>重新连接</button></div>
  const b=snap.batch
  const isActive=snap.active&&snap.active===b?.id
  const scope=page!=='samples'&&page!=='api'
  const left=b?.pairs.filter(p=>p.ready&&!p.review).length??0
  const pick=(value:string)=>{selected.current=value;more(false);void refresh()}
  const create=<button className="primary" disabled={!!snap.active||!online} onClick={()=>open('new')}><Plus/>新建批次</button>
  const control=(action:string)=>act('control',{id:b?.id,action})
  return <div className="shell">
    {menu&&<button className="backdrop" aria-label="关闭菜单" onClick={()=>toggle(false)}/>}
    <aside className={'sidebar '+(menu?'show':'')}>
      <div className="brand"><img src="/icon.webp" alt=""/><div><div>TickTale</div><strong>发言实验室</strong></div></div>
      <nav>
        {nav.map(({title,key,icon:Icon},i)=><div key={key}>
          {(i===0||i===4)&&<small className="category">{i?'资源管理':'实验工作区'}</small>}
          <a href={'#'+key} aria-current={current.key===key?'page':undefined} onClick={()=>toggle(false)}><Icon/>{title}
            {key==='blind'&&left>0?<em>{left}</em>:null}</a>
        </div>)}
      </nav>
      <div className="side-bottom">
        <div><Monitor/>本机服务 <span className={online?'connected':'red'}><Dot/>{online?'在线':'断开'}</span></div>
        <small>{snap.allowNetwork?'外部调用需确认':snap.canTest?'仅手动测试接口':'离线锁定'}　·　{snap.revision.slice(0,7)}</small>
      </div>
    </aside>
    <main>
      <header className="top">
        <button className="icon menu-button" aria-label="打开菜单" onClick={()=>toggle(true)}><PanelLeft/></button>
        <h1>{current.title}</h1>
        <span className="mode">{snap.allowNetwork?<Activity/>:<Lock/>}{snap.allowNetwork?'允许外部连接':snap.canTest?'仅接口测试':'离线模式'}</span>
        <div className="actions">{snap.active&&!isActive?<button onClick={()=>{pick('');location.hash='watch'}}><AppWindow/>返回运行批次</button>:null}{create}</div>
      </header>
      {!online&&<div className="notice warning">服务连接中断。显示的是上次收到的记录。<button onClick={refresh}>重新连接</button></div>}
      {b&&(scope||isActive)&&<section className="batch">
        <div className="batch-title"><div className="row">
          <div className="pick"><select aria-label="切换批次" value={b.id} onChange={e=>pick(e.target.value)}>
            {snap.batches.map(r=><option key={r.id} value={r.id}>{viewName(r)}</option>)}</select><ChevronDown/></div>
          <Status value={b.status}/></div>
          <small>{b.mode==='live'?b.model+' · 反重力盲评':'脚本发言 · 规则评估'}　/　{focuses[b.focus]}</small>
        </div>
        <div className="progress">
          <div>对局进度 <b>{b.games.filter(g=>g.status==='completed').length} <small>/ {b.maxGames} 局</small></b></div>
          <div className="segments">{Array.from({length:b.maxGames},(_,i)=><i key={i} className={b.games[i]?.status}/>)}</div>
        </div>
        <div className="budget"><span>已用 <b>{yen(b.spent)}</b> / {yen(b.budget)}</span><small>在途预留 {yen(b.reserved)}</small></div>
        {isActive?<div className="run-buttons">
          <button disabled={b.status==='stopping'} onClick={()=>control(b.status==='paused'?'resume':'pause')}>{b.status==='paused'?<><CirclePlay/>继续</>:<><CirclePause/>暂停</>}</button>
          <button aria-label="停止批次" title="立即停止" className="icon red" onClick={()=>open('stop')}><Square/></button>
          <button aria-label="更多控制" className="icon" onClick={()=>more(!options)}><Ellipsis/></button>
          {options&&<div className="popover">
            <button onClick={()=>{more(false);open('limits')}}>调整限额</button>
            <button onClick={()=>{more(false);open('focus')}}>指定下一轮方向</button>
            <button onClick={()=>{more(false);void control('drain')}}>跑完本组后停止</button>
          </div>}
        </div>:<div className="batch-end">
          {page==='blind'?<button onClick={()=>location.hash='trends'}>查看趋势<ChevronRight/></button>:
            <button onClick={()=>location.hash='blind'}>查看盲评<ChevronRight/></button>}
        </div>}
      </section>}
      {b&&scope&&(b.invalidated||b.status==='failed'||b.status==='interrupted'||b.drain&&isActive)&&
        <p className="warning">{b.invalidated?'参考样本已被剔除，建议重新对照。':isActive?'本组结束后将停止派单。':b.reason}</p>}
      <div className={'content '+(current.key==='watch'?'live-view':'')} key={b?.id+'-'+current.key}>
        {page==='api'?<Providers snap={snap} act={act}/>:page==='samples'?<Samples snap={snap} act={act}/>:
          !b?<Blank title="开始第一组对照" detail="同一个八人开局，分别运行基线和候选策略。离线演练不会产生模型费用。" action={create}/>:
            page==='blind'?<Blind b={b} act={act}/>:page==='trends'?<Trends b={b} review={()=>location.hash='blind'}/>:
            page==='versions'?<Versions b={b} act={act}/>:<Watch b={b} act={act}/>}
      </div>
    </main>
    {dialog==='new'?<NewBatch snap={snap} act={act} close={()=>open('')}/>:dialog&&b?<ControlDialog kind={dialog} b={b} act={act} close={()=>open('')}/>:null}
    {notice&&<div className="toast" role="status">{notice}<button className="icon" onClick={()=>toast('')}><X/></button></div>}
  </div>
}
createRoot(document.getElementById('root')!).render(<App/>)
