import {applyRealization,balanceChanged,canReverseCredit,cashRealized,remainingRealization} from './asset-realization.js';
import {renderAssetView,assetIcon} from './asset-view.js';
import {normalizePlan,project,budgetSummary,groupOf,expenseProjected,expensePaid,loanPrincipals,stages,categories,assetSources,assetTypes,newId,newScenario,won,left,sum,todaySeoul} from './asset-model.js';
import {prepareCurrentPlan,currentAssetFunding,validateCurrentPlan,transactionFingerprint,cashReviewReasons} from './asset-current.js';
import {createPlanSession} from './asset-session.js';
import {encodeAssetBackup,decodeAssetBackup,loanStorageKeys} from './asset-backup.js';
import {formatMoneyInput} from './money-input.js';
import {simulate} from './engine.js';
import {budgetExpenseSummary} from './asset-budget.js';
const $=id=>document.getElementById(id),page=$('asset-page'),status=$('asset-status');
const demo=new URLSearchParams(location.search).has('demo');
let scheduleFilter='upcoming',editFocus='',editScope='',realization=null;
const names=['대시보드','부동산','현금자산','이사·인테리어 예산','지급 일정','대출·조달 계획'];
let saved,plan,session,db,active,editing=false,busy=false,readOnly=false,section=0,errors=[],raw=new Map(),conflict=false;
const demoKey='household-asset-cashflow-review-v1';
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const btn=(label,action,key='',cls='')=>`<button type="button" class="${cls}" data-action="${action}" data-key="${esc(key)}">${label}</button>`;
const amount=n=>`<strong class="asset-amount ${n<0?'asset-negative':''}">${won(n)}</strong>`;
const panel=(title,body)=>`<section class="asset-card"><h2>${title}</h2>${body}</section>`;
const list=rows=>`<dl class="asset-breakdown">${rows.map(([label,value,tab])=>`<div><dt>${tab===undefined?esc(label):btn(esc(label),'tab',tab,'text-button')}</dt><dd>${typeof value==='number'?amount(value):esc(value)}</dd></div>`).join('')}</dl>`;
const card=(label,value,note='')=>`<article class="asset-card asset-kpi"><h3>${label}</h3>${typeof value==='number'?amount(value):`<strong>${esc(value)}</strong>`}<small>${esc(note)}</small></article>`;
const current=()=>plan.scenarios.find(s=>s.id===active)||plan.scenarios[0];
const token=(kind,id,key)=>JSON.stringify([kind,id,key]);
function field(kind,id,key,label,value,type='text',optional=false){const attrs=type==='money'?'type="text" data-money inputmode="numeric"':`type="${type}"`;return `<label>${label}<input data-kind="${kind}" data-id="${esc(id)}" name="${esc(key)}" ${attrs} ${optional?'data-optional':'required'} value="${esc(type==='money'?(value?.toLocaleString('ko-KR')??''):value)}" ${type==='text'?'maxlength="200"':''}></label>`;}
const money=(kind,id,key,label,value,optional=false)=>field(kind,id,key,label,value,'money',optional);
const date=(kind,id,key,label,value)=>field(kind,id,key,label,value,'date',true);
const select=(kind,id,key,label,value,options)=>`<label>${label}<select data-kind="${kind}" data-id="${esc(id)}" name="${key}">${options.map(o=>{const [v,t]=Array.isArray(o)?o:[o,o];return `<option value="${esc(v)}" ${v===value?'selected':''}>${esc(t)}</option>`;}).join('')}</select></label>`;
const fields=body=>`<div class="asset-fields">${body}</div>`;
const detail=(id,label,body)=>`<details class="asset-editor" data-open="${esc(id)}"><summary>${label}</summary>${body}</details>`;
const m=()=>project(plan,current());
const metric=(x,value)=>!x.cashRegistered?'현재 자금 미등록':x.warnings.length?'입력 내역 확인 필요':x.cashReady?value:won(value)+' (잠정)';
function notices(){const x=m(),messages=[];if(section===0||section===2){if(!x.cashRegistered)messages.push('현재 보유자금이 미등록 상태입니다. 현금자산에서 현재 잔액을 입력하고 저장하세요.');else if(!x.cashReady)messages.push(...(plan.cashReviewReasons?.length?plan.cashReviewReasons:['현재 잔액의 확인 기록이 없습니다. 이전 버전에서 별도 확인 없이 저장한 경우에도 이 상태가 남을 수 있습니다.']), '현재 입력값으로 잠정 계산했습니다. 현금자산에서 잔액을 확인하고 저장하면 확정됩니다.');}if(section===4)messages.push(...x.critical.filter(t=>!t.includes('현재 보유자금')&&!t.includes('현재 계좌 잔액')));if(section===0)messages.push(...x.warnings);return messages.length?'<div class="asset-notice">'+messages.map(t=>'<p>'+esc(t)+'</p>').join('')+'</div>':'';}
function dashboard(){const x=m();return `<div data-live="dashboard"><div class="asset-kpis asset-priority">${card('필요한 신규 조달자금',metric(x,x.needed),'예정 대출 반영 전 · 예비비 제외')}${card('예정 대출금',x.loan,'아직 실행하지 않은 금액')}${card(x.balance<0?'최종 예상 부족액':'최종 예상 잔액',metric(x,Math.abs(x.balance)),'모든 예정 입출금 이후')}${card(x.afterReserve<0?'예비비 확보 후 부족액':'예비비 확보 후 여유자금',metric(x,Math.abs(x.afterReserve)),`목표 예비비 ${won(x.target)}`)}</div>
    ${!x.cashReady?btn('현재 잔액 입력·확인','tab',2):''}
    <div class="asset-overview">${panel('A. 현재 보유자금',list([['현재 계좌·현금',x.cashRegistered?x.opening:'미등록',2]]))}${panel('B. 앞으로 들어올 돈',list([['받을 주택대금',left(plan.property.sale,x.paidSales),1],['환급받을 금액',left(plan.property.refund,plan.property.refundPaid),1],['금융자산 현금화',x.funding['현금화'],2],['기타 예정 수입',x.funding['기타 조달'],2],['예정 대출금',x.loan,5],['합계',x.incoming]]))}${panel('C. 앞으로 나갈 돈',list([['상환할 기존 대출',left(plan.property.debt,plan.property.debtPaid),1],['남은 매도 부대비용',left(plan.property.saleFee,plan.property.saleFeePaid)+left(plan.property.saleOther,plan.property.saleOtherPaid),1],['지급할 주택대금',x.buyRemaining,1],['매수 부대비용',x.uses['거래비용'],1],['인테리어·이사 등',sum(categories.filter(c=>c!=='거래비용'),c=>x.uses[c]),3],['합계',x.outgoing]]))}</div>
    ${panel('잔금일 기준 자금 상황',list([['매수 잔금일',x.closing||'미등록'],['날짜 확정분 예상 잔액',x.closingBalance===null?'계산 대기':metric(x,x.closingBalance)],['날짜 미정 · 받을 돈',x.unknownIn],['날짜 미정 · 지급할 돈',x.unknownOut]])+'<p class="asset-muted">최종 잔액과 달리 잔금일까지 날짜가 확인된 입출금만 반영합니다.</p>'+btn('일정 확인','tab',4))}</div>`;}
