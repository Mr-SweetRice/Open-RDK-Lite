#!/usr/bin/env python3
"""Presentation-only rewrite from preserved native schematics/netlist.
Use baseline in docs/historico_PreLayout; never infer connectivity from stale BOM.
Generate in a staging directory; compare pin partitions before installation.
"""
from pathlib import Path
import sexpdata as sx, json, copy, math, uuid, heapq, collections, sys
S=sx.Symbol
ROOT=Path(__file__).resolve().parents[1];SRC=ROOT/'docs/historico_PreLayout';OUT=Path(sys.argv[1] if len(sys.argv)>1 else '/tmp/rdk-layout');OUT.mkdir(exist_ok=True,parents=True)
def tag(x):return str(x[0]) if isinstance(x,list) and x else ''
def sub(x,k):return next((a for a in x if tag(a)==k),None)
def uid(t):return str(uuid.uuid5(uuid.NAMESPACE_URL,'rdk-layout/'+t))
def parse(t):return sx.loads(t)
def q(t):return json.dumps(str(t),ensure_ascii=False)
def fx(t,x,y,size=1.27):return parse(f'(text {q(t)} (at {x} {y} 0) (effects (font (size {size} {size})) (justify left top)) (uuid "{uid(t+str(x)+str(y))}"))')
oldroot=sx.loads((SRC/'RDK_Lite.kicad_sch').read_text());rootid=sub(oldroot,'uuid')[1]
netlist=sx.loads((SRC/'baseline.net').read_text());pn={}
for n in sub(netlist,'nets')[1:]:
 for v in n:
  if tag(v)=='node':pn[sub(v,'ref')[1],sub(v,'pin')[1]]=sub(n,'name')[1]
parts={};libs={};oldpage={}
for f in SRC.glob('*.kicad_sch'):
 a=sx.loads(f.read_text());ls=sub(a,'lib_symbols')
 if ls:
  for n in ls[1:]:libs[n[1]]=n
 for n in a:
  if tag(n)=='symbol':
   props={v[1]:v[2] for v in n if tag(v)=='property'};ref=props['Reference'];parts[ref]=n;oldpage[ref]=f.stem
   if ref.startswith('#'):
    # Preserve flags by resolving the original pin's wire stub and attached global label.
    xy=tuple(sub(n,'at')[1:3]);lsym=libs[sub(n,'lib_id')[1]]
    for g in lsym:
     if tag(g)=='symbol':
      for pin in g:
       if tag(pin)=='pin':
        at=sub(pin,'at');pt=(round(xy[0]+at[1],4),round(xy[1]-at[2],4));pts={pt}
        for w in a:
         if tag(w)=='wire':
          ps=[tuple(x[1:]) for x in sub(w,'pts')[1:]]
          if pt in ps:pts.update(ps)
        found=[v[1] for v in a if tag(v)=='global_label' and tuple(sub(v,'at')[1:3]) in pts]
        assert len(set(found))==1,(ref,found)
        pn[ref,sub(pin,'number')[1]]=found[0]
# Placement coordinates are on a 1.27 mm grid (units below).
pages=[]
def page(slug,title,note,placements):
 pages.append(dict(slug=slug,title=title,note=note,placements=placements))
page('01_USB','USB-C / dados e protecao','Entrada USB-C 5 V sem PD. Protecao ESD e resistores CC no mesmo circuito.',{
 'J1':(60,80),'U2':(105,85),'R126':(78,120),'R127':(94,120),'C3':(48,45),'R9':(142,72,90),'R10':(142,99,90),'#FLG1':(32,40),'#FLG2':(35,140)})
page('02_Bateria','Bateria / chave geral / leitura de tensao','F1 protege somente os motores; o buck deriva de VBAT_SYSTEM antes de F1.',{
 'J4':(35,60),'Q8':(80,62),'Q9':(123,62),'SW1':(85,113),'R40':(110,97),'C36':(153,90),'R128':(198,76),'R129':(198,114),'C104':(222,114),'F1':(187,48,90),'#FLG13':(25,42),'#FLG14':(25,145),'#FLG8':(158,45)})
