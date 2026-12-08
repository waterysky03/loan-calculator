import {remainingRealization} from './asset-realization.js';
import {sum,left,expensePaid,expenseProjected,loanPrincipals,todaySeoul,categories,normalizePlan,groupOf,budgetSummary} from './asset-model.js';

// Pure, explicit conversion: never called by a production read or save.
export function prepareCurrentPlan(source) {
  const plan = normalizePlan(source);
  if (plan.calculationVersion === 3) return plan;
  plan.calculationVersion = 3;
  plan.cashConfirmedAt = '';
  plan.cashNeedsReview = true;
  return plan;
}

export function currentAssetFunding(asset,use) {
  if(asset.archived)return {now:0,future:0,available:0,date:asset.date};
  const cash = asset.source === '보유 현금';
  // Keep non-sale exclusions. Realized proceeds already belong to account balances.
  const overlap = cash ? left(asset.overlap || 0,asset.saleOverlap || 0) : left(asset.overlap || 0,asset.actual || 0);
  const available = cash ? left(asset.value,overlap) : asset.source === '확인 보류' ? 0 :
    left(asset.source === '현금화' ? Math.min(asset.value,remainingRealization(asset)) : left(asset.forecast,asset.actual),overlap);
  const selected = use?.mode === '전액 사용' ? available : use?.mode === '일부 사용' ? Math.min(use.amount,available) : 0;
  return {now:cash ? selected : 0,future:cash ? 0 : selected,available,date:use?.legacyDate ?? asset.date};
}

export function duplicatePurchaseCost(plan,row) {
  return !row.archived && row.category === '거래비용' && /^(주택\s*매수\s*)?(매수\s*)?(가계약금|계약금|중도금|잔금)$/.test(row.label.trim()) &&
    plan.payments.some(p=>p.side === '매수' && (p.stage === row.label.trim() || row.label.includes(p.stage)));
}

export function validateCurrentPlan(plan) {
  const errors=[];
  for (const side of ['매도','매수']) {
    const rows=plan.payments.filter(r=>r.side===side);
    const total=plan.property[side==='매도'?'sale':'purchase'];
    if (sum(rows,r=>r.amount)>total) errors.push(`${side} 일정 합계가 주택 금액을 넘습니다. 계약금·잔금을 확인하세요.`);
    if (rows.some(r=>r.paid>r.amount)) errors.push(`${side} 받은·지급한 금액이 일정 금액을 넘습니다.`);
  }
  for (const [total,paid] of [['debt','debtPaid'],['saleFee','saleFeePaid'],['saleOther','saleOtherPaid'],['refund','refundPaid']]) {
    if(plan.property[paid]>plan.property[total]) errors.push('매도 정산의 처리 금액이 전체 금액을 넘습니다.');
  }
  for(const row of plan.expenses) {
    if(duplicatePurchaseCost(plan,row)) errors.push(`‘${row.label}’은 주택 지급 일정에도 있습니다. 부대비용 항목을 확인하세요.`);
    if(!row.archived && row.amount != null && row.amount < expensePaid(row)+(row.category==='거래비용'?sum(row.installments,i=>left(i.amount,i.paid)):0)) errors.push(`‘${row.label}’의 금액보다 지급 내역이 큽니다.`);
    if(row.installments.some(i=>i.paid>i.amount)) errors.push(`‘${row.label}’의 분할 지급액이 예정 금액을 넘습니다.`);
  }
  for(const s of plan.scenarios) {
    const principal=loanPrincipals(s);
    for(const k of ['bank','company']) if((s[k+'Received']||0)>principal[k]) errors.push('실행한 대출금이 전체 대출금보다 큽니다.');
  }
  return [...new Set(errors)];
}

export function transactionFingerprint(plan) {
  return JSON.stringify({property:['debtPaid','saleFeePaid','saleOtherPaid','refundPaid'].map(k=>plan.property[k]),
    payments:plan.payments.filter(r=>r.paid).map(r=>[r.id,r.paid]).sort(),
    expenses:plan.expenses.filter(r=>expensePaid(r)).map(r=>[r.id,expensePaid(r)]).sort(),
    assets:plan.assets.filter(r=>r.source!=='보유 현금' && r.actual).map(r=>[r.id,r.actual]).sort(),
    loans:plan.scenarios.map(s=>[s.id,s.bankReceived||0,s.companyReceived||0]).sort()});
}

