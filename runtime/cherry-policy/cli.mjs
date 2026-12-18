/** Local, one-request CLI. Input is data, never a script to evaluate. */
import {assess} from './index.mjs';
const parts=[];
for await(const bytes of process.stdin)parts.push(bytes);
const command=Buffer.concat(parts).toString('utf8');
if(!command||command.length>16000)throw Error('Invalid length');
process.stdout.write(JSON.stringify(await assess(command)));
