import { useState } from 'react'
import { ArrowRight,Download, Eye, GitFork, MessageCircle, Snowflake, X } from 'lucide-react'
import { choices,focuses,pct,result,type Action,type Batch,type EventRow,type Pair } from './model'
import { Blank,Dialog } from './parts'
import { Transcript } from './watch'

type Props={b:Batch,act:Action}
export function Blind({b,act}:Props){
  const [current,select]=useState('')
  const pairs=b.pairs.filter(p=>p.ready)
  const p=pairs.find(p=>p.id===current)??pairs.find(p=>!p.review)??pairs.at(-1)
  if(!p)return <Blank title="等待第一组完成" detail="两局结束后，在这里匿名比较同一开局下的两桌发言。"/>
  return <section className="panel review">
    <div className="pane-title"><h3>你更愿意留在哪一桌？</h3>
      <select className="small" aria-label="切换对照" value={p.id} onChange={e=>select(e.target.value)}>
        {pairs.map(t=><option key={t.id} value={t.id}>第 {t.number} 组 · {t.review?'已揭晓':'待盲选'}</option>)}
      </select></div>
    <div className="split-tables">
      {(['left','right'] as const).map(side=>{
        const g=b.games.find(g=>g.id===(side==='left'?p.leftId:p.rightId))!
        return <div className="table-chat" key={side+p.id}>
          <header><strong>{side==='left'?'左桌':'右桌'} {p.review&&'· '+g.version.toUpperCase()}</strong>
            <small>{g.events.filter(e=>e.kind==='speech').length} 条公聊</small></header>
          <div><Transcript compact events={g.events} blind/></div>
        </div>
      })}
    </div>
    {!p.review?<form key={p.id} onSubmit={async e=>{
      e.preventDefault()
      const data=new FormData(e.currentTarget)
      select(p.id)
      await act('control',{id:b.id,action:'vote',pair:p.id,choice:data.get('choice'),note:data.get('note')},'已保存选择，结果已揭晓')
    }}>
      <div className="picks">{Object.entries(choices).map(([key,text])=><label key={key}><input type="radio" required name="choice" value={key}/><span>{text}</span></label>)}</div>
      <div className="row"><input name="note" placeholder="哪一句影响了你的选择？（可选）" maxLength={150}/><button className="primary"><Eye/>确认并揭晓</button></div>
    </form>:<VerdictView b={b} pair={p}/>}
  </section>
}
function VerdictView({b,pair:p}:{b:Batch,pair:Pair}){
  const report=p.report!
  return <div className="verdict">
    <div className="row wrap"><strong>你选择了「{choices[p.review!.choice]}」</strong>
      <span>{b.mode==='live'?'反重力盲评':'离线规则'} · {choices[report.choice]}</span><span>{p.consistent?'换边一致':'换边存在分歧'}</span></div>
    {p.review?.note&&<p>我的理由　{p.review.note}</p>}
    <p>{report.reason}</p>
    {report.evidence.map(({side,index,note},i)=><blockquote key={i}>
      <small>{side==='left'?'左桌':'右桌'} · {note}</small>
      {b.games.find(g=>g.id===(side==='left'?p.leftId:p.rightId))?.events[index]?.text}
    </blockquote>)}
  </div>
}
function measures(events:EventRow[]){
  const speech=events.filter(e=>e.kind==='speech')
  const seen=new Set<string>()
  let repeats=0
  for(const e of speech){
    const phrase=e.text.normalize('NFKC').replace(/[\p{P}\s]/gu,'').toLowerCase()
    if(phrase.length>=6&&!/[“”「」"]/.test(e.text)){
      if(seen.has(phrase))repeats++
      seen.add(phrase)
    }
  }
  return {count:speech.length,seats:new Set(speech.map(e=>e.seat)).size,repeats}
}
export function Trends({b,review}:{b:Batch,review:()=>void}){
  const ready=b.pairs.filter(p=>p.ready)
  const judged=ready.filter(p=>p.review)
  const stats=b.games.map(g=>({...measures(g.events),game:g}))
  const max=Math.max(1,...stats.map(s=>s.count))
  return <div className="stack">
    <section className="panel padded"><div className="pane-title"><h3>每局发言与重复</h3><small>按实际送达统计</small></div>
      {stats.map(({game,count,seats,repeats})=><div className="bars" key={game.id}>
        <span>第 {game.number} 局　<b>{game.version.toUpperCase()}</b></span>
        <div><div className="plot" style={{width:pct(count/max)}}><div style={{width:pct(repeats/(count||1))}}/></div></div>
        <small>{count} 条 · {seats} 席 · {repeats} 条重复</small>
      </div>)}
      <p className="hint">金色为发言数，红色为其中的重复。按规范标点后的长句匹配，仅用来定位问题。</p>
    </section>
    <section className="panel padded"><div className="pane-title"><h3>逐组对照</h3><button onClick={review}>查看盲评<ArrowRight/></button></div>
      {!ready.length?<p>首组尚未完成。</p>:<div className="overflow"><table><thead><tr><th>组别</th><th>版本</th><th>候选方向</th><th>换边</th><th>结果</th><th>我的选择</th></tr></thead>
        <tbody>{ready.map(p=><tr key={p.id}><td>第 {p.number} 组</td><td>{p.base.toUpperCase()} → {p.candidate.id.toUpperCase()}</td>
          <td>{focuses[p.candidate.focus]}</td><td>{p.consistent?'一致':'分歧'}</td><td>{p.review?result[p.winner!]:'待揭晓'}</td><td>{p.review?result[p.review.winner]:'未投票'}</td></tr>)}</tbody></table></div>}
      <p className="hint">与{b.mode==='live'?'评委':'离线规则'}一致 {judged.filter(p=>p.review?.winner===p.winner).length} / {judged.length} 组　·　换边复评每组只计一次</p>
    </section>
    {judged.map(p=><section key={p.id} className="panel padded"><h3>第 {p.number} 组 · 点名后三轮内开口</h3>
      <p>左桌 {pct(p.report?.left.replyRate)}　右桌 {pct(p.report?.right.replyRate)}　真人参考 {pct(p.report?.reference?.replyRate)}</p>
      <small>「—」表示没有足够的可测提问。开口不等于回应了问题。</small></section>)}
  </div>
}
export function Versions({b,act}:Props){
  const [reject,setReject]=useState('')
  function download(){
    const url=URL.createObjectURL(new Blob([JSON.stringify(b,null,2)],{type:'application/json'}))
    const a=document.createElement('a')
    a.href=url;a.download='ticktale-lab-'+b.seq+'.json';a.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  const active=['running','paused','stopping'].includes(b.status)
  return <div className="stack">
    <section className="panel padded">
      <div className="pane-title"><h3>策略谱系</h3><div className="row wrap"><button onClick={()=>act('control',{id:b.id,action:'freeze',value:!b.freeze})}><Snowflake/>{b.freeze?'解除冻结':'冻结最佳版'}</button>
      <button onClick={download}><Download/>导出记录</button></div></div>
      <p className="hint">项目 {b.revision} · 实验策略独立保存。可从选定的基线另起一批，导出的记录包含公开对话和已揭晓的判词，不含 API 密钥。</p>
      {[...b.versions].reverse().map(v=>{
        const pair=b.pairs.find(p=>p.candidate.id===v.id)
        const trial=b.trials?.find(t=>t.version===v.id)
        return <div className="version" key={v.id}><div className="row wrap"><GitFork/><strong>{v.id.toUpperCase()}</strong>
          {v.parent&&<small>从 {v.parent.toUpperCase()} 派生 · {focuses[v.focus]}</small>}
          {v.id===b.best&&<span className="tag">实验基线</span>}
          {v.rejected&&<span className="warning">已否决</span>}</div>
          <p>{v.hypothesis}</p>{v.guide&&<blockquote>{v.guide}</blockquote>}
          {trial&&<details className="preview">
            <summary>同局面短测　{trial.changed} / {trial.cases.length} 题回答有变化 · {trial.votes?(trial.pass?'通过':'未通过'):'脚本演练'}</summary>
            {trial.cases.map((item,i)=><div key={i}>
              <strong>{i+1} · {item.title}</strong>
              {item.prefix.map((e,j)=><p key={j}>{e.kind==='speech'&&e.seat+' 号　'}{e.text}</p>)}
              <div className="two">
                <blockquote><small>基线</small>{item.a.map(e=>e.text).join(' ')||'沉默'}</blockquote>
                <blockquote><small>候选</small>{item.b.map(e=>e.text).join(' ')||'沉默'}</blockquote>
              </div>
              {trial.votes?.[i]&&<p>{result[trial.votes[i].winner]} · {trial.votes[i].reason}</p>}
            </div>)}
          </details>}
          <div className="row wrap"><small>{pair?.hash?'对照摘要 '+pair.hash.slice(0,12):v.parent?'对照未完成':''}</small>
            {!active&&!v.rejected&&(!pair||pair.ready)&&<>
              {v.id!==b.best&&<button onClick={()=>act('control',{id:b.id,action:'select',version:v.id})}>设为基线</button>}
              {v.id!=='v0'&&<button className="link red" onClick={()=>setReject(v.id)}><X/>否决此版</button>}
            </>}</div>
        </div>
      })}
    </section>
    <section className="panel padded"><h3><MessageCircle/> 我的标注</h3>
      {!b.pinned.length&&<p className="hint">在观战页标注一句发言，就能在这里回看。</p>}
      {b.pinned.map((p,i)=><blockquote key={i}>{b.games.find(g=>g.id===p.game)?.events[p.index]?.text}<small>{p.note}</small></blockquote>)}
    </section>
    {reject&&<Dialog title={'否决 '+reject.toUpperCase()+'？'} close={()=>setReject('')}><p>从它派生的版本也会一起停用。仍可回看原始记录。</p>
      <footer><button onClick={()=>setReject('')}>取消</button><button className="danger" onClick={async()=>{if(await act('control',{id:b.id,action:'reject',version:reject}))setReject('')}}>否决</button></footer></Dialog>}
  </div>
}