page('03_Buck_5V','Conversor buck / TPS56637 / 5 V','EN aberto por projeto. Realimentacao tomada antes do seletor de fontes.',{
 'U7':(116,90),'L3':(177,73,90),'C49':(149,92),'C50':(70,127),'R49':(70,103),'R46':(45,104),'R47':(45,143),'R48':(80,64),'C51':(140,44),'C52':(163,44),'C53':(187,44),
 'C54':(205,108),'C55':(229,108),'C56':(253,108),'C57':(277,108),'C58':(205,142),'C59':(245,142)})
page('04_Seletor_5V','Seletor USB / buck / fusivel de 5 V','TPS2121 seleciona as fontes. Saida comum para logica e seis servos.',{
 'U15':(130,91),'R130':(55,70),'R131':(55,116),'R132':(87,70),'R133':(87,116),'C106':(35,48),'C107':(74,45),'R134':(175,113),'C105':(206,113),'C108':(234,84),'F2':(263,65,90),'#FLG15':(287,63)})
page('05_Regulador_3V3','Regulador linear / AMS1117-3.3','Capacitor de saida de tantalo mantido para estabilidade. Alimentacao de entrada: 5 V.',{
 'U8':(120,85),'C62':(63,109),'C63':(88,109),'C64':(165,109),'#FLG10':(180,68)})
page('06_ESP32','ESP32-S3 / alimentacao / BOOT e RESET','Conexoes entre pranchas identificadas por portas. Pull-ups dos botoes BTN1-4 habilitados no firmware.',{
 'U9':(145,109),'C66':(95,53),'C67':(125,53),'C68':(155,53),'R54':(57,69),'R55':(88,82),'C69':(37,108),'SW2':(55,137),'SW3':(90,155),
 'J28':(246,148),'R123':(204,151),'R124':(224,179)})
for i,ic,c0,jf,j1,j2,res,flag in [(1,'U10',70,'J8','J9','J10','R58','#FLG11'),(2,'U11',75,'J11','J12','J13','R65','#FLG12')]:
 page('0'+str(6+i)+'_Motores',f'Ponte H / motores {2*i-1} e {2*i}', 'DRV8833PWP com desacoplamento, conector nFAULT e conectores dos motores / encoders.',{
 ic:(120,100),f'C{c0}':(73,66),f'C{c0+1}':(113,49),f'C{c0+2}':(153,49),f'C{c0+3}':(183,49),f'C{c0+4}':(221,49),jf:(210,86),j1:(234,126),j2:(234,171),res:(174,77),flag:(249,46)})
page('09_Servos','Seis servos / SG90','Sem R/C individuais. 5 V compartilhados com a logica; corrente total depende da fonte.',{
 'J14':(65,60),'J15':(133,60),'J16':(201,60),'J17':(65,112),'J29':(133,112),'J30':(201,112)})
page('10_Expansor_I2C','I2C / TCA9548A / oito portas','Endereco 0x70. Modulos externos fornecem seus proprios pull-ups de 3,3 V. Selecionar um canal por vez.',{
 'U12':(135,116),'R94':(70,61,180),'R95':(95,61,180),'C84':(133,43),'C85':(160,43),**{f'J{18+i}':(245,48+i*20) for i in range(8)}})
page('11_IMU_OLED','IMU / LSM6DS3 / modulo OLED','Barramento principal compartilhado com ESP32 e TCA9548A. Pull-ups na prancha do expansor.',{
 'U13':(113,100),'J26':(177,122),'J27':(231,77),'C94':(68,57),'C95':(96,57),'C96':(126,57),'C97':(157,57)})
