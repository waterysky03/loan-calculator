import {emptyPlan} from './asset-model.js';

export function demoPlan() {
  const plan = emptyPlan();
  plan.property = {sale: 610000000, purchase: 850000000, debt: 170000000, saleFee: 2200000, saleOther: 300000, saleConsumed: 50000000};
  plan.payments = [
    {side: '매도', stage: '계약금', label: '기존 주택', amount: 61000000, paid: 61000000, date: '2026-11-20'},
    {side: '매도', stage: '잔금', label: '기존 주택', amount: 549000000, paid: 0, date: '2027-02-26'},
    {side: '매수', stage: '계약금', label: '신규 주택', amount: 85000000, paid: 85000000, date: '2026-11-23'},
    {side: '매수', stage: '중도금', label: '신규 주택', amount: 85000000, paid: 0, date: '2027-01-15'},
    {side: '매수', stage: '잔금', label: '신규 주택', amount: 680000000, paid: 0, date: '2027-02-26'}
  ];
  plan.expenses = [
    {category: '거래비용', label: '취득세·지방세', budget: 0, forecast: null, rate: 2.8, paid: 0, date: ''},
    {category: '거래비용', label: '매수 중개보수', budget: 4000000, forecast: null, rate: 0, paid: 0, date: '2027-02-26'},
    {category: '인테리어', label: '인테리어 공사', budget: 27000000, forecast: 26000000, rate: 0, paid: 3000000, date: '2027-03-05'},
    {category: '가전', label: '가전 교체', budget: 4500000, forecast: null, rate: 0, paid: 0, date: ''},
    {category: '가구', label: '거실 가구', budget: 2000000, forecast: null, rate: 0, paid: 0, date: ''},
    {category: '이사', label: '이사·입주청소', budget: 1900000, forecast: null, rate: 0, paid: 0, date: '2027-03-12'}
  ];
  plan.scenarios = [
    {name: '기본안', cash: [{label: '예금·적금', source: '보유 현금', amount: 135000000, date: ''}], loan: null},
    {name: '일부 처분안', cash: [{label: '예금·적금', source: '보유 현금', amount: 135000000, date: ''}, {label: '금융자산 일부 처분', source: '자산 처분', amount: 35000000, date: '2027-01-10'}], loan: null}
  ];
  return plan;
}
