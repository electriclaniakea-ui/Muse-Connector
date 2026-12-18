import path from 'node:path';
import {createRequire} from 'node:module';
const assets=path.dirname(createRequire(import.meta.url).resolve('@vscode/tree-sitter-wasm'));
export const application={getPath:()=>assets};
export const loggerService={withContext:()=>({error:message=>console.error(message)})};
export const BUILTIN_AGENT_ROLE={assistant:'assistant',support:'support',doctor:'doctor'};
export const t=key=>key;
