const assert=require('node:assert/strict');
module.exports=async (ui,token,base,prefix)=>{
  const wait=async expr=>{
    for(let i=0;i<200;i++){
      if(await ui(expr))return;
      await new Promise(r=>setTimeout(r,50));
    }
    throw Error(expr+' '+await ui('libMessage.innerText'));
  };
  const request=async data=>{
    const r=await fetch(base+(data?'call':'catalog'),{method:data?'POST':'GET',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data&&{...data,name:prefix+data.name})});
    assert.equal(r.status,200);
    const result=await r.json();
    return data?JSON.parse(result.content[0].text):result.tools.map(t=>t.name.slice(prefix.length));
  };
  assert.match(await ui('guideText.textContent'),/如何执行/);
  await ui('document.querySelector("#tabs [data-tab=mcp]").click();demoConfig.click();mcpSave.click()');
  await wait('!mcpSave.disabled && serverList.querySelectorAll("details").length===1');
  assert.equal(await ui('serverList.querySelectorAll("input").length'),0);
  await ui('projects.querySelector(".chosen").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}));document.getElementById("menuDetails").click()');
  await wait('!projectEditor.hidden');
  await ui('document.querySelector("#tabs [data-tab=mcp]").click()');
  await wait('!mcpSave.disabled && serverList.querySelectorAll("input").length===2');
  assert.equal(await ui('serverList.querySelectorAll("input:checked").length'),0);
  await ui('serverList.querySelector("input").click()');
  await wait('serverList.querySelectorAll("input:checked").length===1');
  await ui('document.getElementById("done").click()');
  await wait('libraryPage.hidden');
  await ui('document.getElementById("toggle").click()');
  await wait('document.getElementById("state").classList.contains("active")');
  const names=await request();
  assert(names.includes('mcp_demo__count')&&!names.includes('mcp_demo__upper'));
  const job=await request({name:'mcp_demo__count',arguments:{text:'你好 Muse'}});
  await wait('!review.hidden');
  await ui('review.click()');
  await wait('!reviewPage.hidden && reviewLabel.textContent.includes("MCP")');
  assert.equal(JSON.parse(await ui('bodyPreview.textContent')).text,'你好 Muse');
  await ui('document.getElementById("accept").click()');
  await wait('reviewPage.hidden && review.hidden');
  const result=await request({name:'task_status',arguments:{id:job.id}});
  assert.equal(JSON.parse(result.output).text[0],'7');
  await ui('projects.querySelector(".chosen").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}));document.getElementById("menuDetails").click()');
  await wait('!libraryPage.hidden&&!projectEditor.hidden');
  await ui('document.querySelector("#tabs [data-tab=mcp]").click()');
  await ui('serverList.querySelector("input").click()');
  await wait('!serverList.querySelector("input").checked && document.getElementById("state").classList.contains("active")');
  for(let i=0;i<100&&(await request()).includes('mcp_demo__count');i++)await new Promise(r=>setTimeout(r,50));
  assert(!(await request()).includes('mcp_demo__count'));
  console.log('PASS desktop MCP discover grant approve result revoke');
};
