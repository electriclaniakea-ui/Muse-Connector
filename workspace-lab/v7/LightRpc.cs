// LightRpc.cs
// 轻量桌面（LightDesk）的 RPC 门面：start / read / set / stop。
// 目标：C# 5 / .NET Framework 4.8，无命名空间；不注入键鼠、不切换工作桌面、
// 不启动也不关闭任何外部程序，主桌面的输入不受影响。
// 状态全部留在调用线程（调用方 WinForms 主 STA 线程）上：临时桌面与便笺由
// LightDesk 自带的 STA 线程托管，本类只做状态、校验和本机预览窗。

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;

static class LightRpc {
 const int MaxText=500;    // 便笺是单行控件，超长文本容易卡住 UIA 回读
 const int FirstFrame=8;   // 首帧等待秒数，超时判为不可用，不自动重试

 static LightDesk desk;                    // 当前临时桌面；null 表示未启动
 static Preview view;                      // 本机预览窗；与 desk 同生共死
 static string shown="";                   // 预览最近一帧里的便笺文本
 static int frames;                        // 已取到的帧数
 static DateTime stamp=DateTime.MinValue;  // 最近一帧的时间
 static DateTime started;                  // start 的时刻
 static string problem;                    // 预览侧发现的问题（desk.Error 之外）

 // 返回匿名对象，交由调用方的 JavaScriptSerializer 序列化；失败一律 throw。
 public static object Call(string action,Dictionary<string,object> args){
  if(args==null)args=new Dictionary<string,object>();
  var name=(action??"").Trim().ToLowerInvariant();
  if(name=="start")return Start();
  if(name=="read")return Read();
  if(name=="set")return Set(args);
  if(name=="stop")return Stop();
  throw new Exception("未知动作："+(name.Length==0?"（空）":name)+"。可用 start / read / set / stop");
 }

 // 建临时桌面（LightDesk 自建 STA 线程与独立桌面），随即在本机弹出预览窗。
 static object Start(){
  if(desk!=null)throw new Exception("轻量桌面已启动（"+desk.Name+"），重建请先 stop");
  var d=new LightDesk();
  try{
   var p=new Preview(d);
   desk=d;view=p;shown="";frames=0;problem=null;
   stamp=DateTime.MinValue;started=DateTime.Now;
   for(int i=0;i<100&&frames==0&&problem==null;i++){System.Threading.Thread.Sleep(50);p.Pump();}
   if(frames==0)throw new Exception("轻量桌面未就绪");
   p.Show();                      // 无模态、不抢焦点：窗口只做预览，不接收键鼠
  }catch{
   if(desk==d)Release(null);else d.Dispose();                   // 预览窗没建起来就立刻回收临时桌面
   throw;
  }
  return new{ok=true,action="start",desk=d.Name,
   session=Process.GetCurrentProcess().SessionId,
   at=started.ToString("HH:mm:ss"),ready=frames>0};
 }

 // 读当前便笺内容：只取预览已经镜像到的最新一帧，不与预览抢帧。
 static object Read(){
  var d=Need();
  var why=Problem(d);
  if(why!=null)throw new Exception("轻量桌面不可用："+why);
  return new{ok=true,action="read",desk=d.Name,running=true,ready=frames>0,
   text=shown,chars=shown.Length,frames=frames,
   ageMs=stamp==DateTime.MinValue?-1:(int)(DateTime.Now-stamp).TotalMilliseconds,
   at=stamp==DateTime.MinValue?"":stamp.ToString("HH:mm:ss.fff")};
 }

 // 写便笺：只经 LightDesk.SetViaUIA（UI Automation，临时桌面内的控件），
 // 内部已回读校验，失败抛错，绝不退化成物理键鼠注入。
 static object Set(Dictionary<string,object> args){
  var d=Need();
  var why=Problem(d);
  if(why!=null)throw new Exception("轻量桌面不可用："+why);
  object raw;
  if(!args.TryGetValue("text",out raw))throw new Exception("set 需要 text 参数");
  var text=raw==null?"":Convert.ToString(raw);
  if(text.Length>MaxText)throw new Exception("text 超过 "+MaxText+" 字，请分段写入");
  d.SetViaUIA(text);
  for(int i=0;i<40&&shown!=text;i++){System.Threading.Thread.Sleep(50);view.Pump();}
  if(shown!=text)throw new Exception("预览尚未确认更新，请先读取");
  return new{ok=true,action="set",desk=d.Name,text=text,chars=text.Length,verified=true};
 }

