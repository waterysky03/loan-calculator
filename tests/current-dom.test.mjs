// DOM simulation, not a substitute for browser layout or real-device verification.
// Install happy-dom separately and provide HAPPY_DOM_MODULE (file URL).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {previewPlan} from '../asset-preview.js';
import {project} from '../asset-model.js';
const {Window}=await import(process.env.HAPPY_DOM_MODULE||'happy-dom');
const key='household-asset-cashflow-review-v1';
let sequence=0;
async function boot(state){const w=new Window({url:'http://isolated.invalid/assets.html?demo'});w.document.write(await fs.readFile(new URL('../assets.html',import.meta.url),'utf8'));for(const k of ['window','document','location','localStorage','sessionStorage','CSS'])globalThis[k]=k==='window'?w:w[k];globalThis.confirm=()=>true;globalThis.alert=()=>{};if(state)w.localStorage.setItem(key,state);await import('../asset-app.js?test='+sequence++);for(let i=0;i<5;i++)await new Promise(r=>setImmediate(r));return w;}
const q=s=>document.querySelector(s);
const click=(action,keyValue)=>{const nodes=[...document.querySelectorAll(`[data-action="${action}"]`)];const el=keyValue===undefined?nodes[0]:nodes.find(n=>n.dataset.key===keyValue);assert.ok(el,action);el.click();};
const edit=(kind,name,value,id)=>{const el=q(`[data-kind="${kind}"][name="${name}"]${id?`[data-id="${id}"]`:''}`);assert.ok(el,name);el.value=value;el.dispatchEvent(new window.Event('input',{bubbles:true}));return el;};
async function save(){click('save');for(let i=0;i<6;i++)await new Promise(r=>setImmediate(r));assert.equal(q('#asset-status').textContent,'저장 완료',q('#form-errors').textContent);}
test('six menus, invalid input deletion/cancel, explicit save/reload, totals and paid archive',async()=>{
 const w=await boot();for(let i=0;i<6;i++){click('tab',String(i));assert.ok(q('h1').textContent);assert.ok(!q('#asset-page').textContent.includes('NaN'));}
 click('tab','1');click('edit');click('add-expense','거래비용');const ids=[...document.querySelectorAll('[data-row]')].map(n=>n.dataset.row);const added=ids.at(-1);
 edit('property','sale','invalid');click('delete-expense',added);assert.equal(q(`[data-row="${added}"]`),null);assert.equal(q('[name="sale"]').value,'invalid');click('cancel');assert.equal(localStorage.getItem(key),null);
 click('edit');edit('expense','amount','21000000','e1');await save();let stored=JSON.parse(localStorage.getItem(key));assert.equal(stored.plan.expenses[0].amount,21000000);
 const before=project(previewPlan()).balance;assert.equal(project(stored.plan).balance,before-2000000);
 click('tab','0');assert.ok(q('#asset-page').textContent.includes('22,350,000원'));
 await boot(JSON.stringify(stored));click('tab','1');assert.ok(q('#asset-page').textContent.includes('21,000,000원'));
 click('tab','3');click('edit');click('delete-expense','e3');await save();stored=JSON.parse(localStorage.getItem(key));assert.equal(stored.plan.expenses.find(r=>r.id==='e3').archived,true);assert.equal(stored.plan.expenses.find(r=>r.id==='e3').paid,2000000);
 click('tab','4');assert.ok(q('#asset-page').textContent.includes('도배·바닥'));await w.happyDOM.close();
});
test('partial payment keeps a numeric estimate and identifies the account review reason',async()=>{await boot();click('tab','1');click('edit');edit('expense','paidTotal','1000000','e1');globalThis.confirm=()=>false;await save();const p=JSON.parse(localStorage.getItem(key)).plan;assert.equal(p.cashNeedsReview,true);assert.equal(project(p).uses['거래비용'],21000000);click('tab','0');assert.ok(q('#asset-page').textContent.includes('잠정'));assert.ok(q('#asset-page').textContent.includes('취득 관련 세금'));assert.equal(q('.asset-kpi .asset-amount').textContent, project(p).needed.toLocaleString('ko-KR')+'원');});
test('cash and loan edits persist, reserve is not a cost and legacy loan storage is untouched',async()=>{await boot();localStorage.setItem('loan-pages-v1','sentinel');localStorage.setItem('loan-pages-v1-sets','sentinel2');click('tab','2');click('edit');edit('asset','value','50000000','a1');assert.equal(q('#cash-confirm'),null);await save();click('tab','5');click('edit');edit('scenario','bankPrincipal','410000000');await save();const p=JSON.parse(localStorage.getItem(key)).plan;assert.equal(project(p).opening,50000000);assert.equal(project(p).loan,410000000);assert.equal(project(p).balance-project(p).afterReserve,p.reserve);assert.equal(localStorage.getItem('loan-pages-v1'),'sentinel');assert.equal(localStorage.getItem('loan-pages-v1-sets'),'sentinel2');});
