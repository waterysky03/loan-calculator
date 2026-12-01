import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyPlan, newScenario, project, cashSummary} from '../asset-model.js';

const today = '2026-12-01';
const closing = '2026-12-10';
const after = '2026-12-11';
const million = n => n * 1_000_000;
const payment = (side, stage, amount, paid, date = '') =>
  ({id:side+stage, label:side+stage, side, stage, amount:million(amount), paid:million(paid), date});
const asset = (id,source,value,forecast = 0,actual = 0,overlap = 0,date = '') =>
  ({id,label:id,source,value:million(value),forecast:million(forecast),actual:million(actual),overlap:million(overlap),date});
const expense = (id, total, paid = 0, date = '', closingDue = '') =>
  ({id,label:id,category:'이사',budget:million(total),contract:null,forecast:null,rate:0,paid:million(paid),date,closingDue,installments:[]});
const choose = (scenario,id,amount) => {
  scenario.uses[id] = {mode:'일부 사용',amount:million(amount)};
};
const inMillions = results => results.map(number => number / million(1));
const actual = (testId, values, expected) => {
  console.log(JSON.stringify({testId,actual:values,expected}));
  assert.deepEqual(values,expected);
};

test('01 매도대금이 예금에 포함된 경우', () => {
  const p = emptyPlan();
  p.property.sale = million(100);
  p.payments = [payment('매도','계약금',30,30),payment('매도','잔금',70,0,closing)];
  p.assets = [{...asset('deposit','보유 현금',50,0,0,30),saleOverlap:million(30)}];
  choose(p.scenarios[0],'deposit',50);
  const r = project(p,p.scenarios[0],today);
  actual(1,inMillions([r.saleAvailable,r.cash,r.opening,r.totalFunding]),[100,20,50,120]);
});

test('02 금융자산 일부 현금화 전후 보유액', () => {
  const p = emptyPlan();
  const s = p.scenarios[0];
  p.assets = [asset('stock','현금화',100,100,0,0,closing),asset('deposit','보유 현금',20)];
  choose(s,'stock',100);
  choose(s,'deposit',20);
  const before = cashSummary(p,s,closing,today);
  p.assets = [asset('stock','현금화',70,100,30,30,closing),asset('deposit','보유 현금',50)];
  choose(s,'deposit',50);
  const afterSale = cashSummary(p,s,closing,today);
  actual(2,inMillions([before.owned,afterSale.owned,before.selected,afterSale.selected,afterSale.realized]),[120,120,120,120,0]);
});

test('03 이미 지급한 매수 계약금과 비용', () => {
  const p = emptyPlan();
  p.property.purchase = million(100);
  p.assets = [asset('deposit','보유 현금',100)];
  choose(p.scenarios[0],'deposit',100);
  p.payments = [payment('매수','계약금',20,20),payment('매수','잔금',80,0,closing)];
  p.expenses = [expense('moving',10,6)];
  const r = project(p,p.scenarios[0],today);
  actual(3,inMillions([r.opening,r.paidPurchase,r.paidExpenses,r.remaining,r.balance]),[100,20,6,84,16]);
});

test('04 시나리오별 자산 및 대출액이 서로 독립', () => {
  const p = emptyPlan();
  p.property.purchase = million(100);
  p.assets = [asset('deposit','보유 현금',80)];
  const [a,b] = [p.scenarios[0],newScenario('B')];
  p.scenarios.push(b);
  choose(a,'deposit',40);
  choose(b,'deposit',60);
  a.bankPrincipal = million(25);
  b.bankPrincipal = million(50);
  b.bankPrincipal = million(54);
  const ra = project(p,a,today);
  const rb = project(p,b,today);
  actual(4,inMillions([ra.cash,ra.loan,ra.balance,rb.cash,rb.loan,rb.balance]),[40,25,-35,60,54,14]);
});

test('05 날짜별 입출금과 잔액', () => {
  const p = emptyPlan();
  const s = p.scenarios[0];
  p.assets = [asset('deposit','보유 현금',20),asset('stock','현금화',15,15,0,0,after)];
  choose(s,'deposit',20);
  choose(s,'stock',15);
  p.payments = [payment('매수','잔금',50,0,closing)];
  p.expenses = [expense('moving',8,0,'2026-12-04')];
  s.bankPrincipal = million(30);
  s.bankLoanDate = '2026-12-06';
  const r = project(p,s,today);
  actual(5,inMillions([...r.days.map(day => day.balance),r.flowBalance,r.balance]),[12,42,-8,7,7,7]);
});

test('06 미정 필수 지급은 보수적 잔금일에만 추가, 기타 미정 지급은 최종 결산에 반영', () => {
  const p = emptyPlan();
  p.assets = [asset('deposit','보유 현금',65)];
  choose(p.scenarios[0],'deposit',65);
  p.payments = [payment('매수','잔금',50,0,closing)];
  p.expenses = [expense('required',8,0,'','예'),expense('other',4,0,'','아니오')];
  const r = project(p,p.scenarios[0],today);
  actual(6,inMillions([r.closingBalance,r.unknownClosingOut,r.conservativeClosingBalance,r.unknownOut,r.balance]),[15,8,7,12,3]);
});

test('07 목표 예비비가 지출에 섞이지 않는다', () => {
  const p = emptyPlan();
  p.assets = [asset('deposit','보유 현금',95)];
  choose(p.scenarios[0],'deposit',95);
  p.payments = [payment('매수','잔금',50,0,closing)];
  p.expenses = [expense('moving',20,0,after)];
  p.reserve = million(30);
  const r = project(p,p.scenarios[0],today);
  actual(7,inMillions([r.remaining,r.balance,r.target,r.afterReserve,r.flowBalance]),[70,25,30,-5,25]);
});
