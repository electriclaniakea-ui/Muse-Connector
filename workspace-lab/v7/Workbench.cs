using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

// Explicitly requested initial program for this local child connection only.
sealed class Workbench:Form {
 public static string Command(string ticket=null){
  string path=Application.ExecutablePath;
  string cmd="\""+path+"\" --workbench"+(ticket==null?"":" "+ticket);
  if(cmd.Length>=260||path.StartsWith(@"\\")||path.Contains("%"))throw new InvalidOperationException("请将实验程序放在较短的本地路径。");
  return cmd;
 }
#if RPC_RDP
 ShareWindow share;
 [System.Runtime.InteropServices.DllImport("user32.dll",SetLastError=true)]
 static extern bool ExitWindowsEx(uint flags,uint reason);
 [System.Runtime.InteropServices.DllImport("kernel32.dll")] static extern int WTSGetActiveConsoleSessionId();
 void ShowShare(){
  if(share==null||share.IsDisposed){share=new ShareWindow();share.Show(this);}
  else{share.WindowState=FormWindowState.Normal;share.Activate();}
 }
 void SignOut(){
  int id=Process.GetCurrentProcess().SessionId;
  if(!SystemInformation.TerminalServerSession||id<=0||id==WTSGetActiveConsoleSessionId()||!ExitWindowsEx(0,0))
   MessageBox.Show(this,"无法安全注销，请在子桌面内手动注销。");
 }
 void Listen(string ticket){
  int id=Process.GetCurrentProcess().SessionId;
  if(!SystemInformation.TerminalServerSession||id<=0||id==WTSGetActiveConsoleSessionId())return;
  var signal=new System.Threading.EventWaitHandle(false,System.Threading.EventResetMode.AutoReset,RdpRpc.Signal(ticket,id));
  var timer=new Timer{Interval=300};
  timer.Tick+=(s,e)=>{if(signal.WaitOne(0))SignOut();};
  FormClosed+=(s,e)=>{timer.Dispose();signal.Dispose();};
  timer.Start();
 }
#endif
 public Workbench(string ticket=null){
  Text="Muse 精简工作台  /  子会话";BackColor=Color.FromArgb(240,247,246);
  Font=new Font("Microsoft YaHei UI",11);WindowState=FormWindowState.Maximized;
  var flow=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,WrapContents=false,AutoScroll=true,Padding=new Padding(30)};
  Controls.Add(flow);
  flow.Controls.Add(new Label{Text="Muse   /   按需启动",Font=new Font(Font.FontFamily,19,FontStyle.Bold),AutoSize=true});
  flow.Controls.Add(new Label{Text="已进入实验工作台。关闭前请保存所有工作，关闭此窗口可能结束该桌面。",AutoSize=true});
  var stats=new Label{AutoSize=true,Padding=new Padding(0,15,0,15)};
  flow.Controls.Add(stats);
  Action refresh=()=>stats.Text=SessionStats.Summary((uint)Process.GetCurrentProcess().SessionId);
#if RPC_RDP
  Add(flow,"管理 Muse 屏幕共享",ShowShare);
#endif
  Add(flow,"刷新会话状态",refresh);
  Add(flow,"打开记事本",()=>Launch(Path.Combine(Environment.SystemDirectory,"notepad.exe")));
  Add(flow,"选择本地应用…",()=>{
   using(var d=new OpenFileDialog{Filter="应用程序 (*.exe)|*.exe",CheckFileExists=true,Multiselect=false,RestoreDirectory=true}){
    if(d.ShowDialog(this)==DialogResult.OK&&MessageBox.Show(this,"以当前用户打开？\n"+d.FileName,"启动应用",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)==DialogResult.Yes)Launch(d.FileName);
   }
  });
  Shown+=(s,e)=>{refresh();ChildView.Log("workbench shown in session "+Process.GetCurrentProcess().SessionId);};
#if RPC_RDP
  if(ticket!=null){
   Shown+=(s,e)=>{
    try{Listen(ticket);}catch{ChildView.Log("session close signal unavailable");}
    ShowShare();
   };
   FormClosing+=(s,e)=>{
    if(e.CloseReason!=CloseReason.UserClosing)return;
    e.Cancel=true;
    if(MessageBox.Show(this,"已保存工作并注销此子桌面？","Muse",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)==DialogResult.Yes)SignOut();
   };
   return;
  }
#endif
  FormClosing+=(s,e)=>{if(e.CloseReason==CloseReason.UserClosing)e.Cancel=MessageBox.Show(this,"请先保存工作。关闭初始程序可能结束子会话，继续吗？","关闭工作台",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes;};
 }
 void Launch(string path){
  if(!Path.IsPathRooted(path)||path.StartsWith(@"\\")||!path.EndsWith(".exe",StringComparison.OrdinalIgnoreCase)||!File.Exists(path)||new DriveInfo(Path.GetPathRoot(path)).DriveType!=DriveType.Fixed)throw new Exception("请选择本机固定磁盘上的应用程序。");
  using(var p=Process.Start(new ProcessStartInfo(path){WorkingDirectory=Path.GetDirectoryName(path),UseShellExecute=false})){}
 }
 void Add(Control c,string label,Action action){
  var b=new Button{Text=label,Width=240,Height=46,Margin=new Padding(4,8,4,0)};
  b.Click+=(s,e)=>{try{action();}catch(Exception ex){MessageBox.Show(this,ex.Message);}};c.Controls.Add(b);
 }
}