page('12_Botoes','Botoes de usuario / BTN1 a BTN4','Ativos em nivel baixo. Configurar GPIO41/42/47/48 como entradas com pull-up interno e debounce.',{
 **{f'SW{4+i}':(57+i*65,85) for i in range(4)},**{f'C{98+i}':(76+i*65,110) for i in range(4)}})
page('13_RGB','LED RGB / conversor de nivel','74AHCT1G125 adapta o sinal do ESP32 para o WS2812B alimentado em 5 V.',{
 'U14':(109,91),'D3':(209,91),'R118':(160,90,90),'R119':(66,115),'C102':(109,51),'C103':(209,51)})
page('14_Buzzer','Buzzer / acionamento por MOSFET','Buzzer passivo de 5 V; sinal BUZZER_PWM gerado pelo ESP32.',{
 'Q10':(134,111),'R120':(72,111,90),'R121':(99,143),'BZ1':(139,67),'D4':(172,70,90),'R122':(201,70)})
page('15_Indicadores','Indicadores de alimentacao','Verde: bateria apos chave. Amarelo: 5 V apos F2. Vermelho: saida 3,3 V.',{
 'R135':(65,65),'D5':(65,112,90),'R136':(135,65),'D6':(135,112,90),'R137':(205,65),'D7':(205,112,90)})
placed=[r for pg in pages for r in pg['placements']];assert set(placed)==set(parts),(set(parts)-set(placed),set(placed)-set(parts));assert len(placed)==len(set(placed))
netpages=collections.defaultdict(set)
for pg in pages:
 for ref in pg['placements']:
  for (r,p),net in pn.items():
   if r==ref and not net.startswith('unconnected-'):netpages[net].add(pg['slug'])
D=[(1,0),(0,1),(-1,0),(0,-1)]
def add(p,d):return p[0]+d[0],p[1]+d[1]
def mm(p):return tuple(round(v*1.27,4) for v in p)
def rot(x,y,ang):
 a=math.radians(ang);return (round(x*math.cos(a)-y*math.sin(a),6),round(x*math.sin(a)+y*math.cos(a),6))
