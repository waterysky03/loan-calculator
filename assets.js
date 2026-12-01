import {emptyPlan, normalizePlan, project, budgetSummary, expenseProjected, expensePaid, assetFunding,
  newId, newScenario, stages, categories, assetTypes, assetSources, progressStates, won, sum, left, todaySeoul} from './asset-model.js';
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
const modes = ['전액 사용', '일부 사용', '미사용'];
let plan = emptyPlan();
let active;
let section = params.has('funding') ? 5 : 0;
let db, saver, backupKey, draftLoan;
let ready = false;
let invalid = false;

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));
const button = (label, action, key = '', className = '') =>
  `<button type="button" class="${className}" data-action="${action}" data-key="${esc(key)}">${label}</button>`;
const field = (label, name, value, type = 'text', attrs = '') =>
  `<label>${label}<input name="${esc(name)}" type="${type}" value="${esc(value)}" ${attrs}></label>`;
const money = (label, name, value, optional = false) =>
  field(label, name, value?.toLocaleString('ko-KR'), 'text', `data-money inputmode="numeric" maxlength="25" ${optional ? 'data-optional' : 'required'}`);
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
function budgetCells(category) {
  const b = budgetSummary(plan, category);
  return `<div class="asset-budget-group"><h3>${category}</h3>
    ${list([['배정 예산', b.budget], ['예상 총비용', b.estimated], ['확정 계약금액', b.contracted],
      ['실제 지급액', b.paid], ['미지급금', b.unpaid], [b.delta < 0 ? '예산 초과액' : '예산 잔여액', Math.abs(b.delta), undefined, b.delta < 0 ? 'over' : '']])}
    ${[['예상 소진율', b.estimated, b.budget, ''], ['실제 지급률', b.paid, b.estimated, 'paid']]
      .filter(([, , denominator]) => denominator > 0).map(([name, value, denominator, kind]) => {
        const percent = value / denominator * 100;
        return `<div class="asset-meter ${kind}"><span>${name}</span><strong>${pct(percent)}</strong>
        <progress max="100" value="${Math.min(percent, 100)}" aria-label="${name} ${pct(percent)}"></progress></div>`;
      }).join('')}</div>`;
}

