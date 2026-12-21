using System;
using System.Windows.Forms;
using System.IO;
using System.Threading.Tasks;
using System.Diagnostics;
using System.Linq;
using System.Drawing;
class Fixture:Form{protected override bool ShowWithoutActivation{get{return true;}}} class Tests {
 static void Assert(bool yes,string message){if(!yes)throw new Exception(message);}
 public static int Run(){
  var path=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"test.log");
  Action<string> log=s=>File.AppendAllText(path,s+Environment.NewLine);
  File.WriteAllText(path,"");
  try{
   ReuseTests.Run();log("PASS explicit creation and reconnect guard");DeskFit.Test();log("PASS letterbox");
   Assert(ChildView.Reason(true,false,uint.MaxValue,1168)==null,"free");
   Assert(ChildView.Reason(true,true,42,0)!=null,"taken");
   Assert(ChildView.Reason(false,false,uint.MaxValue,1168)!=null,"disabled");
   Assert(ChildView.Reason(true,false,uint.MaxValue,5)!=null,"error");
   uint? id;
   Assert(ChildView.Decide(2,4,out id)==null&&id==2,"disconnected");
   foreach(int? state in new int?[]{0,1,2,3,5,6,7,8,9,null,-1})
    Assert(ChildView.Decide(2,state,out id)!=null&&!id.HasValue,"occupied or unknown");
   Assert(!ChildView.Matches(2,3,null)&&!ChildView.Matches(2,null,null)&&!ChildView.Matches(null,2,null)&&!ChildView.Matches(2,2,"busy")&&ChildView.Matches(2,2,null),"changed state");
   log("PASS disconnected, busy, disabled, free, unknown, recheck");
   using(var lab=new Lab()){lab.Opacity=0;lab.ShowInTaskbar=false;lab.Show();lab.VerifyTransitions();lab.Close();log("PASS layout, watch, pause, manual, return, park, reuse and fallback (disconnected control)");}
   using(var meter=new LightMetrics()){
   string original=LightDesk.Current();
   using(var desk=new LightDesk()){
    string text;Bitmap frame=null;
    for(int i=0;i<60&&frame==null&&desk.Error==null;i++){System.Threading.Thread.Sleep(100);frame=desk.Take(out text);}
    Assert(desk.Error==null&&frame!=null,"frame "+desk.Error);
    using(frame){
     Assert(desk.Observed==desk.Name&&original!=desk.Name&&LightDesk.Current()==original,"desktop identity");
     Assert(frame.GetPixel(5,5)!=frame.GetPixel(400,245),"blank frame");
    }
    log("PASS separate Win32 desktop "+desk.Name+" in session "+Process.GetCurrentProcess().SessionId+", rendered 800x450");
    desk.SetViaUIA("Muse UIA 42");log("PASS isolated UIA SetValue/readback");
    desk.Update("test 123");System.Threading.Thread.Sleep(600);
    using(var b=desk.Take(out text)){Assert(b!=null&&text=="test 123","update/readback");}
    Assert(LightDesk.Current()==original,"host desktop");log("PASS preview changed, host desktop unchanged "+meter.Sample());
   }
   }
   var form=new Fixture{Text="Muse synthetic fixture",ShowInTaskbar=false,StartPosition=FormStartPosition.Manual,Opacity=0,Location=new Point(10,10)};
   var btn=new Button{Text="Synthetic button",Top=50};
   var field=new TextBox{AccessibleName="Synthetic edit"};
   var pass=new TextBox{UseSystemPasswordChar=true,Top=95};
   form.Controls.AddRange(new Control[]{btn,field,pass});int count=0;btn.Click+=(s,e)=>count++;
   int result=1;
   form.Shown+=async(s,e)=>{
    try{
     using(var window=new LightWindow{ShowInTaskbar=false,Opacity=0}){
      window.Show();await window.Verify();window.Close();
      log("PASS real light window, aspect fit, pause/resume and Chinese input");
     }
     using(var view=new ChildView()){
      try{var host=new Panel{Width=10,Height=10,Left=180};form.Controls.Add(host);host.Controls.Add(view);view.CreateControl();view.Prepare(true);view.SetWorkbench();log("PASS initial program property readback (no login)");Assert(view.PromptEnabled,"prompt");view.LoginEvent(0);Assert(!view.LoggedIn&&view.LoginHint!=null,"bad credentials");view.LoginEvent(-2);Assert(!view.LoggedIn,"pending");view.LoginDone();Assert(view.LoggedIn&&view.LoginHint==null,"ready");log("PASS native prompt settings, saving disabled, login events without Connect");}
      catch(Exception ex){log("ActiveX: "+ex);return;}
     }
     var target=new Target{hwnd=form.Handle,name=form.Text,pid=(uint)Process.GetCurrentProcess().Id};
     var found=await Task.Run(()=>target.Scan());
     log("Found "+found.Length);
     Assert(found.Count(i=>i.edit)==1,"password exclusion or offscreen");
     await Task.Run(()=>found.First(i=>i.edit).Execute("fixture"));
     Assert(field.Text=="fixture","set");
     var button=found.First(i=>!i.edit&&i.label=="Synthetic button");
     await Task.Run(()=>button.Execute(""));await Task.Delay(200);
     Assert(count==1,"invoke");
     button.stamp=DateTime.UtcNow.AddMinutes(-2);bool stale=false;
     try{await Task.Run(()=>button.Execute(""));}catch{stale=true;}
     Assert(stale&&count==1,"stale");log("PASS UIA edit, password exclusion, invoke and stale rejection");result=0;
    }catch(Exception ex){log(ex.ToString());}finally{form.Close();}
   };
   Application.Run(form);return result;
  }catch(Exception ex){log(ex.ToString());return 1;}
 }
}











