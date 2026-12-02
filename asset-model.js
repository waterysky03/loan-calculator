import {projectCurrent} from './asset-current.js';
export const stages = ['가계약금', '계약금', '중도금', '잔금'];
export const categories = ['거래비용', '인테리어', '가전', '가구', '이사', '기타'];
export const assetTypes = ['예금', '적금', '국내주식', '해외주식', '외화', '금현물', '기타'];
export const progressStates = ['검토 중', '견적 완료', '계약 완료', '구매 완료', '지급 완료'];
export const assetSources = ['보유 현금', '현금화', '기타 조달', '확인 보류'];
export const won = value => new Intl.NumberFormat('ko-KR').format(value) + '원';
export const sum = (rows, get) => rows.reduce((total, row) => total + get(row), 0);
export const left = (total, paid) => Math.max(0, total - paid);
export const todaySeoul = () => new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Seoul'}).format(new Date());
export const newId = () => globalThis.crypto?.randomUUID?.() ??
  Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
export const newScenario = name => ({id: newId(), name, uses: {}, loan: null, loanDate: ''});
export const emptyPlan = () => ({
  version: 2,
  property: {sale: 0, purchase: 0, debt: 0, saleFee: 0, saleOther: 0, saleConsumed: 0, refund: 0,
    debtPaid: 0, saleFeePaid: 0, saleOtherPaid: 0, refundPaid: 0, settlementDate: '', refundDate: ''},
  assets: [], payments: [], expenses: [], scenarios: [newScenario('기본안')], notes: [],
  categoryBudgets: {}, reserve: null
});

export function normalizePlan(original) {
  if (original.version === 2) return structuredClone(original);
  const plan = {...emptyPlan(), ...structuredClone(original), version: 2};
  plan.property = {...emptyPlan().property, ...plan.property};
  plan.payments = plan.payments.map((row, i) => ({id: 'payment-' + i, actualDate: '', ...row}));
  plan.expenses = plan.expenses.map((row, i) => ({id: 'expense-' + i, vendor: '', contract: null,
    status: '검토 중', installments: [], budgetGroup: '', ...row}));
  const ids = new Map();
  plan.scenarios = plan.scenarios.map((scenario, index) => {
    const uses = Object.create(null);
    const occurrences = new Map();
    for (const row of scenario.cash ?? []) {
      const source = {'보유 현금': '보유 현금', '자산 처분': '현금화'}[row.source] ?? '확인 보류';
      const key = JSON.stringify([row.label, source]);
      const occurrence = (occurrences.get(key) ?? 0) + 1;
      occurrences.set(key, occurrence);
      const identity = JSON.stringify([key, occurrence]);
      if (!ids.has(identity)) {
        const asset = {id: 'asset-' + ids.size, label: row.label, type: '기타', source, value: row.amount,
          forecast: row.amount, actual: 0, overlap: 0, date: row.date, note: source === '확인 보류' ? row.source : ''};
        ids.set(identity, asset);
        plan.assets.push(asset);
      }
      const asset = ids.get(identity);
      asset.value = Math.max(asset.value, row.amount);
      asset.forecast = Math.max(asset.forecast, row.amount);
      uses[asset.id] = {mode: '일부 사용', amount: row.amount, legacyDate: row.date};
    }
    return {id: 'scenario-' + index, name: scenario.name, uses, loan: scenario.loan, loanDate: ''};
  });
  if (plan.expenses.some(row => row.category === '예비비' && row.paid > 0)) {
    plan.notes.push('기존 예비비 항목에 지급액이 있습니다. 예비비는 목표로 처리합니다. 실제 지출은 해당 비용 항목으로 옮겨 주세요.');
  }
  return plan;
}

export function expenseTotal(row, purchase) {
  return row.amount ?? row.contract ?? row.forecast ?? (row.rate > 0 ? Math.round(purchase * row.rate / 100) : row.budget);
}

export function expensePaid(row) {
  return row.paid + sum(row.installments, item => item.paid);
}

export const expenseProjected = (row, purchase) => row.archived ? expensePaid(row) : Math.max(expenseTotal(row, purchase), expensePaid(row) + sum(row.installments, i => left(i.amount, i.paid)));

export const groupOf = row => row.category === '거래비용' ? row.category : row.budgetGroup || row.category;
export function budgetSummary(plan, category) {
  const groups = category === '가전·가구' ? ['가전', '가구'] : [category];
  const items = plan.expenses.filter(row => row.category !== '예비비' && groups.includes(groupOf(row)));
  const budget = plan.categoryBudgets[category] ?? sum(groups, group =>
    plan.categoryBudgets[group] ?? sum(items.filter(row => groupOf(row) === group), row => row.budget));
  const estimated = sum(items, row => expenseProjected(row, plan.property.purchase));
  const paid = sum(items, expensePaid);
  return {budget, estimated, paid, unpaid: estimated - paid,
    contracted: sum(items, row => row.contract ?? 0), delta: budget - estimated};
}

