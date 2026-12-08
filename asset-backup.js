import {assetSources, categories, stages, normalizePlan} from './asset-model.js';

export const assetBackupFormat = 'household-asset-plan';
export const loanStorageKeys = ['loan-pages-v1', 'loan-pages-v1-sets'];

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const numeric = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1e12;
const string = value => typeof value === 'string';
const optional = (value, check) => value == null || check(value);
const dateField = value => optional(value, date => date === '' || /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date);
const fields = (row, keys, check = numeric) => keys.every(key => check(row[key]));
const rows = (list, check) => Array.isArray(list) && list.every(row => object(row) && string(row.id) && row.id && check(row)) &&
  new Set(list.map(row => row.id)).size === list.length;
const timing = row => dateField(row.date) && dateField(row.actualDate) && [undefined,'','예','아니오'].includes(row.closingDue);

function safeJson(value, depth = 0) {
  if (depth > 24) return false;
  if (!value || typeof value !== 'object') return true;
  return Object.keys(value).every(key => !['__proto__','constructor','prototype'].includes(key) && safeJson(value[key],depth+1));
}

function validLoan(loan) {
  return object(loan) && string(loan.name) && object(loan.bank) && object(loan.company) && object(loan.car) &&
    fields(loan.bank,['amount','rate','postRate','fixedYears','termYears']) &&
    fields(loan.bank,['rate','postRate'],rate => rate <= 30) &&
    fields(loan.bank,['fixedYears','termYears'],Number.isInteger) &&
    loan.bank.termYears >= 1 && loan.bank.termYears <= 50 && loan.bank.fixedYears >= 1 && loan.bank.fixedYears <= loan.bank.termYears &&
    fields(loan.company,['amount','graceMonths','installmentMonths','lumpAmount','lumpMonth']) &&
    fields(loan.company,['graceMonths','installmentMonths','lumpMonth'],Number.isInteger) &&
    loan.company.lumpMonth <= 600 &&
    loan.company.lumpAmount <= loan.company.amount &&
    (!loan.company.lumpAmount || loan.company.lumpMonth >= 1) &&
    !(loan.company.lumpMode === 'reduce' && loan.company.lumpAmount > 0 &&
      loan.company.lumpMonth > loan.company.graceMonths + loan.company.installmentMonths) &&
    loan.company.installmentMonths >= 1 && loan.company.installmentMonths <= 600 && loan.company.graceMonths <= 600 &&
    ['exclude','reduce'].includes(loan.company.lumpMode) &&
    typeof loan.car.enabled === 'boolean' && (!loan.car.enabled || fields(loan.car,['balance','rate','months']) &&
      loan.car.rate <= 30 && Number.isInteger(loan.car.months) && loan.car.months >= 1 && loan.car.months <= 360);
}

const validRealization = row => ['partial','full'].includes(row.mode) &&
  fields(row,['planned','received','credited']) && row.planned>0 && row.received>0 && [0,row.received].includes(row.credited) &&
  string(row.accountId) && string(row.accountLabel) && string(row.note) && typeof row.included==='boolean' &&
  !!row.date && dateField(row.date) && optional(row.cancelledAt,dateField) &&
  optional(row.cancelled,v=>typeof v==='boolean') &&
  (!row.credited || (string(row.creditVersion) && numeric(row.resultingBalance)));

function validPlan(plan) {
  if (!object(plan) || plan.version !== 2 || !object(plan.property) || !object(plan.categoryBudgets) ||
      !optional(plan.reserve,numeric) || !Array.isArray(plan.notes) || !plan.notes.every(string)) return false;
  if (![undefined,3].includes(plan.calculationVersion) || !optional(plan.cashConfirmedAt,dateField) ||
      !optional(plan.cashNeedsReview,v=>typeof v==='boolean')) return false;
  if (!optional(plan.cashReviewReasons,v=>Array.isArray(v)&&v.every(string))) return false;
  const p = plan.property;
  return fields(p,['sale','purchase','debt','saleFee','saleOther','saleConsumed','refund','debtPaid','saleFeePaid','saleOtherPaid','refundPaid']) &&
    dateField(p.settlementDate) && dateField(p.refundDate) && Object.values(plan.categoryBudgets).every(numeric) &&
    rows(plan.assets,row => string(row.label) && assetSources.includes(row.source) &&
      fields(row,['value','forecast','actual','overlap']) && optional(row.saleOverlap,numeric) && optional(row.cashBalanceVersion,string) &&
      optional(row.realizations,list=>rows(list,validRealization)) && optional(row.archived,v=>typeof v==='boolean') && timing(row)) &&
    rows(plan.payments,row => string(row.label) && ['매수','매도'].includes(row.side) && stages.includes(row.stage) &&
      fields(row,['amount','paid']) && timing(row)) &&
    rows(plan.expenses,row => string(row.label) && [...categories,'예비비'].includes(row.category) &&
      ['',...categories,undefined].includes(row.budgetGroup) && fields(row,['budget','paid','rate']) &&
      optional(row.contract,numeric) && optional(row.forecast,numeric) && optional(row.amount,numeric) &&
      optional(row.note,string) && optional(row.costStatus,v=>['예상','확정'].includes(v)) &&
      optional(row.archived,v=>typeof v==='boolean') && timing(row) &&
      rows(row.installments,item => string(item.label) && fields(item,['amount','paid']) && optional(item.cancelledAmount,numeric) && timing(item))) &&
    rows(plan.scenarios,row => string(row.name) && object(row.uses) && optional(row.loan,validLoan) &&
      fields(row,['bankPrincipal','companyPrincipal','bankReceived','companyReceived'],value => optional(value,numeric)) &&
      fields(row,['loanDate','bankLoanDate','companyLoanDate','bankActualDate','companyActualDate'],dateField) &&
      Object.values(row.uses).every(use => object(use) && ['전액 사용','일부 사용','미사용'].includes(use.mode) &&
        numeric(use.amount) && dateField(use.legacyDate))) && plan.scenarios.length > 0;
}

function validCalculator(calculator) {
  return object(calculator) &&
    optional(calculator.list,list => Array.isArray(list) && list.length >= 1 && list.length <= 6 && list.every(validLoan)) &&
    optional(calculator.sets,sets => Array.isArray(sets) && sets.every(row => object(row) && string(row.name) &&
      Array.isArray(row.list) && row.list.length >= 1 && row.list.length <= 6 && row.list.every(validLoan)));
}

export function encodeAssetBackup(plan, demo, calculator) {
  return JSON.stringify({format:assetBackupFormat,version:1,mode:demo ? 'review' : 'family',
    plan,...(demo ? {} : {calculator})},null,2);
}

export function decodeAssetBackup(raw, demo) {
  const data = JSON.parse(raw);
  if (!object(data) || data.format !== assetBackupFormat || data.version !== 1 ||
      data.mode !== (demo ? 'review' : 'family') || !safeJson(data) ||
      !validPlan(data.plan) || (demo ? 'calculator' in data : !optional(data.calculator,validCalculator))) {
    throw new Error('Invalid or incompatible backup');
  }
  return {plan:normalizePlan(data.plan),calculator: data.calculator};
}
