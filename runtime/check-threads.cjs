const sleep=ms=>new Promise(r=>setTimeout(r,ms));
module.exports=async({web,local,win,load})=>{
  const run=js=>local.executeJavaScript(js);
  try{
    await load;
    if(process.argv.includes('--fixture')){
      await web.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<section><h3>旁聊</h3><button aria-label="新建旁聊"></button><div role="button"><p>联调示例</p></div></section>'));
    }else await sleep(8500);
    await run("document.getElementById('scan').click()");
    await sleep(4100);
    console.log('CHECK',await run("JSON.stringify([choices.length,picker.hidden,feedback.innerText])"));
    const manual=await run("choices.length===0");
    if(manual)await run("document.getElementById('manual').value='联调示例'");
    await run("document.getElementById('pin').click()");
    await sleep(900);
    console.log('CHECK pins',await run("document.querySelectorAll('#pinned .row').length"),'manual',manual);
  }finally{win.close()}
};

