import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyPlan,project,expensePaid,expenseProjected,budgetSummary} from '../asset-model.js';
import {prepareCurrentPlan,currentAssetFunding,validateCurrentPlan} from '../asset-current.js';
import {previewPlan} from '../asset-preview.js';
import {createPlanSession} from '../asset-session.js';
import {encodeAssetBackup,decodeAssetBackup} from '../asset-backup.js';
const now='2026-12-02';
const calc=p=>project(p,p.scenarios[0],now);
const account=(id,value)=>({id,label:id,source:'보유 현금',type:'예금',value,forecast:0,actual:0,overlap:0,date:'',actualDate:''});
function simple(){const p=prepareCurrentPlan(emptyPlan());p.assets=[account('cash',100)];p.cashConfirmedAt=now;p.cashNeedsReview=false;p.scenarios[0].uses.cash={mode:'전액 사용',amount:0};return p;}
test('A+B-C and history do not re-add sale deposits or re-deduct paid purchases',()=>{const p=simple();Object.assign(p.property,{sale:500,purchase:700,debt:100,saleFee:5,refund:2,saleConsumed:999});p.payments=[{id:'s',side:'매도',stage:'계약금',label:'sale',amount:50,paid:50},{id:'b',side:'매수',stage:'계약금',label:'buy',amount:70,paid:70}];const x=calc(p);assert.equal(x.opening,100);assert.equal(x.incoming,452);assert.equal(x.outgoing,735);assert.equal(x.balance,-183);assert.equal(x.flowBalance,x.balance);});
test('missing cash is distinct from a confirmed zero balance',()=>{const p=simple();p.assets=[];assert.equal(calc(p).cashRegistered,false);assert.equal(calc(p).accurate,false);p.assets=[account('cash',0)];assert.equal(calc(p).cashRegistered,true);assert.equal(calc(p).accurate,true);p.cashNeedsReview=true;assert.equal(calc(p).accurate,true);p.cashReviewItems=['주택 계약금'];assert.equal(calc(p).accurate,false);
  p.cashReviewItems=[];p.assets[0].balanceEntered=false;assert.deepEqual(calc(p).cashMissing,['cash']);assert.equal(calc(p).cashRegistered,false);});
