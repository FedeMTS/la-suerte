import fs from 'node:fs/promises';
import vm from 'node:vm';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const games=[
  {id:'nacional',slug:'loteria-nacional',name:'Lotería Nacional',kind:'Billete'},
  {id:'euromillones',slug:'euromillones',name:'Euromillones',kind:'Combinación'},
  {id:'primitiva',slug:'la-primitiva',name:'La Primitiva',kind:'Combinación'},
  {id:'bonoloto',slug:'bonoloto',name:'Bonoloto',kind:'Combinación'},
  {id:'once',slug:'cupon-de-la-once',name:'ONCE · Cupones',kind:'Cupón'},
  {id:'gordo',slug:'el-gordo-de-la-primitiva',name:'El Gordo de la Primitiva',kind:'Combinación'}
];
const months={ene:'01',feb:'02',mar:'03',abr:'04',may:'05',jun:'06',jul:'07',ago:'08',sep:'09',oct:'10',nov:'11',dic:'12'};
const execFileAsync=promisify(execFile);
const sandbox={window:{}};
vm.runInNewContext(await fs.readFile(new URL('./history-data.js',import.meta.url),'utf8'),sandbox);
const history=sandbox.window.HISTORY_DATA;
const clean=s=>s.replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/&euro;/g,'€').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
const parseDate=row=>{const m=row.match(/(\d{1,2})\s+(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)\.?\s+(20\d{2})/i);return m?`${m[3]}-${months[m[2].toLowerCase()]}-${m[1].padStart(2,'0')}`:null};
const listItems=row=>[...row.matchAll(/<li\b[^>]*class="([^"]*)"[^>]*>([\s\S]*?)<\/li>/gi)].map(m=>({classes:m[1].split(/\s+/),value:clean(m[2])}));
function parsePage(html,g){
  const records=[];
  for(const match of html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)){
    const row=match[0],date=parseDate(row);if(!date)continue;let r;
    if(g.id==='nacional'){
      const number=row.match(/<div class="title">\s*Primer\s*<\/div>\s*<div class="raffle-box">(\d+)<\/div>/i)?.[1];
      if(number)r={date,draw:clean(row.match(/<strong>([^<]+)<\/strong>/i)?.[1]||'Sorteo'),number,extra:'Primer premio'};
    }else if(g.id==='once'){
      const tds=[...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(x=>x[1]),product=tds[1]?clean(tds[1]):'Cupón';
      const number=row.match(/<div class="title">\s*Número Premiado\s*<\/div>\s*<div class="raffle-box">(\d+)<\/div>/i)?.[1];
      if(number)r={date,draw:product,number:number.padStart(5,'0'),extra:product};
    }else{
      const items=listItems(row),main=items.filter(x=>x.classes.includes('ball')).map(x=>x.value),bonus=items.filter(x=>x.classes.includes('bonus-ball')).map(x=>x.value),stars=items.filter(x=>x.classes.includes('lucky-star')).map(x=>x.value),reintegro=items.filter(x=>x.classes.includes('reintegro')).map(x=>x.value);
      if(main.length){let extra='';if(stars.length)extra='Estrellas '+stars.map(x=>x.padStart(2,'0')).join(' · ');else if(bonus.length)extra=(g.id==='gordo'?'Clave ':'Complementario ')+bonus.map(x=>x.padStart(2,'0')).join(' · ');if(reintegro.length)extra+=(extra?' · ':'')+'Reintegro '+reintegro.join(' · ');r={date,draw:'Sorteo',number:main.map(x=>x.padStart(2,'0')).join(' '),extra};}
    }
    if(r)records.push(r);
  }
  return records;
}
function merge(records){const unique=new Map(records.map(r=>[`${r.date}|${r.draw}`,r]));return [...unique.values()].sort((a,b)=>b.date.localeCompare(a.date)||a.draw.localeCompare(b.draw));}

const year=new Date().getFullYear();let checked=0,added=0;const failures=[];
async function fetchPage(url){
  try{
    const response=await fetch(url,{headers:{'User-Agent':'Mozilla/5.0 (compatible; LaSuerteHistorico/1.0)'},signal:AbortSignal.timeout(25000)});
    if(!response.ok)throw new Error(`HTTP ${response.status}`);
    return await response.text();
  }catch(fetchError){
    try{
      const {stdout}=await execFileAsync('curl',['--fail','--silent','--show-error','--location','--max-time','35','--user-agent','Mozilla/5.0 (compatible; LaSuerteHistorico/1.0)',url],{maxBuffer:12*1024*1024});
      if(stdout.trim())return stdout;
      throw new Error('Respuesta vacía');
    }catch(curlError){
      const detail=fetchError.cause?.code||fetchError.cause?.message||fetchError.message;
      throw new Error(`fetch: ${detail}; curl: ${curlError.message}`);
    }
  }
}
await Promise.all(games.map(async g=>{
  try{
    const html=await fetchPage(`https://resultados-de-loteria.com/${g.slug}/resultados/${year}`);
    const records=parsePage(html,g);if(!records.length)throw new Error('No se encontraron resultados');checked++;
    let target=history.find(x=>x.id===g.id);if(!target){target={id:g.id,name:g.name,kind:g.kind,records:[]};history.push(target)}
    const before=target.records.length;target.records=merge([...target.records,...records]);added+=target.records.length-before;
  }catch(error){failures.push(`${g.name}: ${error.message}`)}
}));
if(!checked)throw new Error(`No se pudo consultar ningún juego. ${failures.join(' · ')}`);
const allDates=history.flatMap(g=>g.records.map(r=>r.date)).sort();
const meta={...sandbox.window.HISTORY_META,from:allDates[0],to:allDates.at(-1),updatedAt:new Date().toISOString()};
const output=`window.HISTORY_META=${JSON.stringify(meta)};\nwindow.HISTORY_DATA=${JSON.stringify(history)};\n`;
await fs.writeFile(new URL('./history-data.js',import.meta.url),output,'utf8');
console.log(`Consultados ${checked}/${games.length} juegos; ${added} sorteos añadidos.`);
for(const failure of failures)console.warn(failure);

