import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyPlan, normalizePlan, project, budgetSummary, cashSummary} from '../asset-model.js';
import {createAutoSave, mergePlans} from '../asset-save.js';
import {demoPlan} from '../asset-demo.js';
import {encodeAssetBackup, decodeAssetBackup} from '../asset-backup.js';
import {simulate} from '../engine.js';

const asOf = '2026-12-01';
const future = '2026-12-11';
const closing = '2026-12-21';
const afterClosing = '2026-12-23';
const payment = (id,side,stage,amount,paid,date) => ({id,side,stage,label:id,amount,paid,date});
const asset = (id,source,value,forecast,actual,overlap,date) => ({id,label:id,source,value,forecast,actual,overlap,date});
const expense = fields => ({id:'renovation',category:'인테리어',label:'renovation',budget:25,forecast:30,contract:34,
  budgetGroup:'',rate:0,paid:0,installments:[],date:'',...fields});

function planWithHouse() {
  const plan = emptyPlan();
  Object.assign(plan.property,{sale:500,purchase:700,debt:100,saleFee:10,saleOther:5,saleConsumed:60,
    settlementDate:closing,refund:15,refundDate:afterClosing});
  plan.payments = [
    payment('sale-deposit','매도','계약금',70,70,'2026-11-29'),
    payment('sale-rest','매도','잔금',430,0,closing),
    payment('purchase-deposit','매수','계약금',80,80,'2026-11-29'),
    payment('purchase-rest','매수','잔금',620,0,closing)
  ];
  return plan;
}

test('매도 계약금과 잔금을 계약금액 안에서 한 번만 계산하고 환급을 구분한다', () => {
  const plan = planWithHouse();
  const m = project(plan,undefined,asOf);
  assert.equal(m.openingSale,10);
  assert.equal(m.saleNet,400);
  assert.equal(m.saleAvailable,340);
  assert.equal(m.buyRemaining,620);
  assert.equal(m.closingBalance,-295);
  plan.payments.push(payment('duplicate','매도','잔금',430,0,closing));
  const duplicate = project(plan,undefined,asOf);
  assert.equal(duplicate.closingBalance,m.closingBalance);
  assert.equal(duplicate.saleAvailable,m.saleAvailable);
  assert.ok(duplicate.warnings.some(w => w.includes('수령 일정 합계')));
  plan.payments.find(row => row.id === 'duplicate').paid = 490;
  const duplicatePaid = project(plan,undefined,asOf);
  assert.equal(duplicatePaid.saleAvailable, m.saleAvailable);
  assert.equal(duplicatePaid.openingSale, 440);
});

test('현금 중 매도대금 및 현금화 중복액만 차감하고 잔금일 이후 확보액을 제외한다', () => {
  const plan = planWithHouse();
  plan.assets = [asset('bank','보유 현금',160,0,0,60,''),asset('stock','현금화',250,130,30,30,afterClosing),
    asset('usd','현금화',100,45,0,0,'')];
  for (const row of plan.assets) plan.scenarios[0].uses[row.id] = {mode:'전액 사용',amount:0};
  const m = project(plan,undefined,asOf);
  assert.equal(m.funding['보유 현금'],100);
  assert.equal(m.funding['현금화'],145);
  assert.equal(m.closingBalance,-195);
  assert.equal(m.unknownIn,45);
  assert.equal(m.totalFunding,585);
  assert.equal(m.balance,-35);
});

