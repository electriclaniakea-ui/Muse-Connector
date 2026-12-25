const assert=require('node:assert/strict');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
module.exports=async({web,local,win,load})=>{
  const run=js=>local.executeJavaScript(js);
  const wait=async js=>{
    for(let i=0;i<120;i++){if(await run(js))return;await sleep(100)}
    throw Error('Timeout '+js);
  };
  try{
    await load;
    const fixture=process.argv.includes('--fixture');
    if(fixture){
      win.setSize(960,600);
      const rows=Array.from({length:80},(_,i)=>'<div role="button"><p>联调示例 '+i+'</p></div>').join('');
      await web.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<section style="height:120px;overflow-y:auto"><h3>旁聊</h3><button aria-label="新建旁聊"></button>'+rows.slice(0,rows.indexOf('<div role="button"><p>联调示例 12<'))+'</section><script>const s=document.querySelector("section");s.onscroll=()=>{if(s.scrollTop+s.clientHeight>=s.scrollHeight-2){s.onscroll=null;s.insertAdjacentHTML("beforeend",'+JSON.stringify(rows.slice(rows.indexOf('<div role="button"><p>联调示例 12<')))+')}}</script>'));
    }else await sleep(8500);
    await run('document.getElementById("scan").click()');
    const visible='(()=>{const b=document.getElementById("confirmAdd"),r=b.getBoundingClientRect();return r.left>=0&&r.right<=292&&r.bottom<=innerHeight&&r.top>0&&document.elementFromPoint(r.x+5,r.y+5)===b})()';
    assert.ok(await run(visible));
    await wait('choices.querySelectorAll("input").length>0');
    if(!fixture){console.log('CHECK visible chats',await run('choices.children.length'));return}
    assert.equal(await run('choices.children.length'),80);
    assert.ok(await run('confirmAdd.disabled'));
    await run('choices.scrollTop=choices.scrollHeight;choices.lastElementChild.click()');
    assert.ok(await run(visible));
    assert.ok(await run('!confirmAdd.disabled'));
    await run('confirmAdd.click()');
    await wait('picker.hidden&&pinned.textContent.includes("联调示例 79")');
    await run('document.getElementById("scan").click()');
    await wait('choices.children.length===80');
    assert.ok(await run('choices.lastElementChild.querySelector("input").disabled'));
    await run('threadSearch.value="示例 23";threadSearch.dispatchEvent(new Event("input"));choices.querySelector("label:not([hidden])").click()');
    assert.ok(await run(visible+'&&!confirmAdd.disabled'));
    await run('confirmAdd.click()');
    await wait('picker.hidden&&pinned.textContent.includes("联调示例 23")');
    console.log('PASS 960x600, 80 rows, fixed confirm, select, search, add, duplicate prevention');
  }catch(e){console.error(e);require('electron').app.exit(1)}
  finally{if(!win.isDestroyed())win.close()}
};