function paymentRows(side){return plan.payments.filter(r=>r.side===side).map(r=>{const paidLabel=side==='매도'?'받은 금액':'지급한 금액';const summary=`${esc(r.stage)} · ${amount(r.amount)} <span class="asset-badge">${r.paid>=r.amount&&r.amount>0?(side==='매도'?'받음':'지급함'):r.paid>0?'일부 처리':'예정'}</span>`;return detail(r.id,summary,editing?fields(select('payment',r.id,'stage','구분',r.stage,stages)+field('payment',r.id,'label','일정 이름',r.label)+money('payment',r.id,'amount','전체 금액',r.amount)+money('payment',r.id,'paid',paidLabel,r.paid)+date('payment',r.id,'date','예정일',r.date)+date('payment',r.id,'actualDate','실제 처리일',r.actualDate))+(r.paid?'<p class="asset-muted">처리한 거래 이력은 보존됩니다.</p>':btn('일정 삭제','delete-payment',r.id,'danger')):list([[paidLabel,r.paid],['남은 금액',left(r.amount,r.paid)],['예정일',r.date||'미정'],['처리일',r.actualDate||'미정']]));}).join('')+(editing?btn(side==='매도'?'받을 일정 추가':'지급 일정 추가','add-payment',side):'');}
function property(){const p=plan.property,x=m(),cost=budgetSummary(plan,'거래비용');
  const sale=editing?fields(money('property','','sale','주택 매도금액',p.sale))+paymentRows('매도')+detail('sale-settle','대출 상환·매도 비용·환급',fields([['debt','debtPaid','기존 대출'],['saleFee','saleFeePaid','매도 중개보수'],['saleOther','saleOtherPaid','기타 매도 비용'],['refund','refundPaid','환급']].map(([k,pk,label])=>money('property','',k,label+' 전체 금액',p[k])+money('property','',pk,label+(k==='refund'?' 받은 금액':' 지급한 금액'),p[pk])).join('')+date('property','','settlementDate','대출·비용 정산일',p.settlementDate)+date('property','','refundDate','환급 예정일',p.refundDate))):list([['주택 매도금액',p.sale],['이미 받은 금액',x.paidSales],['받을 잔금',sum(plan.payments.filter(r=>r.side==='매도'&&r.stage==='잔금'),r=>left(r.amount,r.paid))],['상환할 기존 대출',left(p.debt,p.debtPaid)],['남은 매도 부대비용',left(p.saleFee,p.saleFeePaid)+left(p.saleOther,p.saleOtherPaid)],['환급받을 금액',left(p.refund,p.refundPaid)],['앞으로 받을 순매도자금',x.saleFuture],['전체 매도 순회수액 (참고)',x.saleNet]])+detail('sale-payments','계약금·중도금·잔금 내역',paymentRows('매도'));
  const buy=editing?fields(money('property','','purchase','주택 매수금액',p.purchase))+paymentRows('매수'):list([['주택 매수금액',p.purchase],['이미 지급한 금액',x.paidPurchase],['지급할 잔금',sum(plan.payments.filter(r=>r.side==='매수'&&r.stage==='잔금'),r=>left(r.amount,r.paid))],['매수 부대비용 · 전체',cost.estimated],['매수 부대비용 · 남은 금액',cost.unpaid],['앞으로 지급할 매수자금',x.buyRemaining+cost.unpaid],['총 주택 매수비용 (참고)',p.purchase+cost.estimated]])+detail('buy-payments','계약금·중도금·잔금 내역',paymentRows('매수'));
  return `<div class="asset-overview">${panel('주택 매도',sale)}${panel('주택 매수',buy)}</div>`+panel('매수 부대비용',expenseRows('거래비용'));}
function expenseRows(category){if(section===3)return budgetRows(category);const rows=plan.expenses.filter(r=>groupOf(r)===category),total=budgetSummary(plan,category);
  return `<div data-live="cost-total-${esc(category)}">${list([['전체 비용',total.estimated],['이미 지급한 금액',total.paid],['앞으로 지급할 금액',total.unpaid]])}</div>`+rows.map(row=>{const paid=expensePaid(row),expected=expenseProjected(row,plan.property.purchase);
    if(row.archived)return detail('archived-'+row.id,`${esc(row.label)} · 보관됨`,list([['이미 지급한 금액',paid],['앞으로 지급할 금액',0]])+row.installments.map(i=>list([[i.label,i.paid],['처리일',i.actualDate||'미정']])).join(''));
    const basic=editing?fields(field('expense',row.id,'label','항목명',row.label)+money('expense',row.id,'amount','예상 또는 확정 금액',expected)+money('expense',row.id,'paidTotal','이미 지급한 금액',paid))+`<div data-live="unpaid-${esc(row.id)}">${list([['앞으로 지급할 금액',expected-paid]])}</div>`:`<h3>${esc(row.label)}</h3>`+list([['예상 또는 확정 금액',expected],['이미 지급한 금액',paid],['앞으로 지급할 금액',expected-paid]]);
    const installments=row.installments.map(i=>`<div class="asset-installment">${editing?fields(field('installment',row.id+'/'+i.id,'label','지급 이름',i.label)+money('installment',row.id+'/'+i.id,'amount','지급 예정 금액',i.amount)+money('installment',row.id+'/'+i.id,'paid','지급한 금액',i.paid)+date('installment',row.id+'/'+i.id,'date','지급 예정일',i.date)+date('installment',row.id+'/'+i.id,'actualDate','지급일',i.actualDate))+(i.paid?'<small>지급 이력 보존</small>':btn('분할 내역 삭제','delete-installment',row.id+'/'+i.id,'danger')):list([[i.label,i.amount],['지급한 금액',i.paid],['남은 금액',left(i.amount,i.paid)],['예정일',i.date||'미정']])}</div>`).join('');
    const advanced=editing?fields(select('expense',row.id,'budgetGroup','예산에 포함할 항목',row.budgetGroup||row.category,row.category==='거래비용'?['거래비용']:categories.filter(c=>c!=='거래비용'))+money('expense',row.id,'budget','초기 예상액',row.budget)+money('expense',row.id,'forecast','받은 견적',row.forecast,true)+money('expense',row.id,'contract','확정 금액',row.contract,true)+field('expense',row.id,'rate','매수가 대비 비율 (%)',row.rate,'number',true)+date('expense',row.id,'date','남은 금액 지급 예정일',row.date)+date('expense',row.id,'actualDate','분할 외 지급일',row.actualDate)+select('expense',row.id,'closingDue','잔금일까지 지급 필요',row.closingDue||'',[['','확인 전'],'예','아니오']))+btn('상세 금액으로 계산','use-pricing',row.id)+'<p class="asset-muted">확정 금액, 견적, 비율, 초기 예상액 순으로 적용합니다. 분할 지급액은 위 지급 합계에 포함됩니다.</p>':list([['지급 예정일',row.date||'미정'],['계산 기준',row.amount!=null?'직접 입력':row.contract!=null?'확정 금액':row.forecast!=null?'받은 견적':row.rate?'매수가 대비 비율':'초기 예상액']]);
    return `<article class="expense-item" data-row="${esc(row.id)}">${basic}${detail('expense-'+row.id,'지급 일정·상세 내역',advanced+installments+(editing?btn('분할 지급 추가','add-installment',row.id):''))}${editing?btn(paid?'남은 계획 취소·보관':'항목 삭제','delete-expense',row.id,'danger'):''}</article>`;}).join('')+(editing?btn('항목 추가','add-expense',category):'');}