test('분할 납부, 별도 기지급, 품목 예상·계약 및 배정 예산을 구분한다', () => {
  const plan = planWithHouse();
  plan.categoryBudgets['인테리어'] = 28;
  plan.reserve = 20;
  plan.expenses = [expense({paid:2,installments:[
    {id:'deposit',label:'계약금',amount:8,paid:8,date:future,actualDate:'2026-11-29'},
    {id:'mid',label:'중도금',amount:10,paid:0,date:future},
    {id:'final',label:'잔금',amount:14,paid:0,date:afterClosing}
  ]}), expense({id:'old-reserve',category:'예비비',budget:20,forecast:null,contract:null})];
  const m = project(plan,undefined,asOf);
  assert.equal(m.paidExpenses,10);
  assert.equal(m.remaining,644);
  assert.equal(m.balance,-304);
  assert.equal(m.afterReserve,-324);
  assert.equal(m.target,20);
  assert.equal(m.upcoming.filter(row => row.label.includes('중도금')).length,1);
  assert.equal(m.days.find(row => row.date === '2026-11-29').records.filter(row => row.label.includes('renovation')).length,1);
  assert.deepEqual(budgetSummary(plan,'인테리어'),{budget:28,estimated:34,paid:10,unpaid:24,contracted:34,delta:-6});
});

test('이전 계획의 시나리오별 금액과 날짜를 보존하고 견적을 계약으로 간주하지 않는다', () => {
  const legacy = {property:{sale:10,purchase:15},payments:[],expenses:[{label:'공사',category:'인테리어',budget:5,forecast:3,rate:0,paid:1}],
    notes:[],scenarios:[
      {name:'A',loan:null,cash:[{label:'계좌',source:'자산 처분',amount:6,date:future}]},
      {name:'B',loan:null,cash:[{label:'계좌',source:'자산 처분',amount:9,date:afterClosing},{label:'미확인',source:'매도대금 포함',amount:2,date:''}]}
    ]};
  const plan = normalizePlan(legacy);
  assert.equal(plan.assets.length,2);
  assert.equal(plan.expenses[0].contract,null);
  assert.equal(project(plan,plan.scenarios[0],asOf).cash,6);
  const m = project(plan,plan.scenarios[1],asOf);
  assert.equal(m.cash,9);
  assert.equal(m.events.find(row => row.label.includes('계좌')).date,afterClosing);
  assert.deepEqual(plan,normalizePlan(legacy));
  assert.equal(legacy.version,undefined);
});

test('기존 대출 엔진과 신규 조달 원금 연결', () => {
  const plan = demoPlan();
  const s = plan.scenarios[0];
  const quote = simulate(s.loan);
  const m = project(plan,s,asOf);
  assert.equal(m.loan,s.loan.bank.amount+s.loan.company.amount);
  assert.ok(quote.phases.initial.regular > 0);
  assert.ok(quote.maxRegular.amount >= quote.phases.initial.regular);
});

test('독립 항목은 병합하고 동일 변경은 충돌 처리한다', () => {
  const base = planWithHouse();
  const local = structuredClone(base);
  const remote = structuredClone(base);
  local.payments[0].date = future;
  remote.payments[0].paid = 75;
  remote.property.refund = 21;
  let result = mergePlans(base,local,remote);
  assert.deepEqual(result.conflicts,[]);
  assert.equal(result.plan.payments[0].paid,75);
  assert.equal(result.plan.payments[0].date,future);
  local.property.refund = 20;
  result = mergePlans(base,local,remote);
  assert.deepEqual(result.conflicts,['property.refund']);
  assert.equal(result.plan.property.refund,20);
  assert.equal(mergePlans(base,remote,local).plan.property.refund,21);
});

test('자동 저장 실패 시 입력을 유지하고, revision 충돌 시 재조회 후 선택을 반영한다', async () => {
  const initial = planWithHouse();
  let draft = structuredClone(initial);
  const persisted = {plan:structuredClone(initial),revision:0};
  const states = [];
  let offline = true;
  const saver = createAutoSave({snapshot:()=>draft,read:async()=>structuredClone(persisted),
    write:async (submitted,rev)=>{
      if (offline) throw Error('network');
      if (persisted.revision !== rev) return null;
      persisted.plan = submitted;
      return ++persisted.revision;
    },reconcile:merged=>{draft=merged;},report:(kind)=>states.push(kind),delay:60000});
  saver.setBase(initial,0);
  draft.property.saleFee = 15;
  saver.change();
  await saver.flush();
  assert.equal(states.at(-1),'failed');
  assert.equal(draft.property.saleFee,15);
  assert.equal(persisted.plan.property.saleFee,10);
  offline = false;
  persisted.plan.property.refund = 21;
  persisted.revision++;
  await saver.retry();
  await saver.flush();
  assert.equal(states.at(-1),'saved');
  assert.equal(persisted.plan.property.saleFee,15);
  assert.equal(persisted.plan.property.refund,21);
  draft.property.saleFee = 25;
  saver.change();
  persisted.plan.property.saleFee = 30;
  persisted.revision++;
  await saver.flush();
  assert.equal(states.at(-1),'conflict');
  assert.equal(persisted.plan.property.saleFee,30);
  await saver.resolve(false);
  assert.equal(draft.property.saleFee,30);
});

