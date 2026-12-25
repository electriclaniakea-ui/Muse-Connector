using System;
using System.Threading;
class RdpLifecycleTests {
 static void Require(bool ok){if(!ok)throw new Exception("RDP lifecycle assertion failed");}
 public static void Main(){
  string key=Guid.NewGuid().ToString("N");
  Require(!RdpRpc.CanEnd(null,3,1,true));
  Require(!RdpRpc.CanEnd(key,1,1,true));
  Require(!RdpRpc.CanEnd(key,-1,1,true));
  Require(!RdpRpc.CanEnd(key,3,1,false));
  Require(RdpRpc.CanEnd(key,3,1,true));
  Require(Workbench.Command(key).EndsWith("--workbench "+key));
  Require(RdpRpc.EndState(4,true,false)=="logging_off");
  Require(RdpRpc.EndState(null,true,true)=="logoff_unconfirmed");
  Require(RdpRpc.EndState(0,true,true)=="logoff_unconfirmed");
  Require(RdpRpc.EndState(-1,true,true)=="logged_off");
  using(var ev=new EventWaitHandle(false,EventResetMode.AutoReset,RdpRpc.Signal(key,3))){
   using(var peer=EventWaitHandle.OpenExisting(RdpRpc.Signal(key,3),System.Security.AccessControl.EventWaitHandleRights.Modify)){
    peer.Set();peer.Set();Require(ev.WaitOne(0)&&!ev.WaitOne(0));
   }
   EventWaitHandle other;
   Require(!EventWaitHandle.TryOpenExisting(RdpRpc.Signal(key,4),out other));
  }
  Console.WriteLine("PASS RDP ownership, unique event, coalesced requests, timeout and verified exit");
 }
}
