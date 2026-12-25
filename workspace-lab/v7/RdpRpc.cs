using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Windows.Automation;
using Microsoft.Win32.SafeHandles;

static class RdpRpc {
 static Form window;
 static ChildView view;
 static NamedPipeClientStream pipe;
 static int session;
 static string ticket;
 static int owned=-1;
 static bool ending,orphan;
 static Timer monitor;
 static string last="disconnected";
 internal static string Signal(string key,int id){return @"Global\MuseEnd-"+key+"-"+id;}
 internal static bool CanEnd(string key,int child,int parent,bool live){
  Guid value;
  return Guid.TryParseExact(key,"N",out value)&&child>0&&child!=parent&&live;
 }
 internal static string EndState(int? state,bool pending,bool expired){
  if(state==-1)return "logged_off";
  if(pending)return expired?"logoff_unconfirmed":"logging_off";
  return null;
 }
 static bool SignalChild(int id,bool send){
  if(!CanEnd(ticket,id,Process.GetCurrentProcess().SessionId,view!=null))return false;
  try{
   using(var signal=System.Threading.EventWaitHandle.OpenExisting(Signal(ticket,id),System.Security.AccessControl.EventWaitHandleRights.Modify)){
    return !send||signal.Set();
   }
  }catch{return false;}
 }
 public static void HostEnded(){
  orphan=true;
  // Closing a tool transport is not consent to end active work.
  if(window==null)Application.ExitThread();
  else window.Text="Muse · MCP 已断开，请保存后关闭此窗口";
 }
 static void Watch(Label info){
  DateTime until=DateTime.MinValue;
  monitor=new Timer{Interval=500};
  monitor.Tick+=(s,e)=>{
   if(owned<0&&view!=null&&view.LoggedIn){
    int id=ChildView.ActiveChild();
    if(SignalChild(id,false)){owned=id;info.Text="精简工作台已启动。请确认共享。关闭此窗口将注销子桌面，请先保存。";}
   }
   if(owned<=0)return;
   var outcome=EndState(ChildView.SessionState((uint)owned),ending,DateTime.UtcNow>until);
   if(outcome=="logged_off"){
    last="logged_off";ticket=null;window.Close();return;
   }
   if(outcome=="logoff_unconfirmed"){
    ending=false;last="logoff_unconfirmed";info.Text="注销尚未完成，请检查未保存的窗口，再次关闭可重试。";
   }
  };
  monitor.Start();
  window.FormClosing+=(s,e)=>{
   if(e.CloseReason!=CloseReason.UserClosing||ticket==null)return;
   if(ending){e.Cancel=true;return;}
   int id=owned>0?owned:ChildView.ActiveChild();
   if(SignalChild(id,true)){
    e.Cancel=true;owned=id;ending=true;last="logging_off";until=DateTime.UtcNow.AddSeconds(20);
    info.Text="正在注销子桌面，请处理保存提示。";return;
   }
   if(owned>0||(view!=null&&view.LoggedIn)){
    e.Cancel=true;last="logoff_unconfirmed";
    info.Text="未验证精简工作台，无法注销。请在子桌面内注销，或点击此提示仅断开。";
   }
  };
  info.Click+=(s,e)=>{
   if(last=="logoff_unconfirmed"&&MessageBox.Show(window,"仅断开会保留子会话，仍要断开吗？","Muse",MessageBoxButtons.YesNo,MessageBoxIcon.Warning)==DialogResult.Yes){
    ticket=null;last="disconnected";window.Close();
   }
  };
 }
 [DllImport("kernel32.dll")] static extern bool GetNamedPipeServerProcessId(SafePipeHandle handle,out int id);
 [DllImport("kernel32.dll")] static extern bool GetNamedPipeClientProcessId(SafePipeHandle handle,out int id);
 internal static int Peer(PipeStream stream,bool host){
  int id;
  if(!(host?GetNamedPipeClientProcessId(stream.SafePipeHandle,out id):GetNamedPipeServerProcessId(stream.SafePipeHandle,out id)))throw new Exception("无法验证共享端");
  using(var p=Process.GetProcessById(id)){
   if(p.SessionId==Process.GetCurrentProcess().SessionId||!String.Equals(p.MainModule.FileName,Application.ExecutablePath,StringComparison.OrdinalIgnoreCase))throw new Exception("共享端身份不匹配");
   return p.SessionId;
  }
 }
 static void Reset(){
  if(monitor!=null)monitor.Dispose();monitor=null;
  ticket=null;owned=-1;ending=false;
  if(pipe!=null)pipe.Dispose();pipe=null;
  if(view!=null)view.Release();view=null;window=null;session=-1;
 }
 static object Start(bool fresh){
  if(window!=null)throw new Exception("请先停止已有连接");
  uint? target;string reason=ChildView.CheckTarget(out target);
  if(reason!=null)throw new Exception(reason);
  if(fresh&&target.HasValue)throw new Exception("已有子会话，请改用 reuse");
  if(!fresh&&(!target.HasValue||!ChildView.HasLogin(target.Value)))throw new Exception("没有可复用的登录。可另行申请 compact，不会自动新建。");
  if(!fresh&&MessageBox.Show("确认恢复你自己的已断开子会话 "+target+"？","Muse · 恢复连接",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)throw new Exception("已取消");
  ticket=fresh?Guid.NewGuid().ToString("N"):null;
  last="disconnected";
  window=new Form{Text=fresh?"Muse · 精简子桌面 · 关闭将注销，请先保存":"Muse · 复用子桌面 · 关闭仅断开",ClientSize=new Size(1040,700),MinimumSize=new Size(720,480),BackColor=Color.FromArgb(24,32,45),StartPosition=FormStartPosition.CenterScreen};
  var stage=new Panel{Dock=DockStyle.Fill};
  var info=new Label{Dock=DockStyle.Top,Height=56,ForeColor=Color.White,Font=new Font("Microsoft YaHei UI",10),TextAlign=ContentAlignment.MiddleCenter,
   Text=fresh?"登录后将打开共享程序，请在子桌面确认开启共享。":"复用会话，请在子桌面中打开 "+Application.ExecutablePath};
  window.Controls.Add(stage);window.Controls.Add(info);
  if(fresh)Watch(info);
  window.FormClosed+=(s,e)=>{Reset();if(orphan)Application.ExitThread();};
  try{
   window.Show();view=new ChildView();stage.Controls.Add(view);view.CreateControl();view.FitToParent();
   stage.Resize+=(s,e)=>{if(view!=null)view.FitToParent();};
   view.Prepare(true);if(fresh)view.SetWorkbench(ticket);view.StartLocal(target,fresh);view.Input(true);
   return new{state="connecting",next="用户在子会话内手动开启共享后查询 status"};
  }catch{ticket=null;if(window!=null)window.Close();throw new Exception("RDP 初始化失败，未改用主桌面");}
 }
 public static object Call(string action,Dictionary<string,object> args){
  if(action=="start")return Start((string)args["mode"]=="compact");
  if(action=="stop"){if(window!=null&&!ending)window.Close();return new{state=last};}
  if(action=="status"&&(view==null||ending||last=="logoff_unconfirmed"))return new{state=last};
  if(ending)throw new Exception("子桌面正在注销");
  if(view==null||view.Disconnected.HasValue||view.State!=1||!view.LoggedIn){
   if(action=="status")return new{state=view==null||view.Disconnected.HasValue?"disconnected":"awaiting_login"};
   throw new Exception("未完成登录或已断开");
  }
  int id=ChildView.ActiveChild();
  if(id<=0||id==Process.GetCurrentProcess().SessionId)throw new Exception("未确认活动子会话");
  try{
   if(pipe==null){
    pipe=new NamedPipeClientStream(".","MuseShare-"+id,PipeDirection.InOut,PipeOptions.Asynchronous,TokenImpersonationLevel.Identification);
    pipe.Connect(650);session=Peer(pipe,false);
   }
   if(session!=id)throw new Exception();
   var channel=pipe;
   var job=Task.Run(()=>{
    new BinaryWriter(channel).Write(Rpc.Json().Serialize(new{action,args}));
    return new BinaryReader(channel).ReadString();
   });
   if(!job.Wait(5000))throw new Exception();
   var data=Rpc.Json().DeserializeObject(job.Result);
   if(ChildView.ActiveChild()!=session)throw new Exception();
   return data;
  }catch{
   if(pipe!=null)pipe.Dispose();pipe=null;
   if(action=="status")return new{state="awaiting_share"};
   throw new Exception("未连接共享，请在子会话内开启。未切换主桌面。");
  }
 }
}

sealed class ShareWindow:Form {
 [DllImport("kernel32.dll")] static extern int WTSGetActiveConsoleSessionId();
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
 [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags,bool inherit,uint access);
 [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desk);
 readonly int session=Process.GetCurrentProcess().SessionId;
 NamedPipeServerStream server;
 RdpFrame frame;
 AutomationElement edit;
 void Forget(){if(frame!=null)frame.Dispose();frame=null;edit=null;}
 Button button;
 public ShareWindow(){
  Text="Muse   /   子会话共享";ClientSize=new Size(470,160);StartPosition=FormStartPosition.CenterScreen;
  Font=new Font("Microsoft YaHei UI",10);BackColor=Color.White;
  Controls.Add(new Label{Left=24,Top=20,Width=425,Height=68,Text="允许 Muse 请求此子会话的全屏截图、点击和文本操作。\n按项目审批模式执行，可能自动放行。请先关闭隐私窗口。"});
  button=new Button{Left=24,Top=96,Height=40,Width=410,Text="开启共享",BackColor=Color.Teal,ForeColor=Color.White,FlatStyle=FlatStyle.Flat};
  Controls.Add(button);
  button.Click+=(s,e)=>{if(server!=null)Close();else BeginShare();};
  FormClosing+=(s,e)=>{Forget();if(server!=null)server.Dispose();server=null;};
 }
 void Check(){
  if(session<=0||session==WTSGetActiveConsoleSessionId()||!SystemInformation.TerminalServerSession)throw new Exception("仅可在 RDP 子会话中共享");
  IntPtr desk=OpenInputDesktop(0,false,1);
  if(desk==IntPtr.Zero)throw new Exception("桌面不可用");CloseDesktop(desk);
 }
 async void BeginShare(){
  try{
   Check();
   var acl=new PipeSecurity();
   acl.SetAccessRuleProtection(true,false);
   acl.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User,PipeAccessRights.FullControl,AccessControlType.Allow));
   var channel=server=new NamedPipeServerStream("MuseShare-"+session,PipeDirection.InOut,1,PipeTransmissionMode.Byte,PipeOptions.Asynchronous,4096,4096,acl);
   button.Text="等待主机连接   ·   点击停止";
   await Task.Run(()=>channel.WaitForConnection());
   if(server!=channel||RdpRpc.Peer(channel,true)!=WTSGetActiveConsoleSessionId())throw new Exception();
   button.Text="正在共享   ·   点击停止";WindowState=FormWindowState.Minimized;
   var reader=new BinaryReader(channel);var writer=new BinaryWriter(channel);
   while(server==channel){
    string line=await Task.Run(()=>reader.ReadString());
    if(server!=channel||IsDisposed)return;
    object result;
    try{Check();result=HandleRequest(Rpc.Json().Deserialize<Dictionary<string,object>>(line));}
    catch(Exception ex){Forget();result=new{error=ex.Message};}
    string response=Rpc.Json().Serialize(result);
    await Task.Run(()=>writer.Write(response));
   }
  }catch{
   Forget();if(server!=null)server.Dispose();server=null;
   if(!IsDisposed){button.Text="共享已停止   ·   在子会话中重新开启";WindowState=FormWindowState.Normal;}
  }
 }
 object HandleRequest(Dictionary<string,object> request){
  string action=(string)request["action"];
  var args=(Dictionary<string,object>)request["args"];
  if(action=="status")return new{state="ready"};
  var rect=Screen.PrimaryScreen.Bounds;
  if(action=="screenshot"){
   Forget();
   IntPtr active=GetForegroundWindow();
   frame=new RdpFrame(CapturePixels(rect),rect,active);
   try{edit=AutomationElement.FocusedElement;}catch{edit=null;}
   if(active!=GetForegroundWindow())throw new Exception("窗口已变化，请重新截图");
   return frame.Export();
  }
  if(frame==null)throw new Exception("请先截图");
  frame.Consume((string)args["frame"],rect,GetForegroundWindow(),DateTime.UtcNow);
  if(action=="click"){
   int x=(int)args["x"],y=(int)args["y"];
   var patch=frame.Patch(x,y);
   var absolute=patch;absolute.Offset(rect.Location);
   using(var current=CapturePixels(absolute))if(!frame.Matches(patch,current))throw new Exception("点击区域已变化，请重新截图");
   if(!SetCursorPos(rect.X+x,rect.Y+y))throw new Exception("无法定位");
   mouse_event(6,0,0,0,UIntPtr.Zero);
  }else if(action=="type"){
   var el=AutomationElement.FocusedElement;object pattern;
   if(el==null||edit==null||!Automation.Compare(edit,el)||el.Current.IsPassword||el.Current.ControlType!=ControlType.Edit||!el.TryGetCurrentPattern(ValuePattern.Pattern,out pattern)||((ValuePattern)pattern).Current.IsReadOnly)throw new Exception("焦点不是可写的非密码编辑框");
   ((ValuePattern)pattern).SetValue((string)args["text"]);
  }else throw new Exception("未知操作");
  Forget();return new{state="submitted"};
 }
 static Bitmap CapturePixels(Rectangle rect){
  var image=new Bitmap(rect.Width,rect.Height);
  try{
   using(var g=Graphics.FromImage(image))g.CopyFromScreen(rect.Location,Point.Empty,rect.Size);
   return image;
  }catch{image.Dispose();throw;}
 }
}
