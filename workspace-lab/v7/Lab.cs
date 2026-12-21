using System;
using System.Drawing;
using System.Windows.Forms;
using System.Threading.Tasks;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;
using System.Reflection;

class Lab:Form {
 enum Mode{Background,Starting,Watch,Pause,Manual}
 bool loginInput;Mode mode;ChildView view;DateTime since;bool busy;
 Panel stage=new Panel(),back=new Panel(),cover=new Panel();
 FlowLayoutPanel bar=new FlowLayoutPanel(),actions=new FlowLayoutPanel();
 Label badge=new Label(),status=new Label();
 CheckBox native=new CheckBox{Text="请求 Windows 登录框",Checked=true,AutoSize=true,Margin=new Padding(6,7,0,0)};
 Button disconnect,connect,pause,control,leave,scan,run,refresh;
 ComboBox windows=new ComboBox();ListBox items=new ListBox();TextBox value=new TextBox();
 System.Windows.Forms.Timer monitor=new System.Windows.Forms.Timer{Interval=500};
 Color green=Color.FromArgb(19,105,99),ink=Color.FromArgb(25,43,53);
 Button Btn(FlowLayoutPanel panel,string title,Action fn){
  var b=new Button{Text=title,AutoSize=true,Height=36,Padding=new Padding(9,2,9,2),BackColor=green,ForeColor=Color.White,FlatStyle=FlatStyle.Flat,Margin=new Padding(0,0,10,0)};
  b.FlatAppearance.BorderSize=0;b.Click+=(s,e)=>fn();panel.Controls.Add(b);return b;
 }
 Label Caption(string text,int top){var l=new Label{Text=text,Top=top,Left=24,Height=31,Width=850,ForeColor=ink};back.Controls.Add(l);return l;}
 public Lab(){
  Text="Muse 工作桌面   /   实验版 v7";Font=new Font("Microsoft YaHei UI",10);MinimumSize=new Size(890,600);Size=new Size(1120,760);StartPosition=FormStartPosition.CenterScreen;
  BackColor=Color.FromArgb(241,246,247);Padding=new Padding(20);KeyPreview=true;
  badge.Dock=DockStyle.Top;badge.Height=54;badge.Font=new Font(Font.FontFamily,17,FontStyle.Bold);badge.ForeColor=ink;
  bar.Dock=DockStyle.Top;bar.AutoSize=true;bar.MinimumSize=new Size(0,51);
  Btn(bar,"轻量桌面",OpenLight);
  connect=Btn(bar,"仅恢复桌面",Start);
  pause=Btn(bar,"暂停观看",()=>Switch(mode==Mode.Pause?Mode.Watch:Mode.Pause));
  control=Btn(bar,"接管键鼠",()=>Switch(mode==Mode.Manual?Mode.Watch:Mode.Manual));
  leave=Btn(bar,"后台控件",Park);
  disconnect=Btn(bar,"断开",()=>{
   if(MessageBox.Show(this,"断开后可能需要重新登录。若要结束子会话，请先保存文件并在子桌面内注销。继续断开吗？","断开本地连接",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)==DialogResult.Yes)Fallback("已断开，未主动注销");
  });
  Btn(bar,"会话状态",()=>MessageBox.Show(this,ChildView.Report(),"本机子会话"));
  bar.Controls.Add(native);Btn(bar,"收起到托盘",MinimizeToTray);
  stage.Dock=DockStyle.Fill;stage.BackColor=ink;back.BackColor=Color.White;stage.Resize+=(s,e)=>{if(view!=null)view.FitToParent();};
  status.Dock=DockStyle.Bottom;status.Height=50;status.TextAlign=ContentAlignment.MiddleLeft;status.ForeColor=green;
  Controls.AddRange(new Control[]{stage,status,bar,badge});
  back.Dock=cover.Dock=DockStyle.Fill;stage.Controls.Add(back);stage.Controls.Add(cover);
  cover.BackColor=ink;cover.Controls.Add(new Label{Dock=DockStyle.Fill,TextAlign=ContentAlignment.MiddleCenter,ForeColor=Color.White,Text="画面已遮挡   ·   输入已锁定\n\n子会话中的应用仍在运行"});
  Caption("01     选择本机窗口    /    仅在点击刷新时读取窗口标题",20);
  windows.SetBounds(24,56,760,34);windows.DropDownStyle=ComboBoxStyle.DropDownList;windows.DropDownWidth=790;
  windows.SelectedIndexChanged+=(s,e)=>ClearItems();
  actions.SetBounds(24,100,770,46);
  refresh=Btn(actions,"刷新窗口",()=>{ClearItems();windows.Items.Clear();windows.Items.AddRange(Target.List());status.Text="请手动选择窗口，再读取控件。";});
  scan=Btn(actions,"读取控件",Read);
  Btn(actions,"精简新建（实验）",()=>OpenSession(true));Btn(actions,"完整新建…",()=>OpenSession(false));
  Caption("02     可用控件    /    最多检查 350 个节点，仅支持可见按钮和可写的非密码输入框",155);
  items.SetBounds(24,190,755,140);items.IntegralHeight=false;items.Anchor=AnchorStyles.Top|AnchorStyles.Left|AnchorStyles.Right|AnchorStyles.Bottom;
  items.SelectedIndexChanged+=(s,e)=>{value.Clear();value.Enabled=items.SelectedItem!=null&&((Item)items.SelectedItem).edit;run.Enabled=items.SelectedItem!=null&&!busy;};
  var bottom=new FlowLayoutPanel{Dock=DockStyle.Bottom,Height=66,Padding=new Padding(24,6,0,0)};
  value.Width=480;value.Enabled=false;bottom.Controls.Add(value);
  run=Btn(bottom,"确认操作…",Execute);run.Enabled=false;
  back.Controls.AddRange(new Control[]{windows,actions,items,bottom});
  monitor.Tick+=(s,e)=>Poll();
  Deactivate+=(s,e)=>{if(mode==Mode.Manual)Switch(Mode.Watch);};
  FormClosed+=(s,e)=>{if(light!=null&&!light.IsDisposed)light.Close();if(tray!=null)tray.Dispose();};
  FormClosing+=(s,e)=>{
   if(e.CloseReason!=CloseReason.UserClosing||quitting||busy||(light!=null&&light.Pending)||(view==null&&(light==null||light.IsDisposed))||mode==Mode.Starting)return;
   e.Cancel=true;MinimizeToTray();
  };
  FormClosing+=(s,e)=>{if(busy||(light!=null&&light.Pending)){e.Cancel=true;status.Text="等待本次控件调用返回，未重试。";return;}if(e.Cancel)return;monitor.Stop();if(view!=null)view.Release();};
  Switch(Mode.Background);
  uint? available;var why=ChildView.CheckTarget(out available);
  if(available.HasValue&&ChildView.HasLogin(available.Value))connect.Text="重连会话 "+available;
  status.Text=why??(available.HasValue?ChildView.Report():"无可复用会话。可用轻量桌面，默认不新建登录。");
 }
 LightWindow light;
 TrayHost tray;
 bool quitting;
 void OpenLight(){
  if(light!=null&&!light.IsDisposed){light.WindowState=FormWindowState.Normal;light.Activate();return;}
  if(mode==Mode.Manual)Switch(Mode.Watch);
  light=new LightWindow();light.Show();
 }
 void RestoreLab(){
  if(tray!=null)tray.Clear();
  Show();WindowState=FormWindowState.Normal;if(Opacity>0)Activate();
  if(light!=null&&!light.IsDisposed)light.Show();
 }
 void ExitLab(){
  RestoreLab();
  if(busy||mode==Mode.Starting){status.Text="请等待当前操作完成。";return;}
  if(MessageBox.Show(this,"退出将断开本程序的连接并关闭临时便笺。继续吗？","退出工作桌面",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)return;
  quitting=true;Close();quitting=false;
 }
 void LockForTray(){if(mode==Mode.Manual)Switch(Mode.Watch);}
 void MinimizeToTray(){
  if(mode==Mode.Starting||busy){status.Text="操作中，请稍后收起。";return;}
  LockForTray();
  if(tray==null)tray=new TrayHost(RestoreLab,ExitLab);
  tray.HideToTray("双击恢复。已有连接保持，右键可退出。");
  if(tray.Visible){if(light!=null&&!light.IsDisposed)light.Hide();Hide();}
  else status.Text="未能创建托盘图标，窗口保留。";
 }
 void ClearItems(){items.Items.Clear();value.Clear();value.Enabled=run.Enabled=false;}
 void Switch(Mode m){
  ChildView.Log("mode "+m);mode=m;
  badge.Text="Muse 工作桌面    /    "+new[]{"后台控件","正在建立本地会话","观看中","已暂停观看","人工接管中"}[(int)m];
  connect.Text=m==Mode.Background&&view!=null?"恢复并行桌面":"仅恢复桌面";
  connect.Enabled=m==Mode.Background&&!busy;leave.Enabled=m!=Mode.Background&&m!=Mode.Starting;
  disconnect.Enabled=m!=Mode.Background||view!=null;
  native.Visible=m==Mode.Background&&view==null;
  pause.Enabled=m==Mode.Watch||m==Mode.Pause;control.Enabled=m==Mode.Watch||m==Mode.Manual;
  pause.Text=m==Mode.Pause?"继续观看":"暂停观看";control.Text=m==Mode.Manual?"归还控制":"接管键鼠";
  back.Visible=m==Mode.Background;cover.Visible=m==Mode.Pause||m==Mode.Starting;
  if(cover.Visible)cover.BringToFront();
  if(view!=null)view.Input(m==Mode.Manual);
  if(m!=Mode.Manual)bar.Focus();
  if(m==Mode.Watch)ShowLoginState();
  loginInput=m==Mode.Manual&&!view.LoggedIn;
  if(m==Mode.Manual)status.Text=loginInput?"仅在 Windows 登录页输入账户密码。登录成功后自动归还控制。":"仅在画面内操作。点「归还控制」或切换到其他应用即可锁定输入。";
  if(m==Mode.Pause)status.Text="暂停显示与输入，不会冻结其他进程。";
 }
 void ShowLoginState(){
  badge.Text=view.LoggedIn?"Muse 工作桌面    /    观看中":"Muse 工作桌面    /    等待登录";
  status.Text=view.LoggedIn?"登录完成。关闭窗口会收起到托盘并保持连接。点「断开」才释放连接。":(view.LoginHint??"点「登录接管」，只在 Windows 登录界面输入账户密码。")+"  本程序不保存密码。";
  control.Text=view.LoggedIn?"接管键鼠":"登录接管";
 }
 void Park(){
  if(view==null||mode==Mode.Starting)return;
  Switch(Mode.Background);back.BringToFront();
  badge.Text="Muse 工作桌面    /    后台控件 · 并行桌面保持连接";
  status.Text="并行桌面输入已锁定。点「恢复并行桌面」返回同一连接。";
 }
 void ResumeView(){
  ClearItems();windows.Items.Clear();view.BringToFront();view.FitToParent();Switch(Mode.Watch);
 }
 internal void VerifyTransitions(){
  if(items.Bottom>back.Height-66||items.Right>back.Width||items.Height<70)throw new Exception("Layout "+items.Bounds+" "+back.Size);
  Switch(Mode.Starting);
  view=new ChildView();stage.Controls.Add(view);view.CreateControl();view.FitToParent();view.Prepare();
  Switch(Mode.Watch);if(view.AcceptsInput||!control.Enabled)throw new Exception("Watch");
  foreach(var sz in new[]{new Size(1000,680),new Size(1270,610),new Size(910,880)}){Size=sz;if(view.Width*5!=view.Height*8||!stage.ClientRectangle.Contains(view.Bounds))throw new Exception("aspect "+view.Bounds);}
  Switch(Mode.Pause);if(view.AcceptsInput||!cover.Visible)throw new Exception("Pause");
  Switch(Mode.Watch);Switch(Mode.Manual);if(!view.AcceptsInput)throw new Exception("Takeover");
  Switch(Mode.Watch);if(view.AcceptsInput)throw new Exception("Return");
  var original=view;Switch(Mode.Manual);Park();
  if(view.AcceptsInput||mode!=Mode.Background||!back.Visible||!connect.Enabled||native.Visible)throw new Exception("park");
  Start();if(view!=original||mode!=Mode.Watch||view.AcceptsInput)throw new Exception("reuse");
  if(!Opacity.Equals(0d))throw new Exception("test form must be transparent");
  var saved=view;Switch(Mode.Manual);LockForTray();Hide();RestoreLab();
  if(saved!=view||view.AcceptsInput||!Visible)throw new Exception("tray view");
  Fallback("test");if(!back.Visible||!connect.Enabled||mode!=Mode.Background||view!=null)throw new Exception("Fallback");
 }
 protected override bool ShowWithoutActivation{get{return Opacity==0;}}
 string launchType;
 DateTime? auditAt;
 void Start(){OpenSession(null);}
 void RecordSession(){
  if(!view.LoggedIn||launchType==null)return;
  if(!auditAt.HasValue){
   auditAt=DateTime.UtcNow.AddSeconds(45);
   ChildView.Log(launchType+" login: "+ChildView.Report());
  }else if(DateTime.UtcNow>=auditAt.Value){
   ChildView.Log(launchType+" +45s: "+ChildView.Report());
   launchType=null;
  }
 }
 void OpenSession(bool? create){
  if(view!=null){ResumeView();return;}
  ChildView.Log("open requested");uint? target;var reason=ChildView.CheckTarget(out target);if(reason!=null){Fallback(reason);MessageBox.Show(this,reason,"并行桌面暂不可用",MessageBoxButtons.OK,MessageBoxIcon.Information);return;}
  if(!create.HasValue&&(!target.HasValue||!ChildView.HasLogin(target.Value))){
   status.Text="没有已登录且可复用的子会话，本次未创建新登录。";
   if(MessageBox.Show(this,"没有可恢复的已登录桌面。为避免重复启动软件，已阻止新登录。打开同会话的轻量便笺吗？","仅恢复桌面",MessageBoxButtons.YesNo)==DialogResult.Yes)OpenLight();
   return;
  }
  if(create.HasValue&&target.HasValue){
   MessageBox.Show(this,"已存在子会话 "+target+"。请使用重新连接，不会新建或注销已有桌面。","保留当前桌面");return;
  }
  var intro=create==true?"实验功能将请求以 Muse 工作台代替默认桌面。系统可能忽略请求，仍会运行登录启动项和计划任务。未更改系统设置。":target.HasValue?"子会话 "+target+" 已断开。它可能来自之前的实验或其他应用。仅在确认是自己的工作桌面时继续重新连接。":"将创建本机 Windows 子会话，可能触发自启动项，共享本机用户权限。";
  if(MessageBox.Show(this,intro+"\n\n如需登录，请在 Windows 系统界面输入账户密码。可切换到后台控件保持连接。退出程序后可能需要重新验证。\n\n继续吗？",create.HasValue?"确认新建 Windows 登录":"仅恢复桌面",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)!=DialogResult.Yes){status.Text="已取消，未连接。";ChildView.Log("cancelled");return;}
  BeginLocal(target,create);
 }
 internal void BeginLocal(uint? target,bool? create){
  launchType=!create.HasValue?"reuse":create.Value?"workbench":"full";auditAt=null;ChildView.Log("request "+launchType);
  ClearItems();windows.Items.Clear();
  try{
   Switch(Mode.Starting);status.Text="仅连接本机子会话，最多等待 120 秒…";
   view=new ChildView();stage.Controls.Add(view);view.CreateControl();view.FitToParent();cover.BringToFront();
   view.Prepare(native.Checked);if(create==true)view.SetWorkbench();view.StartLocal(target,create.HasValue);since=DateTime.UtcNow;monitor.Start();
  }catch(Exception ex){ChildView.Log(ex.ToString());Fallback("启动失败 "+ex.GetBaseException().Message);}
 }
 void Poll(){
  try{
   if(view.Disconnected.HasValue){Fallback((view.LoggedIn?"登录后":"登录完成前")+" RDP 断开，原因码 "+view.Disconnected.Value);return;}
   if(mode==Mode.Manual&&view.LoggedIn&&loginInput){loginInput=false;Switch(Mode.Watch);}
   if(mode==Mode.Watch)ShowLoginState();
   RecordSession();var s=view.State;
   if(mode==Mode.Starting){
    if(s==1&&ChildView.HasChild())Switch(Mode.Watch);
    else if((DateTime.UtcNow-since).TotalSeconds>120)Fallback("连接超时");
   }else if(s!=1||!ChildView.HasChild())Fallback("子会话已断开");
  }catch(Exception ex){ChildView.Log(ex.ToString());Fallback("无法读取连接状态");}
 }
 void Fallback(string reason){
  ChildView.Log("fallback "+reason);monitor.Stop();var old=view;view=null;
  if(old!=null){try{old.Release();}catch{}stage.Controls.Remove(old);}
  ClearItems();windows.Items.Clear();Switch(Mode.Background);back.BringToFront();
  status.Text=reason+"。后台模式可用，请重新选择目标。";
 }
 async void Read(){
  var t=windows.SelectedItem as Target;if(t==null){status.Text="请先刷新并选择一个窗口。";return;}
  ClearItems();await Work(()=>t.Scan());
 }
 async void Execute(){
  var item=items.SelectedItem as Item;if(item==null)return;string input=value.Text;
  if(MessageBox.Show(this,item.target+"\n"+item+"\n"+(item.edit?"覆盖为："+input:"执行一次按钮动作")+"\n\n目标应用可能自行改变焦点或产生外部影响。确认执行？","后台控件操作",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)return;
  ClearItems();await Work(()=>{item.Execute(input);return null;});
 }
 async Task Work(Func<Item[]> fn){
  if(busy)return;busy=true;windows.Enabled=actions.Enabled=connect.Enabled=false;status.Text="正在请求目标应用…";
  try{
   var task=Task.Run(fn);
   if(await Task.WhenAny(task,Task.Delay(5000))!=task)status.Text="目标响应缓慢，尚未重试，请等待。";
   var r=await task;
   if(r==null)status.Text="已提交一次操作，请核对结果。需要继续时重新读取。";
   else{items.Items.AddRange(r);status.Text=r.Length==0?"没有支持的控件，不会改用物理键鼠。":"找到 "+r.Length+" 个控件。选择输入框时可在下方填写新值。";}
  }catch(Exception ex){status.Text="未确认成功，未重试。"+ex.GetBaseException().Message;}
  finally{busy=false;windows.Enabled=actions.Enabled=connect.Enabled=true;}
 }
 [STAThread] static int Main(string[] args){
  Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
  if(args.Length==1&&args[0]=="--workbench"){Application.Run(new Workbench());return 0;}
  if(args.Contains("--test"))return Tests.Run();
  using(var mutex=new Mutex(false,@"Local\Muse.Workspace.Lab.v1")){
   if(!mutex.WaitOne(0)){MessageBox.Show("工作桌面已经打开，请从任务栏切换到现有窗口。");return 1;}
   Application.Run(new Lab());
  }return 0;
 }
}








