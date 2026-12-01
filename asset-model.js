export const stages = ['가계약금', '계약금', '중도금', '잔금'];
export const categories = ['거래비용', '인테리어', '가전', '가구', '이사', '예비비'];
export const cashSources = ['보유 현금', '자산 처분', '매도대금 포함', '중복 여부 확인 중'];
export const won = value => new Intl.NumberFormat('ko-KR').format(value) + '원';
export const sum = (rows, get) => rows.reduce((total, row) => total + get(row), 0);
export const emptyPlan = () => ({
  property: {sale: 0, purchase: 0, debt: 0, saleFee: 0, saleOther: 0, saleConsumed: 0},
  payments: [], expenses: [], scenarios: [{name: '기본안', cash: [], loan: null}], notes: []
});

export function expenseTotal(row, purchase) {
  if (row.rate > 0) return Math.round(purchase * row.rate / 100);
  return row.forecast === null ? row.budget : row.forecast;
}

export function project(plan, scenario = plan.scenarios[0]) {
  const {sale, purchase, debt, saleFee, saleOther, saleConsumed} = plan.property;
  const sales = plan.payments.filter(row => row.side === '매도');
  const purchases = plan.payments.filter(row => row.side === '매수');
  const paidSales = sum(sales, row => row.paid);
  const paidPurchase = sum(purchases, row => row.paid);
  const saleSchedule = sum(sales, row => Math.max(row.amount, row.paid));
  const purchaseSchedule = sum(purchases, row => Math.max(row.amount, row.paid));
  const saleTotal = sale || saleSchedule;
  const buyTotal = Math.max(purchase, purchaseSchedule);
  const saleNet = saleTotal - debt - saleFee - saleOther;
  const saleAvailable = saleNet - saleConsumed;
  const cash = sum(scenario.cash, row => cashSources.slice(0, 2).includes(row.source) ? row.amount : 0);
  const expenses = sum(plan.expenses, row => Math.max(expenseTotal(row, purchase), row.paid));
  const paidExpenses = sum(plan.expenses, row => row.paid);
  const remaining = buyTotal - paidPurchase + expenses - paidExpenses;
  const loan = scenario.loan ? scenario.loan.bank.amount + scenario.loan.company.amount : 0;
  const warnings = [];
  if (purchaseSchedule !== purchase) warnings.push('매수 계약가와 지급 일정 합계가 다릅니다. 큰 금액을 기준으로 필요 자금을 표시합니다.');
  if (saleSchedule !== sale) warnings.push('매도 계약가와 수령 일정 합계가 다릅니다. 계약가가 있으면 해당 금액을 기준으로 표시합니다.');
  if (paidSales > saleTotal || saleConsumed > paidSales) warnings.push('매도 실수령액과 사용액을 확인하세요.');
  if (plan.payments.some(row => row.paid > row.amount)) warnings.push('예정액을 초과한 실지급 또는 실수령 건이 있습니다.');
  if (plan.expenses.some(row => row.rate && !purchase)) warnings.push('매수 계약가를 입력하면 비율 방식의 비용을 계산합니다.');
  if (scenario.cash.some(row => row.source === cashSources[3])) warnings.push('중복 여부 확인 중인 자산은 가용 현금에서 제외됩니다.');
  return {paidSales, paidPurchase, saleNet, saleAvailable, cash, expenses, paidExpenses, remaining, loan,
    needed: Math.max(0, remaining - saleAvailable - cash), balance: saleAvailable + cash + loan - remaining, warnings};
}

export function timeline(plan) {
  const transactions = plan.payments.map(row => ({...row, side: row.side === '매도' ? '수령' : '지급', label: row.stage + ' · ' + row.label}));
  const expenses = plan.expenses.map(row => ({...row, side: '지급', amount: expenseTotal(row, plan.property.purchase)}));
  return [...transactions, ...expenses].sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
}
