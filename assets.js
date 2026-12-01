import {emptyPlan, normalizePlan, project, budgetSummary, groupOf, cashSummary, expenseProjected, expensePaid, assetFunding,
  newId, newScenario, stages, categories, assetTypes, assetSources, progressStates, won, sum, left, todaySeoul} from './asset-model.js';
import {encodeAssetBackup, decodeAssetBackup, loanStorageKeys} from './asset-backup.js';
import {formatMoneyInput} from './money-input.js';
import {createAutoSave} from './asset-save.js';
import {simulate} from './engine.js';

const $ = id => document.getElementById(id);
const page = $('asset-page');
const status = $('asset-status');
const params = new URLSearchParams(location.search);
const demo = params.has('demo');
const tabs = ['대시보드', '부동산', '현금자산', '이사·인테리어 예산', '지급 일정', '대출 계산기'];
const budgetCategories = categories.filter(name => name !== '거래비용');
const budgetGroups = () => plan.categoryBudgets['가전·가구'] == null ? budgetCategories : ['인테리어','가전·가구','이사','기타'];
const matchesGroup = (row, group) => group === '가전·가구' ? ['가전','가구'].includes(groupOf(row)) : groupOf(row) === group;
const demoStorageKey = 'household-asset-review-v3';
let demoSeed;
const modes = ['전액 사용', '일부 사용', '미사용'];
let plan = emptyPlan();
let active;
let section = params.has('funding') ? 5 : 0;
let db, saver, backupKey, draftLoan;
let ready = false;
let restoring = false;
let invalid = false;

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));
const button = (label, action, key = '', className = '') =>
  `<button type="button" class="${className}" data-action="${action}" data-key="${esc(key)}">${label}</button>`;
const field = (label, name, value, type = 'text', attrs = '') =>
  `<label>${label}<input name="${esc(name)}" type="${type}" value="${esc(value)}" ${attrs}></label>`;
const money = (label, name, value, optional = false) => {
  const formatted = value?.toLocaleString('ko-KR') ?? '';
  return field(label,name,formatted,'text',`data-money inputmode="numeric" maxlength="25"
    ${formatted.length >= 15 ? 'data-long' : ''} ${optional ? 'data-optional' : 'required'}`);
};
const text = (label, name, value, required = false) => field(label, name, value, 'text', `maxlength="200" ${required ? 'required' : ''}`);
const date = (label, name, value) => field(label, name, value, 'date');
const select = (label, name, value, choices) => `<label>${label}<select name="${esc(name)}">
  ${choices.map(choice => {
    const [id, title] = Array.isArray(choice) ? choice : [choice, choice];
    return `<option value="${esc(id)}" ${id === value ? 'selected' : ''}>${esc(title)}</option>`;
  }).join('')}</select></label>`;
const pill = value => `<span class="asset-badge">${esc(value)}</span>`;
const amount = (value, sign = false) => `<strong ${won(value).length >= 16 ? 'data-long' : ''} class="asset-amount ${sign && value < 0 ? 'asset-negative' : sign && value > 0 ? 'asset-positive' : ''}">${won(value)}</strong>`;
const edit = (kind, id, fields) => `<div class="asset-fields" data-edit="${kind}" data-id="${esc(id)}">${fields}</div>`;
const live = (id, html) => `<div data-live="${esc(id)}">${html}</div>`;
const card = (label, val, detail = '', sign = false) => `<article class="asset-card asset-kpi ${val !== null && won(val).length >= 16 ? 'wide-amount' : ''}"><h3>${label}</h3>
  ${val === null ? '<strong class="asset-amount">계산 보류</strong>' : amount(val, sign)}<small>${detail}</small></article>`;
const list = rows => `<dl class="asset-breakdown">${rows.map(([label, value, tab, tag]) => `<div class="${tag || ''}">
  <dt>${tab === undefined ? label : button(label, 'tab', tab, 'text-button')}</dt><dd>${amount(value)}</dd>
  </div>`).join('')}</dl>`;
const panel = (title, content, extra = '') => `<section class="asset-card ${extra}"><h2>${title}</h2>${content}</section>`;
const current = () => plan.scenarios.find(item => item.id === active) ?? plan.scenarios[0];
const scenarioSelect = () => select('자금조달 시나리오', 'active', current().id, plan.scenarios.map(s => [s.id, s.name]));
const heading = (title, control = '') => `<header class="asset-page-head asset-flex"><h1>${title}</h1>${control}</header>`;

