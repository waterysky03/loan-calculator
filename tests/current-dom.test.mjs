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
test('partial payment updates totals and requires balance confirmation',async()=>{await boot();click('tab','1');click('edit');edit('expense','paidTotal','1000000','e1');globalThis.confirm=()=>false;await save();const p=JSON.parse(localStorage.getItem(key)).plan;assert.equal(p.cashNeedsReview,true);assert.equal(project(p).uses['거래비용'],21000000);click('tab','0');assert.ok(q('#asset-page').textContent.includes('25,350,000원 (잠정)'));assert.ok(q('#asset-page').textContent.includes('취득 관련 세금의 받은·지급한 금액이 변경되었습니다.'));});
test('cash and loan edits persist, reserve is not a cost and legacy loan storage is untouched',async()=>{await boot();localStorage.setItem('loan-pages-v1','sentinel');localStorage.setItem('loan-pages-v1-sets','sentinel2');click('tab','2');click('edit');edit('asset','value','50000000','a1');assert.equal(q('#cash-confirm'),null);await save();click('tab','5');click('edit');edit('scenario','bankPrincipal','410000000');await save();const p=JSON.parse(localStorage.getItem(key)).plan;assert.equal(project(p).opening,50000000);assert.equal(project(p).loan,410000000);assert.equal(project(p).balance-project(p).afterReserve,p.reserve);assert.equal(localStorage.getItem('loan-pages-v1'),'sentinel');assert.equal(localStorage.getItem('loan-pages-v1-sets'),'sentinel2');});

test('saving current cash confirms without extra prompt and survives menus and fresh app sessions',async()=>{
 const initial=previewPlan();initial.cashNeedsReview=true;initial.cashConfirmedAt='';await boot(JSON.stringify({plan:initial,revision:4}));
 assert.ok(q('#asset-page').textContent.includes('24,350,000원 (잠정)'));assert.ok(q('#asset-page').textContent.includes('확인 기록이 없습니다'));
 click('tab','2');click('edit');globalThis.confirm=()=>{throw Error('Cash save must not ask again');};edit('asset','value','50000000','a1');await save();
 let state=localStorage.getItem(key);const p=JSON.parse(state).plan;assert.equal(p.cashNeedsReview,false);assert.ok(p.cashConfirmedAt);assert.deepEqual(p.cashReviewReasons,[]);
 for(let i=0;i<6;i++){click('tab',String(i));assert.ok(!q('#asset-page').textContent.includes('(잠정)'));}
 for(let i=0;i<2;i++){await boot(state);assert.ok(q('#asset-page').textContent.includes('29,350,000원'));assert.ok(!q('#asset-page').textContent.includes('(잠정)'));}
});
test('missing cash is not confirmed as zero and registered zero is confirmed on save',async()=>{
 const initial=previewPlan();initial.assets=initial.assets.filter(a=>a.source!=='보유 현금');await boot(JSON.stringify({plan:initial,revision:0}));click('tab','2');click('edit');await save();assert.equal(JSON.parse(localStorage.getItem(key)).plan.cashNeedsReview,true);click('tab','0');assert.ok(q('#asset-page').textContent.includes('현재 자금 미등록'));
 click('tab','2');click('edit');click('add-asset','보유 현금');await save();assert.equal(JSON.parse(localStorage.getItem(key)).plan.cashNeedsReview,false);click('tab','0');assert.ok(!q('#asset-page').textContent.includes('현재 자금 미등록'));
});
test('cash review notice appears only in relevant menus and remains one grouped notice',async()=>{
 const initial=previewPlan();initial.cashNeedsReview=true;initial.cashConfirmedAt='';initial.cashReviewReasons=['은행 대출의 받은·지급한 금액이 변경되었습니다.'];initial.expenses[0].date='';await boot(JSON.stringify({plan:initial,revision:0}));
 for(let i=0;i<6;i++){click('tab',String(i));assert.ok(document.querySelectorAll('[data-live="warnings"] .asset-notice').length<=1);if([1,3,5].includes(i))assert.equal(document.querySelectorAll('[data-live="warnings"] .asset-notice').length,0);}
});
