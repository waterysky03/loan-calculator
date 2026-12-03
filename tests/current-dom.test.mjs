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
// Approved UI displays exact amounts in accessible labels and compact ten-thousand-won units.
const hasAmount=value=>q('#asset-page').textContent.includes(value)||[...q('#asset-page').querySelectorAll('[aria-label]')].some(e=>e.getAttribute('aria-label')===value);
const click=(action,keyValue)=>{const nodes=[...document.querySelectorAll(`[data-action="${action}"]`)];const el=keyValue===undefined?nodes[0]:nodes.find(n=>n.dataset.key===keyValue);assert.ok(el,action);el.click();};
const edit=(kind,name,value,id)=>{const el=q(`[data-kind="${kind}"][name="${name}"]${id?`[data-id="${id}"]`:''}`);assert.ok(el,name);el.value=value;el.dispatchEvent(new window.Event('input',{bubbles:true}));return el;};
const editNote=(id,value)=>{const el=q(`textarea[data-id="${id}"]`);el.value=value;el.dispatchEvent(new window.Event('input',{bubbles:true}));};
async function save(){click('save');for(let i=0;i<6;i++)await new Promise(r=>setImmediate(r));assert.equal(q('#asset-status').textContent,'저장 완료',q('#form-errors').textContent);}
test('six menus, invalid input deletion/cancel, explicit save/reload, totals and paid archive',async()=>{
 const w=await boot();for(let i=0;i<6;i++){click('tab',String(i));assert.ok(q('h1').textContent);assert.ok(!q('#asset-page').textContent.includes('NaN'));}
 click('tab','1');click('edit');click('add-expense','거래비용');const ids=[...document.querySelectorAll('[data-row]')].map(n=>n.dataset.row);const added=ids.at(-1);
 edit('property','sale','invalid');click('delete-expense',added);assert.equal(q(`[data-row="${added}"]`),null);assert.equal(q('[name="sale"]').value,'invalid');click('cancel');assert.equal(localStorage.getItem(key),null);
 click('edit');edit('expense','amount','21000000','e1');await save();let stored=JSON.parse(localStorage.getItem(key));assert.equal(stored.plan.expenses[0].amount,21000000);
 const before=project(previewPlan()).balance;assert.equal(project(stored.plan).balance,before-2000000);
 click('tab','0');assert.ok(hasAmount('22,350,000원'));
 await boot(JSON.stringify(stored));click('tab','1');assert.ok(hasAmount('21,000,000원'));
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
 for(let i=0;i<2;i++){await boot(state);assert.ok(hasAmount('29,350,000원'));assert.ok(!q('#asset-page').textContent.includes('(잠정)'));}
});
test('missing cash is not confirmed as zero and registered zero is confirmed on save',async()=>{
 const initial=previewPlan();initial.assets=initial.assets.filter(a=>a.source!=='보유 현금');await boot(JSON.stringify({plan:initial,revision:0}));click('tab','2');click('edit');await save();assert.equal(JSON.parse(localStorage.getItem(key)).plan.cashNeedsReview,true);click('tab','0');assert.ok(q('#asset-page').textContent.includes('현재 자금 미등록'));
 click('tab','2');click('edit');click('add-asset','보유 현금');await save();assert.equal(JSON.parse(localStorage.getItem(key)).plan.cashNeedsReview,false);click('tab','0');assert.ok(!q('#asset-page').textContent.includes('현재 자금 미등록'));
});
test('cash review notice appears only in relevant menus and remains one grouped notice',async()=>{
 const initial=previewPlan();initial.cashNeedsReview=true;initial.cashConfirmedAt='';initial.cashReviewReasons=['은행 대출의 받은·지급한 금액이 변경되었습니다.'];initial.expenses[0].date='';await boot(JSON.stringify({plan:initial,revision:0}));
 for(let i=0;i<6;i++){click('tab',String(i));assert.ok(document.querySelectorAll('[data-live="warnings"] .asset-notice').length<=1);if([1,3,5].includes(i))assert.equal(document.querySelectorAll('[data-live="warnings"] .asset-notice').length,0);}
});