 // 收尾：关窗、释放临时桌面与桌面句柄。可重复调用。
 static object Stop(){
  var name=desk==null?"":desk.Name;
  var was=desk!=null;
  var n=frames;
  Release(null);
  return new{ok=true,action="stop",desk=name,running=false,released=was,frames=n};
 }

 // 幂等收尾：关窗（本窗自己在关时跳过）、释放临时桌面、清空帧与文本。
 static void Release(Form from){
  var p=view;view=null;
  if(p!=null&&!Object.ReferenceEquals(p,from)&&!p.IsDisposed){try{p.Close();}catch{}}
  var d=desk;desk=null;shown="";frames=0;problem=null;stamp=DateTime.MinValue;
  if(d!=null){try{d.Dispose();}catch{}}
 }

 static LightDesk Need(){
  var d=desk;
  if(d==null)throw new Exception("尚未启动轻量桌面，请先调用 start");
  return d;
 }

 static string Problem(LightDesk d){
  if(d!=null&&d.Error!=null)return d.Error;
  return problem;
 }

 // 预览窗取到一帧后记账；read 只读这里，避免把预览要用的帧取走。
 internal static void Note(string text){
  shown=text;frames++;stamp=DateTime.Now;
 }

 // 本机预览窗：只显示临时桌面的画面。不抢焦点、不进任务栏、不接收键盘。
 sealed class Preview:Form {
  static readonly Color Ink=Color.FromArgb(20,38,48),Accent=Color.FromArgb(15,110,104),
   Muted=Color.FromArgb(118,136,148),Line=Color.FromArgb(226,234,238),
   Shell=Color.FromArgb(244,248,249),Paper=Color.White,Danger=Color.FromArgb(176,60,48);

  readonly LightDesk desk;
  readonly Panel screen=new Panel();
  readonly PictureBox shot=new PictureBox();
  readonly Label hint=new Label();
  readonly Label ticker=new Label();
  readonly Timer tick=new Timer();
  readonly Font titleFont=new Font("Microsoft YaHei UI",13f,FontStyle.Bold);
  readonly Font subFont=new Font("Microsoft YaHei UI",8.5f);
  readonly Font bodyFont=new Font("Microsoft YaHei UI",9.5f);
  readonly DateTime opened=DateTime.Now;
  bool dead;

  // 无激活显示：窗口出现时不会把焦点从用户正在编辑的窗口抢走。
  protected override bool ShowWithoutActivation{get{return true;}}
  // WS_EX_NOACTIVATE + WS_EX_TOOLWINDOW：不激活、不进任务栏。
  protected override CreateParams CreateParams{
   get{var cp=base.CreateParams;cp.ExStyle|=0x08000000|0x00000080;return cp;}
  }

