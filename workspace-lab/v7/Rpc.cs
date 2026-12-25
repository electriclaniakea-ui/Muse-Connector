using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using System.Collections.Generic;

static class Rpc {
 internal static JavaScriptSerializer Json(){return new JavaScriptSerializer{MaxJsonLength=4000000};}
 [STAThread] public static int Main(string[] argv){
  Application.EnableVisualStyles();
  Application.SetCompatibleTextRenderingDefault(false);
#if RPC_RDP
  Guid ticket;
  if(argv.Length==2&&argv[0]=="--workbench"&&Guid.TryParseExact(argv[1],"N",out ticket)){
   Application.Run(new Workbench(ticket.ToString("N")));return 0;
  }
  if(argv.Length==1&&argv[0]=="--workbench"){Application.Run(new Workbench());return 0;}
  if(argv.Length==0||argv[0]=="--share"){Application.Run(new ShareWindow());return 0;}
  const string mode="rdp";
#elif RPC_BACKGROUND
  const string mode="background";
#else
  const string mode="light";
#endif
  if(argv.Length!=1||argv[0]!=mode)return 2;
  var ui=new Control();ui.CreateControl();
  var thread=new Thread(()=>{
   try{
    using(var reader=new StreamReader(Console.OpenStandardInput(),new UTF8Encoding(false)))
    using(var writer=new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)){AutoFlush=true}){
     string line;
     while((line=reader.ReadLine())!=null){
      string request=line;
      ui.Invoke(new Action(()=>{
       try{
        var data=Json().Deserialize<Dictionary<string,object>>(request);
        string action=(string)data["action"];
        var args=(Dictionary<string,object>)data["args"];
#if RPC_RDP
        object result=RdpRpc.Call(action,args);
#elif RPC_BACKGROUND
        object result=BackgroundRpc.Call(action,args);
#else
        object result=LightRpc.Call(action,args);
#endif
        writer.WriteLine(Json().Serialize(result));
       }catch(Exception e){writer.WriteLine(Json().Serialize(new{error=e.Message}));}
      }));
     }
    }
   }catch{}finally{
#if RPC_RDP
    try{ui.BeginInvoke(new Action(RdpRpc.HostEnded));}catch{}
#else
    Environment.Exit(0);
#endif
   }
  });
  thread.IsBackground=true;thread.Start();
  Application.Run();return 0;
 }
}
