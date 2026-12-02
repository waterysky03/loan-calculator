import {mergePlans} from './asset-save.js';
import {validateCurrentPlan,transactionFingerprint,cashReviewReasons} from './asset-current.js';
import {encodeAssetBackup,decodeAssetBackup} from './asset-backup.js';
export function createPlanSession(repository) {
  let base;
  return {
    async load(){base=await repository.read();return structuredClone(base.plan);},
    base(){return structuredClone(base);},
    async save(draft,choice) {
      for(let attempt=0;attempt<3;attempt++) {
        const remote=await repository.read();
        if(remote.plan.calculationVersion!==3)throw Error('계산 기준이 변경되었습니다. 새로고침하세요.');
        const merged=choice==='remote'?mergePlans(base.plan,remote.plan,draft):mergePlans(base.plan,draft,remote.plan);
        if(merged.conflicts.length&&!choice)return {conflicts:merged.conflicts};
        decodeAssetBackup(encodeAssetBackup(merged.plan,true),true);
        const errors=validateCurrentPlan(merged.plan);
        if(errors.length)throw Error(errors.join('\n'));
        // A concurrent receipt must never inherit a confirmation of an older balance.
        if(transactionFingerprint(merged.plan)!==transactionFingerprint(draft)) {
          merged.plan.cashNeedsReview=true;merged.plan.cashConfirmedAt='';
          merged.plan.cashReviewReasons=cashReviewReasons(draft,merged.plan).map(reason=>'다른 기기에서 '+reason);
        }
        const revision=await repository.write(merged.plan,remote.revision);
        if(revision===null)continue;
        base={plan:structuredClone(merged.plan),revision};
        return {plan:structuredClone(merged.plan),revision};
      }
      throw Error('다른 기기에서 수정 중입니다. 잠시 후 다시 저장하세요.');
    }
  };
}
