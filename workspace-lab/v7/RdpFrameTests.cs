using System;
using System.Drawing;
using System.IO;
using System.Web.Script.Serialization;
class RdpFrameTests {
 static void Reject(Action a){
  try{a();}catch{return;}
  throw new Exception("unexpected acceptance");
 }
 public static void Main(){
  var bounds=new Rectangle(0,0,1280,800);
  var window=new IntPtr(42);
  for(int i=0;i<4;i++){
   var image=new Bitmap(1280,800);
   using(var g=Graphics.FromImage(image))g.Clear(Color.Teal);
   using(var f=new RdpFrame(image,bounds,window)){
    var json=new JavaScriptSerializer();
    dynamic data=f.Export();
    string key=data.frame;
    var raw=Convert.FromBase64String((string)data.base64);
    using(var stream=new MemoryStream(raw))
    using(var decoded=new Bitmap(stream))if(decoded.Size!=bounds.Size||json.Serialize((object)data).Length<100)throw new Exception();
    if(i==1){Reject(()=>f.Consume(key,bounds,window,DateTime.UtcNow.AddMinutes(2)));continue;}
    if(i==2){Reject(()=>f.Consume(key,bounds,new IntPtr(43),DateTime.UtcNow));continue;}
    if(i==3){Reject(()=>f.Consume("wrong",bounds,window,DateTime.UtcNow));continue;}
    f.Consume(key,bounds,window,DateTime.UtcNow);
    Reject(()=>f.Consume(key,bounds,window,DateTime.UtcNow));
    Reject(()=>f.Patch(-1,0));Reject(()=>f.Patch(1280,0));
    var patch=f.Patch(1279,799);
    using(var sample=image.Clone(patch,image.PixelFormat)){
     if(!f.Matches(patch,sample))throw new Exception();
     sample.SetPixel(0,0,Color.Red);
     if(f.Matches(patch,sample))throw new Exception();
    }
   }
  }
  Console.WriteLine("PASS synthetic JPEG, bounds, stale region, replay, expiry and target change");
 }
}
