import {emptyPlan, project, timeline, expenseTotal, stages, categories, cashSources, sum, won} from './asset-model.js';
import {simulate} from './engine.js';
import {formatMoneyInput} from './money-input.js';

const $ = id => document.getElementById(id);
const page = $('asset-page');
const status = $('asset-status');
const tabs = ['대시보드', '부동산', '현금자산', '이사·인테리어 예산', '지급 일정', '대출 계산기'];
const params = new URLSearchParams(location.search);
const demo = params.has('demo');
let plan = emptyPlan();
let active = 0;
let section = params.has('funding') ? 5 : 0;
let db, revision, draftLoan;
let dirty = false;
let pending = false;
let ready = demo;

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));
const button = (label, action, key = '') => `<button type="button" data-action="${action}" data-key="${key}">${label}</button>`;
const field = (label, key, value, type = 'text', extra = '') =>
  `<label>${label}<input name="${key}" type="${type}" value="${escape(value)}" ${extra}></label>`;
const money = (label, key, value, optional = false) =>
  field(label, key, value == null ? '' : value.toLocaleString('ko-KR'), 'text', `data-money inputmode="numeric" maxlength="25" ${optional ? '' : 'required'}`);
const date = row => field('예정일', 'date', row.date, 'date');
const label = row => field('항목 이름', 'label', row.label, 'text', 'required maxlength="100"');
const options = (items, current, numeric = false) => items.map((item, index) =>
  `<option value="${escape(numeric ? index : item)}" ${(numeric ? index : item) === current ? 'selected' : ''}>${escape(item)}</option>`).join('');
const select = (title, key, items, current, numeric = false) =>
  `<label>${title}<select name="${key}">${options(items, current, numeric)}</select></label>`;
const card = (title, value, detail = '') => `<article class="asset-card"><h3>${title}</h3><strong class="asset-number ${value < 0 ? 'asset-negative' : ''}">${won(value)}</strong><small>${detail}</small></article>`;
const pill = text => `<span class="asset-badge">${text}</span>`;
const form = (kind, content, remove = false, index = '') => `<form data-form="${kind}" data-key="${index}">
  <div class="asset-fields">${content}</div>
  <div class="asset-flex"><button type="submit">반영</button>${remove ? button('삭제', 'remove-' + kind, index) : ''}</div>
</form>`;
const rows = (kind, items, summary, fields, addLabel) =>
  `<div class="asset-rows">${items.map((row, index) => `<details ${!row.label ? 'open' : ''}><summary>${summary(row)}</summary>${form(kind, fields(row), true, index)}</details>`).join('')}</div>${button(addLabel, 'add-' + kind)}`;
const amounts = (paid, total) => `완료 ${won(paid)} · 예정 ${won(Math.max(0, total - paid))}`;
const activeScenario = () => plan.scenarios[active];

function dashboard() {
  const m = project(plan, activeScenario());
  const available = m.saleAvailable + m.cash + m.loan;
  const reserve = sum(plan.expenses.filter(row => row.category === '예비비'), row => row.budget);
  const today = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Seoul'}).format(new Date());
  const upcoming = timeline(plan).filter(row => row.date && row.date >= today && row.amount > row.paid).slice(0, 3);
  const notes = [...m.warnings, ...plan.notes];
  return `<header class="asset-page-head asset-flex">
    <h1>종합 자금 대시보드</h1>
    ${select('자금 계획', 'active', plan.scenarios.map(s => s.name), active, true)}
  </header>
  <div class="asset-kpis" aria-label="자금 요약">
    ${card('총 확보자금', available, '매도 가용액 + 현금 + 연동 대출')}
    ${card('총 지급 예정금액', m.remaining, '아직 지급하지 않은 금액')}
    ${card('예상 잔여자금', m.balance, m.balance < 0 ? '현재 계획으로는 자금 부족' : '예정 금액 지급 후')}
    ${card('목표 예비비', reserve, '예산에 등록한 예비비')}
  </div>
  <div class="asset-overview">
    <section class="asset-card"><div class="asset-flex"><h2>확보자금 구성</h2>${button('대출 연결 보기', 'tab', 5)}</div>
      <dl class="asset-breakdown">
        <div><dt>매도 가용액</dt><dd>${won(m.saleAvailable)}</dd></div>
        <div><dt>현금자산</dt><dd>${won(m.cash)}</dd></div>
        <div><dt>연동 대출</dt><dd>${won(m.loan)}</dd></div>
        <div><dt>이미 지급한 금액</dt><dd>${won(m.paidPurchase + m.paidExpenses)}</dd></div>
      </dl>
    </section>
    <section class="asset-card"><div class="asset-flex"><h2>다가오는 일정</h2>${button('전체 일정', 'tab', 4)}</div>
      ${schedule(upcoming)}
    </section>
  </div>
  ${notes.length ? `<details class="asset-notice"><summary>확인 필요 ${notes.length}건</summary><ul>${notes.map(note => `<li>${escape(note)}</li>`).join('')}</ul></details>` : ''}`;
}