test('은행과 회사 대출을 지정일에 따로 반영하고 날짜 미정 필수 비용을 경고한다', () => {
  const plan = planWithHouse();
  const s = plan.scenarios[0];
  s.loan = {bank:{amount:150}, company:{amount:70}};
  s.loanDate = closing;
  s.bankLoanDate = future;
  s.companyLoanDate = afterClosing;
  plan.expenses = [expense({closingDue:'예'})];
  plan.reserve = 25;
  const m = project(plan,s,asOf);
  assert.equal(m.closingBalance,-145);
  assert.equal(m.unknownClosingOut,34);
  assert.equal(m.needed,314);
  assert.equal(m.neededWithReserve,339);
  assert.equal(m.days.find(day => day.date === future).incoming,150);
  assert.equal(m.days.find(day => day.date === afterClosing).incoming,85);
  assert.ok(m.critical.some(message => message.includes('불완전')));
  s.companyLoanDate = '';
  assert.equal(project(plan,s,asOf).unknownIn,70);
});

test('매도·현금·기지급 금액 중복 경고와 날짜별 합계 대사를 검증한다', () => {
  const plan = planWithHouse();
  const s = plan.scenarios[0];
  plan.assets = [
    {...asset('bank','보유 현금',150,0,0,60,''),saleOverlap:60},
    asset('stock','현금화',60,140,30,30,afterClosing)
  ];
  for (const a of plan.assets) s.uses[a.id] = {mode:'전액 사용',amount:0};
  plan.expenses = [expense({paid:5})];
  const m = project(plan,s,asOf);
  assert.equal(m.funding['보유 현금'],90);
  assert.equal(m.funding['현금화'],60);
  assert.ok(m.critical.some(message => message.includes('매도대금 중복액')));
  assert.ok(m.critical.some(message => message.includes('평가액 한도')));
  const datedIn = m.days.reduce((total,day) => total + day.incoming,0);
  const datedOut = m.days.reduce((total,day) => total + day.outgoing,0);
  const outstandingSaleCosts = m.saleCosts - m.saleCostsPaid;
  assert.equal(m.opening + datedIn + m.unknownIn - outstandingSaleCosts,m.totalFunding);
  assert.equal(datedOut + m.unknownOut - outstandingSaleCosts,m.remaining);
  assert.equal(m.opening + datedIn + m.unknownIn - datedOut - m.unknownOut,m.balance);
});

test('가전과 가구 통합 예산은 품목과 배정액을 한 번만 집계한다', () => {
  const plan = emptyPlan();
  plan.expenses = [expense({category:'가전',contract:30,paid:10}),expense({category:'가구',contract:20,paid:5})];
  plan.categoryBudgets = {'가전':32,'가구':28};
  assert.deepEqual(budgetSummary(plan,'가전·가구'),{budget:60,estimated:50,paid:15,unpaid:35,contracted:50,delta:10});
  plan.categoryBudgets['가전·가구'] = 48;
  assert.deepEqual(budgetSummary(plan,'가전·가구'),{budget:48,estimated:50,paid:15,unpaid:35,contracted:50,delta:-2});
  assert.equal(project(plan,undefined,asOf).remaining,35);
});