def rectangle(x0,y0,x1,y1):return {(x,y) for x in range(math.floor(x0),math.ceil(x1)+1) for y in range(math.floor(y0),math.ceil(y1)+1)}
class Diagram:
 def __init__(self,pg):
  self.pg=pg;self.nodes=[];self.block=set();self.terms=collections.defaultdict(set);self.owners={};self.adj=collections.defaultdict(lambda:collections.defaultdict(set));self.pinpoints={};self.pindirs={};self.labelblocks=set();self.bounds=(12,320,30,210)
 def place(self,ref,pos):
  cx,cy=pos[:2];ang=pos[2] if len(pos)>2 else 0;inst=copy.deepcopy(parts[ref]);lib=libs[sub(inst,'lib_id')[1]]
  sub(inst,'at')[1:]=[*mm((cx,cy)),ang]
  pinloc=[];body=[]
  for group in lib:
   if tag(group)!='symbol':continue
   for el in group:
    if tag(el)=='pin':
     at=sub(el,'at');x,y=rot(at[1]/1.27,at[2]/1.27,ang);pt=(round(cx+x),round(cy-y));assert abs(cx+x-pt[0])<.001 and abs(cy-y-pt[1])<.001
     a=(at[3]+ang)%360;direction={0:(-1,0),90:(0,1),180:(1,0),270:(0,-1)}[a];no=sub(el,'number')[1];net=pn.get((ref,no))
     pinloc.append((pt,direction,net,no));self.pinpoints[ref,no]=pt
     ln=sub(el,'length')[1]/1.27;body.append((pt[0]-direction[0]*ln,pt[1]-direction[1]*ln))
    elif tag(el) in ['rectangle','polyline','circle','arc']:
     pts=[]
     for k in ['start','end','center']:
      v=sub(el,k)
      if v:pts.append(v[1:3])
     v=sub(el,'pts')
     if v:pts += [z[1:3] for z in v[1:]]
     for x,y in pts:
      x,y=rot(x/1.27,y/1.27,ang);body.append((cx+x,cy-y))
  xs=[v[0] for v in body];ys=[v[1] for v in body]
  box=(min(xs)-.4,min(ys)-.4,max(xs)+.4,max(ys)+.4)
  self.block |= rectangle(*box)
  properties={v[1]:v for v in inst if tag(v)=='property'}
  passive=ref[0] in 'RCLF' and ref[:2]!='FL'; tiny=len(pinloc)<=2
  for name,v in properties.items():
   if name not in ['Reference','Value']:sub(v,'at')[1:]=[*mm((cx,cy)),0];continue
   val=v[2];size=1.016 if name=='Value' else 1.27
   if tiny and ang%180==0 and ref[0] in 'RCLF':px,py=cx+4,cy+(-1 if name=='Reference' else 1)
   else:px,py=cx,min(pt[0][1] for pt in pinloc)-8+(0 if name=='Reference' else 2)
   sub(v,'at')[1:]=[*mm((px,py)),90 if ang%180 else 0];v[:]=v[:4]+[parse(f'(effects (font (size {size} {size})))')]
   width=max(3,len(val)*size*.54/1.27)
   if tiny and ang%180==0 and ref[0] in 'RCLF':
    v[-1].append([S('justify'),S('left')]);self.block |= rectangle(px,py-.65,px+width,py+.65)
   else:self.block |= rectangle(px-width/2,py-.65,px+width/2,py+.65)
  ins=sub(inst,'instances')
  if ins:
   proj=sub(ins,'project');path=sub(proj,'path');path[1]='/'+rootid+'/'+uid('sheet/'+self.pg['slug'])
  self.nodes.append(inst)
  for pt,di,net,no in pinloc:
   if not net or net.startswith('unconnected-'):
    self.nodes.append(parse(f'(no_connect (at {mm(pt)[0]} {mm(pt)[1]}) (uuid "{uid(ref+no+"nc")}"))'));self.block.add(pt);continue
   self.terms[net].add(pt);self.pindirs[pt]=di
   # Reserve a two-grid escape from each pin to enforce symbol pin direction.
   for step in range(3):
    pp=(pt[0]+step*di[0],pt[1]+step*di[1]);self.block.discard(pp)
    if pp in self.owners:assert self.owners[pp]==net,(ref,no,pp,self.owners[pp],net)
    self.owners[pp]=net
    if step:self.edge(net,(pp[0]-di[0],pp[1]-di[1]),pp)
 def edge(self,net,a,b):
  self.adj[net][a].add(b);self.adj[net][b].add(a)
  for p in [a,b]:
   if p not in self.owners:self.owners[p]=net
 def port(self,net):
  pts=sorted(self.terms[net]);candidates=[]
  for pt in pts:
   for d in [(-1,0),(1,0)]:
    if self.pindirs.get(pt,(0,0))[0] and d!=self.pindirs[pt]:continue
    for distance in [7,11,15,21]:
     end=(pt[0]+d[0]*distance,pt[1]);x,y=end
     w=max(8,len(net)*.57/1.27+4);box=rectangle(x-w if d[0]<0 else x,y-1,x if d[0]<0 else x+w,y+1)
     # Single node allowed at anchor; label may not overlap any symbol or wire stub.
     occupied=box & (self.block|set(self.owners))
     if occupied or not(14<x-w and x+w<315 and 33<y<206):continue
     candidates.append((distance+(0 if d[0]<0 else 2),end,d,box))
   if candidates and net not in ['GND','3V3','5V_SERVO','VBAT_SYSTEM','VM_MOTOR']:break
  if not candidates:raise RuntimeError(('no port',net))
  _,pt,d,box=min(candidates,key=lambda z:z[0]);self.labelblocks|=box-{pt};self.block|=box-{pt};self.terms[net].add(pt);self.owners[pt]=net
  x,y=mm(pt);ang=180 if d[0]<0 else 0;just='right' if ang==180 else 'left'
  self.nodes.append(parse(f'(global_label {q(net)} (shape bidirectional) (at {x} {y} {ang}) (effects (font (size 1.016 1.016)) (justify {just})) (uuid "{uid(self.pg["slug"]+net+"port")}"))'))
 def crossok(self,p,axis,net):
  other=self.owners.get(p)
  if other is None or other==net:return True
  adj=self.adj[other].get(p,set())
  if len(adj)!=2:return False
  dirs={(v[0]-p[0],v[1]-p[1]) for v in adj}
  return dirs==({(0,1),(0,-1)} if axis==0 else {(1,0),(-1,0)})
 def search(self,start,targets,net):
  tx=[p[0] for p in targets];ty=[p[1] for p in targets];x0,x1=min(tx),max(tx);y0,y1=min(ty),max(ty)
  def h(p):return max(x0-p[0],0,p[0]-x1)+max(y0-p[1],0,p[1]-y1)
  # Low bend count and crossing penalty; other-net joins/turns are forbidden.
  queue=[(h(start),0,start,4)];cost={(start,4):0};prev={};goal=None
  while queue:
   _,g,p,heading=heapq.heappop(queue)
   if g!=cost.get((p,heading)):continue
   if p in targets:goal=(p,heading);break
   for k,d in enumerate(D):
    if heading<4 and k==(heading+2)%4:continue
    if self.owners.get(p) not in [None,net] and k!=heading:continue
    v=add(p,d)
    if not(self.bounds[0]<=v[0]<=self.bounds[1] and self.bounds[2]<=v[1]<=self.bounds[3]):continue
    if v in self.block or not self.crossok(v,k%2,net):continue
    cross=self.owners.get(v) not in [None,net]
    ng=g+1+(3 if heading<4 and heading!=k else 0)+(12 if cross else 0)
    state=(v,k)
    if ng<cost.get(state,1e99):
     cost[state]=ng;prev[state]=(p,heading);heapq.heappush(queue,(ng+h(v),ng,v,k))
  if goal is None:raise RuntimeError(('route failed',self.pg['slug'],net,start,len(targets)))
  path=[];cur=goal
  while cur in prev:path.append(cur[0]);cur=prev[cur]
  path.append(start);return path[::-1]
 def route(self,net):
  todo=set(self.terms[net]);start=min(todo);tree=set()
  def flood(p):
   stack=[p]
   while stack:
    v=stack.pop()
    if v in tree:continue
    tree.add(v);todo.discard(v);stack.extend(self.adj[net].get(v,[]))
  flood(start)
  while todo:
   start=min(todo,key=lambda p:min(abs(p[0]-t[0])+abs(p[1]-t[1]) for t in tree))
   path=self.search(start,tree,net)
   for a,b in zip(path,path[1:]):self.edge(net,a,b)
   # Newly routed starts may belong to other pre-reserved pin stubs.
   todo.discard(start);oldtree=set(tree);tree=set();flood(next(iter(oldtree)))
 def finish(self):
  for net,graph in self.adj.items():
   # Prune unused pin-escape tails; retain every actual pin and off-sheet port.
   protect=self.terms[net]
   changed=True
   while changed:
    leaves=[p for p,nb in graph.items() if len(nb)<=1 and p not in protect];changed=bool(leaves)
    for p in leaves:
     for v in graph[p]:graph[v].discard(p)
     del graph[p]
   corners=set(protect)&set(graph)
   for p,nb in graph.items():
    if len(nb)!=2 or len({v[0] for v in nb})!=1 and len({v[1] for v in nb})!=1:corners.add(p)
    if len(nb)>=3:
     x,y=mm(p);self.nodes.append(parse(f'(junction (at {x} {y}) (diameter 0) (color 0 0 0 0) (uuid "{uid(self.pg["slug"]+net+str(p))}"))'))
   done=set()
   for p in sorted(corners):
    for v in graph[p]:
     if (p,v) in done:continue
     prev=p;cur=v;done.add((p,v));done.add((v,p))
     while cur not in corners:
      nxt=next(z for z in graph[cur] if z!=prev);done.add((cur,nxt));done.add((nxt,cur));prev,cur=cur,nxt
     a,b=mm(p),mm(cur);self.nodes.append(parse(f'(wire (pts (xy {a[0]} {a[1]}) (xy {b[0]} {b[1]})) (stroke (width 0) (type default)) (uuid "{uid(self.pg["slug"]+net+str(p)+str(cur))}"))'))
  return self.nodes

