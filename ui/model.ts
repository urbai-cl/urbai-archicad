export type Scope='selection'|'project'
export type Snapshot={scope:Scope; options:Map<string,string>; skipped:number}
const categories:Record<string,string>={
  space:'Espacios',door:'Puertas',window:'Ventanas',stair:'Escaleras',wall:'Muros',slab:'Losas',
  zone:'Zonas',roof:'Cubiertas',railing:'Barandillas',column:'Pilares',beam:'Vigas',
  curtain:'Muros cortina',morph:'Formas',object:'Objetos'
}
const fields:Record<string,string>={
  width:'ancho nominal',height:'altura',thickness:'espesor inicial',room:'altura de zona',
  flight:'ancho de tramo',rise:'contrahuella',going:'huella'
}
const valid=(n:unknown):n is number=>Number.isSafeInteger(n)&&Number(n)>0
function range(pair:number[]){
  if(!Array.isArray(pair)||pair.length!==2||!pair.every(valid)||pair[0]>pair[1]) throw Error('read')
  const m=(v:number)=>(v/1000).toLocaleString('es-CL',{minimumFractionDigits:2,maximumFractionDigits:3})
  return (pair[0]===pair[1]?m(pair[0]):m(pair[0])+'–'+m(pair[1]))+' m'
}
// Rebuild text only from known categories, metrics and positive integers.
export function describe(scope:Scope,json:string):Snapshot {
  const data=JSON.parse(json)
  if(data.error) throw Error(data.error)
  const options=new Map<string,string>(), lines:string[]=[]
  if(scope!=='selection' && valid(data.levels)) lines.push('Niveles: '+data.levels)
  for(const [key,label] of Object.entries(categories)){
    const group=data.groups?.[key]
    if(!group)continue
    if(!valid(group.count))throw Error('read')
    const metrics=[]
    for(const [field,name] of Object.entries(fields)){
      if(group[field])metrics.push((field==='thickness'&&key==='slab'?'espesor':name)+' '+range(group[field]))
    }
    const row=label+': '+group.count+(metrics.length?' · '+metrics.join(', '):'')
    options.set(key,row)
    lines.push(row)
  }
  if(!options.size)throw Error('unsupported')
  if(options.size>1||scope!=='selection')options.set('all',lines.join('\n'))
  return {scope,options,skipped:valid(data.skipped)?data.skipped:0}
}
export function summary(snapshot:Snapshot,key:string){
  const text=snapshot.options.get(key)
  if(!text)throw Error('read')
  const title=snapshot.scope==='selection'?'Selección de Archicad':'Proyecto de Archicad'
  const note=text.includes('ancho nominal')?' El ancho nominal no acredita paso libre.':''
  const partial=snapshot.skipped?' Se omitieron '+snapshot.skipped+' elementos.':''
  return title+' · datos de diseño aproximados.'+partial+'\n'+text+'\nVerificar con la normativa.'+note
}
export function label(key:string){return key==='all'?'Resumen':categories[key]}
