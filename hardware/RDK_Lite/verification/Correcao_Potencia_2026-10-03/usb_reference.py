import pcbnew as p,math,json
from pathlib import Path
O=Path(__file__).resolve().parent;b=p.LoadBoard(str(O.parents[1]/'RDK_Lite.kicad_pcb'))
def pt(v):return(p.ToMM(v.x),p.ToMM(v.y))
out={}
for net in ['USB_DP','USB_DM']:
 total=ground=0.;gaps=[];vias=[]
 for t in b.GetTracks():
  if t.GetNetname()!=net:continue
  if isinstance(t,p.PCB_VIA):vias.append({'position':pt(t.GetPosition()),'diameter_mm':p.ToMM(t.GetWidth(p.F_Cu)),'drill_mm':p.ToMM(t.GetDrillValue())});continue
  a=pt(t.GetStart());z=pt(t.GetEnd());length=math.dist(a,z);n=max(1,math.ceil(length/.025));other=p.B_Cu if t.GetLayer()==p.F_Cu else p.F_Cu;zones=[zz.GetFilledPolysList(other) for zz in b.Zones() if zz.GetLayer()==other and zz.GetNetname()=='GND'];gap=0
  for i in range(n):
   f=(i+.5)/n;x=a[0]*(1-f)+z[0]*f;y=a[1]*(1-f)+z[1]*f;v=p.VECTOR2I(p.FromMM(x),p.FromMM(y));ok=any(q.Contains(v) for q in zones);total+=length/n
   if ok:
    ground+=length/n
    if gap:gaps.append(gap);gap=0
   else:gap+=length/n
  if gap:gaps.append(gap)
 out[net]={'total_planar_segments_mm':total,'opposite_ground_centerline_mm':ground,'opposite_ground_centerline_percent':100*ground/total,'largest_unreferenced_run_within_single_segment_mm':max(gaps),'vias':vias}
f=next(f for f in b.GetFootprints() if f.GetReference()=='J4');out['J4_polarity']={'pads':[{'pin':a.GetNumber(),'net':a.GetNetname(),'position':pt(a.GetPosition())} for a in f.Pads() if a.GetNumber() in ['1','2']],'marks':[{'text':g.GetText(),'position':pt(g.GetPosition())} for g in f.GraphicalItems() if isinstance(g,p.PCB_TEXT) and g.GetText() in ['+','-']]}
(O/'usb_and_polarity.json').write_text(json.dumps(out,indent=2)+'\n');print(json.dumps(out,indent=2))