function budgetRows(category){
  const total=budgetSummary(plan,category),closing=m().closing;
  return `<p class="asset-muted" style="padding:10px 12px;border-radius:10px;background:#eef7f4;line-height:1.7">입력 방법: <b>총 비용</b>은 이 항목의 전체 예산·계약금액, <b>지급 예정일</b>은 돈을 보낼 날짜, <b>실제 지급 금액·실제 지급일</b>은 이미 결제한 경우에만 입력하세요. <b>지급 항목 이름</b>(예: 계약금)은 단순 메모이고, <b>미결제·일부 결제·전액 결제</b>는 실제 지급액을 기준으로 자동 표시됩니다. 예산이 남은 것과 미결제 금액은 다릅니다.</p><div data-live="cost-total-${esc(category)}">${list([['전체 비용',total.estimated],['지급 완료액',total.paid],['앞으로 지급할 금액',total.unpaid],[total.delta<0?'배정 예산 초과액':'배정 예산 대비 남은 금액',Math.abs(total.delta)]])}</div>`+
    plan.expenses.filter(r=>groupOf(r)===category).map(row=>{
      const x=budgetExpenseSummary(row,plan.property.purchase,closing),state=['예상','확정'].includes(row.costStatus)?row.costStatus:'예상',paymentState=x.total>0&&x.unpaid<=0?'전액 결제':x.paid>0?'일부 결제':'미결제';
      if(row.archived)return detail('archived-'+row.id,esc(row.label)+' · 보관됨',list([['지급 완료액',x.paid],['앞으로 지급할 금액',0]])+row.installments.map(i=>list([[i.label,i.paid],['실제 지급일',i.actualDate||'미정']])).join('')+`<p class="budget-note">${esc(row.note||'')}</p>`);
      const basic=editing?fields(field('expense',row.id,'label','항목명 또는 업체명',row.label)+select('expense',row.id,'costStatus','금액 기준 (예상 또는 확정)',state,['예상','확정'])+money('expense',row.id,'amount','총 비용',x.total)):
        `<h3>${esc(row.label)} <span class="asset-badge">${state==='확정'?'금액 확정':'예상 예산'}</span> <span class="asset-badge">${paymentState}</span></h3>`+list([['전체 금액',x.total],['지금까지 결제',x.paid],['앞으로 결제',x.unpaid]]);
      const summary=`<div data-live="budget-summary-${esc(row.id)}">${list([['지급 완료액',x.paid],['앞으로 지급할 금액',x.unpaid],['지급 일정 합계',x.scheduled],...(row.paid?[['기존 일정 외 지급액',row.paid]]:[]),[x.difference<0?'총 비용보다 지급 일정이 초과한 금액':x.difference>0?'아직 지급 일정에 배분하지 않은 금액':'지급 일정과 총 비용 차이',Math.abs(x.difference)],['주택 잔금일까지 지급 예정',x.before],['주택 잔금일 이후 지급 예정',x.after],['날짜 미정 또는 잔금일 미등록',x.undated]])}${x.difference<0?'<p class="asset-notice">지급 일정이 총 비용을 초과합니다. 누락 방지를 위해 더 큰 일정 합계를 자금계획에 반영합니다. 총 비용 또는 일정을 확인하세요.</p>':''}</div>`;
      const installments=row.installments.map(i=>{const id=row.id+'/'+i.id;const warning=i.paid<=0&&i.actualDate?'<p class="asset-notice">아직 결제하지 않았는데 실제 지급일이 입력되어 있습니다. 실제 지급일을 비워 주세요.</p>':i.paid>0&&!i.actualDate?'<p class="asset-notice">지급 금액이 있지만 실제 지급일이 비어 있습니다.</p>':'';return `<div class="asset-installment budget-installment">${editing?fields(field('installment',id,'label','지급 항목 이름 (예: 계약금)',i.label)+money('installment',id,'amount','이 단계 전체 지급액',i.amount)+date('installment',id,'date','지급 예정일',i.date)+money('installment',id,'paid','실제 지급 금액',i.paid)+date('installment',id,'actualDate','실제 지급일 (결제 후 입력)',i.actualDate))+(i.paid<i.amount?btn('전액 지급 완료','complete-budget-installment',id):'<span class="asset-badge">지급 완료</span>')+btn(i.paid?'남은 일정 취소':'일정 삭제','delete-installment',id,'danger'):
        `<h4>${esc(i.label)} <span class="asset-badge">${i.paid>=i.amount&&i.amount>0?'지급 완료':i.paid?'부분 지급':'지급 예정'}</span></h4>`+list([['지급 예정 금액',i.amount],['지급 예정일',i.date||'미정'],['실제 지급 금액',i.paid],['실제 지급일',i.actualDate||'미정'],['앞으로 지급할 금액',left(i.amount,i.paid)]])}${warning}${i.cancelledAmount!=null?'<p class="asset-muted">취소 전 예정 금액: '+won(i.cancelledAmount)+' · 지급 이력 보존</p>':''}</div>`;}).join('');
      const note=editing?`<label class="budget-note-label">상세 내용 및 메모<textarea data-kind="expense" data-id="${esc(row.id)}" name="note" maxlength="2000" rows="3">${esc(row.note||'')}</textarea></label>`:`<p class="budget-note">${esc(row.note||'메모 없음')}</p>`;
      const legacy=(row.paid||row.date||row.actualDate||row.vendor||row.forecast!=null||row.contract!=null||row.rate)?detail('legacy-'+row.id,'이전 입력 내역 (보존)',list([['기존 업체명',row.vendor||''],['초기 예상액',row.budget],['받은 견적',row.forecast??'미등록'],['확정 금액',row.contract??'미등록'],['매수가 대비 비율',String(row.rate||0)+'%'],['기존 상태',row.status||'']])+(editing?fields(money('expense',row.id,'paid','기존 일정 외 지급액',row.paid)+date('expense',row.id,'actualDate','기존 지급일',row.actualDate)+date('expense',row.id,'date','미등록 차액의 기존 예정일',row.date)):list([['기존 일정 외 지급액',row.paid],['기존 지급일',row.actualDate||'미정'],['미등록 차액의 기존 예정일',row.date||'미정']]))):'';
      return `<article class="expense-item budget-expense" data-row="${esc(row.id)}">${basic}${detail('budget-check-'+row.id,'지급 합계·자동 계산 상세',summary)}${note}<h4>지급 일정</h4>${installments||'<p class="asset-muted">지급 일정이 없어도 전체 예산은 자금계획에 포함됩니다. 지급 시기가 정해지면 아래에서 추가하세요.</p>'}${editing?btn('지급 일정 추가','add-installment',row.id):''}${legacy}${editing?btn(x.paid?'남은 계획 취소·보관':'항목 삭제','delete-expense',row.id,'danger'):''}</article>`;
    }).join('')+(editing?btn('항목 추가','add-expense',category):'');
}
function cash(){const x=m(),s=current();return panel('현재 잔액',`<p>${plan.cashConfirmedAt?'마지막 확인: '+esc(plan.cashConfirmedAt):'현재 잔액 미확인'}</p>${list([['자금 사용 범위할 현재 보유자금',x.cashRegistered?x.opening:'미등록']])}${editing?'<p class="asset-muted">이미 입금된 매도대금·대출금·매각대금을 포함한 현재 잔액을 입력하세요.</p>':''}`)+['보유 현금','현금화','기타 조달','확인 보류'].map(source=>{const rows=plan.assets.filter(a=>a.source===source);if(!rows.length&&!editing&&source==='확인 보류')return '';
    return panel({'보유 현금':'현재 계좌·현금','현금화':'앞으로 현금화할 금융자산','기타 조달':'기타 받을 돈','확인 보류':'확인이 필요한 자산'}[source],(rows.length?rows.map(a=>{const use=s.uses[a.id]||{mode:'미사용',amount:0},f=currentAssetFunding(a,use);if(a.archived)return detail('archived-asset-'+a.id,esc(a.label)+' · 보관됨',list([['이미 계좌에 들어온 금액',a.actual],['처리일',a.actualDate||'미정']]));return `<article class="expense-item">${editing?fields(field('asset',a.id,'label','자산명',a.label)+money('asset',a.id,'value',source==='보유 현금'?'현재 잔액':'현재 자산 평가액',a.value)+(source==='보유 현금'?'':money('asset',a.id,'forecast','현금화 목표액',a.forecast)+(source==='현금화'?list([['현금화 완료액',cashRealized(a)]]):money('asset',a.id,'actual','이미 계좌에 들어온 금액',a.actual))+date('asset',a.id,'date','현금화 예정일',a.date))+select('use',a.id,'mode','자금 사용 범위',use.mode,['전액 사용','일부 사용','미사용'])+(use.mode==='일부 사용'?money('use',a.id,'amount','사용할 금액',use.amount):''))+detail('asset-'+a.id,'자산 정보',fields(select('asset',a.id,'source','자금 구분',a.source,assetSources)+select('asset',a.id,'type','자산 종류',a.type,assetTypes)+field('asset',a.id,'note','메모',a.note||'','text',true)+money('asset',a.id,'otherOverlap','다른 자산에 이미 반영한 금액',source==='보유 현금'?left(a.overlap,a.saleOverlap||0):a.overlap)))+btn(a.actual?'남은 계획 취소·보관':'자산 삭제','delete-asset',a.id,'danger'):`<h3>${esc(a.label)}</h3>${list([[source==='보유 현금'?'현재 잔액':'현재 자산 평가액',a.value],['이 계획에 반영',f.now+f.future],['사용 방식',use.mode],...(source==='보유 현금'?[]:[['현금화 예정일',f.date||'미정'],['이미 계좌에 들어온 금액 (참고)',a.actual]])])}`}</article>`;}).join(''):'<p class="asset-muted">미등록</p>')+(editing&&source!=='확인 보류'?btn(source==='보유 현금'?'계좌 추가':'자산 추가','add-asset',source):''));}).join('')+panel('시나리오',editing?fields(field('scenario',s.id,'name','시나리오 이름',s.name))+btn('시나리오 추가','add-scenario')+btn('현재 시나리오 복제','copy-scenario')+(plan.scenarios.length>1?btn('시나리오 삭제','delete-scenario',s.id,'danger'):''):plan.scenarios.map(t=>{const q=project(plan,t);return list([[t.name,metric(q,q.balance)]]);}).join(''));}