function property() {
  const m = project(plan, activeScenario());
  const p = plan.property;
  return `<div class="asset-flex"><h1>부동산</h1></div>
  <div class="asset-grid">${card('순매도대금', m.saleNet)}${card('매도 실수령', m.paidSales)}${card('매수 실지급', m.paidPurchase)}</div>
  <details class="asset-card asset-editor"><summary>거래 금액 수정</summary>
  ${form('property', [money('매도 계약가', 'sale', p.sale), money('기존 대출 상환액', 'debt', p.debt),
    money('매도 중개보수', 'saleFee', p.saleFee), money('매도 기타 공제', 'saleOther', p.saleOther),
    money('이미 사용한 매도대금', 'saleConsumed', p.saleConsumed), money('매수 계약가', 'purchase', p.purchase)].join(''))}
  <small>이미 지급한 비용에 쓴 매도대금은 ‘이미 사용한 매도대금’에 입력하세요.</small></details>
  <section class="asset-card"><h2>계약금·중도금·잔금</h2>
  ${rows('payment', plan.payments, r => `${escape(r.side)} · ${escape(r.stage)} · ${escape(r.label)} — ${amounts(r.paid, r.amount)}`,
    r => select('거래 구분', 'side', ['매수', '매도'], r.side) + select('단계', 'stage', stages, r.stage) + label(r) +
      money('총 예정액', 'amount', r.amount) + money('실지급·실수령', 'paid', r.paid) + date(r), '일정 추가')}</section>`;
}

function cash() {
  const s = activeScenario();
  return `<h1>현금자산</h1>
  <div class="asset-grid">${plan.scenarios.map((item, i) => {
    const m = project(plan, item);
    return `<article class="asset-card"><h3>${escape(item.name)}</h3><strong class="asset-number">${won(m.cash)}</strong><p>대출 전 필요액 ${won(m.needed)}</p>${i === active ? pill('편집 중') : button('선택', 'scenario', i)}</article>`;
  }).join('')}</div>
  <section class="asset-card"><div class="asset-flex"><h2>자금 계획 편집</h2><div class="asset-flex">${button('빈 시나리오 추가', 'add-scenario')} ${button('현재 시나리오 복제', 'copy-scenario')}</div></div>
    ${form('scenario', field('계획 이름', 'name', s.name, 'text', 'required maxlength="60"'), plan.scenarios.length > 1)}
    <p class="asset-muted">현재 남은 현금과 이사에 사용할 처분 예상액을 입력하세요. 매도대금이 들어 있는 계좌는 분리하거나 ‘매도대금 포함’으로 표시하세요.</p>
    ${rows('cash', s.cash, r => `${escape(r.label)} · ${escape(r.source)} — ${won(r.amount)}`,
      r => label(r) + select('자금 출처', 'source', cashSources, r.source) + money('가용 예상액', 'amount', r.amount) + date(r), '자산 추가')}
  </section>`;
}

function budgetBar(label, value, budget, type) {
  const ratio = budget > 0 ? value / budget * 100 : null;
  return `<div class="asset-budget-line ${type}">
    <div class="asset-flex"><span>${label}</span><strong>${won(value)}</strong></div>
    ${ratio === null ? '' : `<div class="asset-budget-meter"><progress max="100" value="${Math.min(ratio, 100)}" aria-label="${label}의 예산 대비 비율" aria-valuetext="${Math.round(ratio)}%"></progress><small>${Math.round(ratio)}%</small></div>`}
  </div>`;
}

