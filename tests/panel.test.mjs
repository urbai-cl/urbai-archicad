import {test} from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'

async function checkHover(button) {
  await button.hover()
  const colors=await button.evaluate(async el=>{
    getComputedStyle(el).backgroundColor
    await Promise.all(el.getAnimations().map(a=>a.finished))
    const style=getComputedStyle(el)
    return [style.backgroundColor,style.color,style.opacity]
  })
  assert.deepEqual(colors,['rgb(72, 32, 181)','rgb(255, 255, 255)','1'])
}

test('Panel compacto, cuenta, fuentes, citas y gestión del plan',async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:386,height:644}})
  p.setDefaultTimeout(4000)
  const errors=[]
  p.on('pageerror',error=>errors.push(error.message))
  await p.addInitScript(()=>{
    let response, credits=3
    window.actions=[]
    window.Urbai={
      Start:async text=>{
        const req=JSON.parse(text)
        actions.push(req)
        response={consultas_restantes:credits}
        if(req.op==='restore') response={error:'auth'}
        if(req.op==='communes') response={prc:[{comuna:'Santiago'},{comuna:'Temuco'}]}
        if(req.op==='billing') credits=5
        if(req.op==='ask'){
          response=req.question==='fallo'?{error:'network'}:
            req.question==='aclarar'?{respuesta:'¿Qué zona?',citas:[],conversacion_id:'aclarar',consultas_restantes:credits}:
            {respuesta:'Ejemplo de respuesta [S1]',citas:[{id:'S1',articulo:'Art. de prueba',cita:'Extracto de prueba <img src=x>'}],
             conversacion_id:req.commune||req.source,consultas_restantes:--credits}
        }
        return true
      },
      Poll:async()=>JSON.stringify(response)
    }
  })
  await p.goto(pathToFileURL(resolve('dist/panel.html')).href)
  await p.waitForSelector('#login:enabled')
  assert.ok(await p.locator('header img').evaluate(img=>img.naturalWidth>0))
  if(process.env.CAPTURE) await p.screenshot({path:'dist/acceso.png'})
  await checkHover(p.locator('#login'))
  await p.click('#login')
  await p.waitForSelector('#account')
  assert.match(await p.textContent('#balance'),/3 consultas/)
  if(process.env.CAPTURE) await p.screenshot({path:'dist/chat.png'})
  const ask=async question=>{
    await p.fill('textarea',question)
    await p.press('textarea','Enter')
    await p.waitForSelector('#balance:enabled')
  }
  await ask('¿Qué altura mínima debe tener un dormitorio?')
  await p.click('.cite')
  assert.match(await p.textContent('blockquote'),/<img/)
  assert.equal(await p.locator('blockquote img').count(),0)
  await p.click('.cite')
  assert.equal(await p.isVisible('blockquote'),false)
  await p.click('[data-source=LGUC]')
  assert.equal(await p.locator('.user').count(),0)
  await ask('aclarar')
  assert.match(await p.textContent('.answer'),/sin citas/)
  await p.click('[data-source=OGUC]')
  await ask('¿Y en el segundo piso?')
  assert.equal(await p.evaluate(()=>actions.at(-1).thread),'OGUC')
  await p.click('[data-source=PRC]')
  await p.selectOption('#commune','Santiago')
  await ask('fallo')
  assert.match(await p.textContent('#status'),/saldo/)
  assert.equal(await p.inputValue('textarea'),'fallo')
  await p.selectOption('#commune','Temuco')
  assert.equal(await p.inputValue('textarea'),'')
  await ask('¿Qué usos de suelo se permiten?')
  assert.equal(await p.evaluate(()=>actions.at(-1).commune),'Temuco')
  assert.equal(await p.isDisabled('textarea'),true)
  await p.click('.cite')
  await p.waitForSelector('blockquote')
  await p.click('#billing')
  await p.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await p.waitForSelector('#balance:enabled')
  await p.click('#balance')
  await p.waitForSelector('textarea:enabled')
  assert.match(await p.textContent('#balance'),/5 consultas/)
  assert.equal(await p.evaluate(()=>actions.filter(r=>r.question==='fallo').length),1)
  await p.setViewportSize({width:270,height:435})
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),270)
  await p.click('#new')
  assert.equal(await p.locator('.user').count(),0)
  await p.click('#logout')
  await p.waitForSelector('#welcome')
  assert.deepEqual(errors,[])
})

