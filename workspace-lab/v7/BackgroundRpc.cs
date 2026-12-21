using System;
using System.Collections.Generic;
using System.Drawing;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;

// 同进程内的窗口选择与一次性控件操作。只复用 Background.cs 的 Target / Item，
// 不启动、不关闭、不改动任何外部程序，也不读取密码类控件。
static class BackgroundRpc {
 const int MaxItems=40;   // 单次返回的控件上限，保证序列化结果小于 12KB
 const int MaxLabel=36;
 static Target current;
 static readonly Dictionary<string,Item> issued=new Dictionary<string,Item>();

 // 返回匿名对象，交由调用方的 JavaScriptSerializer 序列化；失败一律 throw。
 public static object Call(string action,Dictionary<string,object> args){
  if(args==null)args=new Dictionary<string,object>();
  var name=(action??"").Trim().ToLowerInvariant();
  if(name=="start")return Start();
  if(name=="scan")return Scan();
  if(name=="click")return Fire(args,false);
  if(name=="set")return Fire(args,true);
  if(name=="stop")return Stop();
  throw new Exception("未知动作："+(name.Length==0?"（空）":name)+"。可用 start / scan / click / set / stop");
 }

 // 弹出本机窗口让用户手动点选并确认；取消、直接关闭都算失败。
 static object Start(){
  Stop();
  var all=Target.List();           // 已排除本进程的窗口
  var picked=Pick(all);
  current=null;issued.Clear();     // 换目标，旧 id 全部作废
  picked.Root();                   // 立刻确认窗口仍然存在且未被替换
  current=picked;
  badge=new Form{Text="Muse · 后台控件",ClientSize=new Size(380,100),StartPosition=FormStartPosition.CenterScreen,FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,BackColor=Color.White};
  badge.Controls.Add(new Label{Text=Cut(picked.name),AutoEllipsis=true,Left=16,Top=14,Width=350,Height=24});
  var stop=new Button{Text="停止授权此窗口",Left=16,Top=45,Width=345,Height=38};
  stop.Click+=(s,e)=>Stop();
  badge.Controls.Add(stop);
  badge.FormClosed+=(s,e)=>{current=null;issued.Clear();badge=null;};
  badge.Show();
  return new{ok=true,action="start",pid=picked.pid,title=Cut(picked.name),windows=all.Length};
 }

 static Target Pick(Target[] all){
  using(var d=new Picker(all)){
   if(d.ShowDialog()!=DialogResult.OK||d.Chosen==null)throw new Exception("已取消选择，未建立任何目标");
   return d.Chosen;
  }
 }

 // 读取当前目标的控件，并发一次性 id；重新 scan 会作废上一批 id。
 static object Scan(){
  var t=Need();
  var found=t.Scan();
  issued.Clear();
  var list=new List<object>();
  for(int pass=0;pass<2;pass++){   // 先给有名字的控件，再用未命名的补空位
   foreach(var it in found){
    if(list.Count>=MaxItems)break;
    bool named=!String.IsNullOrEmpty(it.label);
    if((pass==0)!=named)continue;
    var id=NewId();
    while(issued.ContainsKey(id))id=NewId();
    issued.Add(id,it);
    list.Add(new{id=id,kind=it.edit?"edit":"button",label=Cut(it.label)});
   }
  }
  return new{ok=true,action="scan",pid=t.pid,title=Cut(t.name),count=list.Count,total=found.Length,more=found.Length>list.Count,items=list.ToArray()};
 }

 // click 只作用于按钮，set 只作用于可写输入框；执行前校验目标与控件未变化，id 一次性。
 static object Fire(Dictionary<string,object> args,bool set){
  var t=Need();
  var id=Field(args,"id").Trim();
  if(id.Length==0)throw new Exception("缺少 id，请先 scan");
  Item item;
  if(!issued.TryGetValue(id,out item))throw new Exception("id 已失效，请重新 scan");
  if(!Object.ReferenceEquals(item.target,t))throw new Exception("目标已更换，请重新 start 与 scan");
  if(set?!item.edit:item.edit)throw new Exception(set?"该 id 不是可写输入框，请用 click":"该 id 是输入框，请用 set 并给出 text");
  string text=null;
  if(set){
   if(!args.ContainsKey("text"))throw new Exception("set 需要 text 参数");
   text=Field(args,"text");
  }
  issued.Clear();               // 先作废，失败也不再复用
  t.Root();                        // 目标进程、标题、可见性变化会抛错
  item.Execute(text);              // 控件变化或过期会抛错，不会改用物理键鼠
  return new{ok=true,action=set?"set":"click",id=id,pid=t.pid,title=Cut(t.name),text=set?text:null,invalidated=true};
 }

 static Form badge;
 static object Stop(){
  if(badge!=null)badge.Close();
  var n=issued.Count;
  issued.Clear();current=null;
  return new{ok=true,action="stop",cleared=n};
 }

 static Target Need(){
  if(current==null)throw new Exception("尚未选择目标窗口，请先调用 start");
  return current;
 }

 static string Field(Dictionary<string,object> args,string key){
  object v;
  if(!args.TryGetValue(key,out v)||v==null)return "";
  return Convert.ToString(v);
 }

 static string NewId(){
  var b=new byte[6];
  using(var r=new RNGCryptoServiceProvider())r.GetBytes(b);
  var sb=new StringBuilder(12);
  for(int i=0;i<b.Length;i++)sb.Append(b[i].ToString("x2"));
  return sb.ToString();
 }

