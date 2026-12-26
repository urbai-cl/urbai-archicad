import {nativeMeasures} from './native'
import {describe} from './model'
import {readIfcMetadata} from '../third_party/urbai/ifc-metadata'
export {STEPS, OGUC_DESTINATIONS} from '../third_party/urbai/compliance'
export type Point={latitude:number;longitude:number}
export type Place=Point|{address:string}|{commune:string;manzana:number;predio:number}
export type Result={
  id:string;status:'draft'|'running'|'failed'|'completed';step:number;progress:{label:string;text:string}[]
  consultas_restantes?:number;summary?:string;report?:unknown;refunded?:boolean
}
export type Draft={
  id:string;address:string;latitude:number;longitude:number;commune:string;site_area:number|null;destination:string|null
  inventory:{version:string;rules:number};credits:number;consultas_restantes:number;rol?:string
  parcel_status?:string;parcel_address?:string;parcel_commune?:number;site_area_source?:'ifc'|'sii'|null
  local?:{source:string;added:string[]}|null
  preview?:Record<string,number|null>
  scope:{outside_prc:boolean;prc_available:boolean;zone:string|null}
}
export type Choices={choices:(Point&{address:string})[]}
export const inChile=(p?:Point):p is Point=>!!p&&Number.isFinite(p.latitude)&&Number.isFinite(p.longitude)&&
  p.latitude>=-57&&p.latitude<=-17&&p.longitude>=-111&&p.longitude<=-66
export function fromIfc(text:string){
  const projects=readIfcMetadata(text).projects
  if(projects.length!==1)throw Error('ambiguous')
  const locations=projects[0].locations.filter(inChile)
  const addresses=projects[0].addresses.filter(a=>a.hasAddressDetails)
  if(locations.length>1||(!locations.length&&addresses.length>1))throw Error('ambiguous')
  const point=locations[0]
  return {point:point?{latitude:point.latitude,longitude:point.longitude}:undefined,
    address:addresses.length===1?addresses[0].address:''}
}
export function inspect(raw:string){
  const snapshot=describe('project',raw)
  const data=JSON.parse(raw)
  const lines=snapshot.options.get('all')!.split('\n')
  const model:Record<string,number>={}
  if(Number.isSafeInteger(data.levels)&&data.levels>0)model.levels=data.levels
  for(const [key,name] of Object.entries({wall:'walls',slab:'slabs',zone:'spaces',door:'doors',object:'objects',stair:'stairs'})){
    if(data.groups[key])model[name]=data.groups[key].count
  }
  const measures={min_space_clear_height:data.groups.zone?.room?.[0],min_door_width:data.groups.door?.width?.[0],
    min_tread_length:data.groups.stair?.going?.[0],max_riser_height:data.groups.stair?.rise?.[1]}
  for(const [name,n] of Object.entries(measures))if(n)model[name]=n/1000
  const suggested:Record<string,number>={}
  for(const [key,name,label,scale] of [
    ['wallFloors','storeys_above_ground','Pisos de origen de muros',1],
    ['topMm','height_above_ground','Cota máxima desde el cero del proyecto (m)',1000],
    ['slabHundredths','built_area_total','Caras superiores de losas (m²)',100],
    ['baseHundredths','footprint_area','Losas del piso de índice 0 (m²)',100]
  ] as const){
    const value=data.stats?.[key]
    if(Number.isSafeInteger(value)&&value>0){
      suggested[name]=value/scale
      lines.push(label+' · '+(value/scale).toLocaleString('es-CL'))
    }
  }
  for(const [key,label] of [['ifcDoors','IfcDoor'],['ifcWindows','IfcWindow'],['ifcStairs','IfcStair']]){
    const n=data.stats?.[key]
    if(Number.isSafeInteger(n)&&n>0)lines.push('Objetos clasificados como '+label+' · '+n)
  }
  let address=typeof data.address==='string'?data.address.trim():''
  const projectAddress=address
  let point:Point|undefined=inChile(data.location)?{latitude:data.location.latitude,longitude:data.location.longitude}:undefined
  let origin='Archicad'
  if(data.metadata)try{
    const ifc=fromIfc(data.metadata)
    if(ifc.point&&(!point||(data.demo===true&&data.sourceStamp))){point=ifc.point;origin='IfcSite'}
    if(!address&&ifc.address){address=ifc.address;if(!point)origin='IFC'}
  }catch{/* A missing or ambiguous site must be confirmed manually. */}
  const missing=['door','stair','zone'].filter(k=>!data.groups[k]).map(k=>({door:'puertas',stair:'escaleras',zone:'zonas'})[k])
  const warning=missing.length?'Sin categorías nativas de '+missing.join(', ')+'. Pueden existir como objetos.':''
  const native=data.demo===true&&!data.sourceStamp?nativeMeasures(data):undefined
  return {model,suggested,lines,warning,address,point,origin,projectAddress,native,demo:data.demo===true,sourceStamp:data.sourceStamp as string|undefined}
}
