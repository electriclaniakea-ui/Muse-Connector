using System;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Linq;
using System.Diagnostics;

[ComImport,Guid("302D8188-0052-4807-806A-362B628F9AC5"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface Extended {
 void Put([MarshalAs(UnmanagedType.BStr)] string name,[In,MarshalAs(UnmanagedType.Struct)] ref object value);
 [return: MarshalAs(UnmanagedType.Struct)] object Get([MarshalAs(UnmanagedType.BStr)] string name);
}
// IMsRdpClientNonScriptable3/4 slots from mstscax.dll. No credential data crosses these interfaces.
[ComImport,Guid("b3378d90-0728-45c7-8ed7-b6159fb92219"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface PromptSettings {
 void _VtblGap1_16();
 void SetPrompt([MarshalAs(UnmanagedType.VariantBool)]bool enable);
 [return:MarshalAs(UnmanagedType.VariantBool)]bool GetPrompt();
}
[ComImport,Guid("f50fa8aa-1c7d-4f59-b15c-a90cacae1fcb"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface SavingSettings {
 void _VtblGap1_42();
 void SetSaving([MarshalAs(UnmanagedType.VariantBool)]bool enable);
 [return:MarshalAs(UnmanagedType.VariantBool)]bool GetSaving();
}
class ChildView:AxHost {
 public string LoginHint{get;private set;}
 public bool PromptEnabled{get;private set;}
 internal void LoginDone(){LoggedIn=true;LoginHint=null;Log("login complete");}
 internal void LoginEvent(int code){
  Log("logon "+code);
  if(code==-2)LoginHint="Windows 正在登录…";
  else if(code==0||code==unchecked((int)0xC000006D))LoginHint="Windows 未接受登录信息，请在系统登录页核对账户和密码。";
  else if(code==-1||code==-6)LoginHint="Windows 拒绝访问，请检查账户权限。";
  else if(code==1)LoginHint="Windows 提示需要更新密码。";
  else LoginHint="Windows 登录提示，代码 "+code+"。请查看会话画面。";
 }
 public ChildView():base("A0C63C30-F08D-4AB4-907C-34905D770C7D") {Dock=DockStyle.None;TabStop=false;}
 [DllImport("wtsapi32.dll",SetLastError=true)] static extern bool WTSGetChildSessionId(out uint id);
 [DllImport("wtsapi32.dll",SetLastError=true)] static extern bool WTSIsChildSessionsEnabled(out bool enabled);
 [DllImport("user32.dll")] static extern bool EnableWindow(IntPtr handle,bool value);
 public static string Reason(bool enabled,bool ok,uint id,int error){
  if(!enabled)return "本机未启用子会话";
  if(ok && id!=uint.MaxValue)return "已有子会话，保留原连接";
  if(id==uint.MaxValue&&(ok||error==1168))return null;
  return "无法确定子会话占用情况";
 }
 [StructLayout(LayoutKind.Sequential)] struct Entry{public uint id;public IntPtr name;public int state;}
 [DllImport("wtsapi32.dll",EntryPoint="WTSEnumerateSessionsW")]static extern bool Enumerate(IntPtr server,int reserved,int version,out IntPtr block,out int count);
 [DllImport("wtsapi32.dll")]static extern void WTSFreeMemory(IntPtr block);
 internal static int? SessionState(uint id){
  IntPtr block;int count;
  if(!Enumerate(IntPtr.Zero,0,1,out block,out count))return null;
  try{
   bool parent=false;
   int size=Marshal.SizeOf(typeof(Entry)),mine=Process.GetCurrentProcess().SessionId;
   for(int i=0;i<count;i++){
    var item=(Entry)Marshal.PtrToStructure(IntPtr.Add(block,i*size),typeof(Entry));
    if(item.id==id)return item.state;
    if(item.id==mine)parent=true;
   }
   return parent?(int?)-1:null;
  }finally{WTSFreeMemory(block);}
 }
 internal static string Decide(uint id,int? state,out uint? reconnect){
  reconnect=null;
  if(state==4){reconnect=id;return null;}
  if(state==0||state==1)return "子会话 "+id+" 正在使用，未接管";
  return "子会话 "+id+" 状态尚未确认，稍后再试";
 }
 public static string Check(){
  uint? id;var why=CheckTarget(out id);
  return why??(id.HasValue?"子会话 "+id+" 已断开，可点击重新连接":null);
 }
 public static string CheckTarget(out uint? reconnect){
  reconnect=null;
  try{
   bool enabled;uint id;
   if(!WTSIsChildSessionsEnabled(out enabled))return "无法读取系统支持状态";
   bool ok=WTSGetChildSessionId(out id);int error=Marshal.GetLastWin32Error();
   if(enabled&&ok&&id!=uint.MaxValue&&SessionState(id)==-1){
    System.Threading.Thread.Sleep(150);
    uint again;
    if(WTSGetChildSessionId(out again)&&again==id&&SessionState(id)==-1){
     Log("previous session ID absent in both enumerations: "+id);
     return null;
    }
   }
   if(enabled&&ok&&id!=uint.MaxValue)return Decide(id,SessionState(id),out reconnect);
   return Reason(enabled,ok,id,error);
  }catch{return "缺少子会话接口";}
 }
 internal static int ActiveChild(){
  uint id;
  if(!WTSGetChildSessionId(out id)||id==uint.MaxValue||SessionState(id)!=0||!HasLogin(id))return -1;
  return (int)id;
 }
 public static bool HasChild(){uint id;return WTSGetChildSessionId(out id)&&id!=uint.MaxValue;}
 public bool LoggedIn{get;private set;}
 public int? Disconnected{get;private set;}
 static readonly Guid EventId=new Guid("336D5562-EFA8-482E-8CB3-C5C0FC7A7DB6");
 public static void Log(string text){
  try{var dir=System.IO.Path.GetDirectoryName(typeof(ChildView).Assembly.Location);if(System.IO.Path.GetFileName(typeof(ChildView).Assembly.Location)=="Muse-Workspace.exe"){dir=System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"MuseConnectorRelease","logs","workspace");System.IO.Directory.CreateDirectory(dir);}System.IO.File.AppendAllText(System.IO.Path.Combine(dir,Environment.GetCommandLineArgs().Contains("--test")?"selftest.log":"session.log"),DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff")+" "+text+Environment.NewLine);}catch{}
 }
 public static System.Drawing.Rectangle Fit(int w,int h){
  int unit=Math.Max(1,Math.Min(w/8,h/5));
  return new System.Drawing.Rectangle((w-unit*8)/2,(h-unit*5)/2,unit*8,unit*5);
 }
 protected override void OnParentChanged(EventArgs e){
  base.OnParentChanged(e);
  if(Parent!=null)FitToParent();
 }
 public void FitToParent(){
  if(Parent==null||Parent.ClientSize.Width<8||Parent.ClientSize.Height<5)return;
  Bounds=Fit(Parent.ClientSize.Width,Parent.ClientSize.Height);
 }
 public void Prepare(bool prompt=false){
  Log("ActiveX init");
  dynamic c=GetOcx();
  object source=(object)c;
  ComEventsHelper.Combine(source,EventId,1,new Action(()=>Log("connecting")));
  ComEventsHelper.Combine(source,EventId,2,new Action(()=>Log("connected")));
  ComEventsHelper.Combine(source,EventId,3,new Action(LoginDone));
  ComEventsHelper.Combine(source,EventId,4,new Action<int>(code=>{Disconnected=code;Log("disconnected "+code);}));
  ComEventsHelper.Combine(source,EventId,10,new Action<int>(code=>Log("fatal "+code)));
  ComEventsHelper.Combine(source,EventId,22,new Action<int>(LoginEvent));
  Extended ext=(Extended)(object)c;
  object yes=true;
  ext.Put("ConnectToChildSession",ref yes);
  if(!true.Equals(ext.Get("ConnectToChildSession")))throw new InvalidOperationException("未能确认本地子会话");
  c.Server="localhost";Log("using current Windows child session identity");
  c.DesktopWidth=1280;c.DesktopHeight=800;
  dynamic opt=c.AdvancedSettings7;
  opt.EnableCredSspSupport=true;opt.SmartSizing=true;opt.RedirectClipboard=false;opt.RedirectDrives=false;
  opt.RedirectPrinters=false;opt.EnableAutoReconnect=false;
  c.SecuredSettings2.KeyboardHookMode=0;
  if(prompt){
   var save=(SavingSettings)source;
   save.SetSaving(false);
   if(save.GetSaving())throw new InvalidOperationException("系统未确认关闭凭据保存");
   var settings=(PromptSettings)source;
   settings.SetPrompt(true);
   PromptEnabled=settings.GetPrompt();
   if(!PromptEnabled)throw new InvalidOperationException("系统未接受登录提示设置，请取消勾选再试");
   Log("native prompt requested, saving disabled");
  }
 }
 internal static bool Matches(uint? expected,uint? actual,string reason){return reason==null&&expected==actual;}
 [DllImport("wtsapi32.dll",EntryPoint="WTSQuerySessionInformationW")] static extern bool Query(IntPtr server,uint id,int kind,out IntPtr ptr,out int bytes);
 public static bool HasLogin(uint id){
  IntPtr ptr;int bytes;
  if(!Query(IntPtr.Zero,id,5,out ptr,out bytes))return false;
  try{return ptr!=IntPtr.Zero&&bytes>2&&Marshal.ReadInt16(ptr)!=0;}
  finally{WTSFreeMemory(ptr);}
 }
 public static string Report(){
  uint id;
  if(!WTSGetChildSessionId(out id)||id==uint.MaxValue||SessionState(id)==-1)return "没有可确认的子会话";
  return SessionStats.Summary(id)+(HasLogin(id)?" · 已有登录":" · 未确认登录");
 }
 internal static bool CanConnect(uint? expected,uint? current,string reason,bool allowFresh){
  return Matches(expected,current,reason)&&(expected.HasValue||allowFresh);
 }
 public void SetWorkbench(string ticket=null){
  dynamic c=GetOcx();
  string cmd=Workbench.Command(ticket);
  c.SecuredSettings2.StartProgram=cmd;
  if((string)c.SecuredSettings2.StartProgram!=cmd)throw new InvalidOperationException("系统未确认初始程序，已取消新建");
  Log("workbench requested");
 }
 public void StartLocal(uint? expected,bool fresh){
  uint? current;var reason=CheckTarget(out current);if(!CanConnect(expected,current,reason,fresh)||(expected.HasValue&&!HasLogin(expected.Value)))throw new InvalidOperationException(reason??"会话状态已变，请重新确认");
  if(fresh==expected.HasValue)throw new InvalidOperationException("连接类型不匹配");
  dynamic c=GetOcx();Log("Connect call");c.Connect();Log("Connect returned");Input(false);
 }
 public new int State{get{dynamic c=GetOcx();return (int)c.Connected;}}
 [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h); public bool AcceptsInput{get{return IsWindowEnabled(Handle);}} public void Input(bool allow){TabStop=allow;EnableWindow(Handle,allow);if(allow&&FindForm().Opacity!=0)Focus();}
 public void Release(){
  try{Input(false);dynamic c=GetOcx();if(State!=0)c.Disconnect();}catch{}
  Dispose();
 }
}






