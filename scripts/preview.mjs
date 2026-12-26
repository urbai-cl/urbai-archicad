// Offline preview only. This adapter is never packaged with the Archicad add-on.
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs'
function preview() {
  const marker = document.createElement('div')
  marker.textContent='VISTA PREVIA · DATOS SIMULADOS'
  marker.style.cssText='font:600 10px sans-serif;letter-spacing:1px;text-align:center;padding:7px;color:#5136ac;background:#f2efff'
  document.body.prepend(marker)
  document.body.style.maxWidth='450px'
  document.body.style.margin='0 auto'
  document.body.style.boxShadow='0 0 28px #1a104515'
  document.documentElement.style.background='#f2f2f6'
  const login=document.querySelector('#login')
  login.textContent='Probar el chat'
  let credits=3, reply='', ready=0, step=0
  window.Urbai={
    async Model(scope){
      const door={count:1,width:[900,900],height:[2100,2100]}
      if(scope==='analysis')return JSON.stringify({levels:2,address:'Dirección de ejemplo',groups:{door,wall:{count:12}}})
      return JSON.stringify(scope==='selection'?{groups:{door}}:{levels:2,groups:{door,wall:{count:12},stair:{count:1,going:[260,260],rise:[165,165]}},stats:{topMm:6580,wallFloors:2}})
    },
    async Geometry(){reply=JSON.stringify({geometry:{storeys_below_ground:0}});ready=0;return ''},
    async Start(input){
      const req=JSON.parse(input)
      let data={}
      switch(req.op){
        case 'restore':data={error:'auth'};break
        case 'login':credits=3;data={consultas_restantes:credits};break
        case 'communes':data={prc:['Providencia','Santiago','Ñuñoa'].map(comuna=>({comuna}))};break
        case 'analysis':{
          const {action}=req.payload
          if(action==='prepare'){
            step=0
            credits=15
            data={id:'preview',address:'Dirección de ejemplo',latitude:-33.4,longitude:-70.6,commune:'Comuna de prueba',
              scope:{zone:'Ejemplo',prc_available:true},inventory:{rules:5,version:'Simulación'},credits:8,consultas_restantes:credits}
          }else{
            if(action==='start')credits-=8
            if(action==='step')step++
            const progress=['Medidas del modelo','Zona y normas aplicables','Límites del PRC','Límites de la OGUC','Comparación con los límites','Resumen del análisis']
              .slice(0,step).map(label=>({label,text:'Paso simulado'}))
            data={id:'preview',step,progress,status:step===6?'completed':'running',consultas_restantes:credits}
            if(step===6){
              const counts={fails:1,needs_review:1,complies:1,not_applicable:1,not_verifiable:1}
              data.report={id:'preview',created_at:new Date().toISOString(),counts,inputs:{inventory:{titles:{1:'Ejemplos'},subjects:{},source:'Simulación',version:'local'}},
                results:Object.keys(counts).map((status,i)=>({status,source:'Ejemplo',rule_id:'DEMO-'+i,title:1,parameter:'Observación simulada '+(i+1),missing:[],citation_ids:[],explanation:'Sin validez normativa.'}))}
            }
          }
          break
        }
        case 'ask':{
          const source=req.source==='PRC'?'PRC de '+req.commune:req.source
          data=credits>0?{
            respuesta:'Consulta de prueba en '+source+'. Abre la referencia para ver cómo se muestra un extracto. [S1]',
            citas:[{id:'S1',articulo:'Artículo de ejemplo',cita:'Aquí aparecerá el texto citado de '+source+'. Esta demostración no contiene disposiciones normativas reales.'}],
            conversacion_id:'demo',consultas_restantes:--credits
          }:{error:'empty'}
          break
        }
        case 'billing':
          credits=3
          marker.textContent='SIMULACIÓN · SALDO RESTABLECIDO'
          break
        default:data={consultas_restantes:credits}
      }
      reply=JSON.stringify(data)
      ready=Date.now()+(req.op==='ask'||req.op==='analysis'?350:0)
      return true
    },
    async Poll(){return Date.now()>=ready?reply:''},
    async Cancel(){return true}
  }
}
const html=readFileSync('dist/panel.html','utf8')
  .replace('Autoriza tu cuenta en el navegador.','La vista previa funciona sin conexión.')
  .replace('<script>',()=>'<script>('+preview.toString()+')();</script><script>')
  .replaceAll('Autoriza tu cuenta en el navegador.', 'Vista previa local sin conexión a Urbai.')
  .replace('Gestionar mi plan ↗','Gestionar mi plan · Simular recarga')
mkdirSync('artifacts',{recursive:true})
writeFileSync('artifacts/Vista-previa.html',html)

