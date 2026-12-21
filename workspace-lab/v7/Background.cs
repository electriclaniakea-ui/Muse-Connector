using System;
using System.Collections.Generic;
using System.Linq;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Automation;
using System.Text;

class Target {
 public IntPtr hwnd;
 public uint pid;
 public string name;
 delegate bool Visitor(IntPtr h,IntPtr p);
 [DllImport("user32.dll")] static extern bool EnumWindows(Visitor fn,IntPtr p);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder b,int size);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint id);
 static string Title(IntPtr h){var b=new StringBuilder(512);GetWindowText(h,b,512);return b.ToString();}
 public override string ToString(){return name+"   ·   "+pid;}
 public static Target[] List(){
  var a=new List<Target>();int self=Process.GetCurrentProcess().Id;
  EnumWindows((h,p)=>{
   uint pid;GetWindowThreadProcessId(h,out pid);
   if(pid!=0&&pid!=self&&IsWindowVisible(h)){
    var n=Title(h);if(n.Length>0)a.Add(new Target{hwnd=h,pid=pid,name=n});
   }return true;
  },IntPtr.Zero);return a.ToArray();
 }
 public AutomationElement Root(){
  uint now;GetWindowThreadProcessId(hwnd,out now);
  if(now!=pid||!IsWindowVisible(hwnd)||Title(hwnd)!=name)throw new Exception("目标已改变，请重新选择窗口");
  return AutomationElement.FromHandle(hwnd);
 }
 public Item[] Scan(){
  var result=new List<Item>();
  var queue=new Queue<AutomationElement>();queue.Enqueue(Root());
  var walker=TreeWalker.ControlViewWalker;int count=1;
  while(queue.Count>0){
   var el=queue.Dequeue();
   if(el.Current.ProcessId!=pid||el.Current.IsPassword)continue;
   if(Item.Supports(el))result.Add(new Item{target=this,element=el,kind=el.Current.ControlType,label=el.Current.Name,id=el.GetRuntimeId(),stamp=DateTime.UtcNow});
   if(count>=350)continue;
   var child=walker.GetFirstChild(el);
   while(child!=null&&count<350){queue.Enqueue(child);count++;child=walker.GetNextSibling(child);}
  }return result.ToArray();
 }
}
class Item {
 public Target target;public AutomationElement element;public ControlType kind;public string label;public int[] id;public DateTime stamp;
 public bool edit{get{return kind==ControlType.Edit;}}
 public override string ToString(){return (edit?"输入框    ":"按钮       ")+(String.IsNullOrEmpty(label)?"（未命名）":label);}
 public static bool Supports(AutomationElement e){
  var a=e.Current;object v;
  if(!a.IsEnabled||a.IsPassword||a.IsOffscreen)return false;
  if(a.ControlType==ControlType.Edit)return e.TryGetCurrentPattern(ValuePattern.Pattern,out v)&&!((ValuePattern)v).Current.IsReadOnly;
  return a.ControlType==ControlType.Button&&e.TryGetCurrentPattern(InvokePattern.Pattern,out v);
 }
 public void Execute(string value){
  var root=target.Root();var a=element.Current;
  if((DateTime.UtcNow-stamp).TotalSeconds>60||a.ProcessId!=target.pid||a.ControlType!=kind||a.Name!=label||!Supports(element)||!id.SequenceEqual(element.GetRuntimeId()))throw new Exception("控件已变化或过期，请重新读取");
  var parent=element;int depth=0;
  while(parent!=null&&!Automation.Compare(root,parent)&&depth++<50)parent=TreeWalker.RawViewWalker.GetParent(parent);
  if(parent==null||!Automation.Compare(root,parent))throw new Exception("窗口归属变化，已取消");
  if(edit)((ValuePattern)element.GetCurrentPattern(ValuePattern.Pattern)).SetValue(value);
  else ((InvokePattern)element.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
 }
}