function eventList(events) {
  if (!events.length) return '<p class="asset-muted">등록된 일정이 없습니다.</p>';
  return `<ul class="asset-schedule">${events.map(row => `<li><span>${esc(row.date || '일정 미정')} · ${row.direction === 'in' ? '수령' : '지급'}
    <strong>${esc(row.label)}</strong></span>${amount(row.amount)}</li>`).join('')}</ul>`;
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

function dashboard() {
  const m = project(plan, current());
  const notes = [...m.warnings, ...plan.notes];
  const closingNote = m.closing ? m.closing + (m.closingBalance === null ? ' · 지난 잔금일' : '') + (m.unknownIn || m.unknownOut ? ' · 날짜 확정분 기준' : '') : '부동산 메뉴에서 잔금일 등록';
  return heading('종합 자금계획', scenarioSelect()) + live('dashboard', `
  <div class="asset-kpis">
    ${card('예상 최종 잔여자금', m.balance, '모든 예상 비용 지급 후', true)}
    ${card('목표 예비비', m.target, '지급 예정금액과 별개로 보유')}
    ${card(m.afterReserve < 0 ? '예비비 확보 후 부족액' : '예비비 확보 후 여유자금', m.afterReserve, '', true)}
    ${card('주택 잔금일 예상 잔액', m.closingBalance, closingNote, true)}
  </div>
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
    ${panel('추가 조달 판단', list([['선택한 자산 기준 필요 신규 대출', m.needed, 5],
      ['연동 대출 이후 추가 필요액 (예비비 포함)', m.cashNeeded, 2], ['선택 가능한 추가 자산', m.potential, 2],
      ...(m.closingBalance === null ? [] : [['주택 잔금일 부족액', Math.max(0,-m.closingBalance), 4]])]))}
    ${panel('향후 30일', eventList(m.upcoming) + button('전체 일정 보기', 'tab', 4, 'text-button'))}
  </div>
  ${panel('예산 현황', `<div class="asset-grid">${budgetCategories.map(budgetCells).join('')}</div>`)}
  ${panel('월별 자금 필요액', monthList(m.days))}
  ${notes.length ? `<details class="asset-notice"><summary>확인 필요 ${notes.length}건</summary><ul>${notes.map(note => `<li>${esc(note)}</li>`).join('')}</ul></details>` : ''}`);
}

function paymentEditor(row) {
  return `<details data-open="${esc(row.id)}"><summary>${live('payment-' + row.id, `<span>${esc(row.stage)} · ${esc(row.label || '새 일정')}</span>
    ${amount(left(row.amount,row.paid))}`)}</summary>
    ${edit('payment', row.id, select('단계', 'stage', row.stage, stages) + text('일정 이름','label',row.label,true) +
      money('전체 금액','amount',row.amount) + money('실제 금액','paid',row.paid) + date('예정일','date',row.date) +
      date('실제 처리일','actualDate',row.actualDate))}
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
  const saleUnpaid = sum(m.events.filter(row => row.direction === 'in' && row.label.startsWith('잔금 ·')), row => row.amount);
  return heading('부동산') + `<div class="asset-overview">
    ${panel('기존 주택 매도', live('sale-summary',list([['계약금 수령액',saleDeposit],['잔금 수령 예정액',saleUnpaid],
      ['최종 순매도대금',m.saleNet],['현재 사용할 수 있는 매도자금',m.openingSale],['현재 및 향후 매도 가용자금',m.saleAvailable,undefined,'total']])) +
      edit('property','',money('매도 계약금액','sale',p.sale) + money('이미 사용한 매도대금','saleConsumed',p.saleConsumed)) +
      `<details class="asset-editor"><summary>매도 차감 및 환급</summary>
      ${edit('property','',settlement.map(([label,key,actual]) => money(label+' 총액',key,p[key])+money(label+' 실제 금액',actual,p[actual])).join('')+
        date('매도 비용 정산일','settlementDate',p.settlementDate)+date('환급 예정일','refundDate',p.refundDate))}</details>
      <div class="asset-rows">${rows('매도').map(paymentEditor).join('')}</div>${button('수령 일정 추가','add-payment','매도')}`)}
    ${panel('신규 주택 매수', live('buy-summary',list([['계약금 및 중도금 지급액',buyPaid],['잔금 지급 예정액',buyClosing],
      ['예상 거래 부대비용',tradeCosts.estimated],['총 매수 관련 비용',m.buyRemaining + m.paidPurchase + tradeCosts.estimated],['총 매수 관련 미지급 비용',m.buyRemaining+m.uses['거래비용'],undefined,'total']]))+
      edit('property','',money('매수 계약금액','purchase',p.purchase))+
      `<div class="asset-rows">${rows('매수').map(paymentEditor).join('')}</div>${button('지급 일정 추가','add-payment','매수')}`+
      expenseTable(plan.expenses.filter(row => row.category === '거래비용'))+
      button('거래 부대비용 추가','add-expense','거래비용'))}
    </div>`;
}

function cash() {
  const s = current();
  return heading('현금자산',scenarioSelect()) + `
  ${panel('시나리오 비교', live('cash-comparison',`<div class="asset-grid">${plan.scenarios.map(item => {
    const m = project(plan,item);
    return `<article class="asset-budget-group"><h3>${esc(item.name)}</h3>${list([['가용 현금자산',m.cash],['필요 신규 대출',m.needed],
      ['예상 잔여자금',m.balance],['예비비 확보 후',m.afterReserve]])}${pill(m.afterReserve < 0 ? '예비비 부족' : '예비비 충족')}</article>`;
  }).join('')}</div>`) +
  edit('scenario',s.id,text('시나리오 이름','name',s.name,true)) +
  `<div class="asset-tools">${button('시나리오 추가','add-scenario')}${button('현재 시나리오 복제','copy-scenario')}
  ${plan.scenarios.length > 1 ? button('시나리오 삭제','delete-scenario',s.id,'danger') : ''}</div>`)}
  ${panel('공통 자산 목록', '<p class="asset-muted">다른 계좌나 매도대금에 이미 포함된 금액만 중복 금액으로 입력하세요.</p>' +
    `<div class="asset-rows">${plan.assets.map(asset => {
      const use = s.uses[asset.id] ?? {mode:'미사용',amount:0};
      const funding = assetFunding(asset,use);
      return `<details data-open="${esc(asset.id)}"><summary>${live('asset-'+asset.id,`<span>${esc(asset.label || '새 자산')} · ${esc(asset.type)}
      <small>${esc(use.mode)}</small></span>${amount(funding.now+funding.future)}`)}</summary>
      ${edit('asset',asset.id,text('금융기관·계좌명','label',asset.label,true)+select('자산 종류','type',asset.type,assetTypes)+
        select('자금 구분','source',asset.source,assetSources)+money('평가액·잔액','value',asset.value)+
        money('현금화 목표 총액','forecast',asset.forecast)+money('이미 현금화한 금액','actual',asset.actual)+money('다른 자금과 중복되는 금액','overlap',asset.overlap)+
        date('현금화 예정일','date',asset.date)+date('실제 현금화일','actualDate',asset.actualDate)+text('비고','note',asset.note))}
      <h3>선택한 시나리오에 사용</h3>
      ${edit('use',asset.id,select('사용 방식','mode',use.mode,modes)+money('일부 사용 금액','amount',use.amount))}
      ${button('공통 자산 삭제','delete-asset',asset.id,'danger')}</details>`;
    }).join('')}</div>` + button('자산 추가','add-asset'))}`;
}

function installmentEditor(parent, item) {
  const id = parent.id + '/' + item.id;
  return `<div class="asset-installment">
    ${edit('installment',id,text('지급 단계','label',item.label,true)+money('예정 금액','amount',item.amount)+
      money('실제 지급액','paid',item.paid)+date('예정일','date',item.date)+date('실제 지급일','actualDate',item.actualDate))}
    ${item.amount > 0 && item.paid < item.amount ? button('지급 완료 처리','finish-installment',id) : ''}
    ${button('지급 건 삭제','delete-installment',id,'danger')}</div>`;
}
const expenseHead = ['품목','업체','예산','예상·견적','계약금액','지급액','미지급금','상태'];
function expenseTable(items) {
  if (!items.length) return '<p class="asset-muted">등록된 비용 항목이 없습니다.</p>';
  return `<div class="asset-expense-table"><div class="asset-expense-head">${expenseHead.map(name => `<span>${name}</span>`).join('')}</div>
  ${items.map(row => {
    const expected = expenseProjected(row,plan.property.purchase);
    const paid = expensePaid(row);
    return `<details data-open="${esc(row.id)}"><summary>${live('expense-'+row.id,`<span>${esc(row.label || '새 비용')}</span><span>${esc(row.vendor || '—')}</span>
      <span>${amount(row.budget)}</span><span>${amount(expected)}</span><span>${row.contract === null ? '—' : amount(row.contract)}</span>
      <span>${amount(paid)}</span><span>${amount(expected-paid)}</span><span>${pill(row.status)}</span>`)}</summary>
      ${edit('expense',row.id,text('품목','label',row.label,true)+text('업체','vendor',row.vendor)+
        select('비용 분류','category',row.category,categories)+
        (row.category === '거래비용' ? '' : select('합산할 예산','budgetGroup',row.budgetGroup,[['','비용 분류와 동일'],...budgetCategories]))+
        money('품목 예산','budget',row.budget)+money('최신 견적 (선택)','forecast',row.forecast,true)+
        money('확정 계약금액 (선택)','contract',row.contract,true)+
        field('매수가 대비 비율 (%)','rate',row.rate,'number','min="0" max="100" step="0.0001" inputmode="decimal"')+
        money('별도 기지급액 (아래 분할 내역 제외)','paid',row.paid)+select('상태','status',row.status,progressStates)+
        date('미지급 잔액 예정일','date',row.date)+date('별도 지급일','actualDate',row.actualDate))}
      <h3>분할 지급</h3>
      ${row.installments.map(item => installmentEditor(row,item)).join('')}
      <div class="asset-tools">${button('지급 건 추가','add-installment',row.id)}${button('비용 삭제','delete-expense',row.id,'danger')}</div></details>`;
  }).join('')}</div>`;
}

function budget() {
  return heading('이사·인테리어 예산') + panel('배정 예산 및 예비비',edit('budget','',
    budgetCategories.map(name => money(name,name,plan.categoryBudgets[name],true)).join('')+
    money('목표 예비비','reserve',plan.reserve,true))+
    '<small>카테고리 예산이 비어 있으면 품목 예산 합계를 사용합니다. 목표 예비비는 독립된 보유 목표입니다.</small>') +
    live('budgets',`<div class="asset-grid asset-budgets">${budgetCategories.map(budgetCells).join('')}</div>`) +
    panel('비용 관리표',expenseTable(plan.expenses.filter(row => !['예비비','거래비용'].includes(row.category)))+
      button('품목 추가','add-expense','인테리어'));
}

function schedulePage() {
  const m = project(plan,current());
  const first = m.days.find(day => day.balance !== null && day.balance < 0);
  const undatedActual = m.historical.filter(row => !row.date);
  return heading('지급 일정과 자금 흐름',scenarioSelect()) + live('schedule',
    `<div class="asset-kpis">${card('현재 가용자금',m.opening)}${card('잔금일 잔액',m.closingBalance,esc(m.closing || '잔금일 미등록'),true)}
    ${card('일정 미정 수령',m.unknownIn)}${card('일정 미정 지급',m.unknownOut)}</div>` +
    (first ? `<p class="asset-notice">자금 부족 발생일 <strong>${esc(first.date)} · ${won(-first.balance)} 부족</strong></p>` : '') +
    panel('월별 흐름',monthList(m.days)) +
    panel('날짜별 흐름',m.days.length ? `<div class="asset-rows">${m.days.map(day => `<details><summary><span>${esc(day.date)}${day.date === m.closing ? ' · 주택 잔금일' : ''}</span>
      ${day.balance === null ? pill('처리 내역') : amount(day.balance,true)}</summary>${list([...(day.balance === null ? [] : [['누적 가용자금',day.cumulativeFunding],['예상 잔액',day.balance]]),['수령 예정',day.incoming],['지급 예정',day.outgoing],
        ['실제 수령',sum(day.records.filter(row => row.direction === 'in'),row => row.amount)],['실제 지급',sum(day.records.filter(row => row.direction === 'out'),row => row.amount)]])}
      ${eventList(day.entries)}${day.records.length ? '<h3>완료 내역</h3>'+eventList(day.records) : ''}</details>`).join('')}</div>` : '<p>날짜가 지정된 내역이 없습니다.</p>') +
    panel('일정 미정',eventList(m.events.filter(row => !row.date)) + (undatedActual.length ?
      '<h3>처리일 미입력 완료 내역</h3>'+eventList(undatedActual) : '')));
}

function loan() {
  const s = current();
  const m = project(plan,s);
  const quote = s.loan ? simulate(s.loan) : null;
  return heading('대출 계산기',scenarioSelect()) + live('loan-metrics', `<div class="asset-kpis">
    ${card('필요 신규 대출',m.needed)}${card('연동 대출',m.loan)}
    ${card('예비비 확보 후 잔액',m.afterReserve,'',true)}</div>`) +
    panel('조달 계획',edit('scenario',s.id,date('대출 실행 예정일','loanDate',s.loanDate))+
    (quote ? `<p>${esc(s.loan.name)} · 첫 달 정기 납입 ${won(quote.phases.initial.regular)}</p>${button('연동 해제','unlink')}` : '<p>연동된 대출안이 없습니다.</p>')+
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
    if (key === 'reserve') plan.reserve = value;
    else if (value === null) delete plan.categoryBudgets[key];
    else plan.categoryBudgets[key] = value;
  } else {
    const row = target(kind,id);
    if (row[key] === value) {
      if (!invalid && saver?.isPending()) saver.change();
      else if (!invalid && status.textContent === '입력값을 확인하세요') status.textContent = '입력값 확인 완료';
      return;
    }
    row[key] = value;
    if (kind === 'expense' && key === 'category') {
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
  } else if (action === 'finish-installment') {
    const {parent,item} = installTarget(id);
    item.paid = item.amount;
    item.actualDate ||= todaySeoul();
    return parent.id;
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
    draftLoan = null;
    sessionStorage.removeItem('asset-funding-draft');
  } else if (action === 'demo-loan') {
    current().loan = {name:'검토용 조달안',bank:{amount:220000000,rate:4.3,postRate:4.3,fixedYears:5,termYears:30},
      company:{amount:40000000,graceMonths:12,installmentMonths:120,lumpAmount:0,lumpMonth:0,lumpMode:'exclude'},car:{enabled:false}};
  }
}

$('asset-app').addEventListener('click',event => {
  const control = event.target.closest('[data-action]');
  if (!control || !ready) return;
  const {action,key} = control.dataset;
  if (invalid) {
    page.querySelector('[data-edit] input:invalid')?.reportValidity();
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
  if (demo) { status.textContent = '가상 데이터 편집 중'; return; }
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
  const {data,error} = await db.from('household_asset_plan').select('plan, revision').eq('id',1).maybeSingle();
  if (error || !data) throw Error('Read failed');
  return {plan:normalizePlan(data.plan),revision:data.revision};
}

async function write(submitted, revision) {
  const {data,error} = await db.from('household_asset_plan').update({plan:submitted,revision:revision+1})
    .eq('id',1).eq('revision',revision).select('revision').maybeSingle();
  if (error) throw Error('Write failed');
  return data?.revision ?? null;
}

function startDemo(sample) {
  plan = normalizePlan(sample);
  ready = true;
  status.textContent = '가상 데이터 · 저장되지 않음';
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
  backupKey = 'asset-unsaved-v2-' + user.id;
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
  } catch {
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
  render();
}

window.addEventListener('beforeunload',event => {
  if (saver?.isPending() || invalid) {
    localBackup();
    event.preventDefault();
    event.returnValue = '';
  }
});

start().catch(() => {
  $('asset-login').hidden = false;
  $('asset-login-form').hidden = true;
  $('asset-login-status').textContent = '연결을 시작하지 못했습니다. 페이지를 새로고침하세요.';
});
