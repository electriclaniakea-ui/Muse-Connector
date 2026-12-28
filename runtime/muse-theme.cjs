'use strict'
const origin='https://muse.ai/'
function systemPreference(value){
  let decoded
  try{decoded=decodeURIComponent(value)}catch{return}
  if(decoded==='light'||decoded==='dark')return 'system'
  if(!decoded.startsWith('{'))return
  let theme
  try{theme=JSON.parse(decoded)}catch{return}
  if(!['light','dark'].includes(theme.mode))return
  delete theme.mode
  const next=JSON.stringify(theme)
  return value===decoded?next:encodeURIComponent(next)
}
async function followSystem(cookies){
  const records=await cookies.get({url:origin,name:'theme'})
  for(const cookie of records){
    if(cookie.httpOnly||cookie.path!=='/'||!['muse.ai','.muse.ai'].includes(cookie.domain))continue
    const value=systemPreference(cookie.value)
    if(value===undefined)continue
    const {name,path,secure,sameSite,expirationDate}=cookie
    await cookies.set({url:origin,name,value,path,secure,sameSite,
      ...(!cookie.hostOnly?{domain:cookie.domain}:{}),
      ...(expirationDate?{expirationDate}:{})})
  }
}
module.exports={systemPreference,followSystem}
