const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {parse}=require('yaml');
const tools={
 ps_propose:'PowerShell · 版本和项目清单检查 · 逐次审批',
 python_propose:'Python 3.12 · mpmath / tabulate · 逐次审批',
 js_propose:'隔离计算 · JavaScript · 逐次审批',
 text_edit:'文本编辑 · TXT / MD / CSV · 逐次审批',
 project_find:'含子目录搜索 · 开放五层',project_batch:'批读文本 · 8 份以内',word_draft:'Word 新建 · 逐次审批',
 inbox_list:'项目文件清单',inbox_read:'读取 TXT / MD / CSV',text_search:'文本关键词检索',csv_stats:'CSV 数值列统计',
 pdf_read:'PDF 按页提取',docx_read:'Word 正文',pptx_read:'PowerPoint 按页提取',xlsx_read:'Excel 工作表预览',order_stats:'演示订单统计'
};
const presets={
 '课程提纲':['study-guide','project_find','project_batch','pdf_read','docx_read','pptx_read','word_draft'],
 '资料整理':['workspace-review','inbox_list','inbox_read','text_search'],
 '论文精读':['paper-notes','inbox_list','pdf_read','docx_read'],
 '办公文档':['office-review','inbox_list','docx_read','pptx_read','pdf_read','xlsx_read'],
 '表格分析':['table-review','inbox_list','xlsx_read','csv_stats','inbox_read'],
 '文件编辑':['project_find','inbox_read','text_edit'],
 '隔离计算':['js_propose'],
 'Python 计算':['python_propose'],
 '环境检查':['ps_propose'],
 '表格报告':['sheet-report','inbox_list','xlsx_read','python_propose','word_draft'],
 '全部关闭':[]
};
const names={'sheet-report':'Excel 分组图表报告','study-guide':'课程复习提纲','workspace-review':'资料整理','sales-check':'演示订单','paper-notes':'论文精读','office-review':'文档核对','table-review':'表格检查'};
function scan(sources=[]){
 const list=[];
 for(const [prefix,root] of [['',path.join(__dirname,'skills')],['agent-',path.join(os.homedir(),'.agents','skills')],['codex-',path.join(os.homedir(),'.codex','skills')]]){
   let dirs;
   try{dirs=fs.readdirSync(root,{withFileTypes:true})}catch{continue}
   for(const d of dirs){
     if(!/^[-a-z0-9_]+$/i.test(d.name))continue;
     if(!d.isDirectory()){
       if(prefix!=='agent-'||!process.env.APPDATA)continue;
       const cherry=path.join(process.env.APPDATA,'CherryStudio','Data','Agents','.claude','skills');
       try{
         const dest=fs.realpathSync(path.join(root,d.name));
         const tabbit=path.join(process.env.LOCALAPPDATA||'','Tabbit','LocalAgent','skills','tabbit');
         if(path.dirname(dest).toLowerCase()!==cherry.toLowerCase() && dest.toLowerCase()!==tabbit.toLowerCase())continue;
       }catch{continue}
     }
     try{
       const file=path.join(root,d.name,'SKILL.md'),stat=fs.lstatSync(file);
       if(!stat.isFile()||stat.size>262144)continue;
       const text=fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'');
       const match=text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n([\s\S]*)$/);
       if(!match)continue;
       let header;
       try{header=parse(match[1],{maxAliasCount:0})}catch{header={}}
       const name=prefix+d.name;
       list.push({root:fs.realpathSync(path.dirname(file)),name,label:names[name]||String(header?.name||d.name),source:prefix.slice(0,-1)||'内置',description:String(header?.description||d.name).slice(0,500),body:match[2].trim()});
     }catch{}
   }
 }
 return sources.length?require('./skill-sources.cjs').scan(list,sources):list;
}
module.exports={scan,tools,presets};


