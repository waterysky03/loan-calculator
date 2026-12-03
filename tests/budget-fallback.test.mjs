import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyPlan,project,categories} from '../asset-model.js';
import {prepareCurrentPlan} from '../asset-current.js';
import {createPlanSession} from '../asset-session.js';
const calc=p=>project(p,p.scenarios[0],'2026-12-03');
const expense=(category,total,paid=0)=>({id:category,category,label:category,amount:total,budget:0,forecast:null,contract:null,rate:0,paid,installments:[],date:'',actualDate:'',budgetGroup:''});
const plan=()=>prepareCurrentPlan(emptyPlan());
for(const category of categories.filter(c=>c!=='거래비용'))test(category+': registered cost wins; otherwise budget funds future spending',()=>{
 for(const [budget,total,paid,expected] of [[30000000,21200000,2100000,19100000],[3000000,0,0,3000000],[3000000,4000000,0,4000000],[0,0,0,0]]){
  const p=plan();p.categoryBudgets[category]=budget;p.expenses=[expense(category,total,paid)];const original=structuredClone(p),x=calc(p);
  assert.equal(x.uses[category],expected);assert.equal(x.outgoing,expected);assert.equal(x.unknownOut,expected);assert.equal(x.flowBalance,x.balance);assert.deepEqual(p,original);
 }
});
test('mixed categories reconcile, fallback is undated, reserve is held once outside spending',()=>{
 const p=plan();p.categoryBudgets={인테리어:30000000,가전:3000000,가구:3000000,이사:0,기타:2000000};p.expenses=[expense('인테리어',21200000,2100000),expense('가전',0),expense('가구',4000000)];p.reserve=5000000;
 const x=calc(p);assert.equal(x.outgoing,28100000);assert.equal(x.needed,28100000);assert.equal(x.neededWithReserve,33100000);assert.equal(x.balance,-28100000);assert.equal(x.afterReserve,-33100000);assert.equal(x.cashNeeded,33100000);assert.equal(x.unknownOut,28100000);assert.equal(x.flowBalance,x.balance);assert.equal(x.events.some(e=>e.label.includes('예비비')),false);
});
test('installment dates and paid history survive, payment plus cash update is neutral',()=>{
 const p=plan();p.property.purchase=100;p.payments=[{id:'closing',side:'매수',stage:'잔금',label:'잔금',amount:100,paid:0,date:'2027-01-20'}];
 p.assets=[{id:'cash',label:'계좌',source:'보유 현금',value:1000,overlap:0}];p.scenarios[0].uses.cash={mode:'전액 사용',amount:0};
 p.categoryBudgets={인테리어:500,이사:30};const r=expense('인테리어',200,20);r.installments=[{id:'mid',label:'중도금',amount:100,paid:0,date:'2027-01-15',actualDate:''},{id:'end',label:'잔금',amount:80,paid:0,date:'2027-01-25',actualDate:''}];p.expenses=[r];
 const before=calc(p);assert.equal(before.outgoing,310);assert.equal(before.closingBalance,800);assert.equal(before.unknownOut,30);
 r.installments[0].paid=40;r.installments[0].actualDate='2026-12-03';p.assets[0].value-=40;const after=calc(p);assert.equal(after.balance,before.balance);assert.equal(after.outgoing,270);assert.equal(after.flowBalance,after.balance);assert.equal(after.events.find(e=>e.reference?.id==='인테리어/mid').date,'2027-01-15');
});
test('fallback is replaced, not added, when first cost is saved and loaded in a new session',async()=>{
 const p=plan();p.categoryBudgets.이사=3000000;let state={plan:p,revision:0};const repo={read:async()=>structuredClone(state),write:async(p,r)=>{state={plan:structuredClone(p),revision:r+1};return state.revision;}};
 const session=createPlanSession(repo),draft=await session.load();assert.equal(calc(draft).outgoing,3000000);draft.expenses=[expense('이사',2000000,500000)];await session.save(draft);
 const loaded=await createPlanSession(repo).load();assert.equal(calc(loaded).outgoing,1500000);assert.equal(loaded.categoryBudgets.이사,3000000);assert.deepEqual(loaded.expenses,draft.expenses);
});