test('La vista previa funciona sin cuenta ni red y no se incluye en el complemento',async t=>{
  const {execFileSync}=await import('node:child_process')
  const {readFileSync}=await import('node:fs')
  execFileSync(process.execPath,['scripts/preview.mjs'])
  assert.ok(!readFileSync('dist/panel.html','utf8').includes('DATOS SIMULADOS'))
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:386,height:700},offline:true})
  p.setDefaultTimeout(4000)
  await p.goto(pathToFileURL(resolve('artifacts/Vista-previa.html')).href)
  await p.click('#login')
  await p.click('[data-source=PRC]')
  await p.selectOption('#commune','Ñuñoa')
  for(let i=0;i<3;i++){
    await p.fill('textarea','¿Cómo funciona el panel?')
    await p.click('#send')
    await p.waitForSelector('#balance:enabled')
  }
  await p.locator('.cite').last().click()
  assert.match(await p.locator('blockquote').last().textContent(),/Ñuñoa/)
  await p.click('#billing')
  await p.waitForSelector('textarea:enabled')
  assert.equal(await p.textContent('#balance'),'3 consultas')
  await p.click('#analysisTab')
  await p.click('#prepare')
  await p.click('#evaluate')
  await p.waitForSelector('#results .recharts-sector',{timeout:8000})
  assert.match(await p.textContent('#balance'),/7 consultas/)
})

test('Datos BIM voluntarios, reducción, revisión de cambios y aislamiento',async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:344,height:680},offline:true})
  p.setDefaultTimeout(4000)
  await p.addInitScript(()=>{
    window.actions=[]
    window.sample={error:'none'}
    window.Urbai={
      Model:async()=>JSON.stringify(sample),
      Start:async x=>{actions.push(JSON.parse(x));return true},
      Poll:async()=>JSON.stringify({consultas_restantes:4,respuesta:'Revisa [S1].',citas:[{id:'S1',articulo:'Prueba',cita:'Test'}],conversacion_id:'x'})
    }
  })
  await p.goto(pathToFileURL(resolve('dist/panel.html')).href)
  await p.click('#selection')
  assert.match(await p.innerText('#status'),/Selecciona/)
  await p.evaluate(()=>window.sample={levels:4,groups:{door:{count:98,width:[850,2740],height:[2100,2228],address:'privado'},window:{count:170},unknown:{count:1}},guid:'privado'})
  await p.click('#project')
  assert.match(await p.innerText('#metrics'),/Ventanas: 170/)
  await p.selectOption('#category','door')
  assert.doesNotMatch(await p.innerText('#metrics'),/privado|Ventanas|Niveles/)
  await p.fill('textarea','x'.repeat(950))
  assert.equal(await p.isDisabled('#send'),true)
  await p.fill('textarea','¿Qué debo revisar?')
  await p.evaluate(()=>sample.groups.door.width[0]=900)
  await p.click('#send')
  assert.match(await p.innerText('#status'),/cambió/)
  assert.equal(await p.evaluate(()=>actions.length),1)
  const text=await p.innerText('#metrics')
  assert.match(text,/0,90–2,74 m/)
  await p.click('#send')
  await p.waitForSelector('.cite')
  assert.equal(await p.evaluate(()=>actions.at(-1).question),'¿Qué debo revisar?\n\n'+text)
  assert.equal(await p.isVisible('#details'),false)
  await p.click('#selection')
  await p.click('#detach')
  await p.fill('textarea','Otra pregunta')
  await p.click('#send')
  await p.waitForSelector('#selection:enabled')
  assert.equal(await p.evaluate(()=>actions.at(-1).question),'Otra pregunta')
  await p.click('#selection')
  await p.click('[data-source=LGUC]')
  assert.equal(await p.isVisible('#details'),false)
  await p.click('#project')
  await p.evaluate(()=>window.dispatchEvent(new Event('urbai-project-change')))
  assert.equal(await p.isVisible('#details'),false)
  assert.equal(await p.locator('.user').count(),0)
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),344)
})