export function assetFunding(asset, use) {
  const current = asset.source === '보유 현금' ? asset.value : asset.actual;
  const outstanding = left(asset.forecast, asset.actual);
  const future = asset.source === '보유 현금' ? 0 :
    asset.source === '현금화' ? Math.min(asset.value, outstanding) : outstanding;
  const availableNow = left(current, asset.overlap);
  const availableLater = left(future, left(asset.overlap, current));
  const available = availableNow + availableLater;
  const selected = !use || asset.source === '확인 보류' ? 0 :
    use.mode === '전액 사용' ? available : use.mode === '일부 사용' ? Math.min(use.amount, available) : 0;
  const owned = asset.source === '보유 현금' ? availableNow : left(asset.value + asset.actual, asset.overlap);
  return {now: Math.min(selected, availableNow), future: left(selected, availableNow), available, owned,
    realized: asset.source === '현금화' ? availableNow : 0,
    date: use?.legacyDate ?? asset.date};
}

export function cashSummary(plan, scenario, closing, today = todaySeoul()) {
  const funds = plan.assets
    .filter(asset => asset.source === '보유 현금' || asset.source === '현금화')
    .map(asset => assetFunding(asset, scenario.uses[asset.id]));
  const owned = sum(funds, row => row.owned);
  const selected = sum(funds, row => row.now + row.future);
  return {
    owned,
    realized: sum(funds, row => row.realized),
    selected,
    unused: owned - selected,
    byClosing: closing && closing >= today ? sum(funds, row =>
      row.now + (row.date && row.date <= closing ? row.future : 0)) : null
  };
}

export function loanPrincipals(scenario) {
  return {
    bank: scenario.bankPrincipal ?? scenario.loan?.bank.amount ?? 0,
    company: scenario.companyPrincipal ?? scenario.loan?.company.amount ?? 0
  };
}

export function project(plan, scenario = plan.scenarios[0], today = todaySeoul()) {
  return plan.calculationVersion === 3 ? projectCurrent(plan,scenario,today) : projectLegacy(plan,scenario,today);
}