test('paid costs and reserve are each accounted once',()=>{const p=previewPlan();const before=calc(p);const e=p.expenses.find(r=>r.category==='인테리어');e.paid+=1000000;p.assets[0].value-=1000000;const after=calc(p);assert.equal(after.balance,before.balance);assert.equal(after.afterReserve,after.balance-p.reserve);});
test('realization and loan execution preserve final balance after account update',()=>{const p=previewPlan(),before=calc(p).balance;p.assets[1].actual+=10000000;p.assets[1].value-=10000000;p.assets[0].value+=10000000;assert.equal(calc(p).balance,before);p.scenarios[0].bankReceived=100000000;p.assets[0].value+=100000000;assert.equal(calc(p).balance,before);assert.equal(calc(p).bank,300000000);});
test('sale-only overlap removed while other exclusions remain',()=>{const a={...account('a',100),overlap:40,saleOverlap:30};assert.equal(currentAssetFunding(a,{mode:'전액 사용'}).now,90);assert.equal(a.overlap,40);const stock={...a,source:'현금화',value:50,forecast:80,actual:30,overlap:40};assert.equal(currentAssetFunding(stock,{mode:'전액 사용'}).future,40);});
test('archive preserves paid installments but cancels all future costs',()=>{const p=previewPlan();const e=p.expenses[2];e.installments=[{id:'i',label:'분할',amount:4000000,paid:1000000,date:'2027-01-10'}];const paid=expensePaid(e);e.archived=true;assert.equal(expenseProjected(e,p.property.purchase),paid);assert.equal(calc(p).uses['인테리어'],0);assert.equal(e.installments[0].amount,4000000);assert.equal(calc(p).historical.filter(r=>r.label.includes('도배')).length,2);});
test('duplicate purchase stages and schedule oversubscription are blocked',()=>{const p=previewPlan();p.expenses[0].label='계약금';assert.ok(validateCurrentPlan(p).some(e=>e.includes('주택 지급 일정')));p.payments.push({...p.payments[3],id:'duplicate'});assert.ok(validateCurrentPlan(p).some(e=>e.includes('일정 합계')));});
test('conversion is pure, repeatable, retains legacy fields and IDs',()=>{const p=emptyPlan();p.property.saleConsumed=33;p.assets=[{...account('a',100),overlap:30,saleOverlap:20}];const old=structuredClone(p),next=prepareCurrentPlan(p);assert.deepEqual(p,old);assert.equal(next.property.saleConsumed,33);assert.equal(next.assets[0].saleOverlap,20);assert.deepEqual(prepareCurrentPlan(next),next);assert.equal(next.cashNeedsReview,true);});
test('new backup roundtrip and old backups remain readable',()=>{for(const p of [emptyPlan(),previewPlan()])assert.deepEqual(decodeAssetBackup(encodeAssetBackup(p,true),true).plan,p);const p=previewPlan();p.expenses[0].amount=-1;assert.throws(()=>decodeAssetBackup(encodeAssetBackup(p,true),true));});
test('partial payments and dates reconcile with final balance',()=>{const p=previewPlan();p.expenses[0].installments=[{id:'i',label:'부분',amount:5000000,paid:1000000,date:'2027-01-10',actualDate:'2026-11-20'}];p.expenses[0].paid=0;p.scenarios[0].companyPrincipal=1000000;p.scenarios[0].companyLoanDate='';const x=calc(p);assert.equal(x.flowBalance,x.balance);assert.equal(x.unknownIn,1000000);assert.equal(budgetSummary(p,'거래비용').paid,1000000);});
test('explicit session save has no writes on load or canceled draft; merges independent changes',async()=>{let state={plan:previewPlan(),revision:0},writes=0;const repo={read:async()=>structuredClone(state),write:async(plan,rev)=>{assert.equal(rev,state.revision);writes++;state={plan:structuredClone(plan),revision:rev+1};return state.revision;}};const session=createPlanSession(repo),draft=await session.load();draft.property.saleFee+=1;assert.equal(writes,0);state.plan.reserve+=10;state.revision++;const result=await session.save(draft);assert.equal(writes,1);assert.equal(result.plan.reserve,state.plan.reserve);});
test('conflict, offline and uncertain write response retain edits without replay',async()=>{let state={plan:previewPlan(),revision:0},mode='ok';const repo={read:async()=>structuredClone(state),write:async(plan,rev)=>{if(mode==='offline')throw Error('offline');if(rev!==state.revision)return null;state={plan:structuredClone(plan),revision:rev+1};if(mode==='uncertain')throw Error('response lost');return state.revision;}};const session=createPlanSession(repo),draft=await session.load();draft.reserve=123;state.plan.reserve=456;state.revision++;assert.ok((await session.save(draft)).conflicts.length);mode='offline';await assert.rejects(()=>session.save(draft,'local'));assert.equal(draft.reserve,123);mode='uncertain';await assert.rejects(()=>session.save(draft,'local'));mode='ok';assert.equal((await session.save(draft)).plan.reserve,123);});
test('saved cash clears known review; a concurrent receipt is retained as a named reason',async()=>{
  let state={plan:previewPlan(),revision:0};
  state.plan.cashNeedsReview=true;
  state.plan.cashReviewItems=['이전 지급 건'];
  const repo={
    read:async()=>structuredClone(state),
    write:async(plan,revision)=>{assert.equal(revision,state.revision);state={plan:structuredClone(plan),revision:revision+1};return state.revision;}
  };
  const session=createPlanSession(repo),draft=await session.load();
  draft.assets[0].value=50_000_000;
  state.plan.expenses[0].paid+=1_000_000;
  state.revision++;
  const result=await session.save(draft,undefined,['a1']);
  assert.deepEqual(result.plan.cashReviewItems,['취득 관련 세금']);
  assert.equal(calc(result.plan).cashReady,false);
  assert.equal(calc(result.plan).opening,50_000_000);
  const resave=await session.save(result.plan,undefined,['a1']);
  assert.deepEqual(resave.plan.cashReviewItems,[]);
  assert.equal(calc(await createPlanSession(repo).load()).cashReady,true);
});