for(const category of ['인테리어','이사','가전','가구'])test(category+': budget schedule CRUD, full/partial payments, cancel and fresh sessions',async()=>{
 await boot();click('tab','3');click('edit');click('add-expense',category);
 const row=[...document.querySelectorAll('[data-row]')].find(n=>n.querySelector('[name="label"]')?.value==='새 항목'),id=row.dataset.row;
 edit('expense','label','가상 분할 계약',id);edit('expense','amount','15000000',id);edit('expense','costStatus','확정',id);editNote(id,'공사 내용\n가상 검증 메모');
 const ids=[];for(const [label,amount,date] of [['계약금','2000000','2026-12-01'],['중도금','4000000','2027-01-15'],['잔금','6000000','']]){
  click('add-installment',id);const inputs=[...q(`[data-row="${id}"]`).querySelectorAll('[data-kind="installment"][name="label"]')];const iid=inputs.at(-1).dataset.id;ids.push(iid);edit('installment','label',label,iid);edit('installment','amount',amount,iid);edit('installment','date',date,iid);
 }
 edit('installment','actualDate','2026-12-01',ids[0]);click('complete-budget-installment',ids[0]);edit('installment','paid','1000000',ids[1]);edit('installment','actualDate','2026-12-02',ids[1]);
 assert.equal(q(`[data-row="${id}"] textarea`).value,'공사 내용\n가상 검증 메모');await save();let state=localStorage.getItem(key),saved=JSON.parse(state).plan,expense=saved.expenses.find(e=>e.id===id);
 assert.equal(expense.installments[0].paid,2000000);assert.equal(expense.installments[1].paid,1000000);assert.equal(expense.installments[1].date,'2027-01-15');assert.equal(expense.installments[2].date,'');assert.equal(expense.note,'공사 내용\n가상 검증 메모');assert.equal(expense.costStatus,'확정');
 click('tab','0');assert.ok(hasAmount('12,350,000원'));click('tab','4');assert.ok(q('#asset-page').textContent.includes('가상 분할 계약 · 中'.replace('中','중도금')));
 for(let n=0;n<2;n++){await boot(state);click('tab','3');assert.ok(q(`[data-row="${id}"]`).textContent.includes('2027-01-15'));assert.ok(q(`[data-row="${id}"]`).textContent.includes('가상 검증 메모'));}
 click('edit');edit('installment','amount','7000000',ids[2]);edit('installment','date','2027-01-28',ids[2]);await save();state=localStorage.getItem(key);assert.equal(JSON.parse(state).plan.expenses.find(e=>e.id===id).installments[2].date,'2027-01-28');
 click('edit');editNote(id,'취소할 메모');click('delete-installment',ids[2]);click('cancel');assert.equal(localStorage.getItem(key),state);
 click('edit');edit('installment','amount','invalid',ids[2]);click('delete-installment',ids[2]);await save();expense=JSON.parse(localStorage.getItem(key)).plan.expenses.find(e=>e.id===id);assert.equal(expense.installments.length,2);
 click('edit');click('delete-installment',ids[1]);await save();expense=JSON.parse(localStorage.getItem(key)).plan.expenses.find(e=>e.id===id);assert.equal(expense.installments[1].paid,1000000);assert.equal(expense.installments[1].amount,1000000);assert.equal(expense.installments[1].cancelledAmount,4000000);
});

test('budget schedule excess saves dates with visible discrepancy and no hidden pricing controls',async()=>{
 const p=previewPlan();p.expenses[2].amount=3000000;await boot(JSON.stringify({plan:p,revision:0}));click('tab','3');click('edit');click('add-installment','e3');const id=q('[data-kind="installment"]').dataset.id;
 edit('installment','amount','4000000',id);edit('installment','date','2027-01-16',id);assert.ok(q('[data-row="e3"]').textContent.includes('일정이 총 비용을 초과한 금액'));assert.equal(q('[data-action="use-pricing"]'),null);assert.equal(q('[name="rate"]'),null);await save();assert.equal(JSON.parse(localStorage.getItem(key)).plan.expenses[2].installments[0].date,'2027-01-16');
});

