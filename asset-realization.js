import {left,newId,sum,todaySeoul} from './asset-model.js';

const active = asset => (asset.realizations ?? []).filter(entry => !entry.cancelled);
export const cashRealized = asset => asset.actual + sum(active(asset),row=>row.received);
export const remainingRealization = asset => left(left(asset.forecast,asset.actual),sum(active(asset),row=>row.planned));
const maxMoney = 1e12;
const isCash = asset => asset?.source === '보유 현금' && !asset.archived;
export const balanceChanged = asset => { asset.cashBalanceVersion = newId(); };
const fullDate = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date;
const positive = value => Number.isSafeInteger(value) && value > 0 && value <= maxMoney;

export const realizationHistory = plan => JSON.stringify(plan.assets.filter(a=>a.realizations?.length)
  .map(a=>[a.id,a.realizations.map(entry=>Object.entries(entry).sort(([a],[b])=>a.localeCompare(b)))])
  .sort(([a],[b])=>a.localeCompare(b)));

export function canReverseCredit(plan,entry) {
  if (!entry.credited) return true;
  const account = plan.assets.find(a=>a.id===entry.accountId);
  return isCash(account) && account.cashBalanceVersion === entry.creditVersion &&
    account.value === entry.resultingBalance;
}

export function applyRealization(plan, assetId, input, today=todaySeoul()) {
  const next = structuredClone(plan);
  const asset = next.assets.find(row=>row.id===assetId);
  if (asset?.source !== '현금화' || asset.archived) throw Error('이 자산의 현금화 내역을 편집할 수 없습니다.');
  const entries = asset.realizations ??= [];
  const prior = input.id ? entries.find(row=>row.id===input.id && !row.cancelled) : null;
  if (input.id && !prior) throw Error('이미 취소되었거나 없는 내역입니다.');
  if (input.cancel && !prior) throw Error('취소할 내역을 선택하세요.');

  const capacity = remainingRealization(asset) + (prior?.planned ?? 0);
  const planned = input.mode === 'full' ? (prior?.mode === 'full' ? prior.planned : capacity) : input.planned;
  if (!input.cancel && (!positive(planned) || planned > capacity || !positive(input.received))) {
    throw Error('현금화 계획금액은 남은 계획 범위에서, 실제 수령금액은 0원보다 크게 입력하세요.');
  }
  if (!input.cancel && (!fullDate(input.date) || input.date > today)) {
    throw Error('사용 가능한 입금의 실제 입금일은 오늘 또는 이전 날짜로 입력하세요.');
  }

  // Metadata-only edits preserve the original credit and its rollback guard.
  const sameCredit = prior && !input.cancel && prior.accountId===input.accountId &&
    prior.received===input.received && prior.included===input.included;
  const needsReversal = prior && prior.credited && !sameCredit && !input.keepBalance;
  if (needsReversal && !canReverseCredit(next,prior)) {
    throw Error('입금 처리 이후 계좌 잔액이 바뀌었습니다. 현재 잔액을 유지하여 이력만 변경하세요.');
  }
  if (input.keepBalance && !input.cancel && !input.included && !sameCredit) {
    throw Error('현재 잔액을 유지할 때는 이미 잔액에 반영된 입금으로 기록하세요.');
  }
  if (needsReversal) {
    const old = next.assets.find(row=>row.id===prior.accountId);
    old.value -= prior.credited;
    balanceChanged(old);
  }
  if (input.cancel) {
    prior.cancelled = true;
    prior.cancelledAt = today;
    return next;
  }

  let account = next.assets.find(row=>row.id===input.accountId);
  if (!account && input.newAccount?.trim() && !input.included) {
    account = {id:newId(),label:input.newAccount.trim().slice(0,200),source:'보유 현금',type:'예금',value:0,
      forecast:0,actual:0,overlap:0,date:'',actualDate:'',note:''};
    next.assets.push(account);
    for (const scenario of next.scenarios) scenario.uses[account.id] = {mode:'전액 사용',amount:0};
  }
  if (!isCash(account)) throw Error('입금된 현금 계좌를 선택하세요. 신규 계좌에는 이번 입금액만 등록합니다.');
  const credited = sameCredit ? prior.credited : input.included ? 0 : input.received;
  if (!sameCredit && credited) {
    if (account.value + credited > maxMoney) throw Error('입금 후 계좌 잔액이 입력 한도를 넘습니다.');
    account.value += credited;
    balanceChanged(account);
  }
  const record = {id:prior?.id ?? newId(),mode:input.mode,planned,received:input.received,date:input.date,accountId:account.id,
    accountLabel:account.label,included:input.included,credited,note:(input.note??'').trim().slice(0,200)};
  if (credited) {
    record.creditVersion = sameCredit ? prior.creditVersion : account.cashBalanceVersion;
    record.resultingBalance = sameCredit ? prior.resultingBalance : account.value;
  }
  if (prior) entries[entries.indexOf(prior)] = record;
  else entries.push(record);
  return next;
}
