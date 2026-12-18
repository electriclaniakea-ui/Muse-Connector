import {cherryDecision} from './cherry-client.mjs';

// Only Cherry decides smart-mode consent. Never rewrite the approved command.
export async function assessTerminal(command) {
  const {effect,revision,rules}=await cherryDecision(command);
  const detail=rules.join(', ') || (effect==='allow'?'未命中风险规则':effect==='deny'?'策略配置或解析器不可用':'分析不完整');
  return {effect,reason:'Cherry '+(revision??'CLI')+' · '+effect+' · '+detail};
}
