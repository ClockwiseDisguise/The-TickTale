import { useState,useEffect,useRef } from 'react'
import { ArrowDown,Bookmark,ChevronDown,ListFilter,MessagesSquare,Radio,Timer, X } from 'lucide-react'
import { type Batch,type EventRow,type Game, type Action,clock,elapsed,pad } from './model'
import { Blank,Dialog,Status } from './parts'

export function Face({seat}:{seat:number}){
  return <img alt="" className="face" src={'/persona-avatar/'+seat+'.jpg'} loading="lazy"/>
}
export function Transcript({events,blind=false,pin,marked,offset=0,compact=false}:{
  events:EventRow[],blind?:boolean,pin?:(index:number)=>void,marked?:Set<number>,offset?:number,compact?:boolean
}){
  return <div className={compact?'transcript compact':'transcript'}>{events.map((event,j)=>{
    const i=j+offset
    if(event.kind!=='speech')return <div key={i} className={'line '+event.kind}><span>{event.text}</span></div>
    return <article key={i} className={marked?.has(i)?'pinned':''}>
      <Face seat={event.seat!}/><div className="speech">
        <header><strong>{event.seat} 号</strong>{!blind&&<time>{elapsed(event.at)}</time>}
          {pin&&<button className={'icon bookmark '+(marked?.has(i)?'marked':'')} title={marked?.has(i)?'查看标注':'标注发言'} onClick={()=>pin(i)}><Bookmark/></button>}
        </header>
        <p>{event.text}</p>
      </div>
    </article>
  })}</div>
}
function Dial({events,seat,filter}:{events:EventRow[],seat:number,filter:(seat:number)=>void}){
  const speech=events.filter(e=>e.kind==='speech')
  const last=speech.at(-1)?.seat
  return <section className="panel table-panel">
    <header className="pane-title"><h3>圆桌席位</h3><small>{seat?<button className="link" onClick={()=>filter(0)}>查看全桌</button>:'点击筛选发言'}</small></header>
    <div className="dial">
      <svg viewBox="0 0 260 260" aria-hidden="true">
        <circle cx="130" cy="130" r="99"/><circle cx="130" cy="130" r="79"/><circle cx="130" cy="130" r="67"/>
        {Array.from({length:60},(_,i)=><path key={i} d={i%5?'M130 55v3':'M130 54v7'} transform={'rotate('+6*i+' 130 130)'} className={i%5?'tick':'hour'}/>)}
      </svg>
      <div className="dial-total"><strong>{seat?speech.filter(e=>e.seat===seat).length:speech.length}</strong>
        <span>{seat?seat+' 号':'全桌'}发言</span></div>
      {Array.from({length:8},(_,i)=>{
        const n=i+1,angle=Math.PI*i/4
        const count=speech.filter(e=>e.seat===n).length
        const dead=events.filter(e=>e.seat===n&&(e.kind==='death'||e.text.includes('复活'))).at(-1)?.kind==='death'
        return <button key={i} title={n+' 号 · '+count+' 条公聊'+(dead?' · 已死亡':'')} aria-label={'筛选 '+n+' 号发言'} aria-pressed={seat===n}
          style={{left:(50+38*Math.sin(angle))+'%',top:(50-38*Math.cos(angle))+'%'}}
          onClick={()=>filter(seat===n?0:n)} className={'chair '+((seat||last)===n?'lit ':'')+(dead?'dead':'')}>
          <Face seat={n}/><span>{n}</span>
        </button>
      })}
    </div>
    <div className="dial-legend"><span><i/>最近发言</span><span><i/>已死亡</span></div>
  </section>
}
export function Watch({b,act}:{b:Batch,act:Action}){
  const [which,select]=useState('')
  const [kind,filter]=useState('all')
  const [seat,choose]=useState(0)
  const [day,setDay]=useState(0)
  const [pin,mark]=useState<{game:Game,index:number}|null>(null)
  const [follow,live]=useState(true)
  const scroll=useRef<HTMLDivElement>(null)
  const game=b.games.find(g=>g.id===which)??b.games.at(-1)
  const events=game?.events??[]
  const marked=new Set(b.pinned.filter(p=>p.game===game?.id).map(p=>p.index))
  const current=events.filter(e=>e.kind==='phase').at(-1)
  const days=[...new Set(events.map(e=>e.day).filter(n=>n>0))]
  const indexList=events.map((e,i)=>({e,i})).filter(({e,i})=>
    (!day||e.day===day)&&(!seat||e.seat===seat)&&
    (kind==='all'||(kind==='saved'?marked.has(i):kind==='vote'?['nomination','vote','action','death'].includes(e.kind):e.kind==='speech')))
  useEffect(()=>{if(scroll.current && game?.status==='running' && follow)scroll.current.scrollTop=scroll.current.scrollHeight},[events.length,follow,game?.status])
  useEffect(()=>{if(scroll.current)scroll.current.scrollTop=0;setDay(0);choose(0);live(true)},[game?.id])
  return <div className="watch">
    <section className="panel stream">
      <div className="stream-head">
        <div className="head-group"><MessagesSquare className="gold"/><h3>公开发言</h3>
          {game&&<div className="pick"><select aria-label="切换对局" value={which} onChange={e=>select(e.target.value)}>
            <option value="">最新 · 第 {game.number} 局</option>
            {b.games.map(g=><option key={g.id} value={g.id}>第 {g.number} 局 · {g.version.toUpperCase()}</option>)}
          </select><ChevronDown/></div>}
        </div>
        {game&&<span className="muted game-info">第 {game.pair} 组 · {game.version.toUpperCase()} <Status value={game.status}/></span>}
      </div>
      <div className="filters">
        <div className="tabs">{[['all','全部'],['speech','发言'],['vote','提名与票型'],['saved','标注 '+marked.size]].map(([key,name])=>
          <button className={kind===key?'on':''} key={key} onClick={()=>{filter(key!);live(false)}}>{name}</button>)}</div>
        <div className="pick"><ListFilter/><select aria-label="按天筛选" value={day} onChange={e=>{setDay(+e.target.value);live(false)}}>
          <option value={0}>全部天数</option>{days.map(d=><option key={d} value={d}>第 {d} 天</option>)}</select>
        </div>
      </div>
      {seat!==0&&<div className="subset"><button className="link" onClick={()=>choose(0)}>查看 {seat} 号 <X/></button></div>}
      <div ref={scroll} className="feed" onScroll={e=>{const el=e.currentTarget;if(game?.status==='running')live(el.scrollHeight-el.scrollTop-el.clientHeight<48)}}>
        {indexList.length?indexList.map(({e,i})=>
          <Transcript key={i} events={[e]} offset={i} marked={marked} pin={index=>mark({game:game!,index})}/>):
          <Blank title={!events.length?'等待开局':'这一页暂时没有记录'} detail={!events.length?'引擎就绪后会自动显示对局进度。':kind==='saved'?'点击发言右侧的书签，留下你的观察。':'换个筛选条件试试。'}/>}
      </div>
      <footer className="stream-foot"><span><Timer/> {elapsed(events.at(-1)?.at??0)} · {current?.text??'准备中'}</span>
        {game?.status==='running'&&!follow?<button className="link" onClick={()=>{live(true);filter('all');choose(0);setDay(0);select('')}}><ArrowDown/>回到最新</button>
        :<small>{game?'种子 '+game.seed:''}</small>}</footer>
    </section>
    <aside className="watch-side">
      <Dial events={events} seat={seat} filter={n=>{choose(n);filter('speech');setDay(0);live(false)}}/>
      <section className="panel activity"><header className="pane-title"><h3>实验动态</h3><Radio/></header>
        <div className="log">{b.log.map((item,i)=><div key={pad(i)}><time>{clock(item.at)}</time><span>{item.text}</span></div>)}</div>
      </section>
    </aside>
    {pin&&<Dialog title="标注发言" close={()=>mark(null)}><form onSubmit={async e=>{
      e.preventDefault()
      if(await act('control',{id:b.id,action:'pin',game:pin.game.id,index:pin.index,note:new FormData(e.currentTarget).get('note')}))mark(null)
    }}>
      <blockquote>{pin.game.events[pin.index]?.text}</blockquote>
      {marked.has(pin.index)?<p>{b.pinned.find(p=>p.index===pin.index&&p.game===pin.game.id)?.note||'已收藏这句话。'}</p>:
        <label>你的观察<textarea name="note" maxLength={150} rows={3} placeholder="哪里很像真人？哪句话让你出戏？"/></label>}
      <footer><button type="button" onClick={()=>mark(null)}>关闭</button><button className="primary">{marked.has(pin.index)?'移除标注':'保存标注'}</button></footer>
    </form></Dialog>}
  </div>
}