function budget() {
  const purchase = plan.property.purchase;
  const groups = categories.map(name => {
    const items = plan.expenses.filter(row => row.category === name);
    const budget = sum(items, row => row.budget);
    const quotes = items.filter(row => row.forecast != null && !row.rate);
    const paid = sum(items, row => row.paid);
    return `<article class="asset-card asset-budget-group">
      <div class="asset-flex"><h3>${name}</h3><span class="asset-muted">예산 <strong>${won(budget)}</strong></span></div>
      ${quotes.length ? budgetBar('계약·견적금액', sum(quotes, row => row.forecast), budget, 'quoted') : '<p class="asset-muted">등록된 계약·견적금액 없음</p>'}
      ${budgetBar('실제 지급액', paid, budget, 'paid')}
    </article>`;
  });
  return `<h1>이사·인테리어 예산</h1>
    <div class="asset-grid asset-budgets">${groups.join('')}</div>
    <section class="asset-card"><h2>비용 상세</h2>
    ${rows('expense', plan.expenses, r => `${escape(r.category)} · ${escape(r.label)} — ${amounts(r.paid, expenseTotal(r, purchase))}`,
      r => select('분류', 'category', categories, r.category) + label(r) + money('예산', 'budget', r.budget) +
        money('계약·견적금액 (선택)', 'forecast', r.forecast, true) +
        field('매수가 대비 비율 (%)', 'rate', r.rate || '', 'number', 'min="0" max="100" step="0.0001" inputmode="decimal"') +
        money('실제 지급액', 'paid', r.paid) + date(r), '비용 추가')}
    <small>계약·견적금액은 기존 예상 총비용 항목입니다. 비율을 입력한 비용은 기존 방식대로 매수가에 비율을 적용합니다.</small></section>`;
}

function schedule(items) {
  if (!items.length) return '<p class="asset-muted">표시할 일정이 없습니다.</p>';
  return `<ul class="asset-schedule">${items.map(r => `<li><div class="asset-flex"><strong>${escape(r.side)} · ${escape(r.label)}</strong>${pill(escape(r.date || '일정 미정'))}</div><small>${amounts(r.paid, r.amount)}</small></li>`).join('')}</ul>`;
}

function schedulePage() {
  const events = timeline(plan);
  return `<h1>지급·수령 일정</h1>
  <section class="asset-card"><h2>남은 일정</h2>${schedule(events.filter(r => r.amount > r.paid))}</section>
  <section class="asset-card"><h2>완료 내역</h2>${schedule(events.filter(r => r.paid > 0))}</section>`;
}

function loan() {
  const s = activeScenario();
  const m = project(plan, s);
  const quote = s.loan ? simulate(s.loan) : null;
  return `<div class="asset-flex"><h1>대출 계산기</h1>${select('자금 계획', 'active', plan.scenarios.map(item => item.name), active, true)}</div>
    <div class="asset-grid">${card('대출 전 필요액', m.needed)}${card('조달 대출 합계', m.loan, '은행 + 회사 대출 원금')}${card(m.balance < 0 ? '조달 후 부족액' : '조달 후 여유', Math.abs(m.balance))}</div>
    <section class="asset-card"><h2>대출 계산기 연결</h2>
      ${quote ? `<p><strong>${escape(s.loan.name)}</strong> · 첫 달 정기 납입 ${won(quote.phases.initial.regular)} · 최대 정기 납입 ${won(quote.maxRegular.amount)}</p>${button('연결 해제', 'unlink')}` : '<p>연결한 대출안이 없습니다.</p>'}
      ${draftLoan ? `<div class="asset-notice"><p>${escape(draftLoan.name)} · 신규 조달 ${won(draftLoan.bank.amount + draftLoan.company.amount)}</p>${button('현재 자금 시나리오에 적용', 'link')}</div>` : ''}
      ${demo ? button('예시 대출안 적용', 'demo-loan') : '<p><a href="./index.html">기존 대출 계산기 열기</a></p>'}
      <small>자동차 대출은 상환 부담에만 반영합니다. 계산기 조건이 바뀌면 다시 가져와 적용하세요.</small>
    </section>`;
}

const screens = [dashboard, property, cash, budget, schedulePage, loan];
function render() {
  $('asset-tabs').innerHTML = tabs.map((name, i) => `<button type="button" data-action="tab" data-key="${i}" aria-pressed="${i === section}">${name}</button>`).join('');
  page.innerHTML = ready ? screens[section]() : '<p>공유 자금 계획을 불러오는 중입니다.</p>';
  updateButtons();
}

