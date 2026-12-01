import {emptyPlan, normalizePlan, todaySeoul} from './asset-model.js';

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
  delete plan.version;
  const sample = normalizePlan(plan);
  const on = offset => {
    const date = new Date(todaySeoul() + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0,10);
  };
  sample.payments.forEach((row,i) => {
    row.date = on([-21,41,-20,11,41][i]);
    if (row.paid) row.actualDate = row.date;
  });
  sample.property.settlementDate = on(41);
  sample.property.refund = 400000;
  sample.property.refundDate = on(45);
  sample.reserve = 18000000;
  sample.categoryBudgets = {'인테리어':26000000,'가전':4800000,'가구':2500000,'이사':2100000};
  sample.expenses[1].date = on(41);
  const renovation = sample.expenses[2];
  Object.assign(renovation,{vendor:'예시 디자인',contract:28000000,status:'계약 완료',paid:0,date:'',
    installments:[
      {id:'demo-installment-1',label:'계약금',amount:3000000,paid:3000000,date:on(-10),actualDate:on(-10)},
      {id:'demo-installment-2',label:'중도금',amount:10000000,paid:0,date:on(24),actualDate:''},
      {id:'demo-installment-3',label:'잔금',amount:15000000,paid:0,date:on(50),actualDate:''}
    ]});
  sample.expenses[5].date = on(52);
  sample.assets[0].type = '예금';
  sample.assets[1].type = '국내주식';
  sample.assets[1].date = on(44);
  sample.assets[1].note = '잔금일 이후 현금화 예시';
  delete sample.scenarios[1].uses[sample.assets[1].id].legacyDate;
  for (const scenario of sample.scenarios) {
    scenario.loan = {name:'검토용 대출안',bank:{amount:260000000,rate:4.3,postRate:4.3,fixedYears:5,termYears:30},
      company:{amount:40000000,graceMonths:12,installmentMonths:120,lumpAmount:0,lumpMonth:0,lumpMode:'exclude'},car:{enabled:false}};
    scenario.loanDate = on(41);
  }
  return sample;
}
