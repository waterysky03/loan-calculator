import test from 'node:test';
import assert from 'node:assert/strict';
import {previewPlan} from '../asset-preview.js';
import {budgetExpenseSummary} from '../asset-budget.js';
import {project,budgetSummary} from '../asset-model.js';
import {validateCurrentPlan} from '../asset-current.js';
import {createPlanSession} from '../asset-session.js';
import {encodeAssetBackup,decodeAssetBackup} from '../asset-backup.js';
const calc=p=>project(p,p.scenarios[0],'2026-12-02');
export function contract(category='인테리어'){
 return {id:'contract',category,label:'가상 업체 계약',amount:15000000,budget:17000000,forecast:14000000,contract:null,rate:0,paid:0,vendor:'가상 업체',status:'견적 완료',costStatus:'확정',note:'가상 검증용\n현장 협의 포함',date:'',actualDate:'',closingDue:'',budgetGroup:'',installments:[
 {id:'deposit',label:'계약금',amount:2000000,paid:2000000,date:'2026-12-01',actualDate:'2026-12-01'},
 {id:'middle',label:'중도금',amount:4000000,paid:0,date:'2027-01-15',actualDate:''},
 {id:'final',label:'잔금',amount:6000000,paid:0,date:'',actualDate:''}]};
}
for(const category of ['인테리어','이사','가전','가구','기타'])test(category+': schedules, unallocated costs, budget and closing dates reconcile',()=>{
 const p=previewPlan();p.expenses=[contract(category)];p.categoryBudgets[category]=17000000;
 // Compare with a baseline having neither costs nor allocated budgets.
 const r=p.expenses[0],x=budgetExpenseSummary(r,p.property.purchase,'2027-01-20'),base=calc({...p,expenses:[],categoryBudgets:{}}),result=calc(p);
 assert.equal(x.total,15000000);assert.equal(x.paid,2000000);assert.equal(x.scheduled,12000000);assert.equal(x.difference,3000000);assert.equal(x.unpaid,13000000);assert.equal(x.before,4000000);assert.equal(x.after,0);assert.equal(x.undated,9000000);
 assert.equal(base.balance-result.balance,13000000);assert.equal(base.closingBalance-result.closingBalance,4000000);assert.equal(result.flowBalance,result.balance);assert.equal(budgetSummary(p,category).delta,2000000);
 r.installments[1].paid=1000000;r.installments[1].actualDate='2026-12-02';p.assets[0].value-=1000000;assert.equal(calc(p).balance,result.balance);
 r.installments[2].date='2027-01-25';assert.equal(budgetExpenseSummary(r,p.property.purchase,'2027-01-20').after,6000000);
 assert.deepEqual(decodeAssetBackup(encodeAssetBackup(p,true),true).plan,p);
});
test('schedule excess is visible and conservatively funded without blocking dates; purchase safeguards remain',async()=>{
 const p=previewPlan(),row=contract();row.amount=10000000;p.expenses=[row];assert.deepEqual(validateCurrentPlan(p),[]);
 const x=budgetExpenseSummary(row,p.property.purchase,'2027-01-20');assert.equal(x.difference,-2000000);assert.equal(x.projected,12000000);assert.equal(x.unpaid,10000000);
 let state={plan:p,revision:1};const repo={read:async()=>structuredClone(state),write:async(plan,revision)=>{state={plan:structuredClone(plan),revision:revision+1};return state.revision;}};
 const session=createPlanSession(repo),draft=await session.load();draft.expenses[0].installments[2].date='2027-02-01';await session.save(draft);
 assert.deepEqual((await createPlanSession(repo).load()).expenses,draft.expenses);
 draft.expenses[0].category='거래비용';assert.ok(validateCurrentPlan(draft).length);
});
test('saving schedules preserves legacy values, IDs and history and merges independent remote changes',async()=>{
 const p=previewPlan();p.expenses=[contract()];const original=structuredClone(p.expenses[0]);let state={plan:p,revision:1};
 const repo={read:async()=>structuredClone(state),write:async(plan,revision)=>{state={plan:structuredClone(plan),revision:revision+1};return state.revision;}};
 const session=createPlanSession(repo),draft=await session.load();draft.expenses[0].installments[1].date='2027-01-16';state.plan.expenses[0].note='다른 기기 메모';state.revision++;
 await session.save(draft);const result=(await createPlanSession(repo).load()).expenses[0];assert.equal(result.note,'다른 기기 메모');assert.equal(result.installments[1].date,'2027-01-16');assert.deepEqual(result.installments[0],original.installments[0]);for(const key of ['id','budget','forecast','contract','rate','vendor','status','paid'])assert.equal(result[key],original[key]);
});
