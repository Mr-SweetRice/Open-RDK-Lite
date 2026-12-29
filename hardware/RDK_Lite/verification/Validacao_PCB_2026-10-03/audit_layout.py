"""Read-only KiCad connectivity audit and first-order copper screening.
Runs with pcbnew, networkx. Node costs use whole trace segments (not a field solve).
"""
import pcbnew as p,networkx as nx,math,json,hashlib,collections
from pathlib import Path
O=Path(__file__).resolve().parent;R=O.parents[1];board=R/'RDK_Lite.kicad_pcb';b=p.LoadBoard(str(board));b.BuildConnectivity();c=b.GetConnectivity()
def uid(t):return t.m_Uuid.AsString()
def pt(v):return [p.ToMM(v.x),p.ToMM(v.y)]
objects={uid(t):t for t in b.GetTracks()}
for f in b.GetFootprints():
 for a in f.Pads():objects[uid(a)]=a
rho=.0004925714285714286 # ohm / square at 20 C, 35um, rho Cu 1.724e-8 ohm m
meta={};G=nx.Graph()
for k,t in objects.items():
 if isinstance(t,p.PAD):d={'type':'pad','ref':t.GetParentFootprint().GetReference(),'pin':t.GetNumber(),'position':pt(t.GetPosition()),'r_ohm':0,'length_mm':0,'net':t.GetNetname()}
 elif isinstance(t,p.PCB_VIA):
  drill=p.ToMM(t.GetDrillValue());rv=1.724e-5*1.6/(math.pi*(drill+.025)*.025)
  d={'type':'via','position':pt(t.GetPosition()),'diameter_mm':p.ToMM(t.GetWidth(p.F_Cu)),'drill_mm':drill,'r_ohm':rv,'length_mm':0,'net':t.GetNetname()}
 else:
  length=p.ToMM(t.GetLength());w=p.ToMM(t.GetWidth());d={'type':'track','start':pt(t.GetStart()),'end':pt(t.GetEnd()),'layer':t.GetLayerName(),'width_mm':w,'length_mm':length,'r_ohm':rho*length/w,'net':t.GetNetname()}
 meta[k]=d;G.add_node(k)
for k,t in objects.items():
 for q in list(c.GetConnectedTracks(t))+list(c.GetConnectedPads(t)):
  z=uid(q)
  if z in meta and meta[z]['net']==meta[k]['net']:G.add_edge(k,z,weight=(meta[k]['r_ohm']+meta[z]['r_ohm'])/2)
def pads(ref,pin):return [k for k,m in meta.items() if m['type']=='pad' and m['ref']==ref and m['pin']==pin]
requests=[('Bateria à chave','J4','1','SW1','2',6),('Chave ao buck','SW1','3','U7','8',4),('Chave a F1','SW1','3','F1','1',4.8),('F1 a U10','F1','2','U10','12',3),('F1 a U11','F1','2','U11','12',3),('USB a D8','J1','A4','D8','2',3),('D8 a F2','D8','1','F2','1',3),('D9 a F2','D9','1','F2','1',4),('Indutor a D9','L3','2','D9','2',4),('5V ao regulador','F2','2','U8','3',.5)]
for f in b.GetFootprints():
 if f.GetReference().startswith('J') and any(a.GetNetname()=='5V_SERVO' for a in f.Pads()):
  a=next(a for a in f.Pads() if a.GetNetname()=='5V_SERVO');requests.append(('5V a '+f.GetReference(),'F2','2',f.GetReference(),a.GetNumber(),.5))
res=[]
for label,fr,fp,tr,tp,current in requests:
 best=None
 for start in pads(fr,fp):
  for end in pads(tr,tp):
   if not nx.has_path(G,start,end):continue
   path=nx.shortest_path(G,start,end,weight='weight');rr=sum(meta[k]['r_ohm'] for k in path)
   if best is None or rr<best[0]:best=(rr,path,start,end)
 if not best:res.append({'label':label,'ERROR':'no path'});continue
 rr,path,s,e=best;net=meta[s]['net'];gn=G.subgraph([k for k,v in meta.items() if v['net']==net]).copy();mandatory=[]
 for k in list(nx.articulation_points(gn)):
  if k in [s,e] or k not in path:continue
  h=gn.copy();h.remove_node(k)
  if not nx.has_path(h,s,e):mandatory.append(k)
 tracks=[meta[k] for k in path if meta[k]['type']=='track'];vias=[meta[k] for k in path if meta[k]['type']=='via'];r={'label':label,'from':fr+'.'+fp,'to':tr+'.'+tp,'net':net,'screening_current_A':current,'sum_segment_length_mm':sum(m['length_mm'] for m in tracks),'sum_segment_R_ohm':rr,'min_trace_width_mm':min(m['width_mm'] for m in tracks),'vias':vias,'mandatory_items':[dict(uuid=k,**meta[k]) for k in mandatory],'path':[dict(uuid=k,**meta[k]) for k in path]};res.append(r)
 print(label,'L',round(r['sum_segment_length_mm'],2),'R',round(rr,4),'minw',r['min_trace_width_mm'],'vias',len(vias),'mandatory vias',len([k for k in mandatory if meta[k]['type']=='via']))
widths=[.2,.3,.5,1,1.5,2,3];thermal=[]
for w in widths:
 wm=w/.0254;tm=.035/.0254;thermal.append({'width_mm':w,'I_10C_A':math.sqrt(10/(215.3*wm**-1.15*tm**-1)),'I_20C_A':math.sqrt(20/(215.3*wm**-1.15*tm**-1)),'dT_3A_C':215.3*9*wm**-1.15*tm**-1,'dT_4A_C':215.3*16*wm**-1.15*tm**-1})
usb={}
for net,pins,target in [('USB_DP',['A6','B6'],'14'),('USB_DM',['A7','B7'],'13')]:usb[net]={pin:any(nx.has_path(G,a,z) for a in pads('J1',pin) for z in pads('U9',target)) for pin in pins}
capacitors=[]
for ref,target,pin in [('C103','D3','1'),('C72','U10','12'),('C77','U11','12'),('C84','U12','24'),('C85','U12','24'),('C68','U9','2'),('C67','U9','2'),('C66','U9','2'),('C64','U8','2')]:
 aa=[m for m in meta.values() if m['type']=='pad' and m['ref']==ref and m['net']!='GND'];zz=[m for m in meta.values() if m['type']=='pad' and m['ref']==target and m['pin']==pin]
 matching=[(a,z) for a in aa for z in zz if a['net']==z['net']]
 if matching:capacitors.append({'capacitor':ref,'target':target+'.'+pin,'pad_center_distance_mm':min(math.dist(a['position'],z['position']) for a,z in matching)})
out={'sha256':hashlib.sha256(board.read_bytes()).hexdigest(),'assumptions':{'copper_um':35,'via_plating_um':25,'thickness_mm':1.6,'rho_cu_ohm_m':1.724e-8,'temperature_C':20,'warning':'Whole-segment route sums, not equivalent-network resistances; no ground return/contact/component resistance; via plating assumed. Thermal formula is screening, not a board simulation.'},'paths':res,'trace_screening':thermal,'usb_pin_continuity':usb,'capacitor_distances':capacitors,'gnd_zone_count':len([z for z in b.Zones() if z.GetNetname()=='GND'])}
(O/'measurements.json').write_text(json.dumps(out,indent=2)+'\n');print('thermal',thermal);print('caps',capacitors)