def header(slug,title):return parse(f'(kicad_sch (version 20250114) (generator "eeschema") (uuid "{rootid if slug=="root" else uid("file/"+slug)}") (paper "A3") (title_block (title {q(title)}) (date "2026-09-29") (rev "J") (company "Open-RDK Lite") (comment 1 "Reorganizacao grafica; conectividade preservada da revisao local.")))')
report=[]
for pg in pages:
 print('Layout',pg['slug'],flush=True);d=Diagram(pg)
 for ref,pos in pg['placements'].items():d.place(ref,pos)
 for net in sorted(d.terms):
  if len(netpages[net])>1:d.port(net)
 nets=sorted(d.terms,key=lambda n:(n in ['GND','3V3','5V_SERVO','VBAT_SYSTEM','VM_MOTOR'],len(d.terms[n]),n))
 for net in nets:d.route(net)
 a=header(pg['slug'],pg['title']);
 if pg['slug'] in ['01_USB','05_Regulador_3V3','09_Servos','13_RGB','14_Buzzer','15_Indicadores']:sub(a,'paper')[1]='A4'
 a.append([S('lib_symbols')]+[copy.deepcopy(libs[key]) for key in sorted({sub(parts[r],'lib_id')[1] for r in pg['placements']})]);a += [fx(pg['title'],15.24,12.7,2.54),fx(pg['note'],15.24,20.32,1.27)];a += d.finish();a.append([S('embedded_fonts'),S('no')]);(OUT/(pg['slug']+'.kicad_sch')).write_text(sx.dumps(a)+'\n');report.append(dict(sheet=pg['slug'],components=list(pg['placements']),wires=sum(tag(v)=='wire' for v in a),ports=sum(tag(v)=='global_label' for v in a)))