 static string Cut(string s){
  if(String.IsNullOrEmpty(s))return "";
  var t=s.Replace("\r"," ").Replace("\n"," ").Replace("\t"," ").Trim();
  while(t.Contains("  "))t=t.Replace("  "," ");
  return t.Length>MaxLabel?t.Substring(0,MaxLabel)+"…":t;
 }

 // 选择窗口用的小窗口：不预选任何条目，必须手动点选后确认。
 sealed class Picker:Form {
  static readonly Color Ink=Color.FromArgb(22,42,58),Accent=Color.FromArgb(19,105,99),Muted=Color.FromArgb(112,130,142),Line=Color.FromArgb(226,234,238);
  readonly ListBox list=new ListBox();
  readonly Button ok=new Button();
  readonly Font nameFont=new Font("Microsoft YaHei UI",10f);
  readonly Font pidFont=new Font("Microsoft YaHei UI",8.5f);
  public Target Chosen;

  public Picker(Target[] all){
   Text="后台控件 · 选择目标窗口";
   Font=new Font("Microsoft YaHei UI",10f);
   FormBorderStyle=FormBorderStyle.FixedDialog;MaximizeBox=false;MinimizeBox=false;
   ShowInTaskbar=false;StartPosition=FormStartPosition.CenterScreen;ClientSize=new Size(572,412);BackColor=Color.White;

   var head=new Panel{Dock=DockStyle.Top,Height=88,BackColor=Ink};
   head.Controls.Add(new Label{Text="选择要操作的窗口",ForeColor=Color.White,Font=new Font("Microsoft YaHei UI",15f,FontStyle.Bold),AutoSize=true,Location=new Point(26,14)});
   head.Controls.Add(new Label{Text="只读取该窗口里可见的按钮和可写的非密码输入框，不启动也不关闭任何程序。",ForeColor=Color.FromArgb(190,210,218),Font=new Font("Microsoft YaHei UI",9f),AutoSize=true,Location=new Point(28,50)});

   list.SetBounds(26,106,520,206);
   list.BorderStyle=BorderStyle.FixedSingle;list.IntegralHeight=false;
   list.DrawMode=DrawMode.OwnerDrawFixed;list.ItemHeight=42;list.Font=nameFont;
   list.Items.AddRange(all);
   list.DrawItem+=Draw;list.SelectedIndexChanged+=(s,e)=>{ok.Enabled=list.SelectedIndex>=0;};
   list.DoubleClick+=(s,e)=>{if(list.SelectedIndex>=0)ok.PerformClick();};

   var hint=new Label{AutoSize=false,Location=new Point(26,324),Size=new Size(520,20),ForeColor=Muted,Font=new Font("Microsoft YaHei UI",9f),
    Text=all.Length==0?"没有找到其他进程的可见窗口，请先打开目标程序再重试。":"不会替你预选窗口；请点选一项再确认，取消即视为失败。"};
   if(all.Length==0)list.Enabled=false;

   var cancel=new Button{Text="取消",DialogResult=DialogResult.Cancel,FlatStyle=FlatStyle.Flat,Size=new Size(96,34),Location=new Point(340,352),BackColor=Color.White,ForeColor=Ink};
   cancel.FlatAppearance.BorderColor=Line;
   ok.Text="确认目标";ok.FlatStyle=FlatStyle.Flat;ok.Enabled=false;ok.Size=new Size(110,34);ok.Location=new Point(446,352);
   ok.BackColor=Accent;ok.ForeColor=Color.White;ok.FlatAppearance.BorderSize=0;
   ok.Click+=(s,e)=>{var t=list.SelectedItem as Target;if(t==null)return;Chosen=t;DialogResult=DialogResult.OK;};

   AcceptButton=null;CancelButton=cancel;
   Controls.AddRange(new Control[]{head,list,hint,cancel,ok});
   Shown+=(s,e)=>{if(all.Length>0)list.Focus();};
  }

  void Draw(object sender,DrawItemEventArgs e){
   if(e.Index<0||e.Index>=list.Items.Count)return;
   var t=list.Items[e.Index] as Target;if(t==null)return;
   bool on=(e.State&DrawItemState.Selected)!=0;
   using(var back=new SolidBrush(on?Accent:Color.White))e.Graphics.FillRectangle(back,e.Bounds);
   TextRenderer.DrawText(e.Graphics,Cut(t.name),nameFont,new Rectangle(e.Bounds.X+14,e.Bounds.Y+5,e.Bounds.Width-120,20),
    on?Color.White:Ink,TextFormatFlags.EndEllipsis|TextFormatFlags.NoPrefix|TextFormatFlags.VerticalCenter);
   TextRenderer.DrawText(e.Graphics,"PID "+t.pid,pidFont,new Rectangle(e.Bounds.Right-104,e.Bounds.Y+5,90,20),
    on?Color.FromArgb(206,226,224):Muted,TextFormatFlags.Right|TextFormatFlags.VerticalCenter|TextFormatFlags.NoPrefix);
   using(var pen=new Pen(Line))e.Graphics.DrawLine(pen,e.Bounds.Left+14,e.Bounds.Bottom-1,e.Bounds.Right-14,e.Bounds.Bottom-1);
  }
 }
}