const collections = {payment: () => plan.payments, expense: () => plan.expenses, cash: () => activeScenario().cash};
const defaults = {
  payment: {side: '매수', stage: '잔금', label: '', amount: 0, paid: 0, date: ''},
  expense: {category: '거래비용', label: '', budget: 0, forecast: null, rate: 0, paid: 0, date: ''},
  cash: {label: '', source: '중복 여부 확인 중', amount: 0, date: ''}
};

function updateButtons() {
  $('asset-save').disabled = !ready || !dirty || pending;
  $('asset-reload').disabled = pending;
}

function markDirty() {
  dirty = true;
  status.textContent = demo ? '예시 화면에서 변경했습니다.' : '변경사항이 있습니다. 공유 저장을 눌러 반영하세요.';
  render();
}

function hasUnapplied() {
  return Array.from(page.querySelectorAll('form')).some(f => f.dataset.changed);
}

function discardUnapplied() {
  return !hasUnapplied() || confirm('아직 반영하지 않은 입력을 버릴까요?');
}

page.addEventListener('input', event => {
  formatMoneyInput(event);
  if (event.target.matches('input[data-money]')) event.target.setCustomValidity('');
  if (event.target.form) event.target.form.dataset.changed = '1';
});

page.addEventListener('submit', event => {
  event.preventDefault();
  const f = event.target;
  const kind = f.dataset.form;
  if (pending) return;
  const open = [...page.querySelectorAll('details')].indexOf(f.closest('details'));
  if ([...page.querySelectorAll('form[data-changed]')].some(other => other !== f) &&
      !confirm('다른 항목의 반영하지 않은 입력을 버릴까요?')) return;
  const data = Object.fromEntries(new FormData(f));
  for (const input of f.querySelectorAll('input[data-money]')) {
    const raw = input.value.normalize('NFKC').replace(/[,\s]/g, '');
    if (!/^\d*$/.test(raw) || Number(raw) > 1000000000000 || (!raw && input.required)) {
      input.setCustomValidity('0원 이상 1조원 이하의 금액을 숫자로 입력하세요.');
      input.reportValidity();
      return;
    }
    data[input.name] = raw === '' ? null : Number(raw);
  }
  for (const input of f.querySelectorAll('input[type=number]')) {
    data[input.name] = input.name === 'forecast' && !input.value ? null : Number(input.value);
  }
  if (kind === 'property') plan.property = data;
  else if (kind === 'scenario') activeScenario().name = data.name.trim() || '시나리오';
  else collections[kind]()[Number(f.dataset.key)] = data;
  markDirty();
  if (open >= 0) page.querySelectorAll('details')[open].open = true;
});

page.addEventListener('change', event => {
  if (event.target.name === 'active') {
    active = Number(event.target.value);
    render();
  }
});

$('asset-app').addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (!button || !ready || pending) return;
  const {action, key} = button.dataset;
  const index = Number(key);
  if (!discardUnapplied()) return;
  if (action === 'tab' || action === 'scenario') {
    if (action === 'tab') section = index;
    else active = index;
    render();
    return;
  }
  if (action === 'add-scenario' || action === 'copy-scenario') {
    const item = action === 'copy-scenario' ? structuredClone(activeScenario()) : {name: '새 시나리오', cash: [], loan: null};
    if (action === 'copy-scenario') item.name = item.name.slice(0, 54) + ' 복제';
    plan.scenarios.push(item);
    active = plan.scenarios.length - 1;
  } else if (action === 'remove-scenario') {
    if (!confirm('현재 시나리오를 삭제할까요?')) return;
    plan.scenarios.splice(active, 1);
    active = 0;
  } else if (action.startsWith('add-')) {
    const kind = action.slice(4);
    collections[kind]().push({...defaults[kind]});
  } else if (action.startsWith('remove-')) {
    if (!confirm('이 항목을 삭제할까요?')) return;
    collections[action.slice(7)]().splice(index, 1);
  } else if (action === 'link') {
    activeScenario().loan = draftLoan;
    draftLoan = null;
    sessionStorage.removeItem('asset-funding-draft');
  } else if (action === 'unlink') {
    activeScenario().loan = null;
  } else if (action === 'demo-loan') {
    activeScenario().loan = {name: '검토용 조달안', bank: {amount: 220000000, rate: 4.3, postRate: 4.3, fixedYears: 5, termYears: 30},
      company: {amount: 40000000, graceMonths: 12, installmentMonths: 120, lumpAmount: 0, lumpMonth: 0, lumpMode: 'exclude'},
      car: {enabled: false}};
  }
  markDirty();
});

