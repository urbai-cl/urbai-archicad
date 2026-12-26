export type References=Record<string,{id:string;type:string;storey?:string;name?:string}>
type Item={global_id:string;type:string;location:string|null}
type Row={element?:Item|null;instances?:Item[]}

// Hydrate only indices from the snapshot used for this draft, never arbitrary server IDs.
export function localReport(data:unknown,refs:References){
  const report=data as {results?:Row[]}
  const resolve=(item:Item)=>{
    if(!Object.hasOwn(refs,item.global_id))return null
    const ref=refs[item.global_id]
    return {...item,global_id:ref.id,type:ref.type,location:[ref.storey,ref.name].filter(Boolean).join(' · ')||null}
  }
  return {...report,results:report.results?.map(row=>({...row,element:row.element?resolve(row.element):null,
    instances:row.instances?.flatMap(item=>resolve(item)??[])}))}
}
export function selectionMessage(code:string,count:number){
  const errors:Record<string,string>={
    view:'Abre la planta o la vista 3D del proyecto analizado.',
    missing:'No se encontró una referencia en el modelo actual. Prueba con un elemento o actualiza el análisis.',
    ambiguous:'Hay varias copias con el mismo identificador IFC. No se cambió la selección.',
    selection:'Revisa si los elementos están visibles en 3D y si hay un marco de selección activo.',
    zoom:'Selección realizada. Usa Zoom a la selección para acercar la vista.'
  }
  return code==='ok'?(count===1?'Elemento seleccionado en Archicad.':count+' elementos seleccionados en Archicad.'):
    errors[code]||'No se pudo seleccionar. Comprueba el modelo abierto.'
}
