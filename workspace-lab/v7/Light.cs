using System;
using System.Drawing;
using System.Diagnostics;
using System.Windows.Forms;
using System.Windows.Automation;
using System.Runtime.InteropServices;
using System.Threading;
using System.Text;
using System.ComponentModel;

// Only this process's scratchpad runs here. No shell, desktop switch or input injection.
sealed class LightDesk : IDisposable {
 [DllImport("user32.dll",SetLastError=true,CharSet=CharSet.Unicode)] static extern IntPtr CreateDesktop(string name,IntPtr device,IntPtr mode,int flags,uint access,IntPtr attributes);
 [DllImport("user32.dll",SetLastError=true)] static extern bool SetThreadDesktop(IntPtr h);
 [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr h);
 [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint tid);
 [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr h,int index,StringBuilder name,int bytes,out int needed);
 public static string Current(){
  int n;var b=new StringBuilder(512);
  if(!GetUserObjectInformation(GetThreadDesktop(GetCurrentThreadId()),2,b,1024,out n))throw new Win32Exception();
  return b.ToString();
 }
 public readonly string Name="MuseLab-"+Guid.NewGuid().ToString("N").Substring(0,12);
 readonly object gate=new object();
 readonly Thread thread;
 volatile bool stop;
 volatile Form pad;
 volatile string problem;
 Bitmap frame;
 string display;
 IntPtr hdesk;
 public string Error{get{return problem;}}
 public string Observed{get;private set;}
 public int Frames{get;private set;}
 public LightDesk(){
  hdesk=CreateDesktop(Name,IntPtr.Zero,IntPtr.Zero,0,0xC7,IntPtr.Zero);
  if(hdesk==IntPtr.Zero)throw new Win32Exception();
  thread=new Thread(Loop){IsBackground=true};thread.SetApartmentState(ApartmentState.STA);
  try{thread.Start();}catch{CloseDesktop(hdesk);throw;}
 }
 public Bitmap Take(out string text){
  lock(gate){text=display;var b=frame;frame=null;return b;}
 }
 public void Update(string value){
  var f=pad;if(f==null||stop)return;
  f.BeginInvoke((Action)(()=>{if(!stop)f.Controls["memo"].Text=value;}));
 }
 // Verify the child control on its owning desktop. Only the fixture may be addressed.
 public void SetViaUIA(string text){
  var f=pad;if(f==null)throw new Exception("scratchpad not ready");
  IntPtr handle=(IntPtr)f.Invoke((Func<IntPtr>)(()=>f.Controls["memo"].Handle));
  Exception error=null;
  var probe=new Thread(()=>{
   try{
    if(!SetThreadDesktop(hdesk)||Current()!=Name)throw new Win32Exception();
    var el=AutomationElement.FromHandle(handle);
    if(el.Current.ProcessId!=Process.GetCurrentProcess().Id||el.Current.IsPassword)throw new Exception("wrong target");
    object candidate;if(!el.TryGetCurrentPattern(ValuePattern.Pattern,out candidate))throw new Exception("No Value pattern "+el.Current.ClassName+" "+el.Current.ControlType.ProgrammaticName+" "+el.Current.FrameworkId+" patterns="+el.GetSupportedPatterns().Length);var vp=(ValuePattern)candidate;
    vp.SetValue(text);
    if(vp.Current.Value!=text)throw new Exception("UIA readback");
   }catch(Exception ex){error=ex;}
  }){IsBackground=true};
  probe.SetApartmentState(ApartmentState.MTA);probe.Start();
  if(!probe.Join(4000))throw new TimeoutException("UIA probe");
  if(error!=null)throw error;
 }
 void Loop(){
  try{
   if(!SetThreadDesktop(hdesk))throw new Win32Exception();
   Observed=Current();if(Observed!=Name)throw new Exception("桌面绑定失败");
   using(var f=new Form{FormBorderStyle=FormBorderStyle.None,ShowInTaskbar=false,StartPosition=FormStartPosition.Manual,Location=new Point(0,0),ClientSize=new Size(800,450),BackColor=Color.FromArgb(246,248,250),AutoScaleMode=AutoScaleMode.None})
   using(var timer=new System.Windows.Forms.Timer{Interval=250})
   using(var titleFont=new Font("Microsoft YaHei UI",15,FontStyle.Bold))
   using(var bodyFont=new Font("Microsoft YaHei UI",12)){
    var title=new Label{Left=28,Top=20,Width=742,Height=44,Font=titleFont,ForeColor=Color.FromArgb(12,91,85),Text="Muse     /     轻量桌面 · 临时便笺"};
    var memo=new TextBox{Name="memo",AccessibleName="Lab memo",Left=30,Top=80,Width=740,Height=36,Font=bodyFont,Multiline=false,BorderStyle=BorderStyle.FixedSingle,Text="独立桌面已就绪。请在预览下方输入文字并发送。"};
    var paper=new Label{Left=30,Top=130,Width=740,Height=245,BackColor=Color.White,Padding=new Padding(18),Font=bodyFont,Text=memo.Text};
    memo.TextChanged+=(s,e)=>paper.Text=memo.Text;
    var clock=new Label{Left=28,Top=396,Width=740,Height=40,Font=bodyFont};
    f.Controls.AddRange(new Control[]{title,memo,paper,clock});
    timer.Tick+=(s,e)=>{
     if(stop){f.Close();return;}
     Bitmap b=null;
     try{
      clock.Text="会话 "+Process.GetCurrentProcess().SessionId+"     /     "+Name+"     /     "+DateTime.Now.ToString("HH:mm:ss");
      b=new Bitmap(800,450);f.DrawToBitmap(b,f.ClientRectangle);
      lock(gate){if(frame!=null)frame.Dispose();frame=b;b=null;display=memo.Text;Frames++;}
      pad=f;
     }catch(Exception ex){if(b!=null)b.Dispose();problem=ex.Message;f.Close();}
    };
    timer.Start();Application.Run(f);
   }
  }catch(Exception ex){problem=ex.Message;}
  finally{pad=null;}
 }
 public void Dispose(){
  stop=true;
  if(thread.Join(1800))Release();
  else ThreadPool.QueueUserWorkItem(o=>{thread.Join();Release();});
 }
 void Release(){
  lock(gate){if(frame!=null)frame.Dispose();frame=null;}
#if RPC_LIGHT
  CloseDesktop(hdesk);
#else
  if(!CloseDesktop(hdesk))ChildView.Log("scratchpad desktop handle not released");
#endif
 }
}



