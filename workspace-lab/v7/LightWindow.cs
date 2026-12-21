using System;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;
sealed class LightWindow:Form {
 readonly Panel canvas=new Panel{Dock=DockStyle.Fill,BackColor=Color.FromArgb(18,35,45)};
 readonly PictureBox image=new PictureBox{SizeMode=PictureBoxSizeMode.StretchImage};
 readonly TextBox entry=new TextBox{Dock=DockStyle.Fill,MaxLength=500};
 readonly Label info=new Label{Dock=DockStyle.Bottom,Height=38,TextAlign=ContentAlignment.MiddleLeft};
 readonly Label metrics=new Label{Dock=DockStyle.Top,Height=38,TextAlign=ContentAlignment.MiddleLeft};
 readonly Button send=new Button{Text="更新便笺",Dock=DockStyle.Right,Width=118};
 readonly Button pause=new Button{Text="暂停预览",Dock=DockStyle.Right,Width=118};
 readonly Timer tick=new Timer{Interval=200};
 readonly LightMetrics meter=new LightMetrics();
 LightDesk desk;
 bool paused,pending;
 int sample;
 string expected;
 DateTime started;
 protected override bool ShowWithoutActivation{get{return Opacity==0;}}
 public bool Pending{get{return pending;}}
 internal async Task Verify(){
  for(int i=0;i<60&&!send.Enabled;i++)await Task.Delay(100);
  if(!send.Enabled||image.Image==null||!canvas.ClientRectangle.Contains(image.Bounds))throw new Exception("first preview "+metrics.Text);
  pause.PerformClick();if(!paused||send.Enabled||image.Visible)throw new Exception("pause");
  pause.PerformClick();if(!image.Visible||!send.Enabled)throw new Exception("resume");
  entry.Text="中文测试 2026";send.PerformClick();
  for(int i=0;i<80&&!info.Text.StartsWith("已核对");i++)await Task.Delay(100);
  if(!info.Text.StartsWith("已核对"))throw new Exception("update "+info.Text);
 }
 public LightWindow(){
  Text="Muse 工作桌面  /  Win32 轻量实验";Size=new Size(920,700);MinimumSize=new Size(680,490);
  Font=new Font("Microsoft YaHei UI",10);Padding=new Padding(16);
  StartPosition=FormStartPosition.CenterScreen;
  BackColor=Color.FromArgb(244,248,249);
  var edit=new Panel{Dock=DockStyle.Bottom,Height=50,Padding=new Padding(0,10,0,0)};
  edit.Controls.AddRange(new Control[]{entry,send,pause});
  canvas.Controls.Add(image);canvas.Resize+=(s,e)=>Fit();
  Controls.AddRange(new Control[]{canvas,edit,info,metrics});
  send.Enabled=false;AcceptButton=send;entry.Text="来自独立桌面的问候";
  info.Text="正在建立临时桌面。只显示内置便笺，关闭窗口后内容清除。";
  Shown+=(s,e)=>{
   try{desk=new LightDesk();started=DateTime.UtcNow;tick.Start();}
   catch(Exception ex){Fail(ex.Message);}
  };
  tick.Tick+=(s,e)=>RefreshFrame();
  pause.Click+=(s,e)=>{paused=!paused;image.Visible=!paused;pause.Text=paused?"恢复预览":"暂停预览";send.Enabled=!paused&&!pending&&image.Image!=null;};
  send.Click+=async(s,e)=>{
   if(desk==null||pending||paused)return;
   var text=entry.Text;pending=true;send.Enabled=false;
   try{
    await Task.Run(()=>desk.SetViaUIA(text));
    expected=text;info.Text="控件已回读，等待下一帧…";
   }catch(Exception ex){info.Text="未确认更新，未重试。"+ex.Message;}
   finally{pending=false;send.Enabled=!paused;}
  };
  FormClosing+=(s,e)=>{if(pending&&e.CloseReason==CloseReason.UserClosing){e.Cancel=true;info.Text="正在核对控件，请稍候。";}};
  FormClosed+=(s,e)=>{tick.Dispose();if(desk!=null)desk.Dispose();if(image.Image!=null)image.Image.Dispose();meter.Dispose();};
 }
 void Fit(){if(image.Image!=null)image.Bounds=DeskFit.Fit(image.Image.Size,canvas.ClientSize);}
 void Fail(string why){
  tick.Stop();send.Enabled=pause.Enabled=false;info.Text="轻量桌面不可用。关闭此窗口后仍可使用后台控件。";
  metrics.Text=why;
 }
 void RefreshFrame(){
  if(desk.Error!=null){Fail(desk.Error);return;}
  if(++sample%5==1)metrics.Text="同会话  /  "+desk.Name+"    ·    整个实验程序  "+meter.Sample();
  if(paused)return;
  string text;var b=desk.Take(out text);
  if(b==null){
   if(image.Image==null&&(DateTime.UtcNow-started).TotalSeconds>8)Fail("预览超时");
   return;
  }
  var old=image.Image;image.Image=b;Fit();
  if(old==null){send.Enabled=true;info.Text="输入文字后按回车，通过 UI Automation 更新便笺。关闭后内容清除。";}
  else old.Dispose();
  if(expected!=null&&text==expected){info.Text="已核对控件和预览内容  ·  "+DateTime.Now.ToString("HH:mm:ss");expected=null;}
 }
}

