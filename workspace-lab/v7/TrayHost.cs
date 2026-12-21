using System;
using System.Drawing;
using System.Windows.Forms;

// 托盘外壳：只管图标、菜单和一次气泡提示。不碰 Form，不调用 Application.Exit。
sealed class TrayHost : IDisposable {
 const string Label="Muse 工作桌面";
 const int TipLength=240;
 const int TipMilliseconds=4000;
 readonly Action restore,exit;
 readonly Control pump=new Control();   // 隐藏窗口，仅用于把其他线程的调用送回创建线程
 readonly ContextMenuStrip menu=new ContextMenuStrip();
 readonly NotifyIcon icon=new NotifyIcon();
 bool tipped,shown,disposed;

 public TrayHost(Action restore,Action exit){
  if(restore==null)throw new ArgumentNullException("restore");
  if(exit==null)throw new ArgumentNullException("exit");
  this.restore=restore;this.exit=exit;
  if(pump.Handle==IntPtr.Zero)throw new InvalidOperationException("无法创建托盘消息窗口");
  var show=new ToolStripMenuItem("显示主窗口");
  var quit=new ToolStripMenuItem("退出");
  show.Click+=OnRestore;quit.Click+=OnExit;
  menu.ShowImageMargin=false;
  menu.Items.Add(show);menu.Items.Add(quit);
  icon.Icon=SystemIcons.Application;
  icon.Text=Label;
  icon.ContextMenuStrip=menu;
  icon.DoubleClick+=OnRestore;
  icon.Visible=false;                   // 初始不可见
 }

 public void HideToTray(string message){
  Run(delegate{ShowIcon(message);});
 }

 public bool Visible { get { return shown && !disposed; } }
 public void Clear(){
  Run(delegate{
   if(disposed||!shown)return;
   shown=false;
   try{icon.Visible=false;}catch(Exception){}
  });
 }

 public void Dispose(){
  if(disposed)return;
  bool foreign;
  try{foreign=pump.InvokeRequired;}catch(Exception){foreign=false;}
  if(foreign){try{pump.Invoke(new Action(delegate{Shutdown(true);}));}catch(Exception){}return;}
  Shutdown(false);
 }

 void ShowIcon(string message){
  if(disposed)return;
  if(!shown){
   try{icon.Visible=true;shown=true;}catch(Exception){return;}   // 没有外壳时不假装成功
  }
  if(tipped||String.IsNullOrEmpty(message))return;   // 气泡只提示一次，Clear 后也不再提示
  tipped=true;
  if(message.Length>TipLength)message=message.Substring(0,TipLength);
  try{icon.ShowBalloonTip(TipMilliseconds,Label,message,ToolTipIcon.None);}catch(Exception){}
 }

 void Shutdown(bool deferred){
  if(disposed)return;
  disposed=true;
  shown=false;
  try{icon.Visible=false;}catch(Exception){}
  try{icon.DoubleClick-=OnRestore;}catch(Exception){}
  try{icon.ContextMenuStrip=null;}catch(Exception){}
  try{icon.Dispose();}catch(Exception){}
  try{menu.Dispose();}catch(Exception){}
  // 从自己的消息里进来时不能立刻销毁承载消息的窗口，排队后再释放
  if(deferred){try{pump.BeginInvoke(new Action(pump.Dispose));}catch(Exception){}}
  else{try{pump.Dispose();}catch(Exception){}}
 }

 void Run(Action action){
  if(disposed)return;
  bool foreign;
  try{foreign=pump.InvokeRequired;}catch(Exception){foreign=false;}
  if(foreign){try{pump.BeginInvoke(action);}catch(Exception){}return;}
  action();
 }

 void OnRestore(object sender,EventArgs e){Fire(restore);}
 void OnExit(object sender,EventArgs e){Fire(exit);}

 // 回调抛错不能把隐藏进程带到未处理异常对话框，也不能让托盘失效
 void Fire(Action action){
  try{action();}catch(Exception){}
 }
}

