import {emptyPlan} from './asset-model.js';
// Fictional sample only; private acceptance amounts are not published.
export function previewPlan(){
  const p=emptyPlan();p.calculationVersion=3;p.cashConfirmedAt='2026-12-01';p.cashNeedsReview=false;
  Object.assign(p.property,{sale:400000000,purchase:650000000,debt:180000000,saleFee:1800000,refund:150000,settlementDate:'2027-01-20',refundDate:'2027-01-20'});
  p.payments=[['s1','매도','계약금',40000000,40000000,'2026-11-15'],['s2','매도','잔금',360000000,0,'2027-01-20'],['b1','매수','계약금',65000000,65000000,'2026-11-20'],['b2','매수','잔금',585000000,0,'2027-01-20']].map(([id,side,stage,amount,paid,date])=>({id,side,stage,label:stage,amount,paid,date,actualDate:paid?date:''}));
  p.assets=[{id:'a1',label:'생활 계좌',type:'예금',source:'보유 현금',value:45000000,forecast:0,actual:0,overlap:0,date:'',actualDate:'',note:''},{id:'a2',label:'매각 예정 금융자산',type:'국내주식',source:'현금화',value:30000000,forecast:20000000,actual:0,overlap:0,date:'2027-01-18',actualDate:'',note:''}];
  p.expenses=[['e1','거래비용','취득 관련 세금',19000000,0],['e2','거래비용','중개보수',3000000,0],['e3','인테리어','도배·바닥',12000000,2000000],['e4','이사','이사 비용',2000000,0]].map(([id,category,label,amount,paid])=>({id,category,label,amount,budget:amount,forecast:null,contract:null,rate:0,paid,installments:[],vendor:'',status:'검토 중',budgetGroup:'',date:category==='거래비용'?'2027-01-20':'2027-01-25',actualDate:paid?'2026-11-28':'',closingDue:category==='거래비용'?'예':'아니오'}));
  Object.assign(p.scenarios[0],{bankPrincipal:400000000,companyPrincipal:0,bankLoanDate:'2027-01-20',companyLoanDate:'',uses:{a1:{mode:'전액 사용',amount:0},a2:{mode:'전액 사용',amount:0}}});p.reserve=10000000;return p;
}