async function reviewPanel(t){
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:386,height:644}})
  p.setDefaultTimeout(4200)
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  t.after(()=>assert.deepEqual(errors,[]))
  const result=process.env.ARCHICAD_TEST_RESULT?JSON.parse((await import('node:fs')).readFileSync(process.env.ARCHICAD_TEST_RESULT,'utf8')):null
  await p.addInitScript(result=>{
    let response,step=0
    window.actions=[]
    window.scopes=[]
    window.levels=4
    window.exports=[]
    window.Urbai={
      Locate:async ids=>{window.located=ids;return window.locateError||'ok'},
      Geometry:async mode=>{
        window.exports.push(mode)
        response={geometry:{storeys_below_ground:0,...(window.withGround?{ground_reference_m:0}:{})}}
        if(window.testRefs){
          response.references=window.testRefs
          response.geometry.min_door_width={value:0.55,unit:'m',source:'declared',approximate:false,values:[0.55,0.62]}
        }
        return window.exportError||''
      },
      SaveAddress:async data=>{
        if(window.saved||window.readOnly)return false
        window.saved=data.replace('\n',', ')
        return true
      },
      Model:async scope=>{
        scopes.push(scope)
        return JSON.stringify({name:'private.ifc',demo:window.isDemo,elevations:window.testLevels,outlines:window.testSlabs,sourceStamp:window.stamp,address:window.saved,location:window.point,metadata:window.ifcMeta,levels,stats:{topMm:12650,slabHundredths:543251,ifcDoors:7},
          groups:{wall:{count:316,height:[1220,4550]},object:{count:449},slab:{count:28},
          zone:{count:3,room:[2250,3020]},stair:{count:2,going:[225,310],rise:[135,165]},
          door:{count:5,width:[820,1200],guid:'private-id'}}})
      },
      Start:async raw=>{
        const req=JSON.parse(raw)
        actions.push(req)
        response={consultas_restantes:20}
        if(req.op==='analysis'){
          const {action}=req.payload
          response={status:'running',progress:[],step,consultas_restantes:12}
          if(action==='prepare')response={id:'test',address:'Dirección de prueba',commune:'Santiago',latitude:-33.456,longitude:-70.653,scope:{zone:'Z1',prc_available:true},inventory:{rules:1200,version:'Ejemplo'},credits:8,consultas_restantes:20}
          if(action==='prepare'&&window.testParcel){
            const selected=!window.testPartial
            Object.assign(response,{
              address:'Calle Ejemplo 123',rol:'1234-2',parcel_address:'CALLE EJEMPLO 121',parcel_status:'found',
              local:req.payload.geometry?{source:req.payload.geometry_source,added:selected?['site_area','footprint_area']:[]}:null,
              site_area:selected?132.51:null,site_area_source:selected?'ifc':null,
              preview:selected?{storeys_above_ground:4,storeys_below_ground:req.payload.model.storeys_below_ground??req.payload.geometry?.storeys_below_ground,built_area_above_ground:6758.27,footprint_area:2238.683,height_above_ground:11.64}:{footprint_area:null}
            })
          }
          if(action==='step')response.step=++step
          if(action==='step'&&step===6)response=result||{status:'completed',progress:[],step,consultas_restantes:12,
            report:{inputs:{inventory:{titles:{},subjects:{},source:'Prueba',version:'1'}},results:[{status:'needs_review',title:'1',parameter:'Prueba',missing:[],citation_ids:[],source:'Prueba',rule_id:'ej'}],counts:{needs_review:1}}}
          if(window.testRefs&&response.report){
            const row=response.report.results[0]
            row.calculation='0,5500123 m · Límite 0,9 m'
            row.instances=Object.keys(window.testRefs).map(global_id=>({global_id,status:'needs_review',detected:'0,55 m',calculation:row.calculation}))
            response.report.results.push({...row,rule_id:'other',status:'fails',instances:[]})
          }
          if(window.fail){response={error:window.fail};window.fail=''}
        }
        return true
      },
      Poll:async()=>window.hold?'':JSON.stringify(response)
    }
  },result)
  await p.goto(pathToFileURL(resolve('dist/panel.html')).href)
  await p.waitForSelector('#analysisTab:enabled')
  await p.fill('textarea','Borrador')
  await p.click('#analysisTab')
  await p.waitForSelector('#address:enabled')
  return p
}
test('Ubicación requerida, cambios, 6 pasos, cargo único y componente original',async t=>{
  const p=await reviewPanel(t)
  assert.deepEqual(await p.evaluate(()=>scopes),['analysis'])
  assert.ok(await p.isDisabled('#prepare'))
  await p.fill('#address','Calle Prueba 123, Santiago')
  await p.evaluate(()=>window.levels=5)
  await p.click('#prepare')
  await p.waitForSelector('#status')
  assert.match(await p.textContent('#status'),/Cambiaron/)
  assert.deepEqual(await p.evaluate(()=>actions.map(a=>a.op)),['restore'])
  await p.fill('#address','Calle Prueba 123, Santiago')
  await p.click('#prepare')
  await p.waitForSelector('#evaluate:enabled')
  assert.match(await p.textContent('#place'),/Zona Z1/)
  assert.match(await p.textContent('#evaluate'),/8 consultas/)
  await p.selectOption('#use','educacion')
  await p.click('#evaluate')
  await p.waitForSelector('#results [aria-label="Filtrar por estado"]')
  const batch=await p.evaluate(()=>actions.slice(1).map(a=>a.payload))
  assert.deepEqual(batch.map(a=>a.action),['prepare','start',...Array(6).fill('step')])
  assert.equal(batch[0].model.min_door_width,.82)
  assert.equal(batch[0].model.height_above_ground,undefined)
  assert.equal(batch[1].destination,'educacion')
  assert.doesNotMatch(JSON.stringify(batch),/private|IFCPOSTALADDRESS|Borrador/)
  await p.waitForSelector('#results .recharts-sector')
  if(process.env.CAPTURE){await p.waitForTimeout(1050);await p.screenshot({path:'dist/report-test.png'})}
  await p.locator('#results details summary').first().click()
  await p.waitForSelector('#results li details')
  assert.match(await p.textContent('#balance'),/12 consultas/)
  await p.click('#chatTab')
  assert.equal(await p.inputValue('textarea'),'Borrador')
  await p.evaluate(()=>window.dispatchEvent(new Event('urbai-project-change')))
  assert.equal(await p.locator('#results h3').count(),0)
  assert.equal(await p.inputValue('#address'),'')
})
test('Recuperación sin nuevo cargo y cambio de proyecto',async t=>{
  const p=await reviewPanel(t)
  await p.fill('#address','Calle Prueba 123, Santiago')
  await p.evaluate(()=>window.fail='coverage')
  await p.click('#prepare')
  await p.waitForSelector('#status')
  assert.match(await p.textContent('#status'),/zona única/)
  assert.ok(await p.isHidden('#evaluate'))
  await p.click('#prepare')
  await p.evaluate(()=>window.fail='network')
  await p.click('#evaluate')
  await p.waitForSelector('#resume')
  await p.evaluate(()=>window.hold=true)
  await p.click('#resume')
  await p.waitForFunction(()=>actions.at(-1).payload.action==='status')
  await p.evaluate(()=>{window.dispatchEvent(new Event('urbai-project-change'));window.hold=false})
  await p.waitForSelector('#analysisTab:enabled')
  assert.equal(await p.evaluate(()=>actions.filter(a=>a.payload?.action==='start').length),1)
  assert.equal(await p.evaluate(()=>actions.filter(a=>a.payload?.action==='step').length),0)
})