export function cashReviewReasons(before,after) {
  const entries=p=>[
    ...[['debtPaid','기존 대출 상환'],['saleFeePaid','매도 중개보수'],['saleOtherPaid','기타 매도 비용'],['refundPaid','환급']].map(([k,label])=>[k,label,p.property[k]]),
    ...p.payments.map(r=>['payment:'+r.id,r.side+' '+r.stage,r.paid]),
    ...p.expenses.map(r=>['expense:'+r.id,r.label,expensePaid(r)]),
    ...p.assets.filter(r=>r.source!=='보유 현금').map(r=>['asset:'+r.id,r.label,r.actual]),
    ...p.scenarios.flatMap(s=>['bank','company'].map(k=>['loan:'+s.id+':'+k,s.name+' '+(k==='bank'?'은행':'회사')+' 대출',s[k+'Received']||0]))
  ];
  const old=new Map(entries(before).map(([id,label,n])=>[id,{label,n}]));
  const next=new Map(entries(after).map(([id,label,n])=>[id,{label,n}]));
  return [...new Set([...old.keys(),...next.keys()])].filter(id=>(old.get(id)?.n||0)!==(next.get(id)?.n||0)).map(id=>(next.get(id)||old.get(id)).label+'의 받은·지급한 금액이 변경되었습니다.');
}