function budget(){return (plan.categoryBudgets['가전·가구']!=null?panel('가전·가구 통합 예산',editing?fields(money('category','','가전·가구','통합 배정 예산',plan.categoryBudgets['가전·가구'],true)):list([['통합 배정 예산',plan.categoryBudgets['가전·가구']],['전체 비용',budgetSummary(plan,'가전·가구').estimated]])):'')+panel('목표 예비비',editing?fields(money('budget','','reserve','남겨둘 예비비',plan.reserve||0)):list([['남겨둘 예비비',m().target]]))+categories.filter(c=>c!=='거래비용').map(c=>panel(c,(editing?fields(money('category','',c,'배정 예산',plan.categoryBudgets[c],true)):list([['배정 예산',budgetSummary(plan,c).budget]]))+expenseRows(c))).join('');}
function schedule(){const x=m();return `<div class="asset-kpis">${card('잔금일 예상 잔액',x.closingBalance===null?'잔금일 미등록':metric(x,x.closingBalance),x.closing)}${card('모든 입출금 후 잔액',metric(x,x.balance))}</div>`+panel('예정 입출금',`<ul class="asset-schedule">${x.events.map(e=>`<li><span>${esc(e.label)}<small>${e.direction==='in'?'받을 돈':'지급할 돈'} · ${esc(e.date||'날짜 미정')}</small></span>${amount(e.amount)}${editing&&e.reference?btn(e.direction==='in'?'받음 처리':'지급 처리','complete',JSON.stringify(e.reference)):''}</li>`).join('')}</ul>`)+panel('날짜별 잔액',x.days.filter(d=>d.balance!==null).map(d=>list([[d.date,metric(x,d.balance)],['받을 돈',d.incoming],['지급할 돈',d.outgoing]])).join(''))+panel('이미 처리한 내역',x.historical.length?`<ul class="asset-schedule">${x.historical.map(e=>`<li><span>${esc(e.label)} · ${e.direction==='in'?'받음':'지급함'}<small>${esc(e.date||'처리일 미등록')}</small></span>${amount(e.amount)}</li>`).join('')}</ul>`:'<p>처리 내역이 없습니다.</p>');}
function loan(){const x=m(),s=current(),principal=loanPrincipals(s);let quote='';if(s.loan){try{const result=simulate({...s.loan,bank:{...s.loan.bank,amount:principal.bank},company:{...s.loan.company,amount:principal.company}});quote=list([['연결한 대출안',s.loan.name],['첫 달 정기 납입액',result.phases.initial?.regular||0]]);}catch{quote='<p>연결한 대출 조건을 확인하세요.</p>';}}return `<div class="asset-kpis">${card('필요한 신규 조달자금',metric(x,x.needed))}${card('예정 대출금',x.loan)}${card('예정 대출 반영 후 부족액',metric(x,Math.max(0,-x.balance)))}</div>`+['bank','company'].map(k=>panel(k==='bank'?'은행 대출':'회사 대출',editing?fields(money('scenario',s.id,k+'Principal','대출 전체 금액',principal[k])+money('scenario',s.id,k+'Received','이미 실행한 금액',s[k+'Received']||0)+date('scenario',s.id,k+'LoanDate','실행 예정일',s[k+'LoanDate']??s.loanDate)+date('scenario',s.id,k+'ActualDate','실제 실행일',s[k+'ActualDate'])):list([['대출 전체 금액',principal[k]],['이미 실행한 금액',s[k+'Received']||0],['실행 예정 금액',x[k]],['실행 예정일',s[k+'LoanDate']||s.loanDate||'미정']]))).join('')+panel('월 상환액 비교',quote+'<a href="./index.html">기존 대출 계산기 열기</a>'+(editing?btn('가져온 대출안 적용','link')+(s.loan?btn('대출안 연결 해제','unlink'):''):''));}

