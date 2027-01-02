'use strict';
/**
 * Muse Connector 门卫（gateway）
 *
 * 作用：坐在 OpenCode serve（127.0.0.1:4096）前面，替它挡子弹。
 *   - 只放行白名单里的「方法 + 路径」，其余一律 403
 *   - 探活公开，设备同步独立认证，其余请求校验 Bearer token
 *   - 请求异步写入文件，避免控制台暂停时阻塞请求
 *
 * 设计原则：判定只发生在这里，不依赖 OpenCode 内部的 permission 规则。
 * 因为 permission 只作用于模型循环里的工具调用，HTTP 路由不受它约束。
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = __dirname;
const customSkills={items:[]};
let uiAttached=true;
let bindingsSignature='';
let catalogRevision=crypto.randomUUID();
let threadProbeUntil=0,deviceState=null;
const exchanges=new Map();
let peerWindow=0,peerCount=0;
function discovery(req,res,action){
  res.setHeader('Cache-Control','no-store');
  const login=req.headers['tailscale-user-login'],node=req.headers['x-muse-node'],nonce=req.headers['x-muse-nonce'];
  if(!process.connected||!deviceState?.automatic)return sendJson(res,404,{error:'disabled'});
  // The desktop checks Serve identity against the peer (tagged nodes
  // have no user login) and verifies the single-use HTTPS callback.
  if(!node||!nonce||!/^[a-f0-9]{48}$/.test(nonce))return sendJson(res,403,{error:'denied'});
  if(Date.now()>peerWindow){peerWindow=Date.now()+60000;peerCount=0}
  if(++peerCount>120||exchanges.size>=24)return sendJson(res,429,{error:'busy'});
  const peerRequest=crypto.randomUUID();
  const timer=setTimeout(()=>{exchanges.delete(peerRequest);sendJson(res,503,{error:'timeout'})},10000);
  exchanges.set(peerRequest,reply=>{
    clearTimeout(timer);exchanges.delete(peerRequest);
    if(!reply||!deviceState?.automatic)return sendJson(res,403,{error:'denied'});
    sendJson(res,200,reply);
  });
  process.send({peerRequest,discovery:{action,node,nonce,login}});
}
function exchange(req,res){
  res.setHeader('Cache-Control','no-store');
  if(!deviceState||deviceState.automatic||!process.connected)return sendJson(res,404,{error:'disabled'});
  if(Date.now()>peerWindow){peerWindow=Date.now()+60000;peerCount=0}
  if(++peerCount>60||exchanges.size>=8)return sendJson(res,429,{error:'busy'});
  let packet='';
  req.setTimeout(10000,()=>req.destroy());
  req.setEncoding('ascii');
  req.on('error',()=>{});
  req.on('data',chunk=>{packet+=chunk;if(packet.length>1572864)req.destroy()});
  req.on('end',()=>{
    if(!process.connected||!deviceState||packet.length>1572864)return res.end();
    const peerRequest=crypto.randomUUID();
    const timer=setTimeout(()=>{exchanges.delete(peerRequest);res.writeHead(503);res.end()},8000);
    exchanges.set(peerRequest,reply=>{
      clearTimeout(timer);exchanges.delete(peerRequest);
      res.writeHead(reply?200:403,{'Content-Type':'text/plain'});res.end(reply||'');
    });
    process.send({peerRequest,packet});
  });
}
const mcpConfig=process.send&&process.argv.includes('--desktop-mcp')
  ?new Promise(resolve=>process.once('message',m=>{uiAttached=m?.uiAttached!==false;deviceState=m?.deviceState||null;customSkills.items=m?.customSkills||[];resolve(m)})):Promise.resolve({});
let skills = process.argv.includes('--skills') ? import('../runtime/bridge.mjs').then(async m=>{
  const config=await mcpConfig;
  const notify=process.send?delivery=>process.connected&&process.send({delivery}):null;
  if(config?.project){
    const {residents}=await import('../runtime/residents.mjs');
    return residents(config.project,notify,process.env.MUSE_BACKUP);
  }
  return m.connect(process.argv.includes('--inbox'),notify,config?.servers||[],undefined,customSkills);
}).catch(()=>null) : null;
const direct = process.argv.includes('--direct');
const sample = path.join(process.env.LOCALAPPDATA, 'MuseConnector', 'direct-test.txt');
if (direct && !fs.existsSync(sample)) {
  fs.writeFileSync(sample, 'Muse-' + crypto.randomBytes(12).toString('hex'), {flag:'wx'});
}
const LISTEN = { host: '127.0.0.1', port: Number(process.env.GATEWAY_PORT || 4097) };
const UPSTREAM = { host: '127.0.0.1', port: Number(process.env.GATEWAY_UPSTREAM_PORT || 4096) };

const MAX_BODY = 16 * 1024 * 1024;

const HASH_FILE = path.join(process.env.LOCALAPPDATA, 'MuseConnector', 'token.sha256');
const LOG_DIR = path.join(ROOT, 'logs');

// ---------- 规则表 ----------
// 显式拒绝表：先匹配这里，命中即 403，并在日志里写明原因（便于审计）
const DENY = [
  { id: 'api-v2', re: /^\/api\// },                       // 直接读文件 / 直接执行那一整套
  { id: 'shell', re: /^\/session\/[^/]+\/shell$/ },        // 直接跑命令
  { id: 'command', re: /^\/session\/[^/]+\/command$/ },    // 斜杠命令
  { id: 'tui', re: /^\/tui\// },                           // 本地界面通道
  { id: 'pty', re: /^\/pty/ },                             // 伪终端
  { id: 'doc', re: /^\/doc$/ },                            // 接口全图，不必外露
  { id: 'dispose', re: /^\/global\/dispose$|^\/instance\/dispose$/ },
  { id: 'upgrade', re: /^\/global\/upgrade$/ },
  { id: 'workspace', re: /^\/experimental\/workspace/ },
  { id: 'revert', re: /^\/session\/[^/]+\/(fork|share|summarize|init)$/ },
  // 审批：远程只能看，不能批。批只能在本机（浏览器 / TUI）做，
  // 否则「本地弹窗确认」就只是个摆设——拿到 token 的一方自己就把自己批了。
  { id: 'perm-reply', re: /^\/permission\/[^/]+\/reply$/ },
  { id: 'perm-reply-session', re: /^\/session\/[^/]+\/permissions\/[^/]+$/ },
];

// 放行表：方法 + 精确路径正则
const ALLOW = [
  { id: 'ping', method: 'GET', re: /^\/gw\/ping$/ },
  { id: 'health', method: 'GET', re: /^\/global\/health$/ },
  { id: 'tool-ids', method: 'GET', re: /^\/experimental\/tool\/ids$/ },
  { id: 'tool-list', method: 'GET', re: /^\/experimental\/tool$/ },
  { id: 'session-new', method: 'POST', re: /^\/session$/ },
  { id: 'msg-send', method: 'POST', re: /^\/session\/[^/]+\/message$/ },
  { id: 'msg-read', method: 'GET', re: /^\/session\/[^/]+\/message$/ },
  { id: 'msg-async', method: 'POST', re: /^\/session\/[^/]+\/prompt_async$/ },
  { id: 'diff', method: 'GET', re: /^\/session\/[^/]+\/diff$/ },
  { id: 'abort', method: 'POST', re: /^\/session\/[^/]+\/abort$/ },
  // 只读：让 Muse 知道「有几条在等人批」，但不给批的权力
  { id: 'perm-list', method: 'GET', re: /^\/permission$/ },
];

function decide(method, pathname) {
  for (const rule of DENY) {
    if (rule.re.test(pathname)) return { ok: false, reason: 'denied_path', rule: rule.id };
  }
  for (const rule of ALLOW) {
    if (rule.method === method && rule.re.test(pathname)) return { ok: true, rule: rule.id };
  }
  return { ok: false, reason: 'not_in_allowlist', rule: '-' };
}

// ---------- 口令 ----------
const digest = fs.readFileSync(HASH_FILE, 'utf8').trim();
if (!/^[0-9a-f]{64}$/i.test(digest)) throw new Error('Invalid gateway token digest');
const expected = Buffer.from(digest, 'hex');
function tokenOk(header) {
  if (!header || typeof header !== 'string') return false;
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!m) return false;
  const a = crypto.createHash('sha256').update(m[1].trim()).digest();
  return crypto.timingSafeEqual(a, expected);
}

// ---------- 日志 ----------
function ensureLogDir() {
  if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
}
ensureLogDir();
function logLine(rec) {
  if (process.connected && rec.rule === 'skills') process.send(rec);
  const day = rec.t.slice(0, 10);
  fs.appendFile(path.join(LOG_DIR, `gateway-${day}.log`), JSON.stringify(rec) + '\n', () => {});
}

// ---------- 响应 ----------
function sendJson(res, code, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    ...(extraHeaders || {}),
  });
  res.end(body);
}

// ---------- 主流程 ----------
const server = http.createServer((req, res) => {
  const started = Date.now();
  let url;
  try { url = new URL(req.url, 'http://gateway.local'); }
  catch { return sendJson(res, 400, { error: 'invalid_url' }); }
  const pathname = url.pathname;
  const method = (req.method || 'GET').toUpperCase();

  let logged = false;
  const finish = (code, verdict, rule, reason, audit) => {
    if (logged) return;
    logged = true;
    logLine({
      t: new Date().toISOString(),
      method,projectKey:req.projectKey,
      path: pathname.startsWith('/v1/transfer/')?'/v1/transfer':pathname,
      status: code,
      ms: Date.now() - started,
      verdict,
      rule: rule || '-',
      reason: reason || '',
      audit,
    });
  };

  // Keep accepted jobs running across UI restarts, but do not accept new work unattended.
  if(!uiAttached&&method==='POST')return sendJson(res,503,{error:'desktop_reconnecting'});
  // 1) 探活：不需要口令，返回信息尽量少
  if (method === 'GET' && pathname === '/gw/ping') {
    sendJson(res, 200, { ok: true, gateway: 'up', tokenRequired: true, upstream: `${UPSTREAM.host}:${UPSTREAM.port}` });
    return finish(200, 'allow', 'ping');
  }

  if(method==='GET'&&(req.url==='/v1/device-index'||req.url==='/v1/device-confirm'))
    return discovery(req,res,req.url.slice('/v1/device-'.length));
  // Group-authenticated encrypted metadata only, never forwarded to tools.
  if(method==='POST'&&req.url==='/v1/peer-sync')return exchange(req,res);
  // 2) 口令
  if (!tokenOk(req.headers['authorization'])) {
    sendJson(res, 401, { error: 'unauthorized', hint: 'need Authorization: Bearer <token>' }, { 'www-authenticate': 'Bearer' });
    return finish(401, 'deny', '-', 'no_token');
  }

  if (skills) {
    res.setHeader('Cache-Control','no-store');
    if(method==='GET'&&req.url==='/v1/workspace'){
      return deviceState?.workspace?sendJson(res,200,deviceState.workspace):sendJson(res,404,{error:'disabled'});
    }
    const target=req.headers['x-muse-device'];
    if((target&&target!==deviceState?.id)||(deviceState?.workspace&&method==='POST'&&target!==deviceState.id)){
      return sendJson(res,409,{error:'device_mismatch'});
    }
    if(method==='GET'&&req.url==='/v1/catalog/revision')
      return sendJson(res,200,{id:deviceState?.id,revision:catalogRevision});
    const readRevision=catalogRevision;
    // Observe field categories only. Never infer identity from a caller-supplied header.
    if(process.connected&&Date.now()<threadProbeUntil&&
       ((method==='GET'&&req.url==='/v1/catalog')||(method==='POST'&&req.url==='/v1/call'))){
      const keys=Object.keys(req.headers);
      process.send({threadProbe:{call:method==='POST',
        thread:keys.some(k=>/thread|conversation|side-?chat/i.test(k)),
        session:keys.some(k=>/session/i.test(k))}});
    }
    if(req.url.startsWith('/v1/transfer/')){
      const reject=code=>{
        if(!res.headersSent&&!res.destroyed)sendJson(res,code,{error:'transfer_failed'});
        else if(!res.writableEnded)res.destroy();
        finish(code,'deny','transfer');
      };
      if(resumeBridge)return reject(409);
      skills.then(bridge=>bridge.transfer(req,res))
        .then(ok=>ok?finish(200,'allow','transfer'):reject(403))
        .catch(error=>reject(error.code==='EEXIST'?409:422));
      return;
    }
    if(method==='POST'){
      const deadline=setTimeout(()=>req.destroy(),60000);
      req.once('close',()=>clearTimeout(deadline));
    }
    if(resumeBridge&&method==='POST'){sendJson(res,409,{error:'project_updating'});return}
    skills.then(bridge=>bridge.route(method,req.url,req))
      .catch(()=>[503,{error:'tool_unavailable'}])
      .then(([code,data])=>{
        let {audit,...response}=data;
        if(deviceState&&req.url==='/v1/catalog'&&code===200){
          response.revision=readRevision;
          response.device={id:deviceState.id,name:deviceState.name,requireTarget:!!deviceState.workspace};
          if(deviceState.workspace)response.instructions=(response.instructions||'')+
            ' 按当前旁聊单独选择执行设备，跨设备操作先核对目标 catalog 和项目授权。切换仅影响新请求；查询、取消、取回旧结果须使用提交时的设备、项目、connector_id 和任务 ID。';
        }
          const nonce=req.headers['x-muse-pair'];
          if(process.connected&&method==='GET'&&req.url==='/v1/catalog'&&code===200&&
             deviceState?.workspace&&target===deviceState.id&&response.tools?.length&&
             typeof nonce==='string'&&/^[a-f0-9]{32}$/.test(nonce)){
            res.once('finish',()=>{if(process.connected)process.send({pairReceipt:{nonce,device:target}})});
          }
          if(target&&req.url==='/v1/call'&&code===200){
            response.execution={deviceId:target,projectKey:req.projectKey};
          }
        if(data.tool&&!audit&&data.tool!=='task_status'){
          try{
            const task=JSON.parse(data.content[0].text);
            if(task.id&&task.state&&task.approvalReason){
              audit={decision:task.automatic?'automatic':task.state,reason:task.approvalReason.slice(0,1200)};
            }
          }catch{/* Some tools return plain text. */}
        }
        sendJson(res,code,response);
        finish(code,code===200?'allow':'deny','skills',data.tool||'',audit);
      });
    return;
  }
  if (direct) {
    res.setHeader('Cache-Control', 'no-store');
    if (method !== 'GET' || req.url !== '/direct/read') {
      sendJson(res, 403, {error:'direct_read_only'});
      return finish(403, 'deny', 'direct-only');
    }
    try {
      const file = fs.lstatSync(sample);
      if (!file.isFile() || file.size > 256) throw Error();
      const content = fs.readFileSync(sample, 'utf8').trim();
      if (!/^Muse-[a-f0-9]{24}$/.test(content)) throw Error();
      sendJson(res, 200, {content});
      return finish(200, 'allow', 'direct-read');
    } catch {
      sendJson(res, 503, {error:'invalid_sample'});
      return finish(503, 'deny', 'direct-read');
    }
  }

  // 3) 白名单
  const verdict = decide(method, pathname);
  if (!verdict.ok) {
    sendJson(res, 403, { error: 'blocked_by_gateway', reason: verdict.reason, rule: verdict.rule, path: pathname });
    return finish(403, 'deny', verdict.rule, verdict.reason);
  }

  // 4) 体积上限
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > MAX_BODY) {
    sendJson(res, 413, { error: 'body_too_large', limit: MAX_BODY });
    return finish(413, 'deny', verdict.rule, 'body_too_large');
  }

  // 5) 转发（口令不往下传）
  const headers = { ...req.headers };
  delete headers['authorization'];
  delete headers['host'];
  delete headers['connection'];
  headers['x-forwarded-by'] = 'muse-connector-gateway';

  const upstreamReq = http.request(
    { host: UPSTREAM.host, port: UPSTREAM.port, method, path: pathname + url.search, headers },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
      upstreamRes.pipe(res);
      upstreamRes.on('end', () => finish(upstreamRes.statusCode || 502, 'allow', verdict.rule));
      upstreamRes.on('error', () => finish(502, 'allow', verdict.rule, 'upstream_stream_error'));
    }
  );

  upstreamReq.setTimeout(verdict.rule === 'msg-send' ? 600_000 : 30_000, () => {
    if (!res.headersSent) sendJson(res, 504, { error: 'upstream_timeout' });
    else res.destroy();
    finish(504, 'allow', verdict.rule, 'upstream_timeout');
    upstreamReq.destroy();
  });
  res.on('close', () => {
    if (!res.writableFinished) {
      finish(499, 'allow', verdict.rule, 'client_closed');
      upstreamReq.destroy();
    }
  });
  upstreamReq.on('error', (err) => {
    if (!res.headersSent) sendJson(res, 502, { error: 'upstream_unreachable', detail: err.code || err.message });
    finish(502, 'allow', verdict.rule, 'upstream_unreachable');
  });

  req.on('error', () => upstreamReq.destroy());
  req.pipe(upstreamReq);
});