async function load() {
  pending = true;
  updateButtons();
  const {data, error} = await db.from('household_asset_plan').select('plan, revision').eq('id', 1).maybeSingle();
  pending = false;
  if (error || !data) {
    status.textContent = error ? '공유 계획을 읽지 못했습니다. 다시 시도하세요.' : '이 계정에 공유 계획 접근 권한이 없습니다.';
    if (!ready) page.innerHTML = '';
    updateButtons();
    return;
  }
  plan = data.plan;
  revision = data.revision;
  active = Math.min(active, plan.scenarios.length - 1);
  dirty = false;
  ready = true;
  status.textContent = '공유 계획을 불러왔습니다.';
  render();
}

$('asset-reload').onclick = () => {
  if ((dirty || hasUnapplied()) && !confirm('저장하지 않은 변경을 버리고 다시 불러올까요?')) return;
  void load();
};

$('asset-save').onclick = async () => {
  if (hasUnapplied()) {
    status.textContent = '편집 중인 항목의 반영 버튼을 먼저 누르세요.';
    return;
  }
  if ([...plan.payments, ...plan.expenses, ...plan.scenarios.flatMap(s => s.cash)].some(r => !r.label.trim())) {
    status.textContent = '이름을 입력하지 않은 항목이 있습니다.';
    return;
  }
  pending = true;
  updateButtons();
  page.inert = true;
  status.textContent = '저장 중…';
  const {data, error} = await db.from('household_asset_plan').update({plan, revision: revision + 1})
    .eq('id', 1).eq('revision', revision).select('revision').maybeSingle();
  pending = false;
  page.inert = false;
  if (error) status.textContent = '저장에 실패했습니다. 입력 내용을 유지합니다.';
  else if (!data) status.textContent = '다른 계정이 먼저 저장했습니다. 현재 입력을 확인한 뒤 최신 계획을 다시 불러오세요.';
  else {
    revision = data.revision;
    dirty = false;
    status.textContent = '공유 저장 완료';
  }
  updateButtons();
};

window.addEventListener('beforeunload', event => {
  if (!demo && (dirty || hasUnapplied())) {
    event.preventDefault();
    event.returnValue = '';
  }
});

async function start() {
  if (demo) {
    const {demoPlan} = await import('./asset-demo.js');
    plan = demoPlan();
    $('asset-account').innerHTML = pill('가상 데이터 · 검토용');
    $('asset-savebar').hidden = true;
  } else {
    ({auth: db} = await import('./supabase-client.js'));
    const {data: {user}} = await db.auth.getUser();
    if (!user) {
      $('asset-login').hidden = false;
      $('asset-login-form').onsubmit = async event => {
        event.preventDefault();
        const form = event.target;
        const data = new FormData(form);
        const message = $('asset-login-status');
        const submit = form.querySelector('button');
        submit.disabled = true;
        message.textContent = '로그인 중…';
        const {error} = await db.auth.signInWithPassword({email: data.get('email'), password: data.get('password')});
        form.elements.password.value = '';
        submit.disabled = false;
        if (error) message.textContent = '로그인 정보를 확인하세요.';
        else location.reload();
      };
      return;
    }
    if (params.has('funding')) {
      try { draftLoan = JSON.parse(sessionStorage.getItem('asset-funding-draft')); } catch { draftLoan = null; }
    }
    const logout = document.createElement('button');
    logout.textContent = '로그아웃';
    logout.onclick = async () => {
      if ((dirty || hasUnapplied()) && !confirm('저장하지 않은 변경이 있습니다. 로그아웃할까요?')) return;
      const {error} = await db.auth.signOut();
      if (error) { status.textContent = '로그아웃에 실패했습니다.'; return; }
      dirty = false;
      page.replaceChildren();
      sessionStorage.removeItem('asset-funding-draft');
      location.href = './assets.html';
    };
    $('asset-account').append(logout);
  }
  $('asset-app').hidden = false;
  render();
  if (!demo) await load();
}

start().catch(() => {
  $('asset-login').hidden = false;
  $('asset-login-form').hidden = true;
  $('asset-login-status').textContent = '연결을 시작하지 못했습니다. 페이지를 새로고침하세요.';
});