const pct = value => new Intl.NumberFormat('ko-KR', {maximumFractionDigits: 0}).format(value) + '%';
const table = (columns, body, extra = '') => `<table class="asset-table ${extra}"><thead><tr>${columns.map(column =>
  `<th scope="col">${column}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>`;
const cell = (content, label, editKind, id) => `<td data-column="${label}" ${editKind ? `data-edit="${editKind}" data-id="${esc(id)}"` : ''}>${content}</td>`;
const detailsRow = (columns, id, content) => `<tr class="asset-detail-row"><td colspan="${columns}"><details data-open="${esc(id)}">
  <summary>상세 정보 접기</summary>${content}</details></td></tr>`;
const detailButton = id => button('상세 편집', 'detail', id, 'text-button');
const cellMoney = (name, key, value, optional = false) => money('<span class="sr-only">'+name+'</span>',key,value,optional);
const cellDate = (name, key, value) => date('<span class="sr-only">'+name+'</span>',key,value);
const summaryValues = sumRow => [sumRow.budget,sumRow.estimated,sumRow.paid,sumRow.unpaid,sumRow.delta]
  .map((value,i) => cell(amount(value, i === 4),['배정 예산','예상 총비용','실제 지급액','미지급액','예산 차액'][i])).join('');
const progress = (value, total, label) => total > 0 ?
  `<span class="table-progress"><progress max="100" value="${Math.min(100,value/total*100)}" aria-label="${label}"></progress>${pct(value/total*100)}</span>` : '—';

function budgetTotals(groups) {
  const blocks = groups.map(group => budgetSummary(plan,group));
  return Object.fromEntries(['budget','estimated','paid','unpaid','delta'].map(key => [key,sum(blocks,row => row[key])]));
}

function budgetOverview() {
  const groups = budgetGroups();
  return table(['카테고리','배정 예산','예상 총비용','실제 지급액','미지급액','예산 차액','예상 소진율','실제 지급률'],
    [...groups,'전체 합계'].map(group => {
      const b = group === '전체 합계' ? budgetTotals(groups) : budgetSummary(plan,group);
      return `<tr ${group === '전체 합계' ? 'class="asset-total-row"' : ''}><th scope="row">${group}</th>${summaryValues(b)}
        ${cell(progress(b.estimated,b.budget,'예상 소진율'),'예상 소진율')}
        ${cell(progress(b.paid,b.estimated,'실제 지급률'),'실제 지급률')}</tr>`;
    }).join(''),'asset-summary-table');
}

function eventList(events, quick = false) {
  if (!events.length) return '<p class="asset-muted">등록된 일정이 없습니다.</p>';
  return `<ul class="asset-schedule">${events.map(row => `<li><span>${esc(row.date || '일정 미정')} · ${row.direction === 'in' ? '수령' : '지급'}
    <strong>${esc(row.label)}</strong></span>${amount(row.amount)}
    ${quick && row.reference ? button(row.direction === 'in' ? '수령 완료' : '지급 완료','complete-event',row.reference.kind+'/'+row.reference.id,'text-button') : ''}</li>`).join('')}</ul>`;
}

function monthList(days) {
  const months = new Map();
  for (const day of days) {
    if (day.balance === null) continue;
    const key = day.date.slice(0,7);
    const month = months.get(key) ?? {incoming: 0, outgoing: 0};
    month.incoming += day.incoming;
    month.outgoing += day.outgoing;
    month.balance = day.balance;
    months.set(key, month);
  }
  if (!months.size) return '<p class="asset-muted">날짜가 지정된 일정이 없습니다.</p>';
  return `<div class="asset-months">${[...months].map(([month, item]) => `<div><h3>${month}</h3>
    ${list([['수령 예정', item.incoming], ['지급 예정', item.outgoing], ['월 순필요액', left(item.outgoing,item.incoming)]])}
    <div class="asset-flex"><span>월말 예상 잔액</span>${amount(item.balance, true)}</div></div>`).join('')}</div>`;
}

function closingConservative(m) {
  if (m.conservativeClosingBalance === null) return '';
  return `<div class="asset-card asset-flex asset-conservative"><div><strong>보수적 잔금일 예상 잔액</strong>
    <p class="asset-muted">날짜가 미정인 잔금일까지의 필수 비용 ${amount(m.unknownClosingOut)} 차감</p></div>
    ${amount(m.conservativeClosingBalance,true)}</div>`;
}

function dashboard() {
  const m = project(plan, current());
  const notes = [...m.warnings, ...plan.notes];
  const closingNote = m.closing ? m.closing + (m.closingBalance === null ? ' · 지난 잔금일' : '') + (m.unknownIn || m.unknownOut ? ' · 날짜 확정분 기준' : '') : '부동산 메뉴에서 잔금일 등록';
  return heading('종합 자금계획', scenarioSelect()) + live('dashboard', `
  <div class="asset-kpis asset-priority">
    ${card('예상 최종 잔여자금', m.balance, '모든 예상 비용 지급 후', true)}
    ${card(m.afterReserve < 0 ? '예비비 확보 후 부족액' : '예비비 확보 후 여유자금', m.afterReserve, '', true)}
    ${card('주택 잔금일 예상 잔액', m.closingBalance, closingNote, true)}
  </div>
  <p class="asset-reserve">목표 예비비 ${amount(m.target)}</p>
  ${closingConservative(m)}
  ${m.critical.length ? `<section class="asset-notice asset-critical" role="status"><h2>지금 확인할 사항</h2><ul>
    ${m.critical.map(note => `<li>${esc(note)}</li>`).join('')}</ul></section>` : ''}
  <div class="asset-overview">
    ${panel('자금 조달', list([['기존 주택 매도 가용자금', m.saleAvailable, 1], ['현재 보유 현금', m.funding['보유 현금'], 2],
      ['금융자산 현금화', m.funding['현금화'], 2], ['은행 대출', m.bank, 5], ['회사 대출', m.company, 5],
      ['기타 조달자금', m.funding['기타 조달'], 2], ['총 확보 예정자금', m.totalFunding, undefined, 'total']]))}
    ${panel('자금 사용', list([['신규 주택 매수 잔여금', m.buyRemaining, 1], ['취득세 및 거래 부대비용', m.uses['거래비용'], 1],
      ['인테리어', m.uses['인테리어'], 3], ['가전·가구', m.uses['가전'] + m.uses['가구'], 3],
      ['이사 및 기타 비용', m.uses['이사'] + m.uses['기타'], 3], ['총 미지급 예정금액', m.remaining, undefined, 'total'],
      ['이미 지급한 매수·비용', m.paidPurchase + m.paidExpenses]]))}
  </div>
  <div class="asset-overview">
    ${panel('추가 조달 판단', list([['필요 신규 대출 · 예비비 미포함', m.needed, 5], ['필요 신규 대출 · 예비비 포함', m.neededWithReserve, 5],
      ['연동 대출 이후 추가 필요액 (예비비 포함)', m.cashNeeded, 2], ['선택 가능한 추가 자산', m.potential, 2],
      ...(m.closingBalance === null ? [] : [['주택 잔금일 부족액', Math.max(0,-m.closingBalance), 4]])]))}
    ${panel('향후 30일', eventList(m.upcoming) + button('전체 일정 보기', 'tab', 4, 'text-button'))}
  </div>
  ${panel('예산 현황', budgetOverview())}
  ${panel('월별 자금 필요액', monthList(m.days))}
  ${notes.length ? `<details class="asset-notice"><summary>확인 필요 ${notes.length}건</summary><ul>${notes.map(note => `<li>${esc(note)}</li>`).join('')}</ul></details>` : ''}`);
}

function paymentEditor(row) {
  return `<details data-open="${esc(row.id)}"><summary>${live('payment-' + row.id, `<span>${esc(row.stage)} · ${esc(row.label || '새 일정')}</span>
    ${amount(left(row.amount,row.paid))}`)}</summary>
    ${edit('payment', row.id, select('단계', 'stage', row.stage, stages) + text('일정 이름','label',row.label,true) +
      money('전체 금액','amount',row.amount) + money('실제 금액','paid',row.paid) + date('예정일','date',row.date) +
      date('실제 처리일','actualDate',row.actualDate))}
    ${left(row.amount,row.paid) ? button(row.side === '매도' ? '수령 완료' : '지급 완료','complete-event','payment/'+row.id)+' ' : ''}
    ${button('일정 삭제','delete-payment',row.id,'danger')}</details>`;
}

function property() {
  const p = plan.property;
  const m = project(plan, current());
  const rows = side => plan.payments.filter(row => row.side === side);
  const settlement = [
    ['기존 주택담보대출','debt','debtPaid'], ['중개수수료','saleFee','saleFeePaid'], ['기타 차감 비용','saleOther','saleOtherPaid'],
    ['관리비 등 환급','refund','refundPaid']
  ];
  const buyPaid = sum(rows('매수').filter(row => row.stage !== '잔금'), row => row.paid);
  const buyClosing = sum(rows('매수').filter(row => row.stage === '잔금'), row => left(row.amount,row.paid));
  const tradeCosts = budgetSummary(plan,'거래비용');
  const saleDeposit = sum(rows('매도').filter(row => ['가계약금','계약금'].includes(row.stage)), row => row.paid);
  const cashOverlap = sum(plan.assets.filter(row => row.source === '보유 현금'), row => row.saleOverlap ?? 0);
  const saleUnpaid = sum(m.events.filter(row => row.direction === 'in' && row.label.startsWith('잔금 ·')), row => row.amount);
  return heading('부동산') + `<div class="asset-overview">
    ${panel('기존 주택 매도', live('sale-summary',list([['매도 계약금액',p.sale],['총 기수령액',m.paidSales],['계약금 수령액',saleDeposit],['잔금 수령 예정액',saleUnpaid],
      ['매도 거래비용',m.saleCosts-Math.max(p.debt,p.debtPaid)],['기존 대출 상환액',Math.max(p.debt,p.debtPaid)],['환급 총액',m.saleRefund],['이미 사용한 매도대금',p.saleConsumed],
      ['최종 순매도대금',m.saleNet],['현재 사용할 수 있는 매도자금',m.openingSale],['현재 및 향후 매도 가용자금',m.saleAvailable,undefined,'total']])) +
      edit('property','',money('매도 계약금액','sale',p.sale) + money('이미 사용한 매도대금','saleConsumed',p.saleConsumed)) +
      `<details class="asset-editor"><summary>매도 차감 및 환급</summary>
      ${edit('property','',settlement.map(([label,key,actual]) => money(label+' 총액',key,p[key])+money(label+' 실제 금액',actual,p[actual])).join('')+
        date('매도 비용 정산일','settlementDate',p.settlementDate)+date('환급 예정일','refundDate',p.refundDate))}</details>
      <div class="asset-rows">${rows('매도').map(paymentEditor).join('')}</div>${button('수령 일정 추가','add-payment','매도')}`)}
    ${panel('신규 주택 매수', live('buy-summary',list([['매수 계약금액',p.purchase],['총 기지급액',m.paidPurchase],['계약금 및 중도금 지급액',buyPaid],['잔금 지급 예정액',buyClosing],
      ['예상 거래 부대비용',tradeCosts.estimated],['총 매수 관련 비용',m.buyRemaining + m.paidPurchase + tradeCosts.estimated],['총 매수 관련 미지급 비용',m.buyRemaining+m.uses['거래비용'],undefined,'total']]))+
      edit('property','',money('매수 계약금액','purchase',p.purchase))+
      `<div class="asset-rows">${rows('매수').map(paymentEditor).join('')}</div>${button('지급 일정 추가','add-payment','매수')}`)}
    </div>` + panel('매수 거래 부대비용',
    '<p class="asset-muted">품목명과 금액은 표에서 바로 수정할 수 있으며 자동 저장됩니다. 지급일·분할 지급에서 지급 일정과 추가 정보를 편집하세요. 삭제하면 해당 항목의 분할 지급도 함께 삭제됩니다.</p>' +
    '<p class="asset-muted">예상 비용은 확정 계약 → 최신 견적 → 매수가 대비 비율 또는 품목 예산 순으로 적용합니다. 기지급액과 남은 분할 지급의 합계보다 작아지지 않습니다. 총액에서 지급액을 뺀 미지급액이 자금계획에 반영됩니다.</p>' +
    live('trade-totals',list([['총 매수 거래부대비용',tradeCosts.estimated],['총 지급액',tradeCosts.paid],['미지급액',tradeCosts.unpaid,undefined,'total']])) +
    expenseTable(plan.expenses.filter(row => row.category === '거래비용')) + button('거래 부대비용 추가','add-expense','거래비용')) +
    panel('보유 현금에 포함된 매도대금',live('sale-overlap',`<p>매도 순대금 ${amount(m.saleNet)} − 이미 사용한 매도대금 ${amount(p.saleConsumed)} = 향후 포함 매도 가용자금 ${amount(m.saleAvailable)}.</p>
    <p>보유 현금은 이미 지급한 비용을 뺀 현재 잔액을 입력하세요. 그 잔액에 매도 가용자금이 포함돼 있으면 현금자산 표의 ‘중복 제외 금액’에 해당 금액을 기록하고 상세에서 매도대금 몫을 표시하세요. 현재 표시된 매도대금 중복액은 ${amount(cashOverlap)}입니다.</p>
    <p>이미 사용한 매도대금과 기지급 비용은 각자의 잔액을 맞추는 항목입니다. 같은 지급액을 현재 보유 현금에서 다시 빼지 않습니다.</p>`) + button('현금자산 보기','tab',2));
}

function cash() {
  const s = current();
  const summary = project(plan,s);
  const totals = cashSummary(plan,s,summary.closing);
  const columns = ['자산명','현재 평가액','현금화 목표액','실제 현금화','중복 제외 금액','시나리오 사용금액','현금화 예정일','상세'];
  const comparison = table(['시나리오','가용 현금자산','필요 신규 대출','예비비 포함 대출','예상 잔여자금','예비비 확보 후'],
    plan.scenarios.map(item => {
      const m = project(plan,item);
      return `<tr ${s.id === item.id ? 'class="asset-selected-row"' : ''}><th scope="row">${esc(item.name)}${s.id === item.id ? ' · 선택됨' : ''}</th>
        ${[[m.cash,'가용 현금자산'],[m.needed,'필요 신규 대출'],[m.neededWithReserve,'예비비 포함 대출'],[m.balance,'예상 잔여자금'],[m.afterReserve,'예비비 확보 후']]
          .map(([value,label],i) => cell(amount(value,i>=3),label)).join('')}</tr>`;
    }).join(''),'asset-summary-table');
  const rows = plan.assets.map(asset => {
    const use = s.uses[asset.id] ?? {mode:'미사용',amount:0};
    const funding = assetFunding(asset,use);
    return `<tr><th scope="row" data-edit="asset" data-id="${esc(asset.id)}">${text('<span class="sr-only">자산명</span>','label',asset.label,true)}</th>
      ${[['현재 평가액','value'],['현금화 목표액','forecast'],['실제 현금화','actual'],['중복 제외 금액','overlap']]
        .map(([label,key]) => cell(cellMoney(label,key,asset[key]),label,'asset',asset.id)).join('')}
      ${cell(cellMoney('시나리오 사용금액','amount',use.mode === '일부 사용' ? use.amount : funding.now + funding.future) +
        live('use-'+asset.id,`<small>${esc(use.mode)} · 반영 ${won(funding.now+funding.future)}</small>`),'시나리오 사용금액','use',asset.id)}
      ${cell(cellDate('현금화 예정일','date',funding.date),'현금화 예정일','asset',asset.id)}
      ${cell(detailButton(asset.id),'상세')}</tr>
      ${detailsRow(columns.length,asset.id,
        edit('asset',asset.id,select('자산 종류','type',asset.type,assetTypes)+select('자금 구분','source',asset.source,assetSources)+
          date('실제 현금화일','actualDate',asset.actualDate)+text('비고','note',asset.note)+
          money('중복 제외 금액 중 매도대금','saleOverlap',asset.saleOverlap ?? 0))+
        '<p class="asset-muted">매도대금 몫은 위 표의 중복 제외 금액에 포함된 금액입니다. 가용액에서 한 번만 차감합니다.</p>'+
        edit('use',asset.id,select('사용 방식','mode',use.mode,modes))+
        button('공통 자산 삭제','delete-asset',asset.id,'danger'))}`;
  }).join('');
  return heading('현금자산',scenarioSelect())+live('cash-totals',`<div class="asset-kpis">
    ${card('총 보유자산',totals.owned,'중복 제외 후 · 현금화 유입 포함')}${card('사용 예정자산',totals.selected,'중복 제외 후 반영액')}
    ${card('미사용 잔여자산',totals.unused,'총 보유자산 − 사용 예정자산')}${card('잔금일까지 확보 가능',totals.byClosing,'선택한 자산 중 날짜 확인분')}</div><p class="asset-reserve">실제 현금화 자금 (중복 제외) ${amount(totals.realized)}</p>`) +
    panel('공통 자산 관리표',table(columns,rows,'asset-input-table')+button('자산 추가','add-asset'))+
    panel('시나리오 비교',live('cash-comparison',comparison)+edit('scenario',s.id,text('시나리오 이름','name',s.name,true))+
      `<div class="asset-tools">${button('시나리오 추가','add-scenario')}${button('현재 시나리오 복제','copy-scenario')}
      ${plan.scenarios.length > 1 ? button('시나리오 삭제','delete-scenario',s.id,'danger') : ''}</div>`);
}

function installmentEditor(parent, item) {
  const id = parent.id + '/' + item.id;
  return `<div class="asset-installment">
    ${edit('installment',id,text('지급 단계','label',item.label,true)+money('예정 금액','amount',item.amount)+
      money('실제 지급액','paid',item.paid)+date('예정일','date',item.date)+date('실제 지급일','actualDate',item.actualDate)+dueChoice(item))}
    ${item.amount > 0 && item.paid < item.amount ? button('지급 완료 처리','finish-installment',id) : ''}
    ${button('지급 건 삭제','delete-installment',id,'danger')}</div>`;
}
const expenseHead = ['품목','품목 예산','최신 견적','확정 계약','별도 기지급','총 지급','미지급','상세'];
const dueChoice = row => select('잔금일까지 지급 필요','closingDue',row.closingDue ?? '',[['','확인 전'],'예','아니오']);
function expenseTable(items) {
  if (!items.length) return '<p class="asset-muted">등록된 비용 항목이 없습니다.</p>';
  return table(expenseHead,items.map(row => {
    const expected = expenseProjected(row,plan.property.purchase);
    const paid = expensePaid(row);
    return `<tr><th scope="row" data-edit="expense" data-id="${esc(row.id)}">${text('<span class="sr-only">품목</span>','label',row.label,true)}${live('status-'+row.id,pill(row.status))}</th>
      ${[['품목 예산','budget'],['최신 견적','forecast'],['확정 계약','contract'],['별도 기지급','paid']]
        .map(([label,key]) => cell(cellMoney(label,key,row[key],['forecast','contract'].includes(key)),label,'expense',row.id)).join('')}
      ${cell(live('paid-'+row.id,amount(paid)),'총 지급')}${cell(live('unpaid-'+row.id,amount(expected-paid)),'미지급')}
      ${cell(button('지급일·분할 지급', 'detail', row.id, 'text-button') + button('항목 삭제','delete-expense',row.id,'danger'),'상세')}</tr>
      ${detailsRow(expenseHead.length,row.id,
        edit('expense',row.id,text('업체','vendor',row.vendor)+select('비용 분류','category',row.category,categories)+
          (row.category === '거래비용' ? '' : select('합산할 예산','budgetGroup',row.budgetGroup,[['','비용 분류와 동일'],...budgetCategories]))+
          field('매수가 대비 비율 (%)','rate',row.rate,'number','min="0" max="100" step="0.0001" inputmode="decimal"')+
          select('상태','status',row.status,progressStates)+dueChoice(row)+date('미지급 잔액 예정일','date',row.date)+date('별도 지급일','actualDate',row.actualDate))+
        '<p class="asset-muted">별도 기지급에는 아래 분할 지급을 포함하지 않습니다.</p><h3>분할 지급</h3>'+
        row.installments.map(item => installmentEditor(row,item)).join('')+
        `<div class="asset-tools">${button('지급 건 추가','add-installment',row.id)}</div>`)}`;
  }).join(''),'asset-input-table');
}

function budget() {
  const groups = budgetGroups();
  return heading('이사·인테리어 예산') + panel('배정 예산 및 예비비',edit('budget','',
    [...budgetCategories,'가전·가구'].map(name => money(name === '가전·가구' ? '가전·가구 통합 예산 (선택)' : name,name,plan.categoryBudgets[name],true)).join('')+
    money('목표 예비비','reserve',plan.reserve,true))+
    '<small>통합 예산을 입력하면 가전과 가구를 한 그룹으로 집계합니다. 비우면 각각의 배정 예산을 다시 사용합니다.</small>')+
    panel('전체 예산 합계',live('budgets',budgetOverview()))+
    '<div id="asset-budget-groups">' + groups.map(group => panel(group,live('subtotal-'+group,table(['구분','배정 예산','예상 총비용','실제 지급액','미지급액','예산 차액'],
      `<tr class="asset-total-row"><th scope="row">소계</th>${summaryValues(budgetSummary(plan,group))}</tr>`,'asset-summary-table'))+
      expenseTable(plan.expenses.filter(row => row.category !== '예비비' && matchesGroup(row,group)))+
      (group === '가전·가구' ? button('가전 추가','add-expense','가전') + button('가구 추가','add-expense','가구') : button('품목 추가','add-expense',group))
    )).join('') + '</div>';
}

function schedulePage() {
  const m = project(plan,current());
  const first = m.days.find(day => day.balance !== null && day.balance < 0);
  const undatedActual = m.historical.filter(row => !row.date);
  return heading('지급 일정과 자금 흐름',scenarioSelect()) + live('schedule',
    `<div class="asset-kpis">${card('현재 가용자금',m.opening)}${card('잔금일 잔액',m.closingBalance,esc(m.closing || '잔금일 미등록'),true)}
    ${card('일정 미정 수령',m.unknownIn)}${card('일정 미정 지급',m.unknownOut)}</div>` +
    closingConservative(m) +
    (first ? `<p class="asset-notice">자금 부족 발생일 <strong>${esc(first.date)} · ${won(-first.balance)} 부족</strong></p>` : '') +
    panel('월별 흐름',monthList(m.days)) +
    panel('날짜별 흐름',m.days.length ? `<div class="asset-rows">${m.days.map(day => `<details data-open="flow-${esc(day.date)}"><summary><span>${esc(day.date)}${day.date === m.closing ? ' · 주택 잔금일' : ''}</span>
      ${day.balance === null ? pill('처리 내역') : amount(day.balance,true)}</summary>${list([...(day.balance === null ? [] : [['누적 가용자금',day.cumulativeFunding],['예상 잔액',day.balance]]),['수령 예정',day.incoming],['지급 예정',day.outgoing],
        ['실제 수령',sum(day.records.filter(row => row.direction === 'in'),row => row.amount)],['실제 지급',sum(day.records.filter(row => row.direction === 'out'),row => row.amount)]])}
      ${eventList(day.entries,true)}${day.records.length ? '<h3>완료 내역</h3>'+eventList(day.records) : ''}</details>`).join('')}</div>` : '<p>날짜가 지정된 내역이 없습니다.</p>') +
    panel('일정 미정',eventList(m.events.filter(row => !row.date),true) + (undatedActual.length ?
      '<h3>처리일 미입력 완료 내역</h3>'+eventList(undatedActual) : '')));
}

function loan() {
  const s = current();
  const m = project(plan,s);
  const terms = s.loan ? {...s.loan,bank:{...s.loan.bank,amount:m.bank},company:{...s.loan.company,amount:m.company}} : null;
  const quote = terms && terms.company.lumpAmount <= m.company ? simulate(terms) : null;
  return heading('대출 계산기',scenarioSelect()) + live('loan-metrics', `<div class="asset-kpis">
    ${card('필요 신규 대출 · 예비비 미포함',m.needed)}${card('필요 신규 대출 · 예비비 포함',m.neededWithReserve)}
    ${card('예상 최종 잔여자금',m.balance,'',true)}${card('예비비 확보 후 잔액',m.afterReserve,'',true)}</div><p>추가 필요 대출 (예비비 포함) ${amount(left(m.neededWithReserve,m.loan))} · 적용한 대출 합계 ${amount(m.loan)}</p>`) +
    panel('조달 계획',edit('scenario',s.id,money('은행 대출금','bankPrincipal',m.bank)+money('회사 대출금','companyPrincipal',m.company)+
      date('은행 대출 실행일','bankLoanDate',s.bankLoanDate ?? s.loanDate)+date('회사 대출 실행일','companyLoanDate',s.companyLoanDate ?? s.loanDate))+
    live('loan-quote',quote ? `<p>${esc(s.loan.name)} · 조정한 원금 기준 첫 달 납입 ${won(quote.phases.initial?.regular ?? 0)}</p>` :
      terms ? '<p class="asset-notice">회사 대출금이 연동된 목돈 상환액보다 작습니다. 월 납입 계산을 보류합니다.</p>' : '<p>연동된 상세 상환 조건이 없습니다.</p>')+
    (s.loan ? button('연동 해제','unlink') : '')+
    (draftLoan ? button('가져온 대출안 적용','link') : '')+
    (demo ? button('예시 대출안 적용','demo-loan') : '<p><a href="./index.html">기존 대출 계산기 열기</a></p>'));
}

const screens = [dashboard,property,cash,budget,schedulePage,loan];

function render(reopen) {
  $('asset-tabs').innerHTML = tabs.map((name,i) => `<button type="button" data-action="tab" data-key="${i}" aria-current="${i === section ? 'page' : 'false'}">${name}</button>`).join('');
  if (!ready) return;
  const open = [...page.querySelectorAll('details[data-open][open]')].map(node => node.dataset.open);
  page.innerHTML = screens[section]();
  for (const item of page.querySelectorAll('details[data-open]')) item.open = open.includes(item.dataset.open) || reopen === item.dataset.open;
}

function refresh() {
  const template = document.createElement('template');
  template.innerHTML = screens[section]();
  const nodes = new Map([...template.content.querySelectorAll('[data-live]')].map(node => [node.dataset.live,node]));
  for (const node of page.querySelectorAll('[data-live]')) {
    const next = nodes.get(node.dataset.live);
    if (next && next.innerHTML !== node.innerHTML) node.innerHTML = next.innerHTML;
  }
}

function installTarget(id) {
  const [parentId, itemId] = id.split('/');
  const parent = plan.expenses.find(row => row.id === parentId);
  return {parent, item: parent?.installments.find(row => row.id === itemId)};
}

function target(kind,id) {
  if (kind === 'property') return plan.property;
  if (kind === 'installment') return installTarget(id).item;
  if (kind === 'use') return current().uses[id] ??= {mode:'미사용',amount:0};
  return ({payment:plan.payments, expense:plan.expenses, asset:plan.assets, scenario:plan.scenarios})[kind]?.find(row => row.id === id);
}

function hasInvalid() {
  return [...page.querySelectorAll('[data-edit] input')].some(node => !node.validity.valid);
}

function updateInput(event) {
  const input = event.target;
  const owner = input.closest('[data-edit]');
  if (!owner || event.isComposing) return;
  const {edit:kind,id} = owner.dataset;
  input.setCustomValidity('');
  formatMoneyInput(event);
  let value = input.value;
  if (input.matches('[data-money]')) {
    input.toggleAttribute('data-long',input.value.length >= 15);
    const raw = value.normalize('NFKC').replace(/[,\s]/g,'');
    if (!/^\d*$/.test(raw) || Number(raw) > 1000000000000) input.setCustomValidity('0원 이상 1조원 이하의 숫자를 입력하세요.');
    value = raw !== '' ? Number(raw) : input.hasAttribute('data-optional') ? null : 0;
  } else if (input.type === 'number') {
    value = Number(value);
  }
  if (input.required && !input.value.trim()) input.setCustomValidity('값을 입력하세요.');
  invalid = hasInvalid();
  if (!input.validity.valid) {
    status.textContent = '입력값을 확인하세요';
    if (event.type === 'change') input.reportValidity();
    return;
  }
  const key = input.name;
  if (kind === 'budget') {
    const regroup = key === '가전·가구' && (plan.categoryBudgets[key] == null) !== (value == null);
    if (key === 'reserve') plan.reserve = value;
    else if (value === null) delete plan.categoryBudgets[key];
    else plan.categoryBudgets[key] = value;
    if (regroup) {
      const template = document.createElement('template');
      template.innerHTML = budget();
      const open = [...page.querySelectorAll('details[data-open][open]')].map(node => node.dataset.open);
      const groups = template.content.querySelector('#asset-budget-groups');
      for (const item of groups.querySelectorAll('details[data-open]')) item.open = open.includes(item.dataset.open);
      $('asset-budget-groups').replaceWith(groups);
    }
  } else {
    const row = target(kind,id);
    const amountEdit = kind === 'use' && key === 'amount';
    const replacesLegacyDate = kind === 'asset' && key === 'date' &&
      plan.scenarios.some(s => s.uses[id]?.legacyDate != null);
    if (row[key] === value && !replacesLegacyDate && (!amountEdit || row.mode === '일부 사용')) {
      if (!invalid && saver?.isPending()) saver.change();
      else if (!invalid && status.textContent === '입력값을 확인하세요') status.textContent = '입력값 확인 완료';
      return;
    }
    row[key] = value;
    if (amountEdit) {
      row.mode = '일부 사용';
      const mode = [...page.querySelectorAll('[data-edit=use]')].find(node => node.dataset.id === id && node.querySelector('[name=mode]'));
      if (mode) mode.querySelector('[name=mode]').value = row.mode;
    }
    if (kind === 'use' && key === 'mode') render(id);
    if (kind === 'expense' && (key === 'category' || key === 'budgetGroup')) {
      if (value === '거래비용') row.budgetGroup = '';
      render(id);
    }
    if (kind === 'asset' && key === 'date') {
      for (const scenario of plan.scenarios) if (scenario.uses[id]) delete scenario.uses[id].legacyDate;
    }
  }
  refresh();
  if (kind === 'scenario' && key === 'name') {
    const option = [...page.querySelectorAll('[name=active] option')].find(option => option.value === id);
    if (option) option.textContent = value;
  }
  changed();
}

page.addEventListener('input',updateInput);
page.addEventListener('change',event => {
  if (event.target.name === 'active') {
    if (invalid) { event.target.value = current().id; return; }
    active = event.target.value;
    void saver?.flush();
    render();
  } else updateInput(event);
});
page.addEventListener('compositionend',updateInput);
page.addEventListener('focusout', () => {
  if (!invalid && saver?.isPending()) saver.change();
});

function actions(action,id) {
  const fresh = {id:newId()};
  if (action === 'add-scenario' || action === 'copy-scenario') {
    const row = action === 'add-scenario' ? newScenario('새 시나리오') :
      {...structuredClone(current()),id:fresh.id,name:current().name+' 복제'};
    plan.scenarios.push(row);
    active = row.id;
  } else if (action === 'add-payment') {
    plan.payments.push({...fresh,side:id,stage:'잔금',label:'새 일정',amount:0,paid:0,date:'',actualDate:''});
    return fresh.id;
  } else if (action === 'add-asset') {
    plan.assets.push({...fresh,label:'새 자산',type:'기타',source:'보유 현금',value:0,forecast:0,actual:0,overlap:0,date:'',actualDate:'',note:''});
    return fresh.id;
  } else if (action === 'add-expense') {
    plan.expenses.push({...fresh,category:id,label:'새 품목',vendor:'',budget:0,forecast:null,contract:null,paid:0,rate:0,
      status:'검토 중',installments:[],budgetGroup:'',date:'',actualDate:''});
    return fresh.id;
  } else if (action === 'add-installment') {
    plan.expenses.find(row => row.id === id).installments.push({...fresh,label:'계약금',amount:0,paid:0,date:'',actualDate:''});
    return id;
  } else if (action === 'finish-installment' || action === 'complete-event') {
    const [kind,...parts] = action === 'finish-installment' ? ['installment',...id.split('/')] : id.split('/');
    const entityId = parts.join('/');
    const event = project(plan,current()).events.find(row => row.reference?.kind === kind && row.reference.id === entityId);
    if (!event || !confirm(`${won(event.amount)}을 ${event.direction === 'in' ? '수령' : '지급'} 완료로 기록할까요?`)) return false;
    const row = target(kind,entityId);
    row.paid += event.amount;
    row.actualDate ||= todaySeoul();
    return kind === 'installment' ? parts[0] : entityId;
  } else if (action === 'delete-installment') {
    const {parent,item} = installTarget(id);
    parent.installments = parent.installments.filter(row => row.id !== item.id);
    return parent.id;
  } else if (action.startsWith('delete-')) {
    const collection = {'delete-asset':'assets','delete-scenario':'scenarios','delete-expense':'expenses','delete-payment':'payments'}[action];
    plan[collection] = plan[collection].filter(row => row.id !== id);
    if (action === 'delete-asset') for (const scenario of plan.scenarios) delete scenario.uses[id];
  } else if (action === 'unlink') current().loan = null;
  else if (action === 'link' && draftLoan) {
    current().loan = draftLoan;
    delete current().bankPrincipal;
    delete current().companyPrincipal;
    draftLoan = null;
    sessionStorage.removeItem('asset-funding-draft');
  } else if (action === 'demo-loan') {
    current().loan = {name:'검토용 조달안',bank:{amount:220000000,rate:4.3,postRate:4.3,fixedYears:5,termYears:30},
      company:{amount:40000000,graceMonths:12,installmentMonths:120,lumpAmount:0,lumpMonth:0,lumpMode:'exclude'},car:{enabled:false}};
  }
}

$('asset-app').addEventListener('click',event => {
  const control = event.target.closest('[data-action]');
  if (!control || !ready || restoring) return;
  const {action,key} = control.dataset;
  // Invalid values in the deleted expense (including its installments) must not
  // trap the user. Keep other invalid rows intact instead of rerendering them.
  if (action === 'delete-expense') {
    const otherInvalid = [...page.querySelectorAll('[data-edit] input:invalid')].find(input => {
      const owner = input.closest('[data-edit]');
      return !((owner.dataset.edit === 'expense' && owner.dataset.id === key) ||
        (owner.dataset.edit === 'installment' && owner.dataset.id.split('/')[0] === key));
    });
    if (otherInvalid) { otherInvalid.reportValidity(); return; }
    const row = plan.expenses.find(item => item.id === key);
    if (!row || !confirm(`‘${row.label}’ 항목을 삭제할까요? 분할 지급 내역도 함께 삭제됩니다.`)) return;
    actions(action,key);
    invalid = false;
    render();
    changed();
    return;
  }
  if (invalid) {
    page.querySelector('[data-edit] input:invalid')?.reportValidity();
    return;
  }
  if (action === 'detail') {
    const detail = [...page.querySelectorAll('details[data-open]')].find(node => node.dataset.open === key);
    if (detail) detail.open = !detail.open;
    return;
  }
  if (action === 'tab') {
    section = Number(key);
    void saver?.flush();
    render();
    return;
  }
  if (action.startsWith('delete-') && !confirm('이 항목을 삭제할까요?')) return;
  const reopen = actions(action,key);
  if (reopen === false) return;
  render(reopen);
  changed();
});

function localBackup() {
  if (!backupKey || !saver) return;
  try {
    sessionStorage.setItem(backupKey,JSON.stringify({base:saver.base(), plan}));
  } catch {
    // Pending data is still preserved in memory while the tab is open.
  }
}

function clearBackup() {
  try { if (backupKey) sessionStorage.removeItem(backupKey); } catch {}
}

function changed() {
  if (demo) {
    try {
      localStorage.setItem(demoStorageKey,JSON.stringify(plan));
      status.textContent = '가상 데이터 · 이 브라우저에 저장';
    } catch {
      status.textContent = '가상 데이터 · 브라우저 저장 불가';
    }
    return;
  }
  localBackup();
  saver.change();
}

function conflictLabel(path) {
  const [group,id,...rest] = path.split('.');
  const labels = {sale:'매도 계약금액',purchase:'매수 계약금액',debt:'기존 대출 상환액',refund:'환급액',
    saleFee:'매도 중개수수료',saleOther:'기타 매도 차감',saleConsumed:'사용한 매도대금',
    date:'예정일',actualDate:'실제 처리일',budget:'품목 예산',forecast:'예상 금액',contract:'계약금액',
    paid:'실제 지급·수령',amount:'금액',label:'항목 이름',name:'시나리오 이름',mode:'사용 방식',
    value:'평가액·잔액',actual:'현금화 실적',overlap:'중복 금액',note:'비고',status:'진행 상태'};
  if (group === 'reserve') return '목표 예비비';
  if (group === 'property') return labels[id] ?? '부동산 정산';
  if (group === 'categoryBudgets') return id + ' 배정 예산';
  const row = Array.isArray(plan[group]) ? plan[group].find(item => item.id === id) : null;
  const subject = row?.label ?? row?.name ?? ({payments:'지급 일정',expenses:'비용',assets:'현금자산',scenarios:'시나리오'})[group];
  return [subject, labels[rest.at(-1)]].filter(Boolean).join(' · ') || '공유 계획';
}

function report(kind, conflicts = []) {
  status.dataset.kind = kind;
  status.textContent = {
    pending:'저장 대기',saving:'저장 중…',saved:'저장 완료',
    failed:'저장 실패 · 변경사항 보관 중',conflict:'동시 수정 충돌 · 변경사항 보관 중'
  }[kind];
  $('asset-retry').hidden = kind !== 'failed';
  $('asset-resolve').hidden = kind !== 'conflict';
  if (invalid && kind === 'saved') status.textContent = '입력값을 확인하세요';
  $('asset-conflicts').textContent = conflicts.length ?
    '충돌 항목: ' + [...new Set(conflicts.map(conflictLabel))].join(', ') + ' · 선택은 충돌 항목에만 적용됩니다.' : '';
  if (kind === 'saved') clearBackup();
  else localBackup();
}

function reconcile(next) {
  const focus = document.activeElement;
  const owner = focus?.closest('[data-edit]');
  const identity = owner ? [owner.dataset.edit,owner.dataset.id,focus.name] : null;
  const selection = focus?.type === 'text' ? [focus.selectionStart,focus.selectionEnd] : null;
  plan = next;
  render();
  if (identity) {
    const [kind,id,name] = identity;
    const input = [...page.querySelectorAll('[data-edit]')].find(node => node.dataset.edit === kind && node.dataset.id === id)
      ?.querySelector('[name="'+CSS.escape(name)+'"]');
    input?.focus({preventScroll:true});
    if (selection && input?.type === 'text') input.setSelectionRange(...selection);
  }
}

async function read() {
  const {data,error,status: httpStatus} = await db.from('household_asset_live_plan').select('plan, revision').eq('id',1).maybeSingle();
  if (httpStatus === 401 || httpStatus === 403 || (!data && !error)) {
    const denied = new Error('Plan access denied');
    denied.name = 'PlanAccessDenied';
    throw denied;
  }
  if (error || !data) throw Error('Read failed');
  return {plan:normalizePlan(data.plan),revision:data.revision};
}

async function write(submitted, revision) {
  const {data,error} = await db.from('household_asset_live_plan').update({plan:submitted,revision:revision+1})
    .eq('id',1).eq('revision',revision).select('revision').maybeSingle();
  if (error) throw Error('Write failed');
  return data?.revision ?? null;
}

function addBackupControls() {
  const controls = document.createElement('div');
  controls.className = 'asset-tools asset-backup-controls';
  controls.innerHTML = '<button type="button">전체 백업</button><button type="button">백업 복원</button><input type="file" accept=".json,application/json" hidden>';
  const [download, restore, input] = controls.children;
  download.onclick = () => {
    if (invalid || restoring) return;
    const calculator = {};
    if (!demo) {
      try {
        calculator.list = JSON.parse(localStorage.getItem(loanStorageKeys[0]));
        calculator.sets = JSON.parse(localStorage.getItem(loanStorageKeys[1]));
      } catch {}
    }
    const contents = encodeAssetBackup(plan,demo,calculator);
    const url = URL.createObjectURL(new Blob([contents],{type:'application/json'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = `asset-${demo ? 'review' : 'family'}-${todaySeoul()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  };
  restore.onclick = () => {
    if (invalid || restoring) return;
    if (saver?.isPending()) {
      alert('현재 변경사항을 저장하거나 충돌을 해결한 뒤 복원하세요.');
      return;
    }
    input.click();
  };
  input.onchange = async () => {
    const file = input.files[0];
    input.value = '';
    if (!file || invalid || restoring || saver?.isPending()) return;
    let backup;
    try {
      if (file.size > 5_000_000) throw Error('Size');
      backup = decodeAssetBackup(await file.text(),demo);
    } catch {
      alert('백업 파일이 손상되었거나 현재 화면과 다른 모드의 파일입니다.');
      return;
    }
    if (invalid || saver?.isPending() || restoring) return;
    if (!confirm(demo ? '현재 가상 데이터를 백업으로 교체할까요?' :
      '공유 자산계획 전체와 파일에 담긴 이 기기의 대출 계산기 설정을 백업 값으로 교체할까요?')) return;
    if (demo) {
      reconcile(backup.plan);
      changed();
      return;
    }
    restoring = true;
    page.inert = true;
    status.textContent = '백업 복원 중…';
    try {
      const revision = await write(backup.plan,saver.base().revision);
      if (revision === null) {
        status.textContent = '다른 기기에서 먼저 저장했습니다. 새로고침 후 백업을 다시 선택하세요.';
        return;
      }
      saver.setBase(backup.plan,revision);
      reconcile(backup.plan);
      report('saved');
      status.textContent = '공유 자산계획 복원 완료';
      if (backup.calculator) {
        try {
          for (const [index,key] of ['list','sets'].entries()) {
            if (!(key in backup.calculator)) continue;
            if (backup.calculator[key] === null) localStorage.removeItem(loanStorageKeys[index]);
            else localStorage.setItem(loanStorageKeys[index],JSON.stringify(backup.calculator[key]));
          }
        } catch { status.textContent = '자산계획 복원 완료 · 이 기기의 대출 계산기 저장 실패'; }
      }
    } catch {
      status.textContent = '복원 응답을 확인하지 못했습니다. 새로고침 후 현재 계획을 확인하세요.';
    } finally {
      page.inert = false;
      restoring = false;
    }
  };
  $('asset-account').append(controls);
}