a=header('root','Open-RDK Lite / circuitos completos');a.append([S('lib_symbols')]);a += [fx('OPEN-RDK LITE | REVISAO J',15.24,12.7,3.81),fx('Circuitos completos por prancha | fios locais / portas somente entre pranchas',15.24,22.86,1.778)]
for i,pg in enumerate(pages):
 x=15.24+(i%3)*129.54;y=43.18+(i//3)*40.64;sid=uid('sheet/'+pg['slug'])
 a.append(parse(f'(sheet (at {x} {y}) (size 116.84 25.4) (stroke (width 0.254) (type default)) (fill (color 0 0 0 0)) (uuid "{sid}") (property "Sheetname" {q(pg["slug"])} (at {x} {y-1.27} 0) (effects (font (size 1.27 1.27)) (justify left bottom))) (property "Sheetfile" {q(pg["slug"]+".kicad_sch")} (at {x} {y+26.67} 0) (effects (font (size 1.016 1.016)) (justify left top))) (instances (project "RDK_Lite" (path "/{rootid}" (page "{i+2}")))))'))
 a.append(fx(pg['title'],x+3,y+6,1.016))
a += [[S('sheet_instances'),[S('path'),'/',[S('page'),'1']]],[S('embedded_fonts'),S('no')]];(OUT/'RDK_Lite.kicad_sch').write_text(sx.dumps(a)+'\n');(OUT/'layout_report.json').write_text(json.dumps(report,indent=2));print('Complete',flush=True)
