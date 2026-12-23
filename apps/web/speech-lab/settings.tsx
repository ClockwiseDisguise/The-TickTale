import { useState } from 'react'
import { Check,FileUp,KeyRound,Plus,Power,Trash2 } from 'lucide-react'
import { type Profile,type PanelProps,type Sample,api,clock,elapsed,yen } from './model'
import { Blank,Dialog,LockNotice } from './parts'

export function Providers({snap,act}:PanelProps){
  const [editing,edit]=useState<Profile|null|undefined>()
  const [remove,discard]=useState<Profile>()
  const [test,connect]=useState<Profile>()
  const [busy,wait]=useState(false)
  const [error,show]=useState('')
  const close=()=>{edit(undefined);discard(undefined);connect(undefined);show('')}
  const add=<button className="primary" onClick={()=>edit(null)}><Plus/>添加测试 API</button>
  return <div className="stack">
    {!snap.canTest?<LockNotice/>:!snap.allowNetwork&&<div className="notice">允许手动测试接口，每次需确认。对局与评审仍为离线模式。</div>}
    <section className="panel padded">
      <div className="pane-title"><h3>测试接口</h3>{snap.profiles.length>0&&add}</div>
      <p className="hint">玩家与说书人共用所选的 OpenAI 兼容接口。保存仅写入本机，密钥保存后不再回显。</p>
      {!snap.profiles.length?<Blank title="还没有测试接口" detail="添加模型和接口地址，单价可以稍后补充。" action={add}/>:snap.profiles.map(p=>
        <div className="profile" key={p.id}>
          <div className="row wrap"><KeyRound className="gold"/><h3>{p.name}</h3><span className="tag">{p.hasKey?'已保存密钥':'未填写密钥'}</span></div>
          <p>{p.model}　·　{p.url}</p>
          <div className="row wrap"><small>每百万 tokens　输入 {p.inputPrice?'¥'+p.inputPrice:'未设置'}　输出 {p.outputPrice?'¥'+p.outputPrice:'未设置'}</small>
            <button onClick={()=>edit(p)}>编辑</button><button disabled={!snap.canTest||!p.hasKey||!p.inputPrice||!p.outputPrice||busy||snap.testing||!!snap.active} onClick={()=>connect(p)}>测试连接</button>
            <button className="icon red" title="删除接口" onClick={()=>discard(p)}><Trash2/></button></div>
        </div>)}
    </section>
    <section className="panel padded">
      <h3>外部调用与本机存储</h3>
      <p>反重力负责盲评，Codex 生成受限策略。两者使用各自的 CLI 登录，与测试密钥分开。</p>
      <p className="hint">接口配置加密保存在 .data/speech-lab，解密密钥也存放在本机该目录。请保护整个目录。只有用外部模式启动并再次确认，才可发出真实调用。</p>
      {snap.tests.map(t=><div key={t.created} className="profile">
        <strong>{clock(t.created)}　{t.model} · {t.message??(t.status==='running'?'测试中':'测试结束')}</strong>
        <p>预算 {yen(t.budget)}　按填写单价估算 {yen(t.spent)}　预留 {yen(t.reserved)}
          {t.usage&&'　输入 '+t.usage.prompt_tokens+' / 输出 '+t.usage.completion_tokens+' tokens'}</p>
      </div>)}
    </section>
    {editing!==undefined&&<Dialog title={editing?'编辑测试 API':'添加测试 API'} close={close}>
      <form autoComplete="off" onSubmit={async e=>{
        e.preventDefault()
        const f=new FormData(e.currentTarget)
        const price=(key:string)=>f.get(key)?Number(f.get(key)):null
        const url=String(f.get('url'))
        try{
          const address=new URL(url)
          if(address.protocol!=='https:'||address.username||address.password||address.search||address.hash||address.pathname==='/')throw Error()
        }catch{show('请填写完整 HTTPS 接口地址，不含密钥和查询参数');return}
        show('')
        if(await act('provider',{...Object.fromEntries(f),id:editing?.id,inputPrice:price('inputPrice'),outputPrice:price('outputPrice')},'已在本机保存，未发送请求'))close()
      }}>
        <label>接口名称<input name="name" placeholder="例如：发言测试" required maxLength={100} defaultValue={editing?.name}/></label>
        <label>完整接口地址<input type="url" name="url" required placeholder="https://api.example.com/v1/chat/completions" defaultValue={editing?.url}/></label>
        <label>模型 ID<input name="model" maxLength={256} placeholder="供应商给出的模型英文 ID" required defaultValue={editing?.model}/></label>
        <label>API Key<input name="apiKey" type="password" autoComplete="new-password" maxLength={4096} placeholder={editing?.hasKey?'留空保留原密钥，修改地址请换新密钥':'可稍后填写，仅保存在本机'}/></label>
        <div className="two">{['inputPrice','outputPrice'].map((key,i)=><label key={key}>{i?'输出':'输入'}单价（元 / 百万）<input name={key} type="number" min="0.000001" step="any" placeholder="选填" defaultValue={editing?.[i?'outputPrice':'inputPrice']??''}/></label>)}</div>
        <p className="hint">真实调用按填写的单价预留费用。仅填写服务商可信的完整接口地址。</p>
        {error&&<p role="alert" className="warning">{error}</p>}
        <footer><button type="button" onClick={close}>取消</button><button className="primary"><Check/>保存到本机</button></footer>
      </form>
    </Dialog>}
    {remove&&<Dialog title="删除测试接口？" close={close}>
      <p>将同时移除「{remove.name}」保存的本地密钥。已记录的实验结果不会受影响。</p>
      <footer><button onClick={close}>取消</button><button className="danger" onClick={async()=>{if(await act('remove',{id:remove.id},'已删除接口'))close()}}>确认删除</button></footer>
    </Dialog>}
    {test&&<Dialog title="发起一次真实连接测试？" close={close}>
      <form onSubmit={async e=>{e.preventDefault();wait(true);const f=new FormData(e.currentTarget)
        if(await act('test',{id:test.id,budget:Math.round(Number(f.get('budget'))*100),confirm:true}))close();wait(false)}}>
        <p>将使用保存的密钥向 {test.url} 发送简单测试，可能产生费用。</p>
        <label>本次测试上限（元）<input name="budget" type="number" defaultValue="0.10" min="0.01" max="20" step="0.01" required/></label>
        <footer><button type="button" onClick={close}>取消</button><button className="primary" disabled={busy}><Power/>确认调用</button></footer>
      </form></Dialog>}
  </div>
}
const groups:Record<string,string>={development:'开发',calibration:'校准',holdout:'留出'}
export function Samples({snap,act}:PanelProps){
  const [add,toggle]=useState(false)
  const [selected,select]=useState<Sample>()
  const [error,show]=useState('')
  const [raw,put]=useState('')
  const close=()=>{toggle(false);show('');put('');select(undefined)}
  const button=<button className="primary" onClick={()=>toggle(true)}><FileUp/>导入真人局</button>
  return <section className="panel padded">
    <div className="pane-title"><h3>B 站真人样本</h3>{snap.samples.length>0&&button}</div>
    <p className="hint">已入选 {snap.samples.filter(s=>s.accepted&&!s.excluded).length} 局 · 自动检查日程、席位、投票和终局。只有开发组参与离线参考统计。</p>
    {!snap.samples.length?<Blank title="建立你的真人参照" detail="导入有使用权限的八人完整局转写。每一局保留来源和时间点，可回看、抽查或剔除。" action={button}/>:snap.samples.map(s=>
      <div className="profile" key={s.id}><div className="row wrap"><h3>{s.title}</h3><span className="tag">{s.excluded?'已剔除':s.accepted?groups[s.group]:'待修正'}</span></div>
        <p>{s.reason}</p><div className="row wrap"><small>{s.bvid}　·　{s.count} 条发言</small>
          {s.accepted&&<button onClick={async()=>{try{select(await api('sample?id='+s.id))}catch{show('无法打开样本')}}}>查看原文</button>}
          <button onClick={()=>act('exclude',{id:s.id,value:!s.excluded})}>{s.excluded?'恢复':'剔除'}</button>
        </div>
      </div>)}
    {error&&!add&&<p role="alert">{error}</p>}
    {add&&<Dialog title="导入授权转写" close={close}>
      <form onSubmit={async e=>{
        e.preventDefault()
        const f=new FormData(e.currentTarget)
        if(await act('sample',{title:f.get('title'),bvid:f.get('bvid'),group:f.get('group'),transcript:raw,authorized:f.has('ok')},'已完成样本筛选'))close()
      }}>
        <label>视频标题<input name="title" required maxLength={120}/></label>
        <div className="two"><label>BV 号<input name="bvid" required pattern="BV[a-zA-Z0-9]{10}" placeholder="BV 开头的 12 位编号"/></label>
          <label>用途<select name="group">{Object.entries(groups).map(([k,v])=><option key={k} value={k}>{v}组</option>)}</select></label></div>
        <label>单局时间轴（UTF-8）<input type="file" accept=".txt,.md" onChange={async e=>{const file=e.target.files?.[0];if(file){if(file.size>900000)show('文件过大，请按单局导入');else put(await file.text())}}}/></label>
        <textarea required aria-label="转写文本" rows={6} value={raw} onChange={e=>put(e.target.value)} placeholder={'00:00 开局 第1天\n00:05 1号：2号，你为什么不信我？\n00:10 2号：你前后说法不一样。'}/>
        <p className="hint">每行标时间，保留全部八席。用「00:45 4号提名2号」「00:55 投票 2号：1、4」「01:10 游戏结束 善良阵营获胜」标明事件。未通过时可修正重传。</p>
        <label className="check"><input type="checkbox" name="ok" required/>我有权使用该转写，已移除真名和私密信息。</label>
        {error&&<p>{error}</p>}<footer><button type="button" onClick={close}>取消</button><button className="primary">导入并筛选</button></footer>
      </form>
    </Dialog>}
    {selected&&<Dialog title={selected.title} close={close}>
      <p>点击时间点回到 B 站视频。</p>
      {selected.events?.map((e,i)=><p className="ref" key={i}><a href={'https://www.bilibili.com/video/'+selected.bvid+'/?t='+Math.floor(e.at/1000)} target="_blank" rel="noreferrer">{elapsed(e.at)}</a> {e.kind==='speech'&&e.seat+'号　'}{e.text}</p>)}
    </Dialog>}
  </section>
}