export function projectCurrent(plan,scenario=plan.scenarios[0],today=todaySeoul()) {
  const p=plan.property, events=[],historical=[],warnings=validateCurrentPlan(plan);
  const add=(date,label,amount,direction,reference=null,closingDue=false)=>{if(amount>0)events.push({date:date||'',label,amount,direction,reference,closingDue});};
  const record=(date,label,amount,direction)=>{if(amount>0)historical.push({date:date||'',label,amount,direction});};
  const sales=plan.payments.filter(r=>r.side==='매도'), buys=plan.payments.filter(r=>r.side==='매수');
  const paidSales=sum(sales,r=>r.paid),paidPurchase=sum(buys,r=>r.paid);
  for(const [rows,total,direction] of [[sales,p.sale,'in'],[buys,p.purchase,'out']]) {
    let room=left(total,sum(rows,r=>r.paid));
    for(const row of [...rows].sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999'))) {
      const amount=Math.min(room,left(row.amount,row.paid));room-=amount;
      add(row.date,`${row.stage} · ${row.label}`,amount,direction,{kind:'payment',id:row.id},direction==='out');
      record(row.actualDate,`${row.stage} · ${row.label}`,row.paid,direction);
    }
    add('',direction==='in'?'받을 주택대금 · 날짜 미정':'지급할 주택대금 · 날짜 미정',room,direction,null,direction==='out');
  }
  const deductions=[['기존 대출 상환','debt','debtPaid'],['매도 중개보수','saleFee','saleFeePaid'],['기타 매도 비용','saleOther','saleOtherPaid']];
  for(const [label,key,paid] of deductions) {add(p.settlementDate,label,left(p[key],p[paid]),'out',{kind:'settlement',id:key},true);record('',label,p[paid],'out');}
  add(p.refundDate,'환급받을 금액',left(p.refund,p.refundPaid),'in',{kind:'settlement',id:'refund'});record('','받은 환급',p.refundPaid,'in');
  const funding={'보유 현금':0,'현금화':0,'기타 조달':0};let opening=0,potential=0;
  for(const asset of plan.assets) {
    const f=currentAssetFunding(asset,scenario.uses[asset.id]);
    if(asset.source==='확인 보류')continue;
    funding[asset.source]+=f.now+f.future;opening+=f.now;potential+=left(f.available,f.now+f.future);
    add(f.date,asset.label,f.future,'in',{kind:'asset',id:asset.id});
    if(asset.source!=='보유 현금')record(asset.actualDate,asset.label,asset.actual,'in');
    for(const entry of asset.realizations??[]) if(!entry.cancelled) record(entry.date,asset.label+' → '+entry.accountLabel,entry.received,'in');
  }
  const principal=loanPrincipals(scenario);
  const bank=left(principal.bank,scenario.bankReceived||0),company=left(principal.company,scenario.companyReceived||0),loan=bank+company;
  for(const [key,label,amount] of [['bank','은행 대출',bank],['company','회사 대출',company]]) {
    add(scenario[key+'LoanDate']??scenario.loanDate,label,amount,'in',{kind:'loan',id:key});
    record(scenario[key+'ActualDate'],label,scenario[key+'Received']||0,'in');
  }
  const uses=Object.fromEntries(categories.map(c=>[c,0]));let paidExpenses=0;
  for(const row of plan.expenses.filter(r=>r.category!=='예비비')) {
    const paid=expensePaid(row),total=expenseProjected(row,p.purchase);paidExpenses+=paid;uses[groupOf(row)]+=total-paid;
    record(row.actualDate,row.label,row.paid,'out');
    for(const item of row.installments) {
      record(item.actualDate,row.label+' · '+item.label,item.paid,'out');
      if(!row.archived)add(item.date,row.label+' · '+item.label,left(item.amount,item.paid),'out',{kind:'installment',id:row.id+'/'+item.id},(item.closingDue||row.closingDue)==='예');
    }
    if(!row.archived)add(row.date,row.label,left(total-paid,sum(row.installments,i=>left(i.amount,i.paid))),'out',{kind:'expense',id:row.id},row.closingDue==='예');
  }
  // A category's budget is a fallback, never a top-up to registered costs.
  // Keep it undated and derived: no synthetic records are written to the plan.
  for(const category of categories.filter(c=>c!=='거래비용')) {
    const summary=budgetSummary(plan,category);
    if(summary.estimated===0) {
      const remaining=left(summary.budget,summary.paid);
      uses[category]=remaining;
      add('',category+' · 배정 예산 (지급 일정 미등록)',remaining,'out');
    }
  }
  const incoming=sum(events.filter(e=>e.direction==='in'),e=>e.amount),outgoing=sum(events.filter(e=>e.direction==='out'),e=>e.amount);
  const balance=opening+incoming-outgoing,target=plan.reserve??sum(plan.expenses.filter(r=>r.category==='예비비'),r=>r.budget);
  const closing=buys.filter(r=>r.stage==='잔금'&&r.date).map(r=>r.date).sort().at(-1)||'';
  const posting=e=>e.date && e.date<today ? today : e.date;
  const dates=[...new Set([...events.map(posting),...historical.map(e=>e.date)].filter(Boolean))].sort();
  let running=opening,cumulativeFunding=opening;
  const days=dates.map(date=>{const entries=events.filter(e=>posting(e)===date),records=historical.filter(e=>e.date===date);
    const incoming=sum(entries.filter(e=>e.direction==='in'),e=>e.amount),outgoing=sum(entries.filter(e=>e.direction==='out'),e=>e.amount);
    running+=incoming-outgoing;cumulativeFunding+=incoming;
    return {date,entries,records,incoming,outgoing,balance:date<today?null:running,cumulativeFunding};});
  const unknownIn=sum(events.filter(e=>!e.date&&e.direction==='in'),e=>e.amount),unknownOut=sum(events.filter(e=>!e.date&&e.direction==='out'),e=>e.amount);
  const unknownClosingOut=sum(events.filter(e=>!e.date&&e.direction==='out'&&e.closingDue),e=>e.amount);
  const closingBalance=closing&&closing>=today ? (days.filter(d=>d.date>=today&&d.date<=closing).at(-1)?.balance??opening) : null;
  const cashRegistered=plan.assets.some(a=>a.source==='보유 현금'&&!a.archived);
  const cashReady=cashRegistered&&!plan.cashNeedsReview&&!!plan.cashConfirmedAt;
  const critical=[];
  if(!cashRegistered)critical.push('현재 보유자금이 미등록 상태입니다. 현금자산에서 현재 잔액을 입력하세요.');
  else if(!cashReady)critical.push('입출금 처리 내역이 현재 계좌 잔액에 반영됐는지 확인하세요.');
  if(unknownIn||unknownOut)critical.push('날짜 미정 금액은 최종 잔액에 포함되지만 잔금일 계산에는 포함되지 않습니다.');
  if(!closing)critical.push('매수 잔금일을 입력하면 그날의 부족액을 확인할 수 있습니다.');
  if(events.some(e=>e.closingDue&&closing&&e.date>closing))critical.push('잔금일까지 필요한 지출이 잔금일 이후로 지정되어 있습니다.');
  const saleCosts=sum(deductions,([,k,pk])=>Math.max(p[k],p[pk])),saleCostsPaid=sum(deductions,([,,pk])=>p[pk]);
  const saleNet=p.sale-saleCosts+Math.max(p.refund,p.refundPaid),saleFuture=left(p.sale,paidSales)-sum(deductions,([,k,pk])=>left(p[k],p[pk]))+left(p.refund,p.refundPaid);
  return {opening,incoming,outgoing,balance,afterReserve:balance-target,target,needed:left(outgoing,opening+incoming-loan),neededWithReserve:left(outgoing+target,opening+incoming-loan),cashNeeded:Math.max(0,target-balance),
    bank,company,loan,cash:sum(Object.values(funding),n=>n),funding,potential,totalFunding:opening+incoming,remaining:outgoing,
    paidSales,paidPurchase,paidExpenses,buyRemaining:left(p.purchase,paidPurchase),uses,saleNet,saleFuture,saleCosts,saleCostsPaid,saleRefund:Math.max(p.refund,p.refundPaid),
    cashRegistered,cashReady,accurate:cashReady&&warnings.length===0,events,historical,days,closing,closingBalance,unknownIn,unknownOut,unknownClosingOut,
    conservativeClosingBalance:closingBalance===null?null:closingBalance-unknownClosingOut,flowBalance:running+unknownIn-unknownOut,critical,warnings,
    upcoming:events.filter(e=>e.date>=today&&e.date<=new Date(Date.parse(today+'T00:00:00Z')+30*864e5).toISOString().slice(0,10)).sort((a,b)=>a.date.localeCompare(b.date))};
}