server.requestTimeout = skills ? 610_000 : 60_000;
server.headersTimeout = 15_000;
server.keepAliveTimeout = 65_000;

server.listen(LISTEN.port, LISTEN.host, () => {
  if (process.connected && skills) skills.then(b=>process.send({ready:!!b,keys:b?.keys?.(),failures:b?.failures}));
  console.log('==============================================');
  console.log(' Muse Connector 门卫已启动');
  console.log(`   监听      http://${LISTEN.host}:${LISTEN.port}`);
  console.log(`   上游      http://${UPSTREAM.host}:${UPSTREAM.port}  (OpenCode serve)`);
  console.log('   Bearer 校验已开启');
  console.log(`   日志      ${path.join(LOG_DIR, 'gateway-YYYY-MM-DD.log')}`);
  console.log('   关闭本窗口即停止。');
  console.log('==============================================');
});
let resumeBridge;
if(process.send&&skills)process.on('message',async msg=>{
  if(typeof msg?.uiAttached==='boolean')uiAttached=msg.uiAttached;
  if(msg?.update)catalogRevision=crypto.randomUUID();
  if(msg&&Object.hasOwn(msg,'deviceState')){
    const sig=JSON.stringify([msg.deviceState?.id,msg.deviceState?.name,!!msg.deviceState?.workspace,msg.workspaceBindings]);
    if(sig!==bindingsSignature){bindingsSignature=sig;catalogRevision=crypto.randomUUID()}
  }
  if(msg?.peerResponse){exchanges.get(msg.peerResponse)?.(msg.packet);return}
  if(msg&&Object.hasOwn(msg,'deviceState')&&!msg.project){deviceState=msg.deviceState;
    if(msg.workspaceBindings)(await skills)?.bindings?.(msg.workspaceBindings);
    return}
  if(msg?.probeThreads===true){threadProbeUntil=Date.now()+30000;return}
  if(['add','remove','refresh','bindings'].includes(msg?.update)){
    try{
      const group=await skills;
      await group[msg.update](msg.project??msg.key);
      catalogRevision=crypto.randomUUID();process.send({updated:msg.update,seq:msg.seq});
    }catch{process.send({updated:msg.update,seq:msg.seq,failed:true})}
    return;
  }
  if(msg?.update){
    try{
      if(msg.update==='pause'){
        const old=await skills;
        let resume;
        skills=new Promise(resolve=>{resume=resolve});
        resumeBridge=resume;
        await old.close();
      }else if(msg.update==='reload'){
        Object.assign(process.env,msg.env);
        customSkills.items=msg.customSkills||[];
        const m=await import('../runtime/bridge.mjs');
        const next=await m.connect(true,delivery=>process.send({delivery}),msg.servers,undefined,customSkills);
        resumeBridge(next);
        resumeBridge=null;
      }else if(msg.update==='skills'){
        customSkills.items=msg.customSkills||[];
        process.env.MUSE_ENABLED=JSON.stringify(msg.enabled);
        await (await skills).refreshSkills(msg.enabled);
      }
      process.send({updated:msg.update});
    }catch{process.exit(1)}
    return;
  }
  if(msg?.stop){if(resumeBridge)process.exit();await (await skills)?.close();process.exit()}
  if(msg?.decision)(await skills)?.decide(msg.decision);
});
if (process.send) process.once('disconnect',async()=>{
  if(resumeBridge)process.exit();
  await (await skills)?.close();
  process.exit();
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { console.log('\n门卫停止。'); process.exit(0); });
}

