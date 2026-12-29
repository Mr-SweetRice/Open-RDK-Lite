"""Conditional engineering calculations; no modification of KiCad files."""
import json,math
from pathlib import Path
O=Path(__file__).resolve().parent
out={'assumptions_not_confirmed':{'copper_um':35,'dielectric_height_mm':1.53,'Er_range':[4.1,4.5],'ambient_C':40,'via_wall_um':25,'buck_efficiency':.9}}
# TI SLVA531A, illustrative edge-coupled microstrip only: continuous opposite
# ground, no coplanar ground, no soldermask. Not the actual PCB cross-section.
out['illustrative_microstrip_only']=[]
for er in [4.1,4.3,4.5]:
 w=.2;s=.2;t=.035;h=1.53;z0=87/math.sqrt(er+1.41)*math.log(5.98*h/(.8*w+t));zd=2*z0*(1-.48*math.exp(-.96*s/h));out['illustrative_microstrip_only'].append({'Er':er,'Z0_ohm':z0,'Zdiff_ohm':zd})
out['AMS1117_at_5V']=[{'Iout_A':i,'P_W':(5-3.3)*i,'Tj_if_90C_per_W_and_Ta40_C':40+(5-3.3)*i*90} for i in [.3,.5,.8,1]]
out['SS54B_screening']=[{'current_A':i,'P_W_if_Vf_0p55':i*.55,'Tj_if_50C_per_W_and_Ta40_C':40+i*.55*50} for i in [3,4,5]]
out['battery_budget_at_4A_buck_output']=[{'Vbat_V':v,'buck_input_A':5.52*4/(.9*v),'remaining_of_6A_switch_for_motors_A':6-5.52*4/(.9*v)} for v in [6,6.4,7.4,8.4]]
m=json.loads((O/'measurements.json').read_text());paths={x['label']:x for x in m['paths']}
r_usb=sum(paths[x]['sum_segment_R_ohm'] for x in ['USB a D8','D8 a F2','5V a J30']);r_bat=sum(paths[x]['sum_segment_R_ohm'] for x in ['Indutor a D9','D9 a F2','5V a J30']);out['illustrative_rail_voltage']={'warning':'Whole segment sum, remote load scenario; unequal distributed loads, ground/cable/contact losses, temperature and dynamics not solved. Vf values are scenarios, not a diode model. Fuse uses nominal cold resistance 0.033 ohm.','usb_copper_R':r_usb,'buck_copper_R':r_bat,'cases':[{'source':name,'V_source':v,'load_A':i,'Vf_scenario':vf,'Vload':v-vf-i*(r+.033)} for name,v,i,r in [('USB',5,3,r_usb),('BUCK',5.52,4,r_bat)] for vf in [.35,.55]]}
out['buck_inductor_ripple_600kHz_if_selected']=[{'Vin_V':v,'deltaI_A':5.52*(1-5.52/v)/(3.3e-6*600e3)} for v in [6.4,8.4]]
(O/'calculations.json').write_text(json.dumps(out,indent=2)+'\n');print(json.dumps(out,indent=2))