test('Solo el proyecto activo, sin selector ni alternativa si falla la exportación',async t=>{
  const p=await reviewPanel(t)
  assert.equal(await p.locator('input[type=file],#method,#findRef,#ifc').count(),0)
  await p.evaluate(()=>{window.exportError='export';window.testParcel=true;window.testPartial=true})
  await p.fill('#address','Calle Ejemplo 123, Santiago')
  await p.click('#prepare')
  await p.waitForSelector('#prepare:enabled')
  assert.match(await p.textContent('#status'),/exportar/)
  assert.equal(await p.evaluate(()=>actions.length),1)
  await p.evaluate(()=>window.exportError='')
  await p.click('#prepare')
  await p.waitForSelector('#acceptPartial:visible')
  assert.ok(await p.isDisabled('#evaluate'))
  assert.deepEqual(await p.evaluate(()=>window.exports),['export','export'])
  const req=await p.evaluate(()=>actions.at(-1).payload)
  assert.equal(req.geometry_source,'export')
  assert.deepEqual(req.location,{address:'Calle Ejemplo 123, Santiago'})
  assert.equal(req.geometry.storeys_below_ground,0)
  assert.doesNotMatch(JSON.stringify(req),/private|guid|\.ifc|reference/)
  await p.check('#acceptPartial')
  assert.ok(await p.isEnabled('#evaluate'))
})
test('Rol manual prevalece sobre coordenadas y guarda la dirección SII solo al solicitarlo',async t=>{
  const p=await reviewPanel(t)
  await p.evaluate(()=>{window.testParcel=true;window.point={latitude:-33.45123,longitude:-70.65123}})
  await p.click('#reread')
  await p.waitForSelector('#locate:enabled')
  assert.equal(await p.inputValue('#locate'),'project')
  await p.selectOption('#locate','role')
  await p.fill('#roleCommune','Santiago')
  await p.fill('#role','1234-0')
  assert.ok(await p.isDisabled('#prepare'))
  await p.fill('#role','1234-2')
  await p.click('#prepare')
  await p.waitForSelector('#saveAddress:visible')
  assert.deepEqual(await p.evaluate(()=>actions.at(-1).payload.location),{commune:'Santiago',manzana:1234,predio:2})
  assert.equal(await p.evaluate(()=>window.saved),undefined)
  assert.match(await p.textContent('#writeHint'),/CALLE EJEMPLO 121, Santiago/)
  assert.match(await p.textContent('#reviewNumbers'),/Constructibilidad · 51,002\nOcupación de suelo · 16,894/)
  await p.click('#saveAddress')
  await p.waitForSelector('#saveAddress',{state:'hidden'})
  assert.equal(await p.evaluate(()=>window.saved),'CALLE EJEMPLO 121, Santiago')
  assert.ok(await p.isDisabled('#evaluate'))
  await p.check('#acceptArea')
  assert.ok(await p.isEnabled('#evaluate'))
  assert.equal(await p.evaluate(()=>actions.filter(a=>a.payload?.action==='start').length),0)
})
test('Dirección manual invalida el punto anterior y respeta una calle existente',async t=>{
  const p=await reviewPanel(t)
  await p.evaluate(()=>{window.testParcel=true;window.saved='Anterior 123, Santiago';window.point={latitude:-33.45123,longitude:-70.65123}})
  await p.click('#reread')
  await p.click('#prepare')
  await p.waitForSelector('#acceptArea:visible')
  assert.deepEqual(await p.evaluate(()=>actions.at(-1).payload.location),{latitude:-33.45123,longitude:-70.65123})
  await p.selectOption('#locate','address')
  await p.fill('#address','Nueva 123, Santiago')
  await p.click('#prepare')
  await p.waitForSelector('#acceptArea:visible')
  assert.deepEqual(await p.evaluate(()=>actions.at(-1).payload.location),{address:'Nueva 123, Santiago'})
  assert.ok(await p.isHidden('#saveAddress'))
  assert.equal(await p.evaluate(()=>window.saved),'Anterior 123, Santiago')
})
test('Sin permisos de escritura se conserva el análisis manual sin cambios en el proyecto',async t=>{
  const p=await reviewPanel(t)
  await p.evaluate(()=>{window.testParcel=true;window.readOnly=true})
  await p.fill('#address','Calle Ejemplo 123, Santiago')
  await p.click('#prepare')
  await p.click('#saveAddress')
  await p.waitForSelector('#saveAddress:enabled')
  assert.match(await p.textContent('#status'),/permisos/)
  assert.equal(await p.evaluate(()=>window.saved),undefined)
  await p.check('#acceptArea')
  assert.ok(await p.isEnabled('#evaluate'))
})
test('Metadatos IFC recibidos de Archicad sin selector externo',async t=>{
  if(!process.env.TEST_IFC)return t.skip('Requiere el IFC de prueba')
  const p=await reviewPanel(t)
  const text=(await import('node:fs')).readFileSync(process.env.TEST_IFC,'utf8')
  const subset=text.split('\n').filter(l=>/^(ISO-10303-21;|FILE_SCHEMA|#\d+=\s*IFC(PROJECT|SITE|BUILDING|POSTALADDRESS|RELAGGREGATES)\()/.test(l)).join('\n')
  await p.evaluate(meta=>{
    window.ifcMeta=meta
    window.point={latitude:-33.45,longitude:-70.66}
    window.isDemo=true
    window.stamp='verified'
  },subset)
  await p.click('#reread')
  await p.waitForSelector('#prepare:enabled')
  assert.ok((await p.textContent('#origin')).trim())
  await p.click('#prepare')
  await p.waitForSelector('#acceptSource:visible')
  const payload=await p.evaluate(()=>actions.at(-1).payload)
  assert.equal(payload.geometry_source,'project_ifc')
  assert.ok(Number.isFinite(payload.location.latitude) && payload.location.latitude !== -33.45)
  assert.doesNotMatch(JSON.stringify(payload),/IFCPOSTALADDRESS|private|\.ifc/)
})
test('El servidor anterior puede preparar sin cota y sin iniciar el cobro',async t=>{
  const p=await reviewPanel(t)
  await p.evaluate(()=>{window.isDemo=true;window.saved='Calle 123, Santiago';window.stamp='ok';window.withGround=true})
  await p.click('#reread')
  await p.waitForSelector('#prepare:enabled')
  await p.evaluate(()=>window.fail='input')
  await p.click('#prepare')
  await p.waitForSelector('#acceptSource:visible')
  const steps=await p.evaluate(()=>actions.filter(a=>a.op==='analysis').map(a=>a.payload))
  assert.deepEqual(steps.map(s=>s.action),['prepare','prepare'])
  assert.equal(steps[0].geometry.ground_reference_m,0)
  assert.ok(!('ground_reference_m' in steps[1].geometry))
})
test('Demo con IFC de origen disponible y confirma el alcance sin enviar ruta ni marca',async t=>{
  const p=await reviewPanel(t)
  await p.evaluate(()=>{window.isDemo=true;window.testParcel=true;window.saved='Calle 123, Santiago'})
  await p.click('#reread')
  await p.waitForSelector('#demoNotice:visible')
  assert.ok(await p.isEnabled('#prepare'))
  assert.equal(await p.locator('input[type=file]').count(),0)
  await p.evaluate(()=>window.stamp='private-stamp')
  await p.click('#reread')
  await p.click('#prepare')
  await p.waitForSelector('#acceptSource:visible')
  const req=await p.evaluate(()=>actions.at(-1).payload)
  assert.equal(req.geometry_source,'project_ifc')
  assert.doesNotMatch(JSON.stringify(req),/private|\.ifc/)
  await p.check('#acceptArea')
  assert.ok(await p.isDisabled('#evaluate'))
  await p.check('#acceptSource')
  assert.ok(await p.isDisabled('#evaluate'))
  assert.match(await p.textContent('#requiredData'),/destino/)
  await p.selectOption('#use','educacion')
  await p.fill('#area','')
  assert.ok(await p.isDisabled('#evaluate'))
  await p.fill('#area','132,51')
  await p.check('#acceptArea')
  assert.ok(await p.isEnabled('#evaluate'))
  await p.evaluate(()=>window.stamp='changed')
  await p.click('#evaluate')
  await p.waitForSelector('#prepare:enabled')
  assert.equal(await p.evaluate(()=>actions.filter(a=>a.payload?.action==='start').length),0)
})

test('Demo sin ruta mide losas del proyecto y evita dobles conteos, sin procesador ni archivos',async t=>{
  const p=await reviewPanel(t)
  await p.evaluate(()=>{
    window.isDemo=true
    window.testParcel=true
    window.saved='Calle 123, Santiago'
    window.testLevels={'-1':-3,0:0,1:3,2:6}
    const square=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]].map(([x,y])=>[x*1000,y*1000])
    const base={floor:0,top:.02,rings:[square(0,0,10,10),square(1,1,2,2)]}
    window.testSlabs=[base,{floor:0,top:.01,rings:[square(5,0,10,10)]},{floor:1,top:3,rings:[square(0,0,10,10)]},
      {floor:-1,top:-3,rings:[square(0,0,20,20)]},...Array(24).fill(base)]
    delete window.Urbai.Geometry
  })
  await p.click('#reread')
  await p.waitForSelector('#demoNotice:visible')
  assert.match(await p.textContent('#demoNotice'),/Lectura directa/)
  await p.click('#prepare')
  await p.waitForSelector('#requiredData:visible')
  const req=await p.evaluate(()=>actions.at(-1).payload)
  assert.equal(req.geometry_source,'archicad')
  assert.equal(req.geometry.built_area_total.value,646)
  assert.equal(req.geometry.built_area_above_ground.value,246)
  assert.equal(req.geometry.footprint_area.value,100)
  assert.equal(req.geometry.storeys_below_ground,1)
  assert.equal(req.geometry.storeys_above_ground.value,2)
  assert.equal(req.geometry.height_above_ground.value,12.65)
  assert.equal(req.geometry.footprint_area.approximate,true)
  assert.equal(req.geometry.site_area,undefined)
  assert.doesNotMatch(JSON.stringify(req),/rings|outlines|elevations|private|guid/)
  await p.check('#acceptArea')
  assert.ok(await p.isDisabled('#evaluate'))
  await p.selectOption('#use','educacion')
  assert.ok(await p.isDisabled('#evaluate'))
  assert.match(await p.textContent('#requiredData'),/Sin cobro/)
  assert.deepEqual(await p.evaluate(()=>window.exports),[])
})
test('Demo sin ruta y contornos incompletos permite ubicar por rol sin inventar superficie',async t=>{
  const p=await reviewPanel(t)
  await p.evaluate(()=>{
    window.isDemo=true
    window.testLevels={0:0,1:3,2:6,3:9}
    window.testSlabs=[{floor:0,rings:[]}]
    window.testParcel=true
    window.testPartial=true
  })
  await p.click('#reread')
  await p.selectOption('#locate','role')
  await p.fill('#roleCommune','Santiago')
  await p.fill('#role','1234-2')
  await p.click('#prepare')
  await p.waitForSelector('#acceptPartial:visible')
  const req=await p.evaluate(()=>actions.at(-1).payload)
  assert.equal(req.geometry.storeys_below_ground,0)
  assert.equal(req.geometry.footprint_area,undefined)
  assert.equal(req.geometry.built_area_total,undefined)
  assert.equal(req.location.manzana,1234)
  await p.selectOption('#use','educacion')
  assert.ok(await p.isDisabled('#evaluate'))
  await p.check('#acceptPartial')
  assert.ok(await p.isDisabled('#evaluate'))
  assert.match(await p.textContent('#requiredData'),/Sin cobro/)
})

