using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;

// One approval can refer to only one recent frame of the same foreground window.
sealed class RdpFrame : IDisposable {
 readonly string key=Guid.NewGuid().ToString("N");
 readonly DateTime expires=DateTime.UtcNow.AddSeconds(90);
 readonly Rectangle bounds;
 readonly IntPtr foreground;
 readonly Bitmap image;
 bool spent;
 public RdpFrame(Bitmap source,Rectangle screen,IntPtr window){
  image=source;bounds=screen;foreground=window;
 }
 public object Export(){
  using(var mem=new MemoryStream()){
   image.Save(mem,ImageFormat.Jpeg);
   if(mem.Length>1800000)throw new Exception("截图过大");
   return new{frame=key,width=image.Width,height=image.Height,mimeType="image/jpeg",base64=Convert.ToBase64String(mem.ToArray())};
  }
 }
 public void Consume(string token,Rectangle screen,IntPtr window,DateTime now){
  bool used=spent;spent=true;
  if(used||token!=key||now>expires||screen!=bounds||window==IntPtr.Zero||window!=foreground)throw new Exception("截图已失效，请重新截图");
 }
 public Rectangle Patch(int x,int y){
  if(x<0||y<0||x>=image.Width||y>=image.Height)throw new Exception("无效坐标");
  return Rectangle.Intersect(new Rectangle(0,0,image.Width,image.Height),new Rectangle(x-10,y-10,21,21));
 }
 public bool Matches(Rectangle patch,Bitmap current){
  for(int y=0;y<patch.Height;y++)for(int x=0;x<patch.Width;x++)
   if(image.GetPixel(patch.X+x,patch.Y+y)!=current.GetPixel(x,y))return false;
  return true;
 }
 public void Dispose(){image.Dispose();}
}