  public Preview(LightDesk d){
   desk=d;
   Text="Muse 轻量便笺  /  本机预览";
   Font=bodyFont;
   BackColor=Shell;
   FormBorderStyle=FormBorderStyle.FixedSingle;
   MaximizeBox=false;MinimizeBox=false;ShowInTaskbar=false;
   StartPosition=FormStartPosition.Manual;
   ClientSize=new Size(720,516);
   var area=Screen.PrimaryScreen.WorkingArea;
   Location=new Point(Math.Max(area.Left+12,area.Right-Size.Width-28),
    Math.Max(area.Top+12,area.Bottom-Size.Height-28));

   var head=new Panel{Dock=DockStyle.Top,Height=84,BackColor=Ink};
   head.Controls.Add(new Label{Text="Muse  /  轻量便笺 · 本机预览",AutoSize=true,
    Location=new Point(24,14),ForeColor=Color.White,Font=titleFont});
   head.Controls.Add(new Label{Text="独立桌面 "+d.Name+"  ·  会话 "+Process.GetCurrentProcess().SessionId
    +"  ·  内容只写进临时桌面，主桌面不受影响",AutoSize=true,
    Location=new Point(26,48),ForeColor=Color.FromArgb(172,198,208),Font=subFont});

   var foot=new Panel{Dock=DockStyle.Bottom,Height=56,BackColor=Paper};
   foot.Paint+=(s,e)=>{using(var pen=new Pen(Line))e.Graphics.DrawLine(pen,0,0,foot.Width,0);};
   hint.AutoSize=false;hint.SetBounds(24,12,406,32);
   hint.TextAlign=ContentAlignment.MiddleLeft;hint.ForeColor=Ink;hint.Font=bodyFont;
   hint.Text="正在建立临时桌面…";
   ticker.AutoSize=false;ticker.SetBounds(432,12,120,32);
   ticker.TextAlign=ContentAlignment.MiddleRight;ticker.ForeColor=Muted;ticker.Font=subFont;
   var quit=new Button{Text="关闭并释放",FlatStyle=FlatStyle.Flat,BackColor=Accent,
    ForeColor=Color.White,Font=bodyFont,TabStop=false};
   quit.FlatAppearance.BorderSize=0;quit.SetBounds(564,12,132,32);
   quit.Click+=(s,e)=>Close();
   foot.Controls.AddRange(new Control[]{hint,ticker,quit});

   screen.Dock=DockStyle.Fill;screen.BackColor=Paper;
   shot.SizeMode=PictureBoxSizeMode.StretchImage;shot.BackColor=Paper;
   screen.Controls.Add(shot);
   screen.Resize+=(s,e)=>Fit();

   var card=new Panel{Dock=DockStyle.Fill,BackColor=Paper};
   card.Paint+=(s,e)=>{using(var pen=new Pen(Line))e.Graphics.DrawRectangle(pen,0,0,card.Width-1,card.Height-1);};
   card.Controls.Add(screen);
   var stage=new Panel{Dock=DockStyle.Fill,BackColor=Shell,Padding=new Padding(18)};
   stage.Controls.Add(card);

   Controls.AddRange(new Control[]{stage,foot,head});
   tick.Interval=200;
   tick.Tick+=(s,e)=>Pump();
   Shown+=(s,e)=>tick.Start();
   FormClosing+=(s,e)=>tick.Stop();
   FormClosed+=(s,e)=>{
    tick.Dispose();
    if(shot.Image!=null){var b=shot.Image;shot.Image=null;b.Dispose();}
    LightRpc.Release(this);   // 关窗即释放临时桌面与桌面句柄
   };
  }

  protected override void Dispose(bool disposing){
   base.Dispose(disposing);
   if(disposing){titleFont.Dispose();subFont.Dispose();bodyFont.Dispose();}
  }

  // 等比例居中：画面永远落在卡片内，不会被拉伸变形。
  void Fit(){
   if(shot.Image==null)return;
   var r=DeskFit.Fit(shot.Image.Size,screen.ClientSize);
   shot.Bounds=r.IsEmpty?Rectangle.Empty:r;
  }

  public void Pump(){
   if(dead)return;
   if(desk.Error!=null){Fail(desk.Error);return;}
   string text;
   var b=desk.Take(out text);
   if(b!=null){
    var old=shot.Image;shot.Image=b;Fit();
    if(old!=null)old.Dispose();
    LightRpc.Note(text);
    hint.Text="就绪  ·  "+desk.Name+"  ·  第 "+frames+" 帧";
    hint.ForeColor=Ink;
    ticker.Text=DateTime.Now.ToString("HH:mm:ss");
   }else if(frames==0&&(DateTime.Now-opened).TotalSeconds>FirstFrame){
    Fail("等待首帧超时（"+FirstFrame+" 秒）");
   }
  }

  void Fail(string why){
   dead=true;tick.Stop();
   LightRpc.problem=why;
   hint.Text="轻量桌面不可用，未写入任何内容。";
   hint.ForeColor=Danger;
   ticker.Text="";
   Text="Muse 轻量便笺  /  不可用";
  }
 }
}