test('Ubicar selecciona el conjunto o un elemento local y no reenvía el IFC ni cobra',async t=>{
  if(process.env.ARCHICAD_TEST_RESULT)return t.skip('Usa el informe de prueba')
  const p=await reviewPanel(t)
  const a='3KesiG$M30IO90l2pyzOkv',b='2r77nOqTxFIOvQCYCgl0_C'
  await p.evaluate(([a,b])=>window.testRefs={
    'local:min_door_width:0':{id:a,type:'IfcDoor',name:'privado'},
    'local:min_door_width:1':{id:b,type:'IfcDoor',storey:'Nivel 2'}
  },[a,b])
  await p.fill('#address','Calle Prueba 123, Santiago')
  await p.click('#prepare')
  await p.click('#evaluate')
  await p.locator('#results details summary').first().click()
  const rows=p.locator('#results li details')
  await rows.first().locator(':scope > summary').click()
  const raw=rows.first().locator(':scope > details').first()
  await raw.getByText('Ver valores de cálculo').click()
  assert.ok(await raw.getByText('0,5500123 m · Límite 0,9 m').isVisible())
  const readings=rows.first().locator(':scope > details').last()
  await readings.getByText('Mediciones observadas (2)').click()
  await readings.getByText('Ver valores de cálculo').first().click()
  assert.ok(await readings.getByText('0,5500123 m · Límite 0,9 m').first().isVisible())
  assert.equal(await readings.locator('li').count(),2)
  assert.ok((await readings.textContent()).includes(b))
  const button=p.getByRole('button',{name:'Ubicar en Archicad'})
  await checkHover(button)
  await button.click()
  assert.equal(await p.evaluate(()=>window.located),a+'\n'+b)
  await p.getByLabel('Elementos observados').selectOption(b)
  await p.evaluate(()=>window.locateError='ambiguous')
  await button.click()
  assert.equal(await p.evaluate(()=>window.located),b)
  await p.getByText(/varias copias/).waitFor()
  assert.equal(await rows.last().locator('button').count(),0)
  const actions=await p.evaluate(()=>window.actions)
  assert.doesNotMatch(JSON.stringify(actions),/privado|3KesiG|2r77n/)
  assert.equal(actions.length,9)
})

test('El servidor sin índices conserva la cota y avisa antes de cobrar',async t=>{
  const p=await reviewPanel(t)
  await p.fill('#address','Calle Prueba 123, Santiago')
  await p.evaluate(()=>{
    window.fail='input'
    window.withGround=true
    window.testRefs={'local:min_door_width:0':{id:'3KesiG$M30IO90l2pyzOkv',type:'IfcDoor'}}
  })
  await p.click('#prepare')
  await p.waitForSelector('#evaluate:enabled')
  assert.match(await p.textContent('#place'),/no admite ubicar/)
  const batch=await p.evaluate(()=>actions.slice(1).map(a=>a.payload))
  assert.deepEqual(batch.map(a=>a.action),['prepare','prepare'])
  assert.equal(batch[1].geometry.ground_reference_m,0)
  assert.equal(batch[1].geometry.min_door_width.values,undefined)
})
