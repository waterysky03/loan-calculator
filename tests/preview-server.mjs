import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,extname,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {previewPlan} from '../asset-preview.js';
const root=fileURLToPath(new URL('../',import.meta.url));
const statePath=process.env.PREVIEW_STATE;
let state={plan:previewPlan(),revision:0};
if(statePath)try{state=JSON.parse(await readFile(statePath,'utf8'));}catch{}
const shim=`export const auth={auth:{getUser:async()=>({data:{user:{id:'isolated-review'}}}),signOut:async()=>({})},from(){return {select(){return this},eq(){return this},async maybeSingle(){return(await fetch('/__fixture')).json()}}},async rpc(name,args){return(await fetch('/__fixture',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,...args})})).json()}};`;
const server=createServer(async(req,res)=>{try{
  const path=new URL(req.url,'http://localhost').pathname;
  if(path==='/__fixture'){
    res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
    if(req.method==='GET')return res.end(JSON.stringify({data:state}));
    if(req.method!=='POST'){res.writeHead(405).end();return;}
    let body='';for await(const chunk of req){body+=chunk;if(body.length>5e6){res.writeHead(413).end();return;}}
    const {name,submitted,expected_revision,client_version}=JSON.parse(body);
    if(name!=='save_household_cashflow'||client_version!==3||submitted?.calculationVersion!==3)return res.end(JSON.stringify({error:{message:'Unsupported writer'}}));
    if(expected_revision!==state.revision)return res.end(JSON.stringify({data:null}));
    state={plan:submitted,revision:state.revision+1};if(statePath)await writeFile(statePath,JSON.stringify(state));return res.end(JSON.stringify({data:state.revision}));
  }
  if(path==='/supabase-client.js'){res.setHeader('Content-Type','text/javascript');res.end(shim);return;}
  const file=resolve(root,'.'+(path==='/'?'/assets.html':decodeURIComponent(path)));
  const rel=relative(root,file);
  if(rel.startsWith('..')||rel.includes('/')||rel.includes('\\'))throw Error('path');
  if(!['.html','.js','.css','.png','.jpg','.svg'].includes(extname(file)))throw Error('path');
  res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml'})[extname(file)]);res.setHeader('Cache-Control','no-store');res.end(await readFile(file));
}catch{res.writeHead(404).end();}});
server.listen(Number(process.env.PORT||3187),'127.0.0.1',()=>console.log('Isolated review http://127.0.0.1:'+server.address().port+'/assets.html (no production connection)'));
