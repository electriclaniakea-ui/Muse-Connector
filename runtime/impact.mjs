const sensitive=/(隐私|机密|保密|密码|病历|身份证|薪资|工资|银行卡|财务|密钥|secret|password|credential|private|payroll|confidential|token|api[-_ ]?key)/i;
const config=/(^|[\\/])(agents|skill|claude|gemini|instructions|copilot-instructions|muse-guide|system|config|settings|requirements)([.-]|$)/i;

export const sensitivePath=name=>sensitive.test(name)||config.test(name)||/(^|[\\/\s])(?:\.env(?:\.|$)|\.ssh|\.aws|\.git[\\/]|\.npmrc)/i.test(name);
export function automatic(mode,{impact,sensitive=false,overLimit=false,trusted=false}){
  if(mode==='ask')return false;
  if(mode==='read')return impact==='inspect'&&!sensitive;
  if(mode==='all')return impact!=='host'||trusted;
  if(mode!=='smart'||sensitive||overLimit)return false;
  return ['inspect','modify','compute'].includes(impact)||impact==='host'&&trusted;
}
