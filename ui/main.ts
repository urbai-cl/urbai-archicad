import {inspect,STEPS,OGUC_DESTINATIONS,type Point,type Draft,type Place,type Choices,type Result} from './analysis'
import {localReport,selectionMessage,type References} from './selection'
declare global {interface Window {renderUrbaiReport(node:HTMLElement,data:unknown,focus?:(ids:string[])=>Promise<string>):void}}
import {describe,label,summary,type Snapshot,type Scope} from './model'
type Bridge = {
  Locate?(ids:string):Promise<string>
  Geometry?(method:string):Promise<string>
  SaveAddress?(address:string):Promise<boolean>
  AnalysisRequested?():Promise<boolean>
  Model?(scope:Scope|'analysis'):Promise<string>
  Start(input:string):Promise<boolean>
  Poll():Promise<string>
  Cancel():Promise<boolean>
}
declare const Urbai:Bridge
type Source='OGUC'|'LGUC'|'PRC'
type Citation={id:string; articulo:string; cita:string}
type Reply={error?:string; consultas_restantes?:number; respuesta?:string; citas?:Citation[]; conversacion_id?:string; prc?:{comuna:string}[]}
type Thread={id?:string; messages:HTMLElement[]; draft:string}
const $=<T extends HTMLElement=HTMLButtonElement>(id:string)=>document.querySelector<T>(id)!
const input=$<HTMLTextAreaElement>('textarea'), commune=$<HTMLSelectElement>('#commune')
const log=$('#log'), statusBox=$('#status'), tabs=[...document.querySelectorAll<HTMLButtonElement>('[data-source]')]
const chat=$('main'), welcome=$('#welcome'), balance=$('#balance'), login=$('#login')
let connected=false, pending='', remaining:number|undefined, source:Source='OGUC', billing=false
const threads=new Map<string,Thread>()
const examples:Record<Source,string[]>={
  OGUC:['¿Qué altura mínima debe tener un dormitorio?','¿Qué ancho debe tener una escalera?','¿Cómo se calcula la rasante?'],
  LGUC:['¿Cuándo necesito un permiso de edificación?','¿Qué responsabilidades tiene el arquitecto?'],
  PRC:['¿Qué usos de suelo permite esta zona?','¿Qué normas de altura se aplican?']
}
const errors:Record<string,string>={
  read:'No se pudieron leer los datos del modelo. Vuelve a intentarlo en planta.',
  view:'Abre la planta o una vista 3D del proyecto.',
  many:'Selecciona hasta 1000 elementos o usa Proyecto.',
  none:'Selecciona uno o más elementos en Archicad y vuelve a pulsar Selección.',
  unsupported:'No se encontraron elementos compatibles. Prueba con puertas, ventanas o muros.',
  auth:'Vuelve a conectar tu cuenta de Urbai.', denied:'No se autorizó la conexión.', timeout:'Se agotó el tiempo de acceso.',
  cancel:'Se canceló la conexión.', network:'Revisa tu conexión a internet.', rate:'Hay demasiadas solicitudes. Espera un minuto.',
  vault:'No se pudo acceder al almacén de credenciales.', browser:'No se pudo abrir el navegador.',
  callback:'No se pudo recibir la autorización local.', protocol:'La respuesta de Urbai no tiene el formato esperado.',
  service:'Urbai no pudo completar la solicitud.', commune:'No se encontró el plan de esa comuna.',
  bridge:'Abre este panel desde el complemento de Archicad.', busy:'Hay otra solicitud en curso.'
}
function thread(){
  const key=source==='PRC'?'PRC:'+commune.value:source
  if(!threads.has(key)) threads.set(key,{messages:[],draft:''})
  return threads.get(key)!
}
function element(tag:string,text:string,cls=''){
  const el=document.createElement(tag)
  el.className=cls
  el.textContent=text
  return el
}
function notice(message='',retry?:()=>void){
  statusBox.hidden=!message
  statusBox.replaceChildren(document.createTextNode(message))
  if(retry){
    const button=element('button','Reintentar')
    button.onclick=retry
    statusBox.append(button)
  }
}
const modelBox=$('#model'), details=$('#details'), metrics=$('#metrics')
const category=$<HTMLSelectElement>('#category')
let model:Snapshot|undefined, epoch=0
function clearModel(){
  model=undefined
  category.replaceChildren()
  metrics.textContent=''
  details.hidden=true
}
function attachment(){
  return model?summary(model,category.value):''
}
function fullQuestion(){
  return input.value.trim()+(model?'\n\n'+attachment():'')
}
function modelView(snapshot:Snapshot,key='all'){
  model=snapshot
  const keys=[...model.options.keys()]
  category.replaceChildren(...keys.map(k=>new Option(label(k),k)))
  category.value=model.options.has(key)?key:keys[0]
  category.hidden=keys.length===1
  details.hidden=false
  metrics.textContent=attachment()
  metrics.scrollTop=0
}
async function readModel(scope:Scope){
  if(!Urbai.Model)throw Error('read')
  return describe(scope,await Urbai.Model(scope))
}
async function capture(scope:Scope){
  if(pending)return
  const generation=epoch
  pending='capture'
  const prior=model?.scope===scope?category.value:undefined
  clearModel()
  notice()
  update()
  try{
    const snapshot=await readModel(scope)
    if(generation===epoch)modelView(snapshot,prior)
  }catch(e){
    if(generation===epoch)notice(errors[e instanceof Error?e.message:'read']||errors.read)
  }finally{pending='';update()}
}
category.onchange=()=>{
  metrics.textContent=attachment()
  metrics.scrollTop=0
  notice()
  update()
}
$('#selection').onclick=()=>capture('selection')
$('#project').onclick=()=>capture('project')
$('#detach').onclick=()=>{clearModel();notice();update()}
window.addEventListener('urbai-project-change',()=>{
  epoch++
  wantsAnalysis=false
  clearReview()
  clearModel()
  threads.clear()
  commune.value=''
  source='OGUC'
  notice()
  display()
})
function reset(){
  clearReview()
  clearModel()
  threads.clear()
  input.value=''
  log.replaceChildren()
  commune.replaceChildren()
  source='OGUC'
  billing=false
  remaining=undefined
  connected=false
}
function update(){
  const working=!!pending, missing=source==='PRC'&&!commune.value
  reviewControls()
  chat.hidden=!connected||active
  $('#account').hidden=!connected
  welcome.hidden=connected
  login.disabled=working
  $('#cancel').hidden=pending!=='login'
  $('#help').textContent=pending==='login'?'Esperando la autorización en tu navegador…':'Autoriza tu cuenta en el navegador.'
  balance.textContent=remaining===undefined?'Actualizar saldo':remaining+' consulta'+(remaining===1?'':'s')
  balance.disabled=$('#logout').disabled=working
  $('#empty').hidden=remaining!==0
  $('#billing').disabled=working
  for(const b of tabs){
    b.disabled=working
    b.setAttribute('aria-pressed',String(b.dataset.source===source))
  }
  commune.hidden=source!=='PRC'
  commune.disabled=working||!commune.options.length
  $('#new').disabled=working||missing||remaining===0||!thread().messages.length
  input.placeholder=remaining===0?'Sin consultas disponibles':missing?'Selecciona una comuna…':'Pregunta sobre '+(source==='PRC'?'el PRC de '+commune.value:'la '+source)+'…'
  input.disabled=pending==='ask'||remaining===0||missing
  const length=fullQuestion().length
  modelBox.hidden=!connected||!Urbai.Model||missing||remaining===0
  $('#selection').disabled=$('#project').disabled=$('#detach').disabled=category.disabled=working
  for(const scope of ['selection','project'])$('#'+scope).setAttribute('aria-pressed',String(model?.scope===scope))
  $('#counter').textContent=length+' / 1000'+(length>1000?' · Acorta la pregunta o filtra los datos':'')
  $('#counter').classList.toggle('over',length>1000)
  $('#send').disabled=working||input.disabled||!input.value.trim()||length>1000
}
function display(){
  const t=thread()
  input.value=t.draft
  log.replaceChildren(...t.messages)
  if(!t.messages.length){
    const intro=element('div','','intro')
    const title=source==='PRC'?commune.value||'Elige una comuna':source==='LGUC'?'Ley General de Urbanismo y Construcciones':'Ordenanza General de Urbanismo y Construcciones'
    intro.append(element('p','CONSULTA · '+source,'eyebrow'),element('h2',title))
    if(source!=='PRC'||commune.value) for(const text of examples[source]){
      const button=element('button',text,'example')
      button.onclick=()=>{if(!input.disabled){t.draft=input.value=text;update();input.focus()}}
      intro.append(button)
    }
    log.append(intro)
  }
  log.scrollTop=log.scrollHeight
  update()
}
function answer(reply:Reply){
  const message=element('div','','answer')
  const refs=new Map((reply.citas||[]).map(c=>[c.id,c]))
  function cite(id:string,punctuation=""){
    const c=refs.get(id)
    if(!c?.articulo||!c.cita){message.append(' [Cita no disponible]',punctuation);return}
    const button=element('button',c.articulo,'cite')
    const quote=element('blockquote',c.cita.replace(/\\n/g,'\n'))
    quote.hidden=true
    button.setAttribute('aria-expanded','false')
    button.onclick=()=>{
      quote.hidden=!quote.hidden
      button.setAttribute('aria-expanded',String(!quote.hidden))
      if(!quote.hidden) quote.scrollIntoView({block:'nearest'})
    }
    message.append(button,punctuation,quote)
  }
  const seen=new Set<string>()
  const text=reply.respuesta!
  let cursor=0
  for(const m of text.matchAll(/\[(S\d+)\]([.,:;!?]?)/g)){
    message.append(text.slice(cursor,m.index))
    cite(m[1],m[2])
    seen.add(m[1])
    cursor=m.index!+m[0].length
  }
  message.append(text.slice(cursor))
  for(const id of refs.keys()) if(!seen.has(id)) cite(id)
  if(!refs.size) message.append(element('small','Respuesta sin citas normativas.'))
  return message
}
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))
async function request(op:string,params:object={}):Promise<Reply>{
  if(typeof Urbai==='undefined') throw Error('bridge')
  if(!await Urbai.Start(JSON.stringify({op,...params}))) throw Error('busy')
  return pollReply()
}
async function pollReply():Promise<Reply>{
  for(;;){
    const result=await Urbai.Poll()
    if(result){
      const reply:Reply=JSON.parse(result)
      if(reply.error) throw Error(reply.error)
      return reply
    }
    await sleep(140)
  }
}
function count(reply:Reply){
  const n=reply.consultas_restantes
  if(typeof n!=='number'||!Number.isSafeInteger(n)||n<0) throw Error('protocol')
  remaining=n
}
async function run(op:string){
  if(pending) return
  pending=op
  notice()
  update()
  const t=thread()
  const draft=input.value.trim(), question=fullQuestion(), generation=epoch
  const attached=op==='ask'&&!!model
  if(op==='ask'&&model){
    try{
      const fresh=await readModel(model.scope)
      if(generation!==epoch)return
      const key=category.value
      if(!fresh.options.has(key)||summary(fresh,key)!==attachment()){
        modelView(fresh,key)
        notice('El modelo o la selección cambió. Revisa los nuevos datos antes de enviar.')
        return
      }
    }catch(e){
      if(generation===epoch){
        clearModel()
        notice('No se envió la pregunta. '+(errors[e instanceof Error?e.message:'read']||errors.read))
      }
      return
    }finally{
      pending=''
      update()
    }
    pending='ask'
    update()
  }
  if(op==='ask'){
    t.messages.push(element('div',question,'user'))
    t.draft=''
    display()
    log.append(element('p','Consultando '+source+'…','eyebrow'))
    log.scrollTop=log.scrollHeight
  }
  try{
    const data=await request(op,op==='ask'?{source,question,thread:attached?undefined:t.id,commune:source==='PRC'?commune.value:undefined}:{})
    switch(op){
      case 'logout':reset();break
      case 'billing':billing=true;break
      case 'communes':{
        if(!Array.isArray(data.prc)) throw Error('protocol')
        const names=[...new Set(data.prc.map(p=>p.comuna).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'))
        commune.replaceChildren(new Option('Selecciona una comuna',''),...names.map(c=>new Option(c,c)))
        if(!names.length) notice('No hay comunas disponibles.',()=>run('communes'))
        break
      }
      case 'ask':
        if(!data.respuesta||!data.conversacion_id||!Array.isArray(data.citas)) throw Error('protocol')
        count(data)
        if(generation!==epoch)break
        clearModel()
        t.messages.push(answer(data))
        t.id=data.conversacion_id
        break
      default:count(data);connected=true
    }
  }catch(err){
    const code=err instanceof Error?err.message:'service'
    if(op==='ask'){t.messages.pop();t.draft=draft}
    if(code==='empty') remaining=0
    else if(code==='auth'){
      reset()
      if(op!=='restore') notice(errors.auth)
    } else {
      const uncertain=op==='ask'&&!['rate','commune','input','busy'].includes(code)
      if(uncertain || op==='balance') {
        remaining=undefined
        if(uncertain) try{count(await request('balance'))}catch{}
      }
      notice((errors[code]||errors.service)+(uncertain?' Revisa el saldo antes de volver a enviar.':''),
        op==='communes'||op==='balance'||op==='restore'?()=>run(op):undefined)
    }
  }finally{
    pending=''
    if(op!=='balance'&&op!=='billing') display()
    else update()
    if(connected&&op==='ask'&&!input.disabled) input.focus()
    if(billing&&document.hasFocus()&&op==='billing') setTimeout(()=>{if(document.hasFocus()&&billing) refresh()},1200)
  }
}
function refresh(){
  if(!connected||pending) return
  billing=false
  void run('balance')
}
tabs.forEach(b=>b.onclick=()=>{
  if(source!==b.dataset.source)clearModel()
  source=b.dataset.source as Source
  notice()
  display()
  if(source==='PRC'&&!commune.options.length) void run('communes')
})
commune.onchange=()=>{clearModel();notice();display()}
$('#new').onclick=()=>{clearModel();Object.assign(thread(),{id:undefined,messages:[],draft:''});notice();display();input.focus()}
login.onclick=async()=>{await run('login');if(connected&&wantsAnalysis)$('#analysisTab').click()}
$('#cancel').onclick=()=>Urbai.Cancel()
$('#billing').onclick=()=>run('billing')
$('#logout').onclick=()=>run('logout')
balance.onclick=refresh
input.oninput=()=>{thread().draft=input.value;update()}
$('form').onsubmit=e=>{e.preventDefault();if(!$('#send').disabled) void run('ask')}
input.onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('#send').click()}
}
window.addEventListener('focus',()=>{if(billing||remaining===0) refresh()})
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&connected&&(billing||remaining===0))refresh()})
window.addEventListener('dragover',e=>e.preventDefault())
window.addEventListener('drop',e=>e.preventDefault())
const analysis=$('#analysis'),report=$('#results'),progress=$('#progress')
const field=(id:string)=>$<HTMLInputElement>('#'+id)
const settings=$<HTMLFieldSetElement>('#settings'),use=$<HTMLSelectElement>('#use')
const locate=$<HTMLSelectElement>('#locate')
let selectedPoint:Point|undefined
const extra={
  storeys_above_ground:'Pisos sobre terreno',storeys_below_ground:'Subterráneos (0 si no hay)',
  height_above_ground:'Altura sobre terreno (m)',
  built_area_total:'Superficie construida total (m²)',built_area_above_ground:'Superficie construida sobre terreno (m²)',
  footprint_area:'Huella computable (m²)'
}
for(const [id,title] of Object.entries(extra)){
  const label=element('label',title),input=document.createElement('input')
  input.type='text';input.inputMode='decimal';input.id=id;input.maxLength=16
  label.append(input)
  $('#manual').append(label)
}
for(const item of OGUC_DESTINATIONS)use.add(new Option(item.label,item.id))
let active=false, wantsAnalysis=false, info:ReturnType<typeof inspect>|undefined,draft:Draft|undefined
let started=false,finished=false,permission=false
const value=(id:string)=>field(id).value.trim()
const number=(id:string)=>Number(value(id).replace(',','.'))
function locationInput():Place|undefined{
  if(locate.value==='role'){
    const match=/^(\d{1,5})\s*-\s*(\d{1,5})$/.exec(value('role'))
    const commune=value('roleCommune')
    if(match&&commune.length>=2&&Number(match[1])&&Number(match[2]))return {commune,manzana:Number(match[1]),predio:Number(match[2])}
    return
  }
  if(locate.value==='project')return info?.point??(info?.address?{address:info.address}:undefined)
  if(selectedPoint)return selectedPoint
  if(value('address').length>=4)return {address:value('address')}
}
function streetToSave(){
  if(!draft||info?.projectAddress)return ''
  if(locate.value==='role')return draft.parcel_address?.trim()||''
  const street=draft.address.split(',')[0].trim()
  return /\d/.test(street)?street:draft.parcel_address?.trim()||''
}
let references:References={}
let evidence:Record<string,string>={}
function discard(){
  references={}
  evidence={}
  selectedPoint=undefined
  draft=undefined
  field('acceptSource').checked=false
  field('acceptPartial').checked=false
  field('acceptArea').checked=false
  for(const id of ['reviewNumbers'])$('#'+id).replaceChildren()
  started=finished=false
  analysis.classList.remove('complete')
  $('#steps').classList.remove('done')
  $('#recap').hidden=true
  for(const id of ['choices','progress','place','steps','estimate','summary'])$('#'+id).replaceChildren()
  use.value=field('area').value=''
  window.renderUrbaiReport(report,null)
}
function clearReview(){
  discard()
  active=permission=false
  info=undefined
  for(const el of settings.querySelectorAll('input'))el.value=''
  for(const id of ['quantities','coverage','highlights','origin','hint'])$('#'+id).replaceChildren()
  for(const el of analysis.querySelectorAll('details'))el.open=false
}
function reviewControls(){
  $('#modes').hidden=!connected||typeof Urbai==='undefined'||!Urbai.Model
  $('#chatTab').setAttribute('aria-pressed',String(!active))
  $('#analysisTab').setAttribute('aria-pressed',String(active))
  analysis.hidden=!active||!connected
  const busy=!!pending
  $('#chatTab').disabled=$('#analysisTab').disabled=busy
  $('#reread').disabled=busy||started&&!finished
  settings.disabled=busy||!info||started
  $('#measures').hidden=!info
  $('#demoNotice').hidden=!info?.demo
  $('#demoNotice').textContent=info?.sourceStamp?'Modo demo · Análisis basado en el IFC original. Los cambios posteriores en Archicad quedan fuera.':'Modo demo · No se pudo verificar el IFC original. Lectura directa solo para vista previa, sin cobro. Urbai estima superficies y huella con las losas, y altura con muros y cubiertas. Revisa las medidas antes de iniciar.'
  const point=locationInput()
  $('#address').hidden=locate.value!=='address'
  $('#roleInputs').hidden=locate.value!=='role'
  $('#hint').textContent=locate.value==='role'?'El SII determina la dirección y el punto del rol en la comuna indicada.':
    locate.value==='address'?'Se usará la dirección ingresada para ubicar el predio.':
    info?.point?'Se usarán las coordenadas del proyecto.':'Se buscará la dirección del proyecto.'
  $('#prepare').disabled=!point||busy||!info
  $('#prepare').hidden=!!draft||permission
  $('#authorize').hidden=!permission
  $('#authorize').disabled=busy
  $('#confirmation').hidden=!draft
  const street=streetToSave()
  $('#writeProject').hidden=started||!street||typeof Urbai==='undefined'||!Urbai.SaveAddress
  $('#saveAddress').disabled=busy
  $('#writeHint').textContent=street&&draft?'Falta la dirección en Archicad. Puedes guardar «'+street+', '+draft.commune+'» en Información del proyecto. Este cambio no admite Deshacer.':''
  $<HTMLFieldSetElement>('#inputs').disabled=busy||started
  $('#evaluate').hidden=started
  const review=reviewNumbers()
  $('#evaluate').disabled=busy||!draft||remaining===undefined||remaining<draft.credits||review
  $('#resume').hidden=busy||!started||finished
  $('#repeat').hidden=!finished
  if(draft){
    $('#estimate').textContent=draft.inventory.rules+' disposiciones · '+draft.inventory.version+
      (!started&&remaining!==undefined&&remaining<draft.credits?' · Saldo insuficiente.':'')
    $('#evaluate').textContent='Iniciar análisis · '+draft.credits+' consultas'
  }
}
function showRead(next:typeof info){
  discard()
  info=next
  const available=!!(next?.address||next?.point)
  locate.options[0].disabled=!available
  locate.value=available?'project':'address'
  field('address').value=next?.address||''
  field('role').value=field('roleCommune').value=''
  $('#origin').textContent=available?[next?.origin,next?.address,next?.point&&[next.point.latitude,next.point.longitude].join(', ')].filter(Boolean).join(' · '):'Sin ubicación en el proyecto. Ingresa la dirección o el rol para continuar.'
  $('#highlights').textContent=next?.lines.slice(0,4).map(l=>l.split(' · ')[0]).join(' · ')||''
  $('#coverage').textContent=next?.warning||''
  $('#quantities').textContent=next?.lines.join('\n')||''
  for(const id of Object.keys(extra)){
    field(id).value=''
    field(id).placeholder=next?.suggested[id]?'Referencia geométrica · '+next.suggested[id]:'Sin confirmar'
  }
}
const feedback:Record<string,string>={
  processor:'Falta instalar el procesador IFC local de Urbai.',
  demo_ifc:'Archicad Demo no identifica el IFC de origen. Abre el IFC directamente en Archicad. Sin cobro.',
  ifc_read:'El IFC del proyecto cambió, no se pudo leer o supera 100 MiB. Actualiza el proyecto. Sin cobro.',
  temporary:'No se pudo crear la carpeta temporal del análisis. Sin cobro.',
  refused:'Archicad rechazó la exportación. Termina las operaciones activas y vuelve a intentarlo. Sin cobro.',
  readonly:'El proyecto es de solo lectura. Archicad rechazó la exportación. Sin cobro.',
  translator:'No se encontró un traductor IFC de exportación en este proyecto. Sin cobro.',
  export:'Archicad no pudo exportar el proyecto abierto. Revisa el traductor IFC y los permisos de exportación. Sin cobro.',
  rol:'El SII no pudo confirmar un predio único. Revisa comuna y rol.',
  rol_point:'El SII no informa coordenadas válidas para este rol. Ingresa la dirección.',
  commune:'Comuna no encontrada. Escribe su nombre completo.',
  sii:'El SII no está disponible. Reintenta o ingresa la dirección.',
  write:'No se pudo completar la dirección. Revisa los permisos y los datos de Información del proyecto. Puedes continuar sin guardarla.',
  metricsApi:'El servicio aún no admite medidas por elemento. Actualiza el servicio de Urbai antes de analizar. Sin cobro.',
  geometry:'No se pudo procesar el IFC. Revisa el archivo y el procesador local.',
  permission:'Autoriza «Normativa y saldo» y «Resolver ubicación y ejecutar análisis» para continuar.',
  deploy:'Esta versión del servidor todavía no ofrece análisis desde Archicad.',
  location:'No se pudo identificar el predio. Completa o corrige la dirección y comuna o las coordenadas.',
  ambiguous:'Hay más de una ubicación posible. Indica la dirección o las coordenadas del predio.',
  coverage:'No se pudo determinar una zona única del PRC. Revisa las coordenadas o intenta más tarde. Sin cobro.',
  geocode:'El servicio de direcciones no está disponible. Intenta más tarde.',
  setup:'Falta configurar el análisis en el servidor de Urbai.',
  input:'Revisa las medidas y la ubicación. Usa valores positivos sin separadores de miles.',
  insufficient:'Saldo insuficiente para iniciar el análisis.',
  missing:'El análisis no está disponible o la preparación venció. Actualiza el proyecto.',
}
async function task(op:string,work:(generation:number)=>Promise<void>){
  if(pending)return
  const generation=epoch
  notice()
  pending=op
  update()
  try{await work(generation)}
  catch(error){
    if(generation!==epoch)return
    const code=(error as Error).message
    if(code==='auth')reset()
    if(code==='permission')permission=true
    if(code==='missing'||code==='insufficient')started=false
    if(code==='insufficient')try{count(await request('balance'))}catch{}
    if(code==='missing')discard()
    progress.textContent=started?'Se interrumpió la conexión. Recupera el mismo análisis sin volver a pagar.':''
    notice(/^export:-?\d+$/.test(code)?feedback.export+' Código de Archicad '+code.slice(7):feedback[code]||errors[code]||errors.service)
  }finally{pending='';update()}
}
function readOpen(){
  return task('inspect',async generation=>{
    progress.textContent='Leyendo el proyecto abierto…'
    info=undefined
    const next=inspect(await Urbai.Model!('analysis'))
    if(generation===epoch)showRead(next)
  })
}
settings.oninput=event=>{
  discard()
  notice()
  reviewControls()
}
$('#saveAddress').onclick=()=>task('write',async generation=>{
  if(!info||!draft||started||!Urbai.SaveAddress||!await unchanged(generation))return
  const street=streetToSave()
  if(!street)return
  if(!await Urbai.SaveAddress(street+'\n'+draft.commune))throw Error('write')
  if(generation!==epoch)return
  const updated=inspect(await Urbai.Model!('analysis'))
  if(generation!==epoch)return
  if(!updated.projectAddress)throw Error('write')
  if(JSON.stringify({...updated,address:info.address,projectAddress:info.projectAddress,origin:info.origin})!==JSON.stringify(info)){
    showRead(updated)
    notice('Se guardó la dirección. Revisa el proyecto actualizado antes de continuar.')
    return
  }
  info=updated
  $('#origin').textContent='Archicad · '+updated.address
  notice('Dirección registrada. Guarda el proyecto en Archicad para conservarla.')
})
async function api<T>(payload:object):Promise<T>{
  return await request('analysis',{payload}) as T
}
async function unchanged(generation:number){
  const fresh=inspect(await Urbai.Model!('analysis'))
  if(generation!==epoch)return false
  if(JSON.stringify(fresh)===JSON.stringify(info))return true
  showRead(fresh)
  notice('Cambiaron las medidas o la ubicación. Revísalas antes de continuar. Sin cobro.')
  return false
}
$('#prepare').onclick=()=>prepare()
function prepare(){return task('prepare',async generation=>{
  if(!info||!await unchanged(generation))return
  const model={...info.model}
  for(const id of Object.keys(extra))if(value(id)){
    const count=id.startsWith('storeys_')
    const minimum=id==='storeys_below_ground'?0:1
    if(!/^[0-9]+([.,][0-9]+)?$/.test(value(id))||
      (count?(!Number.isInteger(number(id))||number(id)<minimum||number(id)>500):number(id)<=0))throw Error('input')
    model[id]=number(id)
  }
  progress.textContent='Buscando comuna, predio y cobertura del PRC…'
  const location=locationInput()
  if(!location)throw Error('location')
  const source=info.native?'archicad':info.demo?'project_ifc':'export'
  let nextRefs:References={}
  let nextEvidence:Record<string,string>={}
  let geometry:unknown=info.native
  if(!info.native){
    if(!Urbai.Geometry)throw Error('export')
    progress.textContent='Midiendo el IFC del proyecto abierto…'
    const error=await Urbai.Geometry(source)
    if(error)throw Error(error)
    const snapshot=await pollReply() as Reply&{geometry?:unknown;references?:References;evidence?:Record<string,string>}
    geometry=snapshot.geometry
    nextRefs=snapshot.references??{}
    nextEvidence=snapshot.evidence??{}
    if(!geometry)throw Error('geometry')
  }
  if(generation!==epoch||!await unchanged(generation))return
  progress.textContent='Buscando comuna, predio y cobertura del PRC…'
  const payload={action:'prepare',location,model,geometry,geometry_source:source}
  let legacyService=false
  async function prepareDraft(){
    try{return await api<Draft|Choices>(payload)}
    catch(e){
      if((e as Error).message!=='input'||!Object.keys(nextRefs).length)throw e
      if(generation!==epoch||!await unchanged(generation))return
      // An older API cannot classify partial coverage or conflicting measurements safely.
      if(Object.values(geometry as Record<string,unknown>).some(m=>m && typeof m==='object' && ('details' in m || 'partial' in m)))throw Error('metricsApi')
      // Pre-selection API: keep the aggregate and ground reference. Never retry a paid action.
      for(const measure of Object.values(geometry as Record<string,unknown>)){
        if(measure && typeof measure==='object' && 'values' in measure)delete measure.values
      }
      nextRefs={}
      legacyService=true
      return api<Draft|Choices>(payload)
    }
  }
  let data:Draft|Choices|undefined
  try{data=await prepareDraft()}
  catch(e){
    if((e as Error).message!=='input'||!geometry||typeof geometry!=='object'||!('ground_reference_m' in geometry))throw e
    if(generation!==epoch||!await unchanged(generation))return
    const {ground_reference_m,...legacy}=geometry
    data=await api<Draft|Choices>({...payload,geometry:legacy})
  }
  if(!data)return
  if(generation!==epoch)return
  progress.textContent=''
  if('choices' in data){
    $('#choices').replaceChildren(element('strong','Confirma la dirección del predio'))
    for(const choice of data.choices){
      const button=element('button',choice.address)
      button.onclick=()=>{discard();locate.value='address';field('address').value=choice.address;selectedPoint={latitude:choice.latitude,longitude:choice.longitude};reviewControls();$('#prepare').click()}
      $('#choices').append(button)
    }
    return
  }
  const old=draft
  count(data)
  references=nextRefs
  evidence=nextEvidence
  draft=data
  field('acceptSource').checked=false
  field('acceptPartial').checked=false
  field('acceptArea').checked=false
  const scope=data.scope
  const issues:Record<string,string>={
    not_found:'El SII no encontró un rol en este punto.',unavailable:'El SII no respondió. Actualiza para reintentar.',
    ambiguous:'Hay varios predios en este punto. Precisa la ubicación.',no_code:'Comuna sin código SII.',
    partial:'Ficha SII no disponible. Se conserva el rol del mapa.',
    mismatch:'La ficha no coincide con el rol del mapa. No se usó su superficie.',incomplete:'Identificador predial incompleto.'
  }
  $('#place').textContent=[legacyService?'El servidor aún no admite ubicar elementos. Este análisis solo incluirá medidas generales.':'',locate.value==='role'?'Ubicación según rol SII':'Google Maps · '+data.address,data.commune+' · '+data.latitude+', '+data.longitude,
    scope.prc_available?'OGUC + PRC · Zona '+scope.zone:scope.outside_prc?'OGUC · Fuera de la cobertura del PRC':'OGUC · Sin PRC publicado en Urbai',
    data.rol?['Rol SII '+data.rol,data.parcel_address].filter(Boolean).join(' · '):'',
    issues[data.parcel_status||''],data.rol&&data.parcel_status==='found'&&data.site_area_source!=='sii'?'El SII no informa superficie de terreno.':''].filter(Boolean).join('\n')
  if(!old||!value('area')||number('area')===old.site_area)field('area').value=data.site_area?String(data.site_area):''
  if(!old)use.value=data.destination||''
  reviewControls()
  $('#confirmation').scrollIntoView({block:'start'})
})}
use.onchange=()=>reviewControls()
field('area').oninput=()=>{field('acceptPartial').checked=false;field('acceptArea').checked=false;reviewControls()}
field('acceptSource').onchange=field('acceptArea').onchange=field('acceptPartial').onchange=reviewControls
function reviewNumbers(){
  const needsSource=!!info?.demo&&!!draft&&!started
  const unverified=needsSource&&!info?.sourceStamp
  const missingUse=needsSource&&!use.value
  const missingSite=needsSource&&!(number('area')>0)
  const blocked=unverified||missingUse||missingSite
  field('area').placeholder=info?.demo?'Completa la superficie':'Opcional'
  $('#requiredData').textContent=unverified?'No se verificó el IFC original. Las estimaciones solo sirven como vista previa. Abre el IFC desde Descargas en Archicad y vuelve a leer el proyecto. Sin cobro.':
    missingUse&&missingSite?'Selecciona el destino e indica la superficie del terreno antes de iniciar.':
    missingUse?'Selecciona el mismo destino que en Urbai App.':missingSite?'Completa la superficie del terreno antes de iniciar.':''
  $('#requiredData').hidden=!blocked
  $('#sourceNote').textContent=info?.native?'Revisé las estimaciones del modelo abierto. La proyección de losas puede diferir de la huella normativa y los niveles pueden incluir pisos auxiliares.':'Confirmo que quiero analizar el IFC de origen. Los cambios hechos en Archicad después de abrirlo quedan fuera del análisis.'
  $('#confirmSource').hidden=!needsSource||unverified
  const pendingSource=blocked||needsSource&&!field('acceptSource').checked
  const preview=draft?.preview
  const box=$('#reviewNumbers')
  box.hidden=!preview
  $('#partial').hidden=true
  $('#confirmArea').hidden=true
  if(!preview||!draft)return pendingSource
  const area=number('area')
  const format=(n:number,digits=3)=>n.toLocaleString('es-CL',{maximumFractionDigits:digits})
  const rows:string[]=[]
  if(draft.local)rows.push(info?.native?'Archicad · estimaciones del proyecto abierto':info?.demo?'Modo demo · IFC de origen':'Medición local · IFC del proyecto abierto')
  const origin=area===draft.site_area?draft.site_area_source:null
  if(area>0)rows.push('Terreno · '+format(area,2)+' m² · '+(origin==='ifc'?'IfcSite (referencia)':origin==='sii'?'SII':'manual'))
  for(const [key,title] of Object.entries(extra)){
    if(!(key in preview))continue
    const val=preview[key]
    rows.push(title+' · '+(val!=null?format(val,key.includes('area')?2:3):'Sin dato')+(draft.local?.added.includes(key)?(info?.native?' · estimado':' · IFC'):''))
  }
  const built=preview.built_area_above_ground,foot=preview.footprint_area
  if(area>0&&built)rows.push('Constructibilidad · '+format(built/area,3))
  if(area>0&&foot)rows.push('Ocupación de suelo · '+format(foot/area,3))
  if(!(area>0&&built&&foot))rows.push('Faltan datos para calcular uno o ambos coeficientes.')
  const suspicious=area>0&&!!foot&&foot>area
  if(suspicious)rows.push('La huella supera el terreno. Revisa el área del predio antes de gastar saldo.')
  const needsArea=!!draft.local?.added.includes('site_area')&&!(area>0)
  if(needsArea)rows.push('Completa la superficie de terreno antes de continuar.')
  box.textContent=rows.join('\n')
  $('#confirmArea').hidden=started||(!suspicious&&origin!=='ifc')
  const missing=!(area>0&&built&&foot&&preview.height_above_ground&&preview.storeys_above_ground&&preview.storeys_below_ground!=null)
  $('#partial').hidden=started||!missing
  return pendingSource||(missing&&!field('acceptPartial').checked)||needsArea||(!$('#confirmArea').hidden&&!field('acceptArea').checked)
}
$('#authorize').onclick=()=>authorize()
async function authorize(){
  if(pending)return
  pending='login'
  notice('En el navegador marca ambos permisos y autoriza la conexión.')
  update()
  try{
    const data=await request('login',{analysis:true})
    reset()
    connected=true
    count(data)
    permission=false
    active=true
    notice()
  }catch(e){notice(errors[(e as Error).message]||errors.auth);return}
  finally{pending='';display()}
  await readOpen()
}
function showResult(data:Result){
  if(data.consultas_restantes!==undefined)count(data)
  $('#steps').replaceChildren(...data.progress.map(step=>{
    const item=element('div','')
    item.append(element('strong','✓ '+step.label),step.text)
    return item
  }))
  if(data.status==='running'){
    progress.textContent='Paso '+(data.step+1)+' de '+STEPS.length+' · '+STEPS[data.step]+'…'
    progress.scrollIntoView({block:'nearest'})
  }else if(data.status==='draft'){
    started=false
    progress.textContent='El análisis aún no ha comenzado.'
  }else if(data.status==='failed'){
    finished=true
    progress.textContent=data.refunded?'No se completó el análisis. Se devolvieron las consultas.':'No se completó el análisis. Verifica la devolución con Urbai.'
  }else if(data.status==='completed'&&data.report){
    finished=true
    analysis.classList.add('complete')
    $('#steps').classList.add('done')
    progress.textContent=draft!.commune+' · '+(draft!.scope.zone?'OGUC + PRC · '+draft!.scope.zone:'OGUC')
    const generation=epoch,snapshot=references
    window.renderUrbaiReport(report,localReport(data.report,snapshot,evidence),Urbai.Locate?async ids=>{
      if(generation!==epoch||snapshot!==references||!finished)return 'El proyecto cambió. Actualiza el análisis.'
      return selectionMessage(await Urbai.Locate!(ids.join('\n')),ids.length)
    }:undefined)
    $('#summary').textContent=(data.summary||'').replace(/\{\{(S\d+)\}\}/g,'[$1]')
    $('#recap').hidden=!data.summary
    analysis.scrollTop=0
  }else throw Error('protocol')
  update()
}
function execute(resume:boolean){
  return task('analysis',async generation=>{
    if(!draft||!info)return
    const {id,credits}=draft
    if(!resume){
      if(reviewNumbers())return
      if(value('area')&&(!/^[0-9]+([.,][0-9]+)?$/.test(value('area'))||number('area')<=0||number('area')>=1e7))throw Error('input')
      if(!await unchanged(generation))return
    }
    started=true
    progress.textContent=resume?'Recuperando el análisis…':'Iniciando análisis…'
    update()
    let data=await api<Result>(resume?{action:'status',id}:{action:'start',id,credits,site_area:number('area')||null,destination:use.value||null})
    for(let n=0;generation===epoch;n++){
      showResult(data)
      if(data.status!=='running')break
      if(n>=32)throw Error('timeout')
      const prior=data.step
      data=await api<Result>({action:'step',id})
      if(data.step===prior&&data.status==='running')await sleep(5000)
    }
  })
}
$('#evaluate').onclick=()=>execute(false)
$('#resume').onclick=()=>execute(true)
$('#repeat').onclick=$('#reread').onclick=readOpen
$('#analysisTab').onclick=()=>{
  active=true
  notice()
  update()
  if(!info)void readOpen()
}
$('#chatTab').onclick=()=>{active=false;notice();update()}
window.addEventListener('urbai-analysis',()=>{
  wantsAnalysis=true
  if(connected&&!pending)$('#analysisTab').click()
})
window.addEventListener('urbai-chat',()=>{
  wantsAnalysis=false
  if(connected&&!pending)$('#chatTab').click()
})
async function boot(){
  login.disabled=true
  for(let i=0;i<40&&typeof Urbai==='undefined';i++) await sleep(100)
  if(typeof Urbai!=='undefined'&&Urbai.AnalysisRequested)wantsAnalysis=await Urbai.AnalysisRequested()
  await run('restore')
  if(connected&&wantsAnalysis&&!active)$('#analysisTab').click()
}
void boot()
