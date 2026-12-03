import test from 'node:test';
import assert from 'node:assert/strict';
import {previewPlan} from '../asset-preview.js';
import {project,normalizePlan,emptyPlan} from '../asset-model.js';
import {prepareCurrentPlan} from '../asset-current.js';
import {renderAssetView} from '../asset-view.js';

test('six approved views are pure across scenarios, missing cash and completed transactions',()=>{
  const p=previewPlan();
  const alternative=structuredClone(p.scenarios[0]);alternative.id='alternative';alternative.name='일부 사용';alternative.uses.a1={mode:'일부 사용',amount:7000000};alternative.bankReceived=100000000;p.scenarios.push(alternative);
  p.property.debtPaid=10000000;p.property.saleFeePaid=100000;p.property.refundPaid=50000;
  p.assets[1].actual=1000000;
  for(const plan of [p,prepareCurrentPlan(emptyPlan()),{...p,cashNeedsReview:true,cashConfirmedAt:''}]){
    const before=structuredClone(plan);
    for(const scenario of plan.scenarios){
      const calculations=project(plan,scenario);
      for(let menu=0;menu<6;menu++)for(const filter of ['upcoming','undated','done']){
        const html=renderAssetView(plan,scenario,menu,filter);
        assert.ok(!/NaN|undefined|null원/.test(html));
        assert.deepEqual(project(plan,scenario),calculations);
        assert.deepEqual(plan,before);
      }
    }
  }
});

test('view values use selected scenario, remaining settlements and existing budget fallback',()=>{
  const p=previewPlan();p.property.debtPaid=10000000;p.property.saleFeePaid=100000;p.property.refundPaid=50000;p.categoryBudgets.가전=3000000;
  const s=p.scenarios[0];s.uses.a1={mode:'일부 사용',amount:10000000};s.bankReceived=100000000;
  const x=project(p,s),html=renderAssetView(p,s,0);
  for(const value of [x.opening,x.incoming,x.outgoing,Math.abs(x.balance),x.loan,x.needed])assert.ok(html.includes(`data-amount="${value}"`),String(value));
  assert.ok(html.includes('1,700,000원')); // Remaining sale fee, not original total.
  assert.ok(html.includes('100,000원')); // Remaining refund.
  const cash=renderAssetView(p,s,2);assert.ok(cash.includes('일부 사용'));assert.ok(cash.includes('사용 예정 10,000,000원'));
  assert.ok(renderAssetView(p,s,3).includes('예산 반영'));
});

test('view safely escapes labels and notes; missing cash stays distinct from zero',()=>{
  const p=previewPlan();p.scenarios[0].name='<img src=x onerror=alert(1)>';p.expenses[2].label='<script>bad</script>';p.expenses[2].note='<img src=x>';
  const html=renderAssetView(p,p.scenarios[0],3);assert.ok(!html.includes('<script>'));assert.ok(!html.includes('<img src=x'));assert.ok(html.includes('&lt;script&gt;'));
  const empty=prepareCurrentPlan(emptyPlan());assert.ok(renderAssetView(empty,empty.scenarios[0],0).includes('현재 자금 미등록'));
});
