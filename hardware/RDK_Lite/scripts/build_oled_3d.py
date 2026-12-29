"""Generic 0.96 inch OLED illustration, not a manufacturer mechanical drawing.
Requires cadquery. Coordinates align with the existing four-pad KiCad header.
"""
from pathlib import Path
import cadquery as cq
out=Path(__file__).resolve().parents[1]/'libraries/3dmodels';out.mkdir(exist_ok=True)
parts=[]
def add(name,shape,color):parts.append((name,shape,color))
def box(x,y,z,dx,dy,dz):return cq.Workplane('XY').box(dx,dy,dz).translate((x,y,z)).val()
blue=(.025,.16,.5);gold=(.85,.63,.15);black=(.04,.045,.055);silver=(.72,.74,.76)
board=cq.Workplane('XY').box(27,27,1).translate((11.5,-3.81,5.5))
holes=[(-.2,7.89),(23.2,7.89),(-.2,-15.51),(23.2,-15.51)]
for x,y in holes:
 cutter=cq.Workplane('XY').center(x,y).circle(1.25).extrude(10)
 board=board.cut(cutter)
 add('mount_ring_'+str(len(parts)),cq.Workplane('XY').center(x,y).circle(1.65).circle(1.25).extrude(.035).translate((0,0,6)).val(),gold)
for i in range(4):
 y=-2.54*i
 board=board.cut(cq.Workplane('XY').center(0,y).circle(.5).extrude(10))
 add('pad_'+str(i),cq.Workplane('XY').center(0,y).circle(.85).circle(.5).extrude(.035).translate((0,0,6)).val(),gold)
 add('pin_'+str(i),box(0,y,1.75,.64,.64,9.5),gold)
 add('header_'+str(i),box(0,y,3.75,2.4,2.4,2.5),black)
add('blue_pcb',board.val(),blue)
add('display_glass',box(14.2,-3.81,6.5,17.6,25,.9),(.1,.115,.14))
add('inactive_black_border',box(14.2,-3.81,6.97,16.8,24.3,.05),(.018,.021,.028))
add('active_oled_128x64',box(14.2,-3.81,7.01,11.18,21.74,.03),(.045,.075,.105))
add('flex_cable',box(4.9,-3.81,6.17,2.5,14,.2),(.66,.31,.07))
for i in range(24):add('flex_trace_'+str(i),box(4.9,-10.6+i*.58,6.28,2.2,.17,.025),gold)
for i in range(5):
 x=4+i*3.3
 add('rear_cap_'+str(i),box(x,-12,4.65,1.6,.8,.7),(.48,.39,.27))
 for dx in [-.68,.68]:add('cap_terminal_'+str(i)+'_'+str(dx),box(x+dx,-12,4.65,.28,.82,.72),silver)
# A plain silkscreen line identifies the generic board, without simulating an illuminated display.
try:
 label=cq.Workplane('XY').text('0.96 OLED',1.2,.02,combine=True).val().rotate((0,0,0),(0,0,1),90).translate((2.6,-3.81,6.02))
 add('silkscreen',label,(.92,.92,.92))
except Exception:pass
assembly=cq.Assembly(name='Generic_096_OLED')
for name,shape,color in parts:assembly.add(shape,name=name,color=cq.Color(*color))
assembly.save(str(out/'OLED_096_GENERIC_4PIN_DETAILED.step'))
# Matching colored VRML; KiCad VRML unit is 2.54 mm.
lines=['#VRML V2.0 utf8','# Generic illustrative OLED; nominal board 27x27 mm, not a manufacturer model.']
for name,shape,color in parts:
 vertices,triangles=shape.tessellate(.04)
 points=', '.join(' '.join(f'{c/2.54:.7f}' for c in v.toTuple()) for v in vertices)
 faces=', '.join(' '.join(map(str,(*tri,-1))) for tri in triangles)
 lines.append(f'# {name}\nShape {{ appearance Appearance {{ material Material {{ diffuseColor {color[0]} {color[1]} {color[2]} }} }} geometry IndexedFaceSet {{ solid TRUE coord Coordinate {{ point [ {points} ] }} coordIndex [ {faces} ] }} }}')
(out/'OLED_096_GENERIC_4PIN_DETAILED.wrl').write_text('\n'.join(lines))
print('OLED:',len(parts),'parts; STEP and VRML exported')
