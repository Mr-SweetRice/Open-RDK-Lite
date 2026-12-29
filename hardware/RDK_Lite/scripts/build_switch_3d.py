"""JS102011SAQN visual reconstruction, not manufacturer CAD.
Nominal body/actuator/pin geometry from C&K JS datasheet p4 and footprint F.Fab.
VRML millimetres / 2.54, footprint Y inverted to KiCad model Y.
"""
from pathlib import Path
root=Path(__file__).resolve().parents[1]
chunks=['#VRML V2.0 utf8\n# JS102011SAQN reconstructed visual model; not manufacturer CAD\n']
def box(x,y,z,dx,dy,dz,color):
 chunks.append(f'Transform {{ translation {x/2.54} {-y/2.54} {z/2.54} children [ Shape {{ appearance Appearance {{ material Material {{ diffuseColor {color} }} }} geometry Box {{ size {dx/2.54} {dy/2.54} {dz/2.54} }} }} ] }}\n')
black='0.10 0.10 0.12'; metal='0.72 0.73 0.76'
box(0,0,1.45,9,3.6,2.5,black)
# Raised moulded top with two end cheeks; front recess and sliding actuator.
box(0,-.2,2.85,8.5,3.2,.3,black)
box(-3.85,1.85,1.6,1.3,.15,2.2,black)
box(3.85,1.85,1.6,1.3,.15,2.2,black)
box(0,1.81,1.65,6.3,.04,1.6,'0.025 0.025 0.025')
box(-1.25,2.8,1.75,1.5,2,1.5,black)
for y in [2.1,2.45,2.8,3.15,3.5]:box(-1.25,y,2.53,1.5,.10,.09,'0.20 0.20 0.22')
for x in [-2.5,0,2.5]:
 box(x,-2.8,.15,.6,1.4,.3,metal)
 box(x,-2.12,.65,.6,.3,1.0,metal)
 box(x,-1.86,1.08,.6,.6,.3,metal)
 box(x,1.95,.6,.6,.3,.3,metal)
# Locating posts aligned with the two nonplated holes (0.8 mm diameter).
for x in [-3.4,3.4]:
 chunks.append(f'Transform {{ translation {x/2.54} 0 {-0.3/2.54} rotation 1 0 0 1.57079632679 children [ Shape {{ appearance Appearance {{ material Material {{ diffuseColor {black} }} }} geometry Cylinder {{ radius {0.4/2.54} height {1/2.54} }} }} ] }}\n')
p=root/'libraries/3dmodels/JS102011SAQN_RECONSTRUCTED.wrl';p.write_text(''.join(chunks));print(p)