test('일부 매도대금이 예금으로 들어가도 가용자산과 실제 현금화를 한 번만 집계한다', () => {
  const plan = emptyPlan();
  const s = plan.scenarios[0];
  plan.assets = [
    asset('stock','현금화',70,60,30,30,future),
    asset('deposit','보유 현금',50,0,0,0,'')
  ];
  s.uses = {stock:{mode:'전액 사용',amount:0},deposit:{mode:'전액 사용',amount:0}};
  assert.deepEqual(cashSummary(plan,s,closing,asOf),{owned:120,realized:0,selected:80,unused:40,byClosing:80});
  assert.equal(project(plan,s,asOf).cash,80);
  s.uses.stock.mode = '미사용';
  assert.deepEqual(cashSummary(plan,s,closing,asOf),{owned:120,realized:0,selected:50,unused:70,byClosing:50});
  plan.assets[0].overlap = 0;
  plan.assets[1].value = 20;
  assert.equal(cashSummary(plan,s,closing,asOf).realized,30);
  assert.equal(cashSummary(plan,s,closing,asOf).owned,120);
});

test('계좌에 남은 매도 계약금과 이미 지급한 매도 계약금을 이중 반영하지 않는다', () => {
  const plan = planWithHouse();
  const s = plan.scenarios[0];
  plan.property.saleConsumed = 0;
  plan.assets = [{...asset('cash','보유 현금',110,0,0,70,''),saleOverlap:70}];
  s.uses.cash = {mode:'전액 사용',amount:0};
  const banked = project(plan,s,asOf);
  assert.equal(banked.opening,110);
  assert.equal(banked.cash,40);
  assert.equal(banked.remaining,620);
  assert.equal(banked.flowBalance,banked.balance);

  plan.property.saleConsumed = 70;
  plan.assets[0].value = 40;
  plan.assets[0].overlap = 0;
  plan.assets[0].saleOverlap = 0;
  plan.expenses = [expense({paid:70,contract:100})];
  const spent = project(plan,s,asOf);
  assert.equal(spent.opening,40);
  assert.equal(spent.paidExpenses,70);
  assert.equal(spent.remaining,650);
  assert.equal(spent.balance,spent.flowBalance);
});

test('보수적 잔금일은 날짜 미정 필수 비용만 추가하고 날짜 흐름의 최종 합계를 보존한다', () => {
  const plan = planWithHouse();
  plan.expenses = [expense({closingDue:'예',paid:4}),expense({id:'optional',closingDue:'아니오',contract:12})];
  const s = plan.scenarios[0];
  s.bankPrincipal = 123;
  s.companyPrincipal = 45;
  s.bankLoanDate = closing;
  s.companyLoanDate = afterClosing;
  const m = project(plan,s,asOf);
  assert.equal(m.loan,168);
  assert.equal(m.closingBalance,-172);
  assert.equal(m.unknownClosingOut,30);
  assert.equal(m.conservativeClosingBalance,-202);
  assert.equal(m.flowBalance,m.balance);
});

test('백업은 전체 계획을 복원하고 검토판과 가족 데이터의 교차 복원을 거부한다', () => {
  const plan = demoPlan();
  const raw = encodeAssetBackup(plan,true,{list:[plan.scenarios[0].loan]});
  assert.deepEqual(decodeAssetBackup(raw,true).plan,JSON.parse(JSON.stringify(plan)));
  assert.equal('calculator' in JSON.parse(raw),false);
  assert.throws(()=>decodeAssetBackup(raw,false));
  const family = encodeAssetBackup(plan,false,{list:[plan.scenarios[0].loan],sets:[]});
  assert.equal(decodeAssetBackup(family,false).calculator.list.length,1);
  assert.throws(()=>decodeAssetBackup(family,true));
  plan.expenses[0].installments = {};
  assert.throws(()=>decodeAssetBackup(encodeAssetBackup(plan,true),true));
  plan.expenses[0].installments = [];
  plan.scenarios[0].loan.company.lumpMonth = 1e12;
  assert.throws(()=>decodeAssetBackup(encodeAssetBackup(plan,true),true));
});
