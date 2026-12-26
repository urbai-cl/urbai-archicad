import C from 'clipper-lib'

type Slab={floor:number;top:number|null;rings:[number,number][][]}
type Reading={elevations?:Record<string,number>;outlines?:Slab[];stats?:{topMm?:number};levels?:number;groups:{slab?:{count:number}}}
type Measures=Record<string,number|{value:number;unit:string;source:'geometry';approximate:true}>

// Coordinates in millimetres. Normalize winding so holes subtract only from their own slab.
function unionArea(slabs:Slab[]){
  const clipper=new C.Clipper()
  for(const slab of slabs){
    if(!slab.rings.length)throw Error('outline')
    slab.rings.forEach((ring,i)=>{
      const path=ring.map(([X,Y])=>({X,Y}))
      if(!path.every(p=>Number.isSafeInteger(p.X)&&Number.isSafeInteger(p.Y)))throw Error('outline')
      if(C.Clipper.Orientation(path)!==(i===0))path.reverse()
      if(!clipper.AddPath(path,C.PolyType.ptSubject,true))throw Error('outline')
    })
  }
  const result:{X:number;Y:number}[][]=[]
  const fill=C.PolyFillType.pftNonZero
  if(!clipper.Execute(C.ClipType.ctUnion,result,fill,fill))throw Error('outline')
  const area=Math.round(result.reduce((sum,p)=>sum+C.Clipper.Area(p),0)/1000)/1000
  if(!(area>0&&area<1e7))throw Error('outline')
  return area
}
export function nativeMeasures(data:Reading):Measures{
  const levels=data.elevations??{},zs=Object.values(levels)
  const result:Measures={}
  if(!zs.length||zs.length!==data.levels||!zs.every(Number.isFinite))return result
  const above=zs.filter(z=>z>-.05)
  if(!above.length)return result
  const ground=Math.min(...above)
  const measure=(value:number,unit:string)=>({value,unit,source:'geometry' as const,approximate:true as const})
  result.storeys_below_ground=zs.length-above.length
  const top=data.stats?.topMm
  if(top&&top/1000>ground)result.height_above_ground=measure(Math.round(top-ground*1000)/1000,'m')
  const slabs=data.outlines
  if(!slabs?.length||slabs.length!==data.groups.slab?.count)return result
  try{
    const floors=new Map<number,Slab[]>()
    for(const item of slabs){
      if(!Number.isFinite(levels[item.floor]))return result
      if(!floors.has(item.floor))floors.set(item.floor,[])
      floors.get(item.floor)!.push(item)
    }
    const areas=[...floors].map(([floor,items])=>({z:levels[floor],area:unionArea(items)}))
    const over=areas.filter(a=>a.z>=ground)
    if(!over.length)return result
    const total=(items:typeof areas)=>Math.round(items.reduce((s,a)=>s+a.area,0)*1000)/1000
    // Same 1 cm ground tolerance as the IFC processor. A slab on the ground
    // remains part of the floor area but does not project above the terrain.
    const projecting=slabs.filter(s=>s.top!=null&&s.top>ground+.01)
    const threshold=Math.max(...over.map(a=>a.area))*.1
    result.storeys_above_ground=measure(over.filter(a=>a.area>=threshold).length,'u')
    result.built_area_total=measure(total(areas),'m2')
    result.built_area_above_ground=measure(total(over),'m2')
    if(projecting.length&&slabs.every(s=>Number.isFinite(s.top)))result.footprint_area=measure(unionArea(projecting),'m2')
  }catch{/* Do not substitute a sum of slab faces for the projected union. */}
  return result
}
