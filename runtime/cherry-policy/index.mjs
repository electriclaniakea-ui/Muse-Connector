import {evaluateCommandPolicy} from './src/policyEvaluator.ts';
export async function assess(command){
  const {effect,revision,hits}=await evaluateCommandPolicy({command,dialect:'powershell'});
  return {effect,revision,rules:hits.map(h=>h.ruleId)};
}