test('budget-only spending reaches dashboard and undated schedule, then is replaced by saved costs',async()=>{
 const p=previewPlan();p.categoryBudgets.가전=3000000;await boot(JSON.stringify({plan:p,revision:0}));
 assert.ok(hasAmount('21,350,000원'));click('tab','4');assert.ok(q('#asset-page').textContent.includes('가전 · 배정 예산 (지급 일정 미등록)'));
 click('tab','3');click('edit');click('add-expense','가전');const id=[...document.querySelectorAll('[data-row]')].find(n=>n.querySelector('[name="label"]')?.value==='새 항목').dataset.row;
 edit('expense','amount','2000000',id);await save();const state=localStorage.getItem(key);await boot(state);assert.ok(hasAmount('22,350,000원'));assert.ok(hasAmount('12,350,000원'));
 click('tab','4');assert.ok(!q('#asset-page').textContent.includes('가전 · 배정 예산 (지급 일정 미등록)'));assert.equal(JSON.parse(state).plan.categoryBudgets.가전,3000000);
});

test('approved UI separates read and edit; scoped expense saves without changing unrelated data',async()=>{
  const original=previewPlan();await boot(JSON.stringify({plan:original,revision:0}));
  for(let menu=0;menu<6;menu++){click('tab',String(menu));assert.equal(document.querySelectorAll('input[data-kind]').length,0);}
  click('tab','3');click('edit','expense:e3');assert.ok(q('dialog').open);assert.ok(q('.view-shell').inert);
  const card=q('dialog [data-row="e3"]').closest('.asset-card');assert.equal(card.hidden,false);
  assert.ok([...q('dialog').querySelectorAll('.asset-card')].filter(e=>e!==card).every(e=>e.hidden));
  editNote('e3','독립 편집 확인');await save();const stored=JSON.parse(localStorage.getItem(key)).plan;
  for(const field of ['property','payments','assets','scenarios','categoryBudgets'])assert.deepEqual(stored[field],original[field]);
  assert.equal(stored.expenses[2].note,'독립 편집 확인');assert.equal(q('dialog'),null);
  click('edit','budget');assert.ok([...q('dialog').querySelectorAll('.expense-item')].every(e=>e.hidden));click('cancel');
});

test('cash accounts, property stages and scenarios retain add/delete/cancel workflows',async()=>{
  await boot();click('tab','2');click('edit','cash');click('add-asset','보유 현금');
  const id=[...document.querySelectorAll('[data-kind="asset"][name="label"]')].find(e=>e.value==='새 계좌').dataset.id;
  edit('asset','label','검증 계좌',id);edit('asset','value','3000000',id);await save();const state=localStorage.getItem(key);
  click('edit','asset:'+id);edit('asset','value','invalid',id);click('cancel');assert.equal(localStorage.getItem(key),state);
  click('edit','cash');click('delete-asset',id);await save();assert.ok(!JSON.parse(localStorage.getItem(key)).plan.assets.some(a=>a.id===id));
  click('edit','scenario');click('copy-scenario');edit('scenario','name','검증 복제');await save();assert.equal(JSON.parse(localStorage.getItem(key)).plan.scenarios.length,2);
  click('edit','scenario');const sid=q('dialog [name="name"]').dataset.id;click('delete-scenario',sid);await save();assert.equal(JSON.parse(localStorage.getItem(key)).plan.scenarios.length,1);
  click('tab','1');click('edit','sale');click('add-payment','매도');const pid=[...document.querySelectorAll('[data-kind="payment"][name="label"]')].find(e=>e.value==='새 일정').dataset.id;
  click('delete-payment',pid);await save();assert.ok(!JSON.parse(localStorage.getItem(key)).plan.payments.some(p=>p.id===pid));
});

test('schedule status filtering and completion use existing ledger and confirmation',async()=>{
  const initial=previewPlan();initial.expenses[2].date='';await boot(JSON.stringify({plan:initial,revision:0}));click('tab','4');click('filter','done');assert.ok(q('.event.done'));click('filter','undated');assert.ok(q('.event-main').textContent);
  click('edit','schedule');const ref=q('dialog [data-action="complete"]').dataset.key;click('complete',ref);await save();
  const p=JSON.parse(localStorage.getItem(key)).plan;assert.ok(project(p).historical.length>project(previewPlan()).historical.length);assert.equal(p.cashNeedsReview,false);
});