export function projectLegacy(plan, scenario = plan.scenarios[0], today = todaySeoul()) {
  const p = plan.property;
  const events = [];
  const historical = [];
  const add = (date, label, amount, direction, closingDue = false, reference = null) => {
    if (amount > 0) events.push({date, label, amount, direction, closingDue, reference});
  };
  const record = (date, label, amount, direction) => {
    if (amount > 0) historical.push({date, label, amount, direction});
  };
  const sales = plan.payments.filter(row => row.side === '매도');
  const purchases = plan.payments.filter(row => row.side === '매수');
  const paidSales = sum(sales, row => row.paid);
  const paidPurchase = sum(purchases, row => row.paid);
  const salesScheduled = sum(sales, row => Math.max(row.amount, row.paid));
  const buysScheduled = sum(purchases, row => Math.max(row.amount, row.paid));
  const saleTotal = p.sale || salesScheduled;
  const buyTotal = Math.max(p.purchase, buysScheduled);
  let saleRoom = left(saleTotal, paidSales);
  for (const row of [...sales].sort((a,b) => (a.date || '9999').localeCompare(b.date || '9999'))) {
    const amount = Math.min(saleRoom, left(row.amount, row.paid));
    add(row.date, row.stage + ' · ' + row.label, amount, 'in', false, {kind:'payment',id:row.id});
    record(row.actualDate, row.stage + ' · ' + row.label, row.paid, 'in');
    saleRoom -= amount;
  }
  add('', '매도대금 중 일정 미정', saleRoom, 'in');
  for (const row of purchases) {
    add(row.date, row.stage + ' · ' + row.label, left(row.amount, row.paid), 'out', true, {kind:'payment',id:row.id});
    record(row.actualDate, row.stage + ' · ' + row.label, row.paid, 'out');
  }
  add('', '매수대금 중 일정 미정', left(buyTotal, buysScheduled), 'out', true);

  const deductions = [['기존 대출 상환', p.debt, p.debtPaid], ['매도 중개수수료', p.saleFee, p.saleFeePaid],
    ['기타 매도 차감', p.saleOther, p.saleOtherPaid]];
  const saleCosts = sum(deductions, ([, total, paid]) => Math.max(total, paid));
  const saleCostsPaid = sum(deductions, ([,, paid]) => paid);
  for (const [name, total, paid] of deductions) {
    add(p.settlementDate, name, left(total, paid), 'out', true);
    record('', name, paid, 'out');
  }
  add(p.refundDate, '관리비 등 환급', left(p.refund, p.refundPaid), 'in');
  record('', '관리비 등 환급', p.refundPaid, 'in');
  const saleRefund = Math.max(p.refund, p.refundPaid);
  const saleNet = saleTotal - saleCosts + saleRefund;
  const saleAvailable = saleNet - p.saleConsumed;
  const openingSale = Math.min(paidSales, saleTotal) - saleCostsPaid + p.refundPaid - p.saleConsumed;
  let opening = openingSale;
  const funding = {'보유 현금': 0, 현금화: 0, '기타 조달': 0};
  let potential = 0;
  for (const asset of plan.assets) {
    const funds = assetFunding(asset, scenario.uses[asset.id]);
    if (asset.source === '확인 보류') continue;
    funding[asset.source] += funds.now + funds.future;
    potential += left(funds.available, funds.now + funds.future);
    opening += funds.now;
    add(funds.date, '자금 확보 · ' + asset.label, funds.future, 'in');
    record(asset.actualDate || '', '현금화 · ' + asset.label, asset.actual, 'in');
  }
  const {bank, company} = loanPrincipals(scenario);
  const loan = bank + company;
  add(scenario.bankLoanDate ?? scenario.loanDate, '은행 대출', bank, 'in');
  add(scenario.companyLoanDate ?? scenario.loanDate, '회사 대출', company, 'in');

  const uses = Object.fromEntries(categories.map(category => [category, 0]));
  let paidExpenses = 0;
  for (const row of plan.expenses.filter(item => item.category !== '예비비')) {
    const paid = expensePaid(row);
    const total = expenseProjected(row, p.purchase);
    paidExpenses += paid;
    uses[row.category] += total - paid;
    record(row.actualDate, row.label, row.paid, 'out');
    for (const item of row.installments) {
      add(item.date, row.label + ' · ' + item.label, left(item.amount, item.paid), 'out', (item.closingDue || row.closingDue) === '예', {kind:'installment',id:row.id+'/'+item.id});
      record(item.actualDate, row.label + ' · ' + item.label, item.paid, 'out');
    }
    add(row.date, row.label, left(total - paid, sum(row.installments, i => left(i.amount, i.paid))), 'out', row.closingDue === '예', {kind:'expense',id:row.id});
  }
  const buyRemaining = buyTotal - paidPurchase;
  const remaining = buyRemaining + sum(Object.values(uses), value => value);
  const cash = sum(Object.values(funding), value => value);
  const totalFunding = saleAvailable + cash + loan;
  const balance = totalFunding - remaining;
  const target = plan.reserve ?? sum(plan.expenses.filter(row => row.category === '예비비'), row => row.budget);
  const afterReserve = balance - target;
  const closeRows = purchases.filter(row => row.stage === '잔금' && row.date);
  const closing = [...closeRows].sort((a,b) => a.date.localeCompare(b.date)).at(-1)?.date ?? '';
  const postingDate = row => row.date && (row.date < today ? today : row.date);
  const dates = [...new Set([...events.map(postingDate), ...historical.map(row => row.date)].filter(Boolean))].sort();
  let running = opening;
  let cumulativeFunding = opening;
  const days = dates.map(date => {
    const entries = events.filter(row => postingDate(row) === date);
    const records = historical.filter(row => row.date === date);
    const incoming = sum(entries.filter(row => row.direction === 'in'), row => row.amount);
    const outgoing = sum(entries.filter(row => row.direction === 'out'), row => row.amount);
    running += incoming - outgoing;
    cumulativeFunding += incoming;
    return {date, incoming, outgoing, balance: date < today ? null : running, cumulativeFunding, entries, records};
  });
  const unknownIn = sum(events.filter(row => !row.date && row.direction === 'in'), row => row.amount);
  const unknownOut = sum(events.filter(row => !row.date && row.direction === 'out'), row => row.amount);
  const closingBalance = closing && closing >= today ? (days.filter(day => day.date <= closing).at(-1)?.balance ?? opening) : null;
  const unknownClosingOut = sum(events.filter(row => !row.date && row.direction === 'out' && row.closingDue), row => row.amount);
  const conservativeClosingBalance = closingBalance === null ? null : closingBalance - unknownClosingOut;
  const flowBalance = running + unknownIn - unknownOut;
  const critical = [];
  if (closingBalance !== null) {
    if (closingBalance < 0) critical.push('잔금일 기준 ' + won(-closingBalance) + ' 부족합니다.');
    if (unknownClosingOut) critical.push('잔금일까지 필요한 지급 ' + won(unknownClosingOut) + '의 날짜가 미정입니다. 현재 잔금일 계산은 불완전합니다.');
    if (unknownOut > unknownClosingOut) critical.push('지급일 미정 ' + won(unknownOut - unknownClosingOut) + '은 잔금일 계산에서 빠졌습니다. 잔금일 전 지급 여부를 확인하세요.');
    if (unknownIn) critical.push('수령일 미정 ' + won(unknownIn) + '은 잔금일 가용자금에서 제외했습니다.');
    if (events.some(row => row.closingDue && row.date > closing)) critical.push('잔금일까지 필요하다고 지정한 지급의 예정일이 잔금일보다 늦습니다.');
  }
  if (!closing && (buyRemaining || unknownClosingOut)) critical.push('매수 잔금일이 미등록 상태라 잔금일까지 필요한 자금을 확인할 수 없습니다.');
  if (afterReserve < 0) critical.push('목표 예비비까지 확보하려면 ' + won(-afterReserve) + '이 더 필요합니다.');
  if (p.saleConsumed > paidSales) critical.push('이미 사용한 매도대금이 실수령 기록보다 많습니다.');
  if (plan.assets.some(row => row.source === '현금화' && left(row.forecast, row.actual) > row.value)) {
    critical.push('남은 현금화 목표액이 현재 평가액을 넘는 자산이 있습니다. 확보자금에는 평가액 한도까지만 반영했습니다.');
  }
  if (plan.assets.some(row => row.source === '현금화' && row.forecast > 0 && row.actual > row.forecast)) {
    critical.push('이미 현금화한 금액이 목표액을 넘는 자산이 있습니다. 실제 금액이 우선 적용됩니다.');
  }
  const cashAssets = plan.assets.filter(row => row.source === '보유 현금');
  if (cashAssets.some(row => row.overlap > row.value || (row.saleOverlap ?? 0) > row.overlap) ||
      sum(cashAssets, row => row.saleOverlap ?? 0) > Math.max(0, openingSale)) {
    critical.push('보유 현금의 매도대금 중복액이 계좌 잔액·전체 중복액 또는 현재 매도 가용자금과 맞지 않습니다.');
  }
  if (p.saleConsumed > paidPurchase + paidExpenses && p.saleConsumed > 0) {
    critical.push('사용한 매도대금이 기록된 매수·비용 실지급액보다 큽니다. 외부 사용분인지 확인하세요.');
  }
  const warnings = [];
  if (paidSales > saleTotal) warnings.push('기록된 매도 실수령액이 계약금액을 넘습니다. 가용액은 계약금액을 한도로 계산합니다.');
  if (p.sale && p.sale !== salesScheduled) warnings.push('매도 계약금액과 수령 일정 합계가 다릅니다. 일정 미배정분이나 중복 입력을 확인하세요.');
  if (p.purchase && p.purchase !== buysScheduled) warnings.push('매수 계약금액과 지급 일정 합계가 다릅니다. 일정 미배정분이나 중복 입력을 확인하세요.');
  if (events.some(row => row.date && row.date < today)) warnings.push('기한이 지난 미처리 일정이 있습니다. 지급·수령 여부와 날짜를 확인하세요.');
  if (unknownIn || unknownOut) warnings.push('일정 미정 금액은 최종 결산에 반영되며, 잔금일 판단에는 포함되지 않습니다.');
  if (plan.expenses.some(row => sum(row.installments, i => Math.max(i.amount, i.paid)) + row.paid > expenseTotal(row,p.purchase))) {
    warnings.push('분할 지급 합계가 계약·견적·품목 예산을 넘는 항목이 있습니다. 기존 지급액과 중복 입력했는지 확인하세요.');
  }
  if (!closing) warnings.push('매수 잔금일을 등록하면 해당 날짜의 부족액을 확인할 수 있습니다.');
  const cutoff = new Date(today + 'T00:00:00Z');
  cutoff.setUTCDate(cutoff.getUTCDate() + 30);
  const through = cutoff.toISOString().slice(0, 10);
  return {paidSales, paidPurchase, saleNet, saleAvailable, saleCosts, saleCostsPaid, saleRefund, openingSale, funding,
    cash, bank, company, loan, totalFunding, uses, paidExpenses, remaining, buyRemaining, balance, target, afterReserve,
    needed: left(remaining, saleAvailable + cash), neededWithReserve: left(remaining + target, saleAvailable + cash), cashNeeded: Math.max(0, -afterReserve), potential,
    closing, closingBalance, conservativeClosingBalance, flowBalance, opening, days, events, historical, unknownIn, unknownOut, unknownClosingOut, critical, warnings,
    upcoming: events.filter(row => row.date >= today && row.date <= through).sort((a,b) => a.date.localeCompare(b.date))};
}
