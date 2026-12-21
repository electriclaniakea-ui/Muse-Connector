using System;
static class ReuseTests {
 static void Check(uint? expected,uint? current,string reason,bool allowFresh,bool want,string label){
  bool got=ChildView.CanConnect(expected,current,reason,allowFresh);
  if(got!=want)throw new Exception("ReuseTests "+label+": wanted "+want+", got "+got);
 }
 public static void Run(){
  Check(2,2,null,false,true,"same id, no fresh");
  Check(2,2,null,true,true,"same id, fresh allowed");
  Check(1,1,null,false,true,"same id 1");
  Check(1,1,null,true,true,"same id 1, fresh allowed");
  Check(0,0,null,false,true,"same id 0");
  Check(uint.MaxValue,uint.MaxValue,null,false,true,"same id max");
  Check(uint.MaxValue,uint.MaxValue,null,true,true,"same id max, fresh allowed");
  Check(null,null,null,true,true,"fresh connect");
  Check(null,null,null,false,false,"fresh without allowance");
  Check(null,null,"no child sessions",true,false,"fresh blocked by reason");
  Check(null,null,"no child sessions",false,false,"fresh blocked by reason, no allowance");
  Check(null,null,"",true,false,"empty reason still blocks fresh");
  Check(2,2,"existing child session",false,false,"reuse blocked by reason");
  Check(2,2,"existing child session",true,false,"reuse blocked by reason, fresh allowed");
  Check(5,5,"",false,false,"reuse blocked by empty reason");
  Check(2,3,null,true,false,"id changed");
  Check(uint.MaxValue,2,null,true,false,"expected max, current differs");
  Check(2,null,null,true,false,"expected id, nothing there");
  Check(0,null,null,true,false,"expected 0, nothing there");
  Check(null,2,null,true,false,"no expectation, session present");
  Check(null,uint.MaxValue,null,true,false,"no expectation, current max");
 }
}
