#!/usr/bin/env python3
"""Audit current native KiCad files; no schematic or board generation."""
from pathlib import Path
import json,collections,subprocess,sexpdata as sx
root=Path(__file__).resolve().parents[1]
def tag(x):return str(x[0]) if isinstance(x,list) and x else ''
def sub(x,k):return next((z for z in x if tag(z)==k),None)
v=root/'verification';v.mkdir(exist_ok=True)
subprocess.run(['kicad-cli','sch','export','netlist',str(root/'RDK_Lite.kicad_sch'),'-o',str(v/'RDK_Lite.net')],check=True,capture_output=True)
net=sx.loads((v/'RDK_Lite.net').read_text());actual={};groups={}
for n in sub(net,'nets')[1:]:
 nodes=frozenset((sub(z,'ref')[1],sub(z,'pin')[1]) for z in n if tag(z)=='node');groups[sub(n,'name')[1]]=nodes
 for k in nodes:actual[k]=nodes
expected=json.loads((v/'EXPECTED_RevN.json').read_text());eg=collections.defaultdict(set)
for ref,pins in expected.items():
 for pin,name in pins.items():eg[name].add((ref,pin))
e={k:frozenset(g) for g in eg.values() for k in g};errors=[]
for k in actual.keys()|e.keys():
 if actual.get(k)!=e.get(k):errors.append(['connectivity',k,sorted(e.get(k,[])),sorted(actual.get(k,[]))])
parts=json.loads((root/'docs/componentes.json').read_text());by={c['ref']:c for c in parts};models=0
for c in parts:
 if not c.get('on_board',True):continue
 fp=sx.loads((root/'libraries/RDK_Lite.pretty'/(c['fp'].split(':')[1]+'.kicad_mod')).read_text());pads={z[1] for z in fp if tag(z)=='pad' and z[1]}
 if pads!=set(c['net']):errors.append(['pad_numbers',c['ref'],sorted(pads),sorted(c['net'])])
 ms=[z[1] for z in fp if tag(z)=='model'];models+=bool(ms)
 if not ms:errors.append(['no_3d',c['ref']])
 for m in ms:
  if not m.startswith('${KIPRJMOD}/') or not (root/m.replace('${KIPRJMOD}/','')).is_file():errors.append(['3d_file',c['ref'],m])
def connected(*pins):return all(actual[p]==actual[pins[0]] for p in pins)
for m,(r,pa,pb) in enumerate([('J9','20','21'),('J10','22','8'),('J12','9','10'),('J13','11','23')],1):
 for pin,up,ab in [('3',pa,'A'),('4',pb,'B')]:
  assert groups[f'ENC{m}_{ab}']==frozenset([(r,pin),('U9',up)])
 assert connected((r,'2'),('U8','2')) and connected((r,'5'),('U8','1'))
assert 'J31' not in by and by['SW1']['mpn']=='1101M2S2CQE2' and by['SW1']['on_board']
assert actual['SW1','1']==frozenset([('SW1','1')])
assert by['U8']['key']=='AMS1117-3.3'
assert by['D3']['key']=='WS2812B-V6' and 'U14' not in by and 'C102' not in by
assert connected(('D3','1'),('C103','1'),('U8','2'))
assert connected(('D3','3'),('C103','2'),('U8','1'))
assert connected(('D3','4'),('R118','2'))
assert connected(('R118','1'),('R119','1'))
assert actual['D3','2']==frozenset([('D3','2')])
assert by['R46']['value']=='82k 1%' and by['R47']['value']=='10k 1%'
assert connected(('D8','2'),('J1','A4')) and connected(('D9','2'),('L3','2'))
assert connected(('D8','1'),('D9','1'),('F2','1'))
assert connected(('F2','2'),('U8','3'),('J14','2'))
assert actual['D8','2']!=actual['D9','2']!=actual['F2','1']
assert connected(('J4','1'),('SW1','2')) and connected(('SW1','3'),('U7','8'),('F1','1'),('R128','1'))
assert actual['SW1','2']!=actual['SW1','3'] and connected(('F1','2'),('U10','12'),('U11','12'))
assert actual['F1','1']!=actual['F1','2'] and by['F1']['mpn']=='0469006.WR' and by['F2']['mpn']=='0469005.WR'
for p in [('U7','4'),('U10','8'),('U11','8'),('U13','4'),('U13','9')]:assert actual[p]==frozenset([p])
for n in ['BTN1','BTN2','BTN3','BTN4']:assert {r for r,p in groups[n]}=={'U9','SW'+str(int(n[-1])+3)}
assert not set(by)&set(['C98','C99','C100','C101','Q8','Q9','U15','J8','J11','J26','R48','R58','R65'])
assert len([x for x in parts if x['value'].startswith('SERVO ')])==6
subprocess.run(['kicad-cli','sch','erc',str(root/'RDK_Lite.kicad_sch'),'--format','json','-o',str(v/'ERC.json')],check=True,capture_output=True)
erc=json.loads((v/'ERC.json').read_text());viol=[z for sh in erc['sheets'] for z in sh['violations']]
report={'revision':'N','connectivity_and_library_errors':errors,'pins_compared':len(actual),'bom_entries':len(parts),'on_board_components':sum(c.get('on_board',True) for c in parts),'local_models_checked':models,'erc':dict(collections.Counter(z['type'] for z in viol)),'erc_severity':dict(collections.Counter(z['severity'] for z in viol)),'manufacturing_ready':False,'limitations':['PCB has all components; placement, outline and routing pending. See PCB_SYNC_RevN.json and DRC_RevN.json.','Buck 5.52 V nominal; diode compensation approximate. USB drop uncompensated; AMS1117 preserved.']}
(v/'AUDIT.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report,indent=2));assert not errors
assert not viol, viol
