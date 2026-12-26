// Limited STEP reader for explicit IFC quantities. Never evaluate or display file strings.
type Row={type:string; args:string[]}
type Item={count:number;width?:number[];height?:number[]}
const fail=():never=>{throw Error('ifc')}
const types=new Map([
  ['IFCDOOR','door'],['IFCWINDOW','window'],['IFCSTAIR','stair'],
  ['IFCWALL','wall'],['IFCWALLSTANDARDCASE','wall'],['IFCSLAB','slab'],
  ['IFCROOF','roof'],['IFCRAILING','railing'],['IFCCOLUMN','column'],
  ['IFCBEAM','beam'],['IFCCURTAINWALL','curtain'],['IFCSPACE','space']
])
const units=new Set(['IFCPROJECT','IFCUNITASSIGNMENT','IFCSIUNIT','IFCCONVERSIONBASEDUNIT','IFCMEASUREWITHUNIT'])
function fields(text:string){
  const values:string[]=[]
  let depth=0,start=0
  for(let i=0;i<text.length;i++){
    if(text[i]==='(')depth++
    if(text[i]===')')depth--
    if(depth<0)fail()
    if(!depth&&text[i]===','){values.push(text.slice(start,i).trim());start=i+1}
  }
  if(depth)fail()
  values.push(text.slice(start).trim())
  return values
}
function scale(rows:Map<string,Row>,id:string,depth=0):number {
  const row=rows.get(id)
  if(!row||depth>3||row.args[1]!=='.LENGTHUNIT.')return fail()
  if(row.type==='IFCSIUNIT'&&row.args[3]==='.METRE.'){
    const n=new Map([['$',1],['.MILLI.',.001],['.CENTI.',.01],['.DECI.',.1],['.KILO.',1000]]).get(row.args[2])
    return n||fail()
  }
  if(row.type!=='IFCCONVERSIONBASEDUNIT')return fail()
  const unit=rows.get(row.args[3])
  if(unit?.type!=='IFCMEASUREWITHUNIT')return fail()
  const n=Number(/^IFC(?:POSITIVE)?LENGTHMEASURE\(([^()]+)\)$/.exec(unit.args[0])?.[1])
  if(!(n>0&&Number.isFinite(n)))return fail()
  return n*scale(rows,unit.args[1],depth+1)
}
export function parseIfc(text:string){
  if(!/^\s*ISO-10303-21\s*;/i.test(text)||text.length>64*1024*1024)fail()
  // Skip comments and replace quoted STEP values, including escaped single quotes.
  const rows=new Map<string,Row>(),groups:Record<string,Item>={}
  let project='',levels=0,open=false,end=false,schema=false,buffer='',start=0
  for(let i=0;i<text.length;i++){
    const ch=text[i]
    if(ch==="'"||ch==='/'&&text[i+1]==='*'){
      buffer+=text.slice(start,i)
      if(ch==='/'){
        i=text.indexOf('*/',i+2)
        if(i<0)fail()
        i++
        buffer+=' '
      }else{
        const begin=i
        while(++i<text.length){
          if(text[i]!=="'")continue
          if(text[i+1]!=="'")break
          i++
        }
        if(i>=text.length)fail()
        if(!open&&/^\s*FILE_SCHEMA\s*\(\s*\(\s*$/i.test(buffer))
          schema=/^'IFC(2X3|4(?:X[123])?(?:_ADD\d+)?)'$/i.test(text.slice(begin,i+1))
        buffer+='$'
      }
      start=i+1
      continue
    }
    if(ch!==';')continue
    const line=(buffer+text.slice(start,i)).trim()
    start=i+1
    buffer=''
    if(!open){if(line.toUpperCase()==='DATA')open=true;continue}
    if(line.toUpperCase()==='ENDSEC'){end=true;break}
    const m=/^(#\d+)\s*=\s*(\w+)\s*\(/.exec(line)
    if(!m)continue
    const type=m[2].toUpperCase()
    if(type==='IFCBUILDINGSTOREY'){levels++;continue}
    const key=types.get(type)
    if(!key&&!units.has(type))continue
    if(!line.endsWith(')'))fail()
    const args=fields(line.slice(m[0].length,-1).toUpperCase())
    if(!key){
      if(type==='IFCPROJECT'){if(project)fail();project=args[8]}
      if(rows.size>10000||rows.has(m[1]))fail()
      rows.set(m[1],{type,args})
      continue
    }
    const item=groups[key]??={count:0}
    item.count++
    if(key==='door'||key==='window'){
      for(const field of ['width','height'] as const){
        const n=Number(args[field==='width'?9:8])
        if(item.count===1)item[field]=[n,n]
        const range=item[field]
        if(!Number.isFinite(n)||n<=0){delete item[field];continue}
        if(range){range[0]=Math.min(range[0],n);range[1]=Math.max(range[1],n)}
      }
    }
  }
  const assignment=rows.get(project)
  if(!schema||!end||assignment?.type!=='IFCUNITASSIGNMENT')return fail()
  const lengths=(assignment.args[0].match(/#\d+/g)||[]).filter(id=>rows.get(id)?.args[1]==='.LENGTHUNIT.')
  if(lengths.length!==1)fail()
  const factor=scale(rows,lengths[0])
  for(const group of Object.values(groups)){
    for(const field of ['width','height'] as const){
      const range=group[field]
      if(range)group[field]=range.map(v=>Math.round(v*factor*1000))
    }
  }
  return JSON.stringify({levels,groups})
}