function realizationDialog() {
  const asset=target('asset',realization.assetId);
  const entry=asset.realizations?.find(row=>row.id===realization.entryId);
  const accounts=plan.assets.filter(row=>row.source==='보유 현금'&&!row.archived);
  const capacity=remainingRealization(asset)+(entry?.planned??0);
  const planned=entry?.planned??capacity;
  const stale=entry&&!canReverseCredit(plan,entry);
  return `<dialog id="realization-dialog" aria-labelledby="realization-title"><header>
    <h2 id="realization-title">${entry?'현금화 이력 수정·취소':'현금화 처리'}</h2>${btn('닫기','close-realization','','icon-button')}</header>
    <form id="realization-form" data-capacity="${capacity}">
      <div class="editor-body"><p><strong>${esc(asset.label)}</strong> · 남은 계획 ${won(remainingRealization(asset))}</p>
        <p class="asset-muted">입금되어 지금 사용할 수 있는 금액만 기록하세요. 자산 평가액은 그대로 유지됩니다.</p>
        <div class="asset-fields">
          <label>현금화 범위<select name="mode"><option value="partial">일부 현금화</option><option value="full" ${entry?.mode==='full'?'selected':''}>전액 현금화</option></select></label>
          <label>현금화할 계획금액<input name="planned" data-money inputmode="numeric" value="${planned.toLocaleString('ko-KR')}" required ${entry?.mode==='full'?'readonly':''}></label>
          <label>실제 수령금액<input name="received" data-money inputmode="numeric" value="${(entry?.received??planned).toLocaleString('ko-KR')}" required></label>
          <label>실제 입금일<input name="date" type="date" value="${esc(entry?.date??todaySeoul())}" max="${todaySeoul()}" required></label>
          <label>입금 계좌<select name="accountId" required><option value="">선택</option>${accounts.map(row=>`<option value="${esc(row.id)}" ${(entry?.accountId??(accounts.length===1?accounts[0].id:''))===row.id?'selected':''}>${esc(row.label)}</option>`).join('')}<option value="new">신규 현금 계좌 추가</option></select></label>
          <label id="realization-new-account" hidden>신규 계좌 이름<input name="newAccount" maxlength="200"></label>
          <label>메모 (선택)<input name="note" maxlength="200" value="${esc(entry?.note??'')}"></label>
        </div>
        <label class="asset-check"><input type="checkbox" name="included" ${entry?.included?'checked':''}> 입금액이 현재 계좌 잔액에 이미 반영됨</label>
        ${entry?'<label class="asset-check"><input type="checkbox" name="keepBalance"> 현재 계좌 잔액 유지 · 이력만 변경</label>':''}
        ${stale?'<p class="asset-muted">입금 처리 이후 계좌 잔액이 바뀌었습니다. 입금액이나 계좌를 수정하거나 이력을 취소할 때는 현재 잔액을 유지하세요.</p>':''}
        <p id="realization-error" role="alert"></p>
      </div><div class="asset-editbar">${entry?btn('이력 취소','cancel-realization','','danger'):''}
        <button type="submit" class="primary">${editing?'변경사항에 반영':'저장'}</button></div>
    </form></dialog>`;
}
function openRealization(assetId,entryId) {
  const asset=target('asset',assetId);
  if(readOnly||asset?.source!=='현금화'||asset.archived) return;
  realization={assetId,entryId};
  render();
}
function submitRealization(form,cancelEntry=false) {
  if(!realization||busy||readOnly)return;
  if(cancelEntry&&!confirm('이 현금화 내역을 취소할까요? 사용한 계획금액은 남은 계획으로 돌아갑니다.'))return;
  const f=form.elements;
  const moneyValue=el=>{
    const digits=el.value.normalize('NFKC').replace(/[,\s]/g,'');
    return /^\d+$/.test(digits)?Number(digits):NaN;
  };
  try {
    const draft=applyRealization(plan,realization.assetId,{id:realization.entryId,cancel:cancelEntry,
      mode:f.mode.value,planned:moneyValue(f.planned),received:moneyValue(f.received),date:f.date.value,
      accountId:f.accountId.value==='new'?'':f.accountId.value,newAccount:f.accountId.value==='new'?f.newAccount.value:'',
      included:f.included.checked,keepBalance:!!f.keepBalance?.checked,note:f.note.value});
    realization=null;
    plan=draft;
    if(editing){render();return;}
    section=2;
    editing=true;
    editScope='cash';
    errors=[];raw.clear();
    void save();
  }catch(error){form.querySelector('#realization-error').textContent=error.message;}
}
page.addEventListener('submit',event=>{
  if(event.target.id==='realization-form'){event.preventDefault();submitRealization(event.target);}
});
page.addEventListener('input',event=>{
  const form=event.target.closest('#realization-form');
  if(!form)return;
  formatMoneyInput(event);
  if(event.target.name==='received') form.dataset.customReceived='1';
  if(event.target.name==='planned'&&!form.dataset.customReceived&&!realization.entryId)form.elements.received.value=event.target.value;
});
page.addEventListener('change',event=>{
  const form=event.target.closest('#realization-form');if(!form)return;
  const {mode,planned,received,accountId,newAccount,included,keepBalance}=form.elements;
  if(event.target===mode){
    planned.readOnly=mode.value==='full';
    if(planned.readOnly)planned.value=Number(form.dataset.capacity).toLocaleString('ko-KR');
    if(!form.dataset.customReceived&&!realization.entryId)received.value=planned.value;
  }
  if(event.target===accountId){
    newAccount.parentElement.hidden=accountId.value!=='new';
    if(accountId.value==='new'){included.checked=false;included.disabled=true;}
    else included.disabled=false;
  }
  if(event.target===keepBalance&&keepBalance.checked&&accountId.value!=='new')included.checked=true;
});

