import test from 'node:test';
import assert from 'node:assert/strict';
import {previewPlan} from '../asset-preview.js';
import {applyRealization,balanceChanged,cashRealized,remainingRealization} from '../asset-realization.js';
import {project} from '../asset-model.js';
import {createPlanSession} from '../asset-session.js';
import {encodeAssetBackup,decodeAssetBackup} from '../asset-backup.js';

const date='2026-12-08';
const stock=p=>p.assets.find(a=>a.id==='a2');
const cash=p=>p.assets.find(a=>a.id==='a1');
const receipt=(values={})=>({mode:'partial',planned:6_000_000,received:5_000_000,date,accountId:'a1',included:false,...values});
const calculate=p=>project(p,p.scenarios[0],date);
const apply=(p,entry)=>applyRealization(p,'a2',entry,date);

test('partial realization moves actual funds to A and removes planned amount from B',()=>{
  const p=previewPlan(),before=calculate(p);
  stock(p).actual=1_000_000;
  const base=calculate(p),next=apply(p,receipt()),after=calculate(next);
  assert.equal(cash(next).value,cash(p).value+5_000_000);
  assert.equal(stock(next).value,stock(p).value);
  assert.equal(cashRealized(stock(next)),6_000_000);
  assert.equal(stock(next).actual,1_000_000);
  assert.equal(after.opening,base.opening+5_000_000);
  assert.equal(after.incoming,base.incoming-6_000_000);
  assert.equal(after.balance,base.balance-1_000_000);
  assert.equal(after.flowBalance,after.balance);
  assert.ok(after.days.find(day=>day.date===date).records.some(r=>r.amount===5_000_000));
  assert.equal(before.opening,base.opening);
});

test('repeat then close full plan, preserving evaluation and existing cash usage',()=>{
  const p=previewPlan();
  p.scenarios[0].uses.a1={mode:'일부 사용',amount:3_000_000};
  const one=apply(p,receipt());
  const two=apply(one,receipt({mode:'full',received:13_000_000,date:'2026-12-07'}));
  assert.equal(remainingRealization(stock(two)),0);
  assert.equal(cashRealized(stock(two)),18_000_000);
  assert.equal(stock(two).value,30_000_000);
  assert.equal(cash(two).value,63_000_000);
  assert.deepEqual(two.scenarios[0].uses.a1,p.scenarios[0].uses.a1);
  assert.equal(calculate(two).opening,3_000_000);
  assert.equal(calculate(two).funding.현금화,0);
  const reopened=apply(two,{id:stock(two).realizations[1].id,cancel:true});
  assert.equal(remainingRealization(stock(reopened)),14_000_000);
  assert.equal(cash(reopened).value,50_000_000);
  assert.equal(stock(reopened).realizations[1].cancelled,true);
});

test('already included deposit never increases cash; new account starts with received amount',()=>{
  const p=previewPlan(),dedup=apply(p,receipt({included:true}));
  assert.equal(cash(dedup).value,cash(p).value);
  const newAccount=apply(p,receipt({accountId:'',newAccount:'입금계좌'}));
  assert.equal(newAccount.assets.at(-1).value,5_000_000);
  assert.equal(cash(newAccount).value,cash(p).value);
  assert.throws(()=>apply(p,receipt({accountId:'',newAccount:'입금계좌',included:true})),/현금 계좌/);
  assert.throws(()=>apply(p,receipt({date:'2026-12-09'})),/실제 입금일/);
  assert.throws(()=>apply(p,receipt({received:0})),/실제 수령금액/);
});

test('history editing updates only credit delta and blocks reversal after later balance edits',()=>{
  const first=apply(previewPlan(),receipt());
  const id=stock(first).realizations[0].id;
  const changed=apply(first,receipt({id,received:4_000_000,note:'수수료 반영'}));
  assert.equal(cash(changed).value,49_000_000);
  assert.equal(cashRealized(stock(changed)),4_000_000);
  cash(changed).value=51_000_000;
  balanceChanged(cash(changed));
  assert.throws(()=>apply(changed,{id,cancel:true}),/잔액이 바뀌었습니다/);
  assert.throws(()=>apply(changed,receipt({id,received:3_000_000})),/잔액이 바뀌었습니다/);
  const metadata=apply(changed,receipt({id,received:4_000_000,note:'메모 수정'}));
  assert.equal(cash(metadata).value,51_000_000);
  const cancelled=apply(metadata,{id,cancel:true,keepBalance:true});
  assert.equal(cash(cancelled).value,51_000_000);
  assert.equal(remainingRealization(stock(cancelled)),20_000_000);
  assert.equal(cashRealized(stock(cancelled)),0);
  assert.deepEqual(decodeAssetBackup(encodeAssetBackup(cancelled,true),true).plan,cancelled);
});

test('one atomic save survives reload and stale revisions cannot merge receipt with new balance',async()=>{
  let state={plan:previewPlan(),revision:0},writes=0;
  const repo={
    read:async()=>structuredClone(state),
    write:async(p,revision)=>{if(revision!==state.revision)return null;
      state={plan:structuredClone(p),revision:revision+1};writes++;return state.revision;}
  };
  const a=createPlanSession(repo),b=createPlanSession(repo),draft=await a.load(),stale=await b.load();
  await a.save(apply(draft,receipt()));
  assert.equal(writes,1);
  const reopened=await createPlanSession(repo).load();
  assert.equal(cash(reopened).value,50_000_000);
  assert.equal(stock(reopened).realizations.length,1);
  cash(stale).value+=1;
  await assert.rejects(()=>b.save(stale,'local'),/다른 기기/);
  assert.equal(writes,1);
  const c=createPlanSession(repo),pending=await c.load();
  state.plan.assets[0].value+=50;
  state.revision++;
  await assert.rejects(()=>c.save(apply(pending,receipt())),/다른 기기/);
  assert.equal(writes,1);
});
