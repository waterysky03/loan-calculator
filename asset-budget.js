import {expenseTotal,expenseProjected,expensePaid,sum,left} from './asset-model.js';

// The unscheduled remainder stays in the funding plan; budgets are not spending.
export function budgetExpenseSummary(row,purchase,closing='') {
  const total=expenseTotal(row,purchase),projected=expenseProjected(row,purchase),paid=expensePaid(row);
  const scheduled=sum(row.installments,i=>i.amount),difference=total-row.paid-scheduled;
  const pending=row.archived?[]:row.installments.map(i=>({date:i.date,amount:left(i.amount,i.paid)}));
  const unscheduled=row.archived?0:left(projected-paid,sum(pending,i=>i.amount));
  pending.push({date:row.date,amount:unscheduled});
  return {total,projected,paid,scheduled,difference,unscheduled,unpaid:projected-paid,
    before:closing?sum(pending.filter(i=>i.date&&i.date<=closing),i=>i.amount):0,
    after:closing?sum(pending.filter(i=>i.date&&i.date>closing),i=>i.amount):0,
    undated:sum(pending.filter(i=>!i.date||!closing),i=>i.amount)};
}