const screens=[dashboard,property,cash,budget,schedule,loan];
function render(){
  const previousDialog=page.querySelector('dialog'),scroll=previousDialog?.querySelector('.editor-body')?.scrollTop||0;
  const open=[...page.querySelectorAll('details[open]')].map(e=>e.dataset.open).filter(Boolean);
  const shortNames=['홈','부동산','현금자산','예산','지급 일정','대출'];
  $('asset-tabs').innerHTML=names.map((n,i)=>btn(`<span class="nav-icon" aria-hidden="true">${assetIcon(['dashboard','property','cash','budget','schedule','loan'][i])}</span><span class="nav-full">${n}</span><span class="nav-short">${shortNames[i]}</span>`,'tab',i,i===section?'selected':'')).join('');
  const chooser=`<label class="scenario-picker">자금계획<select id="scenario-choice" ${editing?'disabled':''}>${plan.scenarios.map(s=>`<option value="${esc(s.id)}" ${s.id===current().id?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`;
  const noticesHTML=`<div data-live="warnings">${notices()}</div>`;
  const errorHTML=`<div id="form-errors" role="alert">${errors.map(e=>`<p class="asset-notice">${esc(e)}</p>`).join('')}</div>`;
  page.innerHTML=`<div class="view-shell" ${editing?'inert':''}>${chooser}${readOnly?'<p class="asset-notice">기존 기록 · 조회 전용</p>':''}${editing?'':noticesHTML+errorHTML}${renderAssetView(editing?saved:plan,current(),section,scheduleFilter,editing)}</div>`+
    (editing&&!realization?`<dialog id="asset-editor-dialog" aria-labelledby="editor-title"><header><h2 id="editor-title">${names[section]} 편집</h2>${btn('닫기','cancel','','icon-button')}</header><div class="editor-body">${errorHTML}${noticesHTML}${screens[section]()}</div><div class="asset-editbar"><span>${busy?'저장 중…':'저장 전 변경사항'}</span>${btn('취소','cancel')}${btn('변경사항 저장','save','','primary')}${conflict?btn('충돌한 항목에 내 수정 사용','save-local')+btn('충돌한 항목에 공유값 사용','save-remote'):''}</div></dialog>`:'')+(realization?realizationDialog():'');
  for(const el of page.querySelectorAll('details'))el.open=open.includes(el.dataset.open);
  for(const el of page.querySelectorAll('input[data-kind],textarea[data-kind]')){const v=raw.get(token(el.dataset.kind,el.dataset.id,el.name));if(v){el.value=v.value;el.setCustomValidity(v.error||'');}}
  if(readOnly)for(const b of page.querySelectorAll('[data-action="edit"],[data-action="realize"]'))b.disabled=true;
  const dialog=page.querySelector('dialog');
  if(dialog){
    dialog.showModal();
    if(realization){
      dialog.addEventListener('cancel',event=>{event.preventDefault();realization=null;render();});
      return;
    }
    dialog.addEventListener('cancel',event=>{event.preventDefault();if(!busy)cancel();});
    const body=dialog.querySelector('.editor-body');scopeEditor(body);body.scrollTop=scroll;
    if(editFocus){let node;if(editFocus.startsWith('expense:'))node=dialog.querySelector(`[data-row="${CSS.escape(editFocus.slice(8))}"]`);else if(editFocus.startsWith('asset:'))node=dialog.querySelector(`[data-id="${CSS.escape(editFocus.slice(6))}"]`);else if(editFocus==='buy')node=dialog.querySelector('[name="purchase"]');else if(editFocus==='sale')node=dialog.querySelector('[name="sale"]');else if(editFocus==='scenario')node=dialog.querySelector('[data-kind="scenario"]');else if(editFocus.startsWith('category:'))node=dialog.querySelector(`[name="${CSS.escape(editFocus.slice(9))}"]`);else if(editFocus.startsWith('new:'))node=[...dialog.querySelectorAll('[data-action="add-expense"]')].find(b=>b.dataset.key===editFocus.slice(4));
      if(node){let parent=node.closest('details');while(parent){parent.open=true;parent=parent.parentElement.closest('details');}node.scrollIntoView?.({block:'center'});}editFocus='';
    }
    dialog.inert=busy;
  }
  $('asset-tabs').inert=busy;
}

function refresh(){const template=document.createElement('template');template.innerHTML=screens[section]();for(const node of page.querySelectorAll('[data-live]')){const next=[...template.content.querySelectorAll('[data-live]')].find(n=>n.dataset.live===node.dataset.live);if(next)node.innerHTML=next.innerHTML;}}
function scopeEditor(body){
  const cards=[...body.querySelectorAll('.asset-card')];
  if(editScope==='sale'||editScope==='buy'||editScope==='costs'){
    const title=editScope==='sale'?'주택 매도':editScope==='buy'?'주택 매수':'매수 부대비용';
    for(const card of cards)card.hidden=card.querySelector('h2')?.textContent!==title;
  }else if(editScope.startsWith('expense:')||editScope.startsWith('asset:')){
    const expense=editScope.startsWith('expense:'),id=editScope.slice(expense?8:6);
    const item=expense?body.querySelector(`[data-row="${CSS.escape(id)}"]`):body.querySelector(`[data-kind="asset"][data-id="${CSS.escape(id)}"]`)?.closest('.expense-item');
    if(item){const card=item.closest('.asset-card');for(const other of cards)other.hidden=other!==card;for(const child of card.children)child.hidden=child!==item;}else{for(const card of cards)card.hidden=true;body.insertAdjacentHTML('beforeend','<p class="asset-muted">항목 삭제·보관을 저장할 준비가 됐습니다. 취소하면 기존 항목이 유지됩니다.</p>');}
  }else if(editScope==='budget'){
    for(const card of cards)for(const child of card.children)if(!child.matches('h2,.asset-fields'))child.hidden=true;
  }else if(editScope.startsWith('category:')||editScope.startsWith('new:')){
    const name=editScope.slice(editScope.indexOf(':')+1);
    for(const card of cards)card.hidden=card.querySelector('h2')?.textContent!==name;
  }else if(editScope==='scenario'){
    for(const card of cards)card.hidden=card.querySelector('h2')?.textContent!=='시나리오';
  }
}
function target(kind,id){if(kind==='property')return plan.property;if(kind==='budget')return plan;if(kind==='category')return plan.categoryBudgets;if(kind==='use')return current().uses[id]??={mode:'미사용',amount:0};if(kind==='installment'){const [parent,child]=id.split('/');return plan.expenses.find(r=>r.id===parent)?.installments.find(r=>r.id===child);}return ({payment:plan.payments,expense:plan.expenses,asset:plan.assets,scenario:plan.scenarios})[kind]?.find(r=>r.id===id);}
function input(event){const el=event.target;if(!editing||busy||!el.dataset.kind||event.isComposing)return;formatMoneyInput(event);el.setCustomValidity('');let value=el.value,error='';
  if(el.matches('[data-money]')){const v=value.normalize('NFKC').replace(/[,\s]/g,'');if(!/^\d*$/.test(v)||Number(v)>1e12)error='0원 이상 1조원 이하의 숫자를 입력하세요.';value=v===''&&el.hasAttribute('data-optional')?null:Number(v);}
  if(el.type==='number'){value=Number(value);if(!Number.isFinite(value)||value<0||value>100)error='0부터 100 사이의 비율을 입력하세요.';}
  if(el.required&&!el.value.trim())error='값을 입력하세요.';
  const key=token(el.dataset.kind,el.dataset.id,el.name);raw.set(key,{value:el.value,error});el.setCustomValidity(error);if(error)return;
  const row=target(el.dataset.kind,el.dataset.id);if(!row)return;
  if(el.name==='paidTotal'){const part=sum(row.installments,i=>i.paid);if(value<part){el.setCustomValidity('분할 지급 합계보다 작게 입력할 수 없습니다. 분할 내역을 확인하세요.');raw.set(key,{value:el.value,error:el.validationMessage});return;}row.paid=value-part;}
  else if(el.dataset.kind==='asset'&&el.name==='value'&&row.source==='보유 현금'){
    if(value!==row.value)balanceChanged(row);
    row.value=value;
  }
  else if(el.dataset.kind==='asset'&&el.name==='source'&&value!==row.source){
    if(row.realizations?.length||plan.assets.some(a=>a.realizations?.some(entry=>entry.accountId===row.id))){
      el.value=row.source;raw.delete(key);return;
    }
    row.source=value;
  }
  else if(el.name==='otherOverlap')row.overlap=value+(row.source==='보유 현금'?(row.saleOverlap||0):0);
  else if(el.dataset.kind==='category'&&value===null)delete row[el.name];else row[el.name]=value;
  if(el.dataset.kind==='asset'&&el.name==='date')for(const s of plan.scenarios)if(s.uses[row.id])delete s.uses[row.id].legacyDate;
  if(el.dataset.kind==='installment'&&el.name==='paid'){const parent=el.dataset.id.split('/')[0];raw.delete(token('expense',parent,'paidTotal'));const main=page.querySelector('[data-kind="expense"][data-id="'+CSS.escape(parent)+'"][name="paidTotal"]');if(main)main.value=expensePaid(target('expense',parent)).toLocaleString('ko-KR');}
  if(el.dataset.kind==='use'&&el.name==='mode'||el.dataset.kind==='asset'&&el.name==='source'||el.name==='budgetGroup')render();else refresh();
}
page.addEventListener('input',input);page.addEventListener('compositionend',input);
page.addEventListener('change',event=>{if(event.target.id==='scenario-choice'){if(editing){event.target.value=current().id;return;}active=event.target.value;render();}else input(event);});
function begin(focus=''){editFocus=focus;editScope=focus;plan=structuredClone(saved);editing=true;errors=[];raw.clear();render();}
function cancel(){plan=structuredClone(saved);editing=false;errors=[];raw.clear();conflict=false;render();status.textContent='변경사항을 취소했습니다';}
async function save(choice){
  const invalid=[...page.querySelectorAll('input[data-kind],textarea[data-kind]')].find(e=>!e.checkValidity());
  if(invalid){let parent=invalid.parentElement;while(parent&&parent!==page){parent.hidden=false;if(parent.matches('details'))parent.open=true;parent=parent.parentElement;}invalid.reportValidity();return;}
  if([...raw.values()].some(v=>v.error)){errors=['입력 중인 항목을 확인하세요. 변경을 버리려면 취소를 누르세요.'];render();return;}
  errors=validateCurrentPlan(plan);if(errors.length){render();return;}
  if(section!==2&&transactionFingerprint(plan)!==transactionFingerprint(saved)){
    const included=confirm('이번에 기록한 입출금이 현재 계좌 잔액에 이미 반영되어 있나요?\n확인: 반영된 현재 잔액입니다.\n취소: 잔액을 아직 갱신하지 않았습니다.');
    plan.cashNeedsReview=!included;plan.cashConfirmedAt=included?todaySeoul():'';
    plan.cashReviewReasons=included?[]:[...(saved.cashReviewReasons||[]),...cashReviewReasons(saved,plan)];
  }
  if(section===2){const registered=plan.assets.some(a=>a.source==='보유 현금'&&!a.archived);plan.cashNeedsReview=!registered;plan.cashConfirmedAt=registered?todaySeoul():'';plan.cashReviewReasons=[];}
  busy=true;render();status.textContent='저장 중…';
  try{const result=await session.save(plan,choice);if(result.conflicts){conflict=true;errors=['다른 기기에서도 같은 항목을 수정했습니다. 적용할 값을 선택하세요.'];}
    else{saved=result.plan;plan=structuredClone(saved);editing=false;raw.clear();conflict=false;errors=[];status.textContent='저장 완료';}}
  catch(error){errors=['저장하지 못했습니다. 입력은 보관 중입니다. 다시 저장해 주세요.',error instanceof Error?error.message:'연결 상태를 확인하세요.'];status.textContent='저장 실패 · 입력 보관 중';}
  finally{busy=false;render();}
}
function removeRaw(kind,id){for(const key of raw.keys()){const [k,i]=JSON.parse(key);if(k===kind&&i===id||kind==='expense'&&k==='installment'&&i.split('/')[0]===id)raw.delete(key);}}
function complete(ref){const event=m().events.find(e=>e.reference?.kind===ref.kind&&e.reference.id===ref.id);if(!event)return;
  if(ref.kind==='settlement'){const key={debt:'debtPaid',saleFee:'saleFeePaid',saleOther:'saleOtherPaid',refund:'refundPaid'}[ref.id];plan.property[key]+=event.amount;}
  else if(ref.kind==='loan'){current()[ref.id+'Received']=(current()[ref.id+'Received']||0)+event.amount;current()[ref.id+'ActualDate']=todaySeoul();}
  else{const row=target(ref.kind,ref.id);if(ref.kind==='asset'){row.actual+=event.amount;if(row.source==='현금화')row.value=left(row.value,event.amount);}else row.paid+=event.amount;row.actualDate=todaySeoul();}
}
$('asset-app').addEventListener('click',async event=>{const control=event.target.closest('[data-action]');if(!control||busy)return;const {action,key}=control.dataset;
  if(action==='realize'){openRealization(...JSON.parse(key));return;}
  if(action==='close-realization'){realization=null;render();return;}
  if(action==='cancel-realization'){submitRealization($('realization-form'),true);return;}
  if(action==='filter'){scheduleFilter=key;render();return;}
  if(action==='nav'){const index=['dashboard','property','cash','budget','schedule','loan'].indexOf(key);if(index<0)return;if(editing)return;section=index;render();window.scrollTo(0,0);return;}
  if(action==='tab'){if(editing&&!confirm('저장하지 않은 변경사항을 취소하고 이동할까요?'))return;if(editing)cancel();section=Number(key);errors=[];render();window.scrollTo(0,0);return;}
  if(action==='edit'){if(readOnly)return;begin(key);return;}if(action==='cancel'){cancel();return;}if(action.startsWith('save')){await save(action==='save-local'?'local':action==='save-remote'?'remote':undefined);return;}
  if(!editing||readOnly)return;
  if(action.startsWith('delete-')){if(!confirm('이 항목을 삭제하거나 남은 계획을 취소할까요? 이미 처리한 내역은 보존됩니다.'))return;const kind=action.slice(7),row=target(kind,key);
    if(kind==='asset'&&(row.realizations?.length||plan.assets.some(a=>a.realizations?.some(entry=>entry.accountId===key)))){
      errors=['현금화 이력이 연결된 자산과 계좌는 삭제할 수 없습니다.'];render();return;
    }
    if(kind==='installment'){const [parent,child]=key.split('/');if(row.paid){if(section!==3)return;row.cancelledAmount??=row.amount;row.amount=row.paid;}else plan.expenses.find(r=>r.id===parent).installments=plan.expenses.find(r=>r.id===parent).installments.filter(r=>r.id!==child);}
    else if(kind==='expense'&&expensePaid(row))row.archived=true;
    else if(kind==='payment'&&row.paid)return;
    else if(kind==='asset'&&cashRealized(row))row.archived=true;
    else{const collection={expense:'expenses',payment:'payments',asset:'assets',scenario:'scenarios'}[kind];if(kind==='scenario'&&plan.scenarios.length===1)return;plan[collection]=plan[collection].filter(r=>r.id!==key);if(kind==='asset')for(const s of plan.scenarios)delete s.uses[key];}
    removeRaw(kind,key);
  }else if(action==='add-expense')plan.expenses.push({id:newId(),category:key,label:'새 항목',amount:0,budget:0,forecast:null,contract:null,rate:0,paid:0,installments:[],vendor:'',status:'검토 중',budgetGroup:'',date:'',actualDate:'',closingDue:''});
  else if(action==='add-payment')plan.payments.push({id:newId(),side:key,stage:'잔금',label:'새 일정',amount:0,paid:0,date:'',actualDate:''});
  else if(action==='add-installment')target('expense',key).installments.push({id:newId(),label:'분할 지급',amount:0,paid:0,date:'',actualDate:''});
  else if(action==='add-asset'){const id=newId();plan.assets.push({id,label:key==='보유 현금'?'새 계좌':'새 자산',type:'예금',source:key,value:0,forecast:0,actual:0,overlap:0,date:'',actualDate:'',note:''});current().uses[id]={mode:'전액 사용',amount:0};}
  else if(action==='use-pricing'){const row=target('expense',key);delete row.amount;removeRaw('expense',key);}
  else if(action==='add-scenario'||action==='copy-scenario'){const s=action==='copy-scenario'?{...structuredClone(current()),id:newId(),name:current().name+' 복제'}:newScenario('새 계획');plan.scenarios.push(s);active=s.id;}
  else if(action==='complete-budget-installment'){const row=target('installment',key);row.paid=row.amount;row.actualDate=row.actualDate||todaySeoul();removeRaw('installment',key);}
  else if(action==='complete'){
    const ref=JSON.parse(key);
    if(ref.kind==='asset'&&target('asset',ref.id)?.source==='현금화'){openRealization(ref.id);return;}
    complete(ref);
  }
  else if(action==='unlink')current().loan=null;
  else if(action==='link'){try{const draft=JSON.parse(sessionStorage.getItem('asset-funding-draft'));if(!draft)throw Error();current().loan=draft;current().bankPrincipal=draft.bank.amount;current().companyPrincipal=draft.company.amount;}catch{errors=['기존 대출 계산기에서 대출안을 먼저 가져오세요.'];}}
  render();
});
function backupControls(){const controls=document.createElement('div');controls.className='asset-tools';controls.innerHTML='<button type="button">전체 백업</button><button type="button">백업 복원</button><input type="file" accept=".json" hidden>';
  const [download,restore,input]=controls.children;download.onclick=()=>{const calculator={};if(!demo)for(const [i,key] of loanStorageKeys.entries()){try{calculator[i===0?'list':'sets']=JSON.parse(localStorage.getItem(key));}catch{}}
    const blob=new Blob([encodeAssetBackup(saved,demo,calculator)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='family-plan-'+todaySeoul()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  restore.onclick=()=>{if(!editing&&!readOnly)input.click();};
  input.onchange=async()=>{const file=input.files[0];input.value='';if(!file||file.size>5e6)return;try{const backup=decodeAssetBackup(await file.text(),demo);if(backup.plan.calculationVersion!==3){alert('이전 백업은 원본을 보존한 뒤 데이터 전환 검토가 필요합니다. 현재 계획은 변경하지 않았습니다.');return;}if(!confirm('백업을 편집 초안으로 불러올까요? 저장 전까지 공유 계획은 바뀌지 않습니다. 대출 계산기 저장값은 유지합니다.'))return;plan=backup.plan;editing=true;raw.clear();errors=[];render();}catch{alert('백업 파일을 확인하세요. 현재 데이터는 유지됩니다.');}};
  $('asset-account').append(controls);
}
async function start(){let repository;
  if(demo){const {previewPlan}=await import('./asset-preview.js');let store;try{store=JSON.parse(localStorage.getItem(demoKey));}catch{}store??={plan:previewPlan(),revision:0};
    repository={async read(){try{return JSON.parse(localStorage.getItem(demoKey))||structuredClone(store);}catch{return structuredClone(store);}},async write(next,revision){const latest=await this.read();if(latest.revision!==revision)return null;const result={plan:next,revision:revision+1};localStorage.setItem(demoKey,JSON.stringify(result));store=result;return result.revision;}};
    $('asset-version').hidden=false;$('asset-version').textContent='가상 데이터 · 검수용';
  }else{({auth:db}=await import('./supabase-client.js'));const {data:{user}}=await db.auth.getUser();if(!user){$('asset-login').hidden=false;$('asset-login-form').onsubmit=async event=>{event.preventDefault();const f=event.target,b=f.querySelector('button');b.disabled=true;const {error}=await db.auth.signInWithPassword({email:f.elements.email.value,password:f.elements.password.value});f.elements.password.value='';b.disabled=false;if(error)$('asset-login-status').textContent='로그인 정보를 확인하세요.';else location.reload();};return;}
    repository={async read(){const {data,error}=await db.from('household_asset_live_plan').select('plan,revision').eq('id',1).maybeSingle();if(error||!data)throw Error('계획 접근 불가');return {plan:normalizePlan(data.plan),revision:data.revision};},async write(next,revision){if(next.calculationVersion!==3)throw Error('전환 승인 필요');const {data,error}=await db.rpc('save_household_cashflow',{submitted:next,expected_revision:revision,client_version:4});if(error)throw error;return data;}};
    const logout=document.createElement('button');logout.textContent='로그아웃';logout.onclick=async()=>{if(editing&&!confirm('저장하지 않은 변경을 취소하고 로그아웃할까요?'))return;await db.auth.signOut();location.reload();};$('asset-account').append(logout);
  }
  session=createPlanSession(repository);saved=await session.load();readOnly=saved.calculationVersion!==3;plan=readOnly?prepareCurrentPlan(saved):structuredClone(saved);
  $('asset-app').hidden=false;status.textContent=demo?'가상 데이터 · 이 브라우저 저장':'공유 계획 불러옴';backupControls();const requestedTab=['dashboard','property','cash','budget','schedule','loan'].indexOf(new URLSearchParams(location.search).get('tab'));if(requestedTab>=0)section=requestedTab;render();
}
window.addEventListener('beforeunload',event=>{if(editing||busy||realization){event.preventDefault();event.returnValue='';}});
start().catch(()=>{$('asset-login').hidden=false;$('asset-login-form').hidden=true;$('asset-login-status').textContent='공유 계획을 불러올 수 없습니다. 로그인 권한과 연결을 확인하세요.';});