function startDemo(sample) {
  demoSeed = normalizePlan(sample);
  plan = structuredClone(demoSeed);
  status.textContent = '가상 데이터 · 검토판';
  try {
    const stored = JSON.parse(localStorage.getItem(demoStorageKey));
    if (stored?.scenarios?.length && stored.version === 2) {
      plan = normalizePlan(stored);
      status.textContent = '가상 데이터 · 이 브라우저에서 불러옴';
    }
  } catch {}
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.textContent = '가상 데이터 초기화';
  reset.onclick = () => {
    if (!confirm('이 브라우저에 편집한 가상 데이터를 초기화할까요?')) return;
    try { localStorage.removeItem(demoStorageKey); } catch {}
    plan = structuredClone(demoSeed);
    active = undefined;
    invalid = false;
    status.textContent = '가상 데이터 · 초기화 완료';
    render();
  };
  $('asset-account').append(reset);
  addBackupControls();
  $('asset-version').hidden = false;
  ready = true;
  $('asset-app').hidden = false;
  render();
}

async function start() {
  if (demo) {
    const {demoPlan} = await import('./asset-demo.js');
    startDemo(demoPlan());
    return;
  }
  ({auth:db} = await import('./supabase-client.js'));
  const {data:{user}} = await db.auth.getUser();
  if (!user) {
    $('asset-login').hidden = false;
    $('asset-login-form').onsubmit = async event => {
      event.preventDefault();
      const form = event.target;
      const data = new FormData(form);
      const control = form.querySelector('button');
      control.disabled = true;
      $('asset-login-status').textContent = '로그인 중…';
      const {error} = await db.auth.signInWithPassword({email:data.get('email'),password:data.get('password')});
      form.elements.password.value = '';
      control.disabled = false;
      if (error) $('asset-login-status').textContent = '로그인 정보를 확인하세요.';
      else location.reload();
    };
    return;
  }

  if (params.has('funding')) {
    try { draftLoan = JSON.parse(sessionStorage.getItem('asset-funding-draft')); } catch {}
  }
  backupKey = 'asset-live-unsaved-v2-' + user.id;
  let backup;
  try { backup = JSON.parse(sessionStorage.getItem(backupKey)); } catch {}
  saver = createAutoSave({read,write,snapshot:() => invalid ? null : plan,reconcile,report});
  $('asset-retry').onclick = () => {
    if (saver.isPending()) void saver.retry();
    else location.reload();
  };
  $('asset-keep-local').onclick = () => {
    if (confirm('충돌한 항목에 이 기기의 입력값을 사용할까요?')) void saver.resolve(true);
  };
  $('asset-keep-remote').onclick = () => {
    if (confirm('충돌한 항목에 상대방이 저장한 값을 사용할까요?')) void saver.resolve(false);
  };

  const logout = document.createElement('button');
  logout.textContent = '로그아웃';
  logout.onclick = async () => {
    if (restoring) return;
    if (saver.isPending() || invalid) {
      if (!confirm('공유 저장되지 않은 입력이 있습니다. 버리고 로그아웃할까요?')) return;
    }
    const {error} = await db.auth.signOut();
    if (!error) { clearBackup(); location.reload(); }
  };
  $('asset-account').append(logout);
  $('asset-app').hidden = false;
  status.textContent = '공유 계획 불러오는 중…';
  try {
    const remote = await read();
    if (backup?.base?.plan && backup.plan) {
      saver.setBase(backup.base.plan,backup.base.revision);
      plan = backup.plan;
      saver.change();
    } else {
      saver.setBase(remote.plan,remote.revision);
      plan = remote.plan;
      status.textContent = '공유 계획 불러옴';
    }
  } catch (error) {
    if (error.name === 'PlanAccessDenied') {
      clearBackup();
      status.textContent = '이 계정에는 가족 자산 계획 접근 권한이 없습니다.';
      return;
    }
    if (!backup?.base?.plan || !backup.plan) {
      status.textContent = '공유 계획을 불러올 수 없습니다.';
      $('asset-retry').hidden = false;
      return;
    }
    saver.setBase(backup.base.plan,backup.base.revision);
    plan = backup.plan;
    saver.change();
  }
  ready = true;
  addBackupControls();
  render();
}

window.addEventListener('beforeunload',event => {
  if (saver?.isPending() || invalid || restoring) {
    if (saver?.isPending()) localBackup();
    event.preventDefault();
    event.returnValue = '';
  }
});

start().catch(() => {
  $('asset-login').hidden = false;
  $('asset-login-form').hidden = true;
  $('asset-login-status').textContent = '연결을 시작하지 못했습니다. 페이지를 새로고침하세요.';
});
