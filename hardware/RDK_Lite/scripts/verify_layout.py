#!/usr/bin/env python3
"""Verify presentation rewrite against native pre-layout netlist and metadata."""
from pathlib import Path
import sexpdata as s,json,collections,sys
root=Path(__file__).resolve().parents[1]; current=Path(sys.argv[1]) if len(sys.argv)>1 else root
before=root/'docs/historico_PreLayout'
def tag(x):return str(x[0]) if isinstance(x,list) and x else ''
def sub(x,k):return next((a for a in x if tag(a)==k),None)
def nets(p):
 a=s.loads(p.read_text());groups=[];mapping={}
 for n in sub(a,'nets')[1:]:
  nodes=frozenset((sub(v,'ref')[1],sub(v,'pin')[1]) for v in n if tag(v)=='node');groups.append(nodes)
  for node in nodes:mapping[node]=nodes
 return set(groups),mapping
bp,bm=nets(before/'baseline.net');ap,am=nets(current/('after.net' if current!=root else 'verification/RDK_Lite.net'))
assert bm==am,'Pin connectivity differs from native original'
def metadata(folder):
 out={};ports=collections.defaultdict(set);counts={}
 for f in folder.glob('*.kicad_sch'):
  a=s.loads(f.read_text());labels=[]
  for n in a:
   if tag(n)=='symbol':
    props={v[1]:v[2] for v in n if tag(v)=='property'};ref=props['Reference']
    out[ref]=(sub(n,'uuid')[1],sub(n,'lib_id')[1],props,sub(n,'dnp'))
   if tag(n) in ['label','global_label','hierarchical_label']:
    assert tag(n)=='global_label' or folder==before
    labels.append(n[1]);ports[n[1]].add(f.stem)
  if folder!=before:assert len(labels)==len(set(labels)),f'Duplicate local label in {f}'
  counts[f.stem]={'symbols':sum(tag(v)=='symbol' for v in a),'wires':sum(tag(v)=='wire' for v in a),'ports':len(labels)}
 return out,ports,counts
b,_,_=metadata(before);a,ports,counts=metadata(current);assert a==b,'Symbols, UUIDs or fields changed';assert all(len(p)>1 for p in ports.values()),'A label is used only inside one sheet'
erc=json.loads((current/('ERC.json' if current!=root else 'verification/ERC.json')).read_text());viol=[v for sh in erc['sheets'] for v in sh['violations']]
assert all(v['type']=='pin_to_pin' and v['severity']=='warning' for v in viol), 'New ERC issue needs review'
report={'connectivity_preserved':True,'component_metadata_and_uuids_preserved':True,'pin_nodes_compared':len(bm),'physical_components':sum(not r.startswith('#') for r in a),'sheets':len(counts),'one_port_per_external_net_per_sheet':True,'local_labels':0,'erc_errors':sum(v['severity']=='error' for v in viol),'existing_erc_warnings':len(viol),'note':'Warnings concern pre-existing encoder GPIOs tied to 3V3. This report validates the layout rewrite, not electrical fitness.','pages':counts}
p=current/('layout_validation.json' if current!=root else 'verification/LAYOUT_VALIDATION.json');p.write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n');print(json.dumps({k:v for k,v in report.items() if k!='pages'},indent=2))
