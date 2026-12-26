import {build} from 'esbuild'
import {readFileSync as read,writeFileSync as write,mkdirSync} from 'node:fs'
const bundle = await build({entryPoints:['ui/main.ts'],bundle:true,minify:true,target:'chrome93',write:false})
const html=read('ui/index.html','utf8')
  .replace('/*CSS*/',()=>read('ui/style.css','utf8'))
  .replace('LOGO_DATA',()=>read('ui/urbai-logo.png').toString('base64'))
  .replace('/*JS*/',()=>read('third_party/urbai/report.js','utf8')+'\n;'+bundle.outputFiles[0].text)
mkdirSync('dist',{recursive:true})
write('dist/panel.html',html)
const bytes = Buffer.from(html)
const lines=[]
for(let i=0;i<bytes.length;i+=64) lines.push(bytes.subarray(i,i+64).join(','))
write('dist/Panel.hpp','#pragma once\nstatic constexpr unsigned char PanelHtml[] = {\n'+lines.join(',\n')+',0};\n')
