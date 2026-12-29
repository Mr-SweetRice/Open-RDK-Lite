#!/usr/bin/env python3
"""Rebuild native KiCad 9 schematics and portable libraries. Requires sexpdata."""
from pathlib import Path
import sexpdata as sx
import copy, json, math, uuid, re, shutil, csv
import sys
if "--legacy-rebuild" not in sys.argv:
 raise SystemExit("Gerador legado Rev I. Edite o esquematico Rev J no KiCad; layout_circuits.py reproduz a reorganizacao a partir do arquivo historico. --legacy-rebuild sobrescreve o projeto com o desenho antigo.")
ROOT=Path(__file__).resolve().parents[1]
LIB=Path('/usr/share/kicad/symbols'); FP=Path('/usr/share/kicad/footprints'); MODELS=Path('/usr/share/kicad/3dmodels')
S=sx.Symbol
q=lambda v:json.dumps(str(v),ensure_ascii=False)
u=lambda key:str(uuid.uuid5(uuid.NAMESPACE_URL,'open-rdk-lite/revb/'+key))
def tag(x):return str(x[0]) if isinstance(x,list) and x else ''
def sub(x,k):return next((a for a in x if tag(a)==k),None)
def allsub(x,k):return [a for a in x if tag(a)==k]
def parse(t):return sx.loads(t)
def dump(t):return sx.dumps(t)
cache={}; local={}; fps={}; parts=[]; pages=[]
def standard(lib,n,alias=None):
 key=alias or n
 if key in local:return key
 if lib not in cache:cache[lib]={x[1]:x for x in parse((LIB/(lib+'.kicad_sym')).read_text()) if tag(x)=='symbol'}
 def flat(n):
  a=copy.deepcopy(cache[lib][n]); e=sub(a,'extends')
  if e:
   b=flat(e[1]); props={z[1]:z for z in allsub(b,'property')};props.update({z[1]:z for z in allsub(a,'property')})
   a=[S('symbol'),n]+[z for z in b[2:] if tag(z)!='property']+list(props.values())
  return a
 a=flat(n);a[1]=key
 for z in allsub(a,'symbol'):z[1]=key+'_'+z[1].rsplit('_',2)[-2]+'_'+z[1].rsplit('_',1)[-1]
 local[key]=a
 return key

def custom(n,pins,fp,ds='',desc=''):
 # pins: (number,name,type,side). Pin numbers verified against source datasheets.
 groups={k:[] for k in ['L','R']}
 for p in pins:groups[p[3]].append(p)
 h=max(len(v) for v in groups.values())*2.54/2+2.54; w=math.ceil(max(10.16,max(len(p[1]) for p in pins)*.65+2.54)/2.54)*2.54
 a=parse(f'(symbol {q(n)} (pin_names (offset 1.016)) (in_bom yes) (on_board yes) (property "Reference" "U" (at 0 {h+3} 0) (effects (font (size 1.27 1.27)))) (property "Value" {q(n)} (at 0 {h+1} 0) (effects (font (size 1.27 1.27)))) (property "Footprint" {q(fp)} (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes))) (property "Datasheet" {q(ds)} (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes))) (property "Description" {q(desc)} (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes))) (symbol {q(n+"_0_1")} (rectangle (start {-w} {h}) (end {w} {-h}) (stroke (width 0.254) (type default)) (fill (type background)))) (symbol {q(n+"_1_1")}))')
 b=allsub(a,'symbol')[-1]
 for side,ps in groups.items():
  for i,(num,pname,typ,_) in enumerate(ps):
   x=-(w+2.54) if side=='L' else w+2.54; y=(len(ps)-1)*1.27-i*2.54;ang=0 if side=='L' else 180
   b.append(parse(f'(pin {typ} line (at {x} {y} {ang}) (length 2.54) (name {q(pname)} (effects (font (size 1.016 1.016)))) (number {q(num)} (effects (font (size 1.016 1.016)))))'))
 local[n]=a;return n

def mkfp(name,pads,body=(3,3),height=1,desc='Custom footprint from manufacturer drawing; review before manufacture'):
 text=f'(footprint {q(name)} (version 20241229) (generator "rdk_lite") (layer "F.Cu") (descr {q(desc)}) (attr smd) (fp_text reference "REF**" (at 0 {-body[1]/2-1.5}) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15)))) (fp_text value {q(name)} (at 0 {body[1]/2+1.5}) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15)))) (fp_rect (start {-body[0]/2} {-body[1]/2}) (end {body[0]/2} {body[1]/2}) (stroke (width 0.1) (type default)) (fill none) (layer "F.Fab")) (fp_rect (start {-body[0]/2-.4} {-body[1]/2-.4}) (end {body[0]/2+.4} {body[1]/2+.4}) (stroke (width 0.05) (type default)) (fill none) (layer "F.CrtYd"))'
 for num,x,y,w,h in pads:text+=f' (pad {q(num)} smd roundrect (at {x} {y}) (size {w} {h}) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.1))'
 text+=')';(ROOT/'libraries/RDK_Lite.pretty'/f'{name}.kicad_mod').write_text(text)
 fps['custom:'+name]={'name':name,'custom':True,'body':body,'height':height,'source':desc};return 'custom:'+name

# Dedicated footprint for the asymmetric TPS56637 RPA package, drawing RPA0010A.
rpa=[(str(i+1),-1.4,-.75+i*.5,.6,.25) for i in range(4)]+[('5',-.93,1.4,.25,.6),('6',.37,.85,.25,1.7),('7',.87,1.4,.25,.6),('8',.95,-.65,.4,2.1),('9',-.21,-.65,.4,2.1),('10',-.93,-1.4,.25,.6)]+[('8',1.42,y,.6,.25) for y in [-.75,-.25,.25]]
rpafp=mkfp('TPS56637_RPA0010A',rpa,(3,3),1,'TI TPS56637 datasheet RPA0010A land pattern 4224047/A 01/2018; local reconstruction')
# All imported symbols are flattened to eliminate external inheritance.
for lib,n in [('Device','R'),('Device','C'),('Device','C_Polarized'),('Device','L'),('Device','D_Schottky'),('Device','LED'),('Transistor_FET','Q_NMOS_GSD'),('Transistor_FET','Q_PMOS_GSD'),('Device','Buzzer'),('Device','Fuse'),('Device','Thermistor_NTC'),('Switch','SW_Push'),('Switch','SW_SPDT'),('RF_Module','ESP32-S3-WROOM-1'),('Driver_Motor','DRV8833PWP'),('Interface_Expansion','TCA9548APWR'),('Sensor_Motion','LSM6DS3'),('LED','WS2812B-2020'),('74xGxx','74AHCT1G125'),('Power_Protection','USBLC6-2SC6'),('Interface_USB','TPS25730D'),('Regulator_Switching','TPS54302'),('Connector','USB_C_Receptacle_USB2.0_16P'),('power','PWR_FLAG')]:standard(lib,n)
for n in [2,3,4,6,8]:standard('Connector_Generic',f'Conn_01x{n:02d}')
# Exact variant name; same documented pin assignment as the LSM6DS3 library symbol.
standard('Sensor_Motion','LSM6DS3','LSM6DS3TR-C')
custom('LTC4020EUHF',[('1', 'TG1', 'output', 'L'), ('2', 'BST1', 'passive', 'L'), ('3', 'SGND', 'power_in', 'L'), ('4', 'SENSGND', 'input', 'L'), ('5', 'SENSBOT', 'input', 'L'), ('6', 'SENSTOP', 'input', 'L'), ('7', 'SENSVIN', 'power_in', 'L'), ('8', 'RT', 'passive', 'L'), ('9', 'SHDN', 'input', 'L'), ('10', 'VIN_REG', 'input', 'L'), ('11', 'MODE', 'input', 'L'), ('12', 'STAT1', 'open_collector', 'L'), ('13', 'STAT2', 'open_collector', 'L'), ('14', 'TIMER', 'passive', 'L'), ('15', 'RNG_SS', 'passive', 'L'), ('16', 'NTC', 'input', 'L'), ('17', 'VFB', 'input', 'L'), ('18', 'FBG', 'passive', 'L'), ('19', 'VFBMIN', 'input', 'L'), ('20', 'BAT', 'power_in', 'R'), ('21', 'BGATE', 'output', 'R'), ('22', 'CSN', 'input', 'R'), ('23', 'CSP', 'input', 'R'), ('24', 'CSOUT', 'output', 'R'), ('25', 'ILIMIT', 'passive', 'R'), ('26', 'VFBMAX', 'input', 'R'), ('27', 'ITH', 'passive', 'R'), ('28', 'VC', 'passive', 'R'), ('29', 'SGND', 'power_in', 'R'), ('30', 'BST2', 'passive', 'R'), ('31', 'TG2', 'output', 'R'), ('32', 'SW2', 'passive', 'R'), ('33', 'BG2', 'output', 'R'), ('34', 'INTVCC', 'power_out', 'R'), ('35', 'PGND', 'power_in', 'R'), ('36', 'PVIN', 'power_in', 'R'), ('37', 'BG1', 'output', 'R'), ('38', 'SW1', 'passive', 'R'), ('39', 'EP', 'passive', 'R')],'Package_DFN_QFN:WQFN-38-1EP_5x7mm_P0.5mm_EP3.15x5.15mm','https://www.analog.com/media/en/technical-documentation/data-sheets/ltc4020.pdf','Autonomous 2S CC/CV charger; no firmware or second MCU')
custom('TPS61088RHLR',[(str(i),n,t,side) for i,n,t,side in [(1,'VCC','power_out','L'),(2,'EN','input','L'),(3,'FSW','input','L'),(9,'VIN','power_in','L'),(10,'SS','passive','L'),(13,'MODE','input','L'),(17,'FB','input','L'),(18,'COMP','passive','L'),(19,'ILIM','passive','L'),(20,'AGND','power_in','L'),(4,'SW','passive','R'),(5,'SW','passive','R'),(6,'SW','passive','R'),(7,'SW','passive','R'),(8,'BOOT','passive','R'),(11,'NC_GND','passive','R'),(12,'NC_GND','passive','R'),(14,'VOUT','power_out','R'),(15,'VOUT','passive','R'),(16,'VOUT','passive','R'),(21,'PGND_EP','passive','R')]],'Package_DFN_QFN:Texas_VQFN-RHL-20','https://www.ti.com/lit/ds/symlink/tps61088.pdf')
custom('TPS56637RPAR',[(str(i),n,t,side) for i,n,t,side in [(1,'EN','input','L'),(2,'FB','input','L'),(3,'AGND','power_in','L'),(4,'PG','open_collector','L'),(5,'NC','no_connect','L'),(6,'SW','power_out','R'),(7,'BOOT','passive','R'),(8,'VIN','power_in','R'),(9,'PGND','power_in','R'),(10,'MODE','input','R')]],rpafp,'https://www.ti.com/lit/ds/symlink/tps56637.pdf')
custom('S-8252AAY-M6T1U',[(str(i),n,t,side) for i,n,t,side in [(1,'DO','output','R'),(2,'CO','output','R'),(3,'VM','input','R'),(4,'VC','input','L'),(5,'VDD','power_in','L'),(6,'VSS','power_in','L')]],'Package_TO_SOT_SMD:SOT-23-6','https://www.ablic.com/en/doc/datasheet/battery_protection/S8252_E.pdf')
custom('BQ29209DRBR',[(str(i),n,t,side) for i,n,t,side in [(1,'VC2','input','L'),(2,'VC1','input','L'),(3,'VC1_CB','passive','L'),(4,'CD','passive','L'),(5,'GND','power_in','R'),(6,'CB_EN','input','R'),(7,'VDD','power_in','R'),(8,'OUT','output','R'),(9,'EP','passive','R')]],'Package_DFN_QFN:DFN-8-1EP_3x3mm_P0.65mm_EP1.55x2.4mm','https://www.ti.com/lit/ds/symlink/bq29209.pdf')
# MOSFET symbols use all footprint pad numbers explicitly, unlike a generic 3-pin symbol.
for n in ['CSD17577Q5A','DMP3013SFV']:
 standard('Transistor_FET',n)

def pins(key):return [p for g in allsub(local[key],'symbol') for p in allsub(g,'pin')]
def defaultfp(key):
 p=[x[2] for x in allsub(local[key],'property') if x[1]=='Footprint'];return p[-1] if p else ''
counts={}
class Page:
 def __init__(self,slug,title,note):self.slug=slug;self.title=title;self.note=note;self.parts=[];pages.append(self)
 def add(self,key,net,value=None,fp=None,ref=None,mpn='',note='',dnp=False):
  prefix='R' if key=='R' else 'C' if key.startswith('C_') or key=='C' else 'L' if key=='L' else 'D' if key in ['D_Schottky','LED','WS2812B-2020'] else 'Q' if key in ['CSD17577Q5A','DMP3013SFV','Q_NMOS_GSD','Q_PMOS_GSD'] else 'J' if key.startswith('Conn') or key.startswith('USB_C') else 'SW' if key.startswith('SW_') else 'BZ' if key=='Buzzer' else 'F' if key=='Fuse' else 'TH' if key=='Thermistor_NTC' else '#FLG' if key=='PWR_FLAG' else 'U'
  if not ref:counts[prefix]=counts.get(prefix,0)+1;ref=f'{prefix}{counts[prefix]}'
  else:counts[prefix]=max(counts.get(prefix,0),int(re.sub(r'\D','',ref)))
  ns={str(k):v for k,v in net.items()}
  known={sub(p,'number')[1] for p in pins(key)}
  assert not set(ns)-known,(key,'extra pins',set(ns)-known)
  assert known<=set(ns),(key,'unassigned pins',known-set(ns))
  c=dict(key=key,net=ns,value=value or key,fp=fp or defaultfp(key),ref=ref,mpn=mpn or value or key,note=note,dnp=dnp,page=self.slug)
  self.parts.append(c);parts.append(c);return c
 def R(self,a,b,v,**kw):return self.add('R',{'1':a,'2':b},v,fp=kw.pop('fp','Resistor_SMD:R_0603_1608Metric'),**kw)
 def C(self,a,b,v,**kw):return self.add('C',{'1':a,'2':b},v,fp=kw.pop('fp','Capacitor_SMD:C_0603_1608Metric'),**kw)
 def J(self,ns,v,fp,**kw):return self.add(f'Conn_01x{len(ns):02d}',dict(enumerate(ns,1)),v,fp,**kw)
 def F(self,net):return self.add('PWR_FLAG',{'1':net})
 def Q(self,g,s,d,pfet=False):
  key='DMP3013SFV' if pfet else 'CSD17577Q5A'; ns={sub(p,'number')[1]:{'G':g,'S':s,'D':d}[sub(p,'name')[1]] for p in pins(key)};return self.add(key,ns)

G='GND'; V='3V3'; V5='5V_SERVO'; V9='9V_MOTOR'; SYS='VSYS_AON'; BAT='VBAT_PROT'
HEAD=lambda n:f'Connector_PinHeader_2.54mm:PinHeader_1x{n:02d}_P2.54mm_Vertical'
XH='Connector_JST:JST_XH_B6B-XH-A_1x06_P2.50mm_Vertical'
PH='Connector_JST:JST_PH_B4B-PH-K_1x04_P2.00mm_Vertical'
IND='Inductor_SMD:L_Vishay_IHLP-4040'
# 01 USB-C PD and native USB data remain independent.
p=Page('01_USB_PD','USB-C / negociacao PD / USB nativo','Fonte de 65 W; contrato de projeto 20 V / 3 A (60 W). USB de PC: dados com bateria; sem carga PD.\nTPS25730 integra Rd em CC: nao adicionar resistores 5k1 externos. TVS de dados usa 3V3, nunca VBUS de 20 V.')
usb={sub(pin,'number')[1]:None for pin in pins('USB_C_Receptacle_USB2.0_16P')}
for pin in pins('USB_C_Receptacle_USB2.0_16P'):
 num=sub(pin,'number')[1];n=sub(pin,'name')[1];usb[num]=G if n in ['GND','SHIELD'] else 'VBUS_USB' if n=='VBUS' else 'USB_CC1' if n=='CC1' else 'USB_CC2' if n=='CC2' else 'USB_DP_CONN' if n=='D+' else 'USB_DM_CONN' if n=='D-' else None
p.add('USB_C_Receptacle_USB2.0_16P',usb,'USB-C USB2 + PD','Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12',mpn='HRO TYPE-C-31-M-12')
ns={}
for pin in pins('TPS25730D'):
 n=sub(pin,'name')[1];num=sub(pin,'number')[1]
 ns[num]=G if n in ['GND','VIN_3V3','RESERVED'] else 'VBUS_USB' if n in ['VBUS','VBUS_IN'] else 'PD_DRAIN' if n=='DRAIN' else 'VBUS_PD' if n=='PPHV' else {'CC1':'USB_CC1','CC2':'USB_CC2','LDO_3V3':'PD_3V3','LDO_1V5':'PD_1V5','ADCIN1':'PD_ADC1','ADCIN2':'PD_ADC2','ADCIN3':'PD_ADC3','ADCIN4':'PD_ADC4','~{FAULT_IN}':'PD_3V3','I2Ct_SDA':G,'I2Ct_SCL':G}.get(n)
p.add('TPS25730D',ns,mpn='TPS25730DREFR')
# Min20 ADC1=4, Max20 ADC2=6, operation3 A ADC3=3 ADC4=1, Safe0V startup.
for n,up,dn in [(1,'232k','100k'),(2,'24k','100k'),(3,'422k','100k'),(4,'2M','100k')]:p.R('PD_3V3',f'PD_ADC{n}',up);p.R(f'PD_ADC{n}',G,dn)
for a,v in [('PD_3V3','10u 10V'),('PD_1V5','10u 6.3V'),('VBUS_USB','1u 50V'),('VBUS_PD','10u 35V')]:p.C(a,G,v,fp='Capacitor_SMD:C_0805_2012Metric')
for n in [1,2]:p.C(f'USB_CC{n}',G,'330p 50V')
p.add('USBLC6-2SC6',{'1':'USB_DP_CONN','6':'USB_DP_CONN','3':'USB_DM_CONN','4':'USB_DM_CONN','5':V,'2':G})
p.R('USB_DP_CONN','USB_DP','22');p.R('USB_DM_CONN','USB_DM','22')
p.F('VBUS_USB');p.F(G)
# 02 Autonomous charger; all programming uses passive components.
p=Page('02_Carregador','LTC4020 / carregador autonomo 2S / PowerPath','ESP32 e o unico microcontrolador. Carga CC/CV: 8.4 V, 0.909 A nominal; calculo maximo 0.965 A (shunt 1%).\nRCS = quatro 0.220 ohm / 3 W em paralelo. Dissipa 5.5 W a 10 A de descarga: validar termicamente.\nSYS maximo nominal 8.69 V; limite indutor 4.13 A nominal. Picos do robo podem consumir bateria mesmo com USB.\nNTC externo 10k B3380 obrigatorio junto ao pack; capacitor TIMER 220n: ~3.2 h em CV. Valores de compensacao iniciais.')
ns={1:'CHG_TG1',2:'CHG_BST1',3:G,4:G,5:'CHG_SENSEB',6:'CHG_SENSEA',7:'VBUS_PD',8:'CHG_RT',9:'CHG_SHDN',10:'CHG_INTVCC',11:G,12:'CHG_STAT1',13:'CHG_STAT2',14:'CHG_TIMER',15:'CHG_RNG',16:'BAT_NTC',17:'CHG_FB',18:'CHG_FBG',19:'CHG_FBMIN',20:BAT,21:'CHG_BGATE',22:'CHG_CSN',23:'CHG_CSP',24:'CHG_CSOUT',25:'CHG_ILIMIT',26:'CHG_FBMAX',27:'CHG_ITH',28:'CHG_VC',29:G,30:'CHG_BST2',31:'CHG_TG2',32:'CHG_SW2',33:'CHG_BG2',34:'CHG_INTVCC',35:G,36:'VBUS_PD',37:'CHG_BG1',38:'CHG_SW1',39:G}
p.add('LTC4020EUHF',ns,mpn='LTC4020EUHF#PBF')
p.R('VBUS_PD','CHG_SENSEA','0.0121 1% 2W',fp='Resistor_SMD:R_2512_6332Metric',note='RSENSEA Kelvin; limite medio indutor 50mV/R =4.13A')
p.R('CHG_SENSEB',G,'0.0121 1% 2W',fp='Resistor_SMD:R_2512_6332Metric',note='RSENSEB Kelvin; retorno do MOSFET inferior lado VIN')
p.C('CHG_SENSEB',G,'82n 16V',note='CSENSB ~1ns/RSENSEB')
p.Q('CHG_TG1','CHG_SW1','CHG_SENSEA');p.Q('CHG_BG1','CHG_SENSEB','CHG_SW1')
p.Q('CHG_TG2','CHG_SW2',SYS);p.Q('CHG_BG2',G,'CHG_SW2')
p.add('L',{'1':'CHG_SW1','2':'CHG_SW2'},'15u Isat=15.5A','Inductor_SMD:L_Coilcraft_XAL1010-XXX',mpn='XAL1010-153MED',note='Dimensionamento inicial: ripple ~1.31A em 20V/8.4V/250kHz; verificar perdas e saturacao')
for i in range(4):p.R(SYS,'CHG_BATSENSE','0.220 1% 3W',fp='Resistor_SMD:R_2512_6332Metric',note='4 em paralelo: RCS=55mOhm; carga maxima calculada .0525/(.055*.99)=.9642A; descarga 10A gera 5.5W total')
p.Q('CHG_BGATE','CHG_BATSENSE',BAT,True)
p.R(SYS,'CHG_CSP','100');p.R('CHG_BATSENSE','CHG_CSN','100');p.C('CHG_CSP','CHG_CSN','680p 50V');p.C('CHG_CSOUT',G,'100p')
for i in [1,2]:
 p.C(f'CHG_BST{i}',f'CHG_SW{i}','1u 16V',fp='Capacitor_SMD:C_0805_2012Metric')
 p.add('D_Schottky',{'1':f'CHG_BST{i}','2':'CHG_INTVCC'},'SS14','Diode_SMD:D_SMA',mpn='SS14')
p.C('CHG_INTVCC',G,'2.2u 10V');p.R('CHG_RT',G,'100k 1%')
p.R('VBUS_PD','CHG_SHDN','137k 1%');p.R('CHG_SHDN',G,'10k 1%',note='UVLO tipico 18.0V; abaixo do contrato 20V')
p.C('CHG_ILIMIT',G,'100n');p.C('CHG_RNG',G,'100n');p.C('CHG_TIMER',G,'220n 5%',note='Timer de termino ~3.2h apos entrada CV; nao e tempo total de carga')
p.R(BAT,'CHG_FB','23.6k 0.1%');p.R('CHG_FB','CHG_FBG','10k 0.1%')
p.R(SYS,'CHG_FBMIN','18.2k 0.1%');p.R('CHG_FBMIN','CHG_FBG','10k 0.1%')
p.R(SYS,'CHG_FBMAX','21.6k 0.1%');p.R('CHG_FBMAX','CHG_FBG','10k 0.1%',note='8.69V nominal; margem estreita para boost 9V, validar extremos')
for net,r,c in [('CHG_VC','10k','10n'),('CHG_ITH','47k','68p')]:
 p.R(net,net+'_RC',r,note='Compensacao inicial baseada em aplicacao fabricante; validar malha com esta BOM')
 p.C(net+'_RC',G,c)
p.C('CHG_CSOUT','CHG_ITH','1n',note='Zero de compensacao de corrente de carga; ajustar em prototipo')
for i in range(4):p.C('VBUS_PD',G,'10u 35V X7R',fp='Capacitor_SMD:C_1210_3225Metric')
for i in range(4):p.C(SYS,G,'22u 16V X7R',fp='Capacitor_SMD:C_1210_3225Metric')
p.C(BAT,G,'22u 16V',fp='Capacitor_SMD:C_1210_3225Metric');p.C(SYS,G,'100n 16V')
p.J(['BAT_NTC',G],'NTC externo 10k B3380','Connector_JST:JST_PH_B2B-PH-K_1x02_P2.00mm_Vertical',note='NTC deve tocar termicamente o pack; conector aberto desabilita monitoramento no LTC4020: nao operar sem termistor')
p.C('BAT_NTC',G,'10n')
for n in [1,2]:p.R(f'CHG_STAT{n}','PD_3V3','10k')
p.J(['CHG_STAT1','CHG_STAT2','PD_3V3',G],'STATUS CARGA',HEAD(4))
p.F(SYS);p.F(BAT)
# 03 Protection, balancing and accessible raw midpoint.
p=Page('03_Protecao_2S','Protecao 2S / balanceamento / bateria','XT30: positivo e negativo bruto do pack. Conector auxiliar: negativo bruto / ponto medio / positivo.\nBAT_NEG_RAW deve permanecer isolado de GND: os MOSFETs de protecao ficam entre esses nos.\nS-8252: 4.25 V OVP, 3.0 V UVP, 150 mV sobrecorrente. Corte depende de RDS(on), shunt e temperatura.\nBQ29209 atua no balanceamento; OUT apenas em ponto de teste, nao substitui S-8252.')
p.J(['VBAT_RAW','BAT_NEG_RAW'],'BAT 2S XT30','Connector_AMASS:AMASS_XT30PW-M_1x02_P2.50mm_Horizontal',mpn='AMASS XT30PW-M')
p.J(['BAT_NEG_RAW','BAT_MID','VBAT_RAW'],'SENSE 2S','Connector_JST:JST_PH_B3B-PH-K_1x03_P2.00mm_Vertical',note='Nao conectar perifericos; apenas celulas')
p.add('Fuse',{'1':'VBAT_RAW','2':BAT},'10A 32V','Fuse:Fuse_1812_4532Metric',mpn='Fusivel 10A 32V 1812 - selecionar curva',note='Curva de fusao a validar com motores')
p.add('S-8252AAY-M6T1U',{'1':'BMS_DO','2':'BMS_CO','3':'BMS_VM','4':'BMS_VC','5':'BMS_VDD','6':'BAT_NEG_RAW'})
p.R(BAT,'BMS_VDD','470');p.R('BAT_MID','BMS_VC','470');p.C('BMS_VDD','BAT_NEG_RAW','100n 16V');p.C('BMS_VC','BAT_NEG_RAW','100n 16V');p.R('BMS_VM',G,'2k')
p.Q('BMS_DO','BAT_NEG_RAW','BMS_COMMON_D');p.Q('BMS_CO','BMS_OUT','BMS_COMMON_D');p.R('BMS_OUT',G,'0.006 1% 3W',fp='Resistor_SMD:R_2512_6332Metric',note='Shunt soma-se aos dois RDS(on) para limiar de sobrecorrente')
p.F('BAT_NEG_RAW');p.F('BMS_VDD');p.F('BAL_VDD')
p.add('BQ29209DRBR',{'1':'BAL_VC2','2':'BAL_VC1','3':'BAL_CB','4':'BAL_CD','5':'BAT_NEG_RAW','6':'BAT_NEG_RAW','7':'BAL_VDD','8':'BAL_OV_TEST','9':'BAT_NEG_RAW'})
p.R(BAT,'BAL_VC2','160');p.R('BAT_MID','BAL_VC1','260');p.R('BAT_MID','BAL_CB','100');p.R(BAT,'BAL_VDD','100');p.C('BAL_VC2','BAL_VC1','100n 16V');p.C('BAL_VC1','BAT_NEG_RAW','100n 16V');p.C('BAL_VDD','BAT_NEG_RAW','100n 16V');p.C('BAL_CD','BAT_NEG_RAW','330n 16V')
p.J(['BAL_OV_TEST','BAT_NEG_RAW'],'BAL test',HEAD(2))
# 04 Main switch only; charging remains before the switch.
p=Page('04_Chave_Geral','Chave geral / isolamento das cargas','SW1 comanda dois MOSFETs de potencia; a chave mecanica conduz apenas corrente de gate.\nOFF desliga fontes e ESP32; carregador autonomo e protecao da bateria permanecem ativos.\nSem supervisor adicional e sem firmware para iniciar carga.')
# PMOS back-to-back source common: off blocks either direction.
p.Q('MAIN_GATE','MAIN_COMMON',SYS,True);p.Q('MAIN_GATE','MAIN_COMMON','VBAT_SYSTEM',True);p.R('MAIN_GATE','MAIN_COMMON','100k')
p.add('SW_SPDT',{'1':'MAIN_COMMON','2':'MAIN_GATE','3':G},'CHAVE GERAL','Button_Switch_SMD:SW_SPDT_CK_JS102011SAQN',mpn='JS102011SAQN',note='Posicao 1 OFF / 3 ON; gate somente')
p.C('VBAT_SYSTEM',G,'22u 16V',fp='Capacitor_SMD:C_1210_3225Metric');p.F('VBAT_SYSTEM')
# 05 9V boost
p=Page('05_Fonte_9V','Fonte motores / 9 V / 2 A','TPS61088 em PWM: divisor 64.9k/10k fornece aproximadamente 9.018 V.\nEN limitado a 3V3; FSW liga ao no SW. Compensacao inicial: validar resposta transitoria e estabilidade.\nRegeneracao dos motores precisa de ensaio de sobretensao antes de fabricacao final.')
ns={1:'BOOST_VCC',2:V,3:'BOOST_FSW',4:'BOOST_SW',5:'BOOST_SW',6:'BOOST_SW',7:'BOOST_SW',8:'BOOST_BOOT',9:'VBAT_SYSTEM',10:'BOOST_SS',11:G,12:G,13:G,14:V9,15:V9,16:V9,17:'BOOST_FB',18:'BOOST_COMP',19:'BOOST_ILIM',20:G,21:G}
p.add('TPS61088RHLR',ns)
p.add('L',{'1':'VBAT_SYSTEM','2':'BOOST_SW'},'2.2u Isat>=12A',IND,mpn='IHLP4040DZER2R2M01')
p.C('BOOST_BOOT','BOOST_SW','100n 16V');p.C('BOOST_VCC',G,'2.2u 10V');p.C('BOOST_SS',G,'47n 10V')
p.R('BOOST_FSW','BOOST_SW','274k',note='~500kHz em VIN=7.4V / VOUT=9V');p.R('BOOST_ILIM',G,'150k',note='~6.9A pico PWM nominal; tolerancia datasheet')
p.R(V9,'BOOST_FB','64.9k 1%');p.R('BOOST_FB',G,'10k 1%');p.R('BOOST_COMP','BOOST_COMP_RC','10k');p.C('BOOST_COMP_RC',G,'22n');p.C('BOOST_COMP',G,'100p')
for i in range(2):p.C('VBAT_SYSTEM',G,'22u 16V',fp='Capacitor_SMD:C_1210_3225Metric')
for i in range(3):p.C(V9,G,'22u 16V',fp='Capacitor_SMD:C_1210_3225Metric')
p.C('VBAT_SYSTEM',G,'100n 16V');p.C(V9,G,'100n 16V')
# 06 5V
p=Page('06_Fonte_5V','Fonte servos / 5 V / 4 A','TPS56637: 73.2k/10k -> 4.992 V; 3.3uH e 4x22uF conforme tabela do fabricante.\nQuatro SG90 compartilham 4 A totais. Capacitores bulk nao substituem os ceramicos do conversor.')
p.add('TPS56637RPAR',{'1':V,'2':'BUCK5_FB','3':G,'4':'BUCK5_PG','5':None,'6':'BUCK5_SW','7':'BUCK5_BOOT','8':'VBAT_SYSTEM','9':G,'10':G})
p.add('L',{'1':'BUCK5_SW','2':V5},'3.3u Isat>=10A','Inductor_SMD:L_Vishay_IHLP-3232',mpn='IHLP3232DZER3R3M11')
p.C('BUCK5_BOOT','BUCK5_SW','100n 16V');p.R(V5,'BUCK5_FB','73.2k 1%');p.R('BUCK5_FB',G,'10k 1%');p.R('BUCK5_PG',V,'100k')
p.R(V5,'BUCK5_FF','20k');p.C('BUCK5_FF','BUCK5_FB','150p')
for i in range(2):p.C('VBAT_SYSTEM',G,'10u 16V',fp='Capacitor_SMD:C_0805_2012Metric')
p.C('VBAT_SYSTEM',G,'100n 16V')
for i in range(4):p.C(V5,G,'22u 10V',fp='Capacitor_SMD:C_1210_3225Metric')
for i in range(2):p.add('C_Polarized',{'1':V5,'2':G},'470u 10V low ESR','Capacitor_SMD:CP_Elec_8x10',mpn='470u 10V low ESR 8x10.2 - selecionar serie')
p.J(['BUCK5_PG',G],'PG5 test',HEAD(2))
# 07 3V3
p=Page('07_Fonte_3V3','Fonte logica / 3.3 V / 1 A','TPS54302: 100k/22.1k, L=6.8uH, Cout=44uF, Cff=47pF conforme tabela 7-2.\nOrcamento de 1 A compartilhado entre ESP32, OLED, IMU, encoders e oito portas de sensores.')
p.add('TPS54302',{sub(pin,'number')[1]:{'GND':G,'VIN':'VBAT_SYSTEM','EN':'BUCK3_EN','SW':'BUCK3_SW','BOOT':'BUCK3_BOOT','FB':'BUCK3_FB'}[sub(pin,'name')[1]] for pin in pins('TPS54302')})
p.R('VBAT_SYSTEM','BUCK3_EN','100k');p.R('BUCK3_EN',G,'33k');p.C('BUCK3_BOOT','BUCK3_SW','100n 16V')
p.add('L',{'1':'BUCK3_SW','2':V},'6.8u Isat>=4A','Inductor_SMD:L_Bourns_SRP7028A_7.3x6.6mm',mpn='SRP7028A-6R8M')
p.R(V,'BUCK3_FB','100k 1%');p.R('BUCK3_FB',G,'22.1k 1%');p.C(V,'BUCK3_FB','47p')
p.C('VBAT_SYSTEM',G,'10u 16V',fp='Capacitor_SMD:C_0805_2012Metric');p.C('VBAT_SYSTEM',G,'100n 16V')
for i in range(2):p.C(V,G,'22u 10V',fp='Capacitor_SMD:C_1210_3225Metric')
p.F(V);p.F(V5)
# 08 MCU and map. All regular pins used; only strapping pins remain in header.
gpio={1:'I2C_INT_SDA',2:'I2C_INT_SCL',3:'GPIO3_STRAP',19:'USB_DM',20:'USB_DP',0:'BOOT_N',39:'I2C_EXT_SDA',40:'I2C_EXT_SCL',43:'RGB_DATA',44:'BUZZER_PWM',45:'GPIO45_STRAP',46:'GPIO46_STRAP'}
for i,g in enumerate(range(4,12)):gpio[g]=f'M{i//2+1}_IN{i%2+1}'
for i,g in enumerate([12,13,14,15,16,17,18,21]):gpio[g]=f'ENC{i//2+1}_{"AB"[i%2]}'
for i,g in enumerate([35,36,37,38],1):gpio[g]=f'SERVO{i}_PWM'
for i,g in enumerate([41,42,47,48],1):gpio[g]=f'BTN{i}'
p=Page('08_ESP32','ESP32-S3-WROOM-1-N8R2 / BOOT / RESET','N8R2 usa PSRAM Quad: GPIO35/36/37 disponiveis nesta variante; nao substituir por variante Octal sem rever mapa.\nGPIO3/45/46 restantes sao strapping: ver folha expansao. IO46 apenas entrada.\nGPIO43 dirige RGB apos inicializacao; mensagens de boot podem provocar pulsos no LED.')
ns={}
for pin in pins('ESP32-S3-WROOM-1'):
 n=sub(pin,'name')[1];num=sub(pin,'number')[1]
 ns[num]=G if n=='GND' else V if n=='3V3' else 'ESP_EN' if n=='EN' else gpio[43] if n=='TXD0' else gpio[44] if n=='RXD0' else gpio[19] if n=='USB_D-' else gpio[20] if n=='USB_D+' else gpio[int(n[2:])]
p.add('ESP32-S3-WROOM-1',ns,'ESP32-S3-WROOM-1-N8R2',mpn='ESP32-S3-WROOM-1-N8R2')
p.C(V,G,'10u 10V',fp='Capacitor_SMD:C_0805_2012Metric');p.C(V,G,'1u 10V');p.C(V,G,'100n 10V');p.R(V,'ESP_EN','10k');p.C('ESP_EN',G,'1u 10V');p.R(V,'BOOT_N','10k')
for net,val in [('ESP_EN','RESET'),('BOOT_N','BOOT')]:p.add('SW_Push',{'1':net,'2':G},val,'Button_Switch_SMD:SW_SPST_TL3342',mpn='TL3342F160QG')
# 09/10 motor channels
for block in range(2):
 first=block*2+1;p=Page(f'{9+block:02d}_Motores_{first}_{first+1}',f'Motores M{first} / M{first+1} / DRV8833', 'DRV8833PWP com pad termico; 9 V / 2 A e o orcamento total dos quatro motores.\nRsense 0 ohm: regulacao de corrente desabilitada; definir resistor apos medir corrente de partida/travamento.\nSleep acompanha ESP_EN; IN1/IN2 com pull-down mantem motores parados durante reset.')
 prefix=f'DRV{block+1}';ns={1:'ESP_EN',11:prefix+'_VCP',3:prefix+'_AISEN',6:prefix+'_BISEN',16:f'M{first}_IN1',15:f'M{first}_IN2',9:f'M{first+1}_IN1',10:f'M{first+1}_IN2',13:G,17:G,14:prefix+'_VINT',12:V9,8:prefix+'_FAULT_N',2:f'M{first}_A',4:f'M{first}_B',7:f'M{first+1}_A',5:f'M{first+1}_B'}
 p.add('DRV8833PWP',ns,mpn='DRV8833PWPR')
 p.C(prefix+'_VCP',V9,'10n 16V');p.C(prefix+'_VINT',G,'2.2u 10V');p.F(prefix+'_VINT')
 p.C(V9,G,'100n 16V');p.C(V9,G,'22u 16V',fp='Capacitor_SMD:C_1210_3225Metric');p.add('C_Polarized',{'1':V9,'2':G},'100u 16V low ESR','Capacitor_SMD:CP_Elec_6.3x7.7')
 for ch in ['A','B']:p.R(prefix+'_'+ch+'ISEN',G,'0R / ajustar limite',fp='Resistor_SMD:R_1206_3216Metric')
 p.R(prefix+'_FAULT_N',V,'10k');p.J([prefix+'_FAULT_N',G],'nFAULT test',HEAD(2))
 for m in [first,first+1]:
  p.J([f'M{m}_A',f'M{m}_B',V,f'ENC{m}_A_RAW',f'ENC{m}_B_RAW',G],f'M{m} MOTOR + ENCODER',XH,mpn='B6B-XH-A')
  for i in [1,2]:p.R(f'M{m}_IN{i}',G,'100k')
#11 encoders
p=Page('11_Encoders','Quatro encoders em quadratura / sinais 3.3 V','Conectores fisicos nas folhas dos motores. Entradas A/B com resistor serie 220 ohm.\nPull-ups 10k montados para compatibilidade open-drain; retirar se o encoder exigir. Nao aplicar 5 V.')
for m in range(1,5):
 for ab in ['A','B']:p.R(f'ENC{m}_{ab}_RAW',f'ENC{m}_{ab}','220');p.R(f'ENC{m}_{ab}',V,'10k')
#12 servos
p=Page('12_Servos','Quatro servos SG90','Pinout: 1 GND, 2 +5V, 3 sinal. Corrente compartilhada 4 A; validar partida simultanea.\nSinais PWM nativos 3.3 V; compatibilidade de nivel precisa ser conferida no lote de SG90 adquirido.')
for m in range(1,5):p.R(f'SERVO{m}_PWM',f'SERVO{m}_OUT','220');p.R(f'SERVO{m}_OUT',G,'100k');p.J([G,V5,f'SERVO{m}_OUT'],f'SERVO {m} SG90',HEAD(3));p.C(V5,G,'100n 10V')
#13 multiplexer
p=Page('13_I2C_Switch','TCA9548A / oito canais I2C','Endereco 7 bits 0x70. RESET acompanha ESP_EN. Cada canal tem pull-ups proprios.\nPreferir habilitar um canal por vez; sensores com pull-ups internos alteram a resistencia equivalente.')
ns={22:'I2C_EXT_SCL',23:'I2C_EXT_SDA',3:'ESP_EN',21:G,2:G,1:G,24:V,12:G}
for ch,(sc,sd) in enumerate([(5,4),(7,6),(9,8),(11,10),(14,13),(16,15),(18,17),(20,19)]):ns[sc]=f'I2C{ch}_SCL';ns[sd]=f'I2C{ch}_SDA'
p.add('TCA9548APWR',ns);p.C(V,G,'100n 10V');p.C(V,G,'1u 10V')
for sig in ['SDA','SCL']:p.R('I2C_EXT_'+sig,V,'4.7k')
for start in [0,4]:
 p=Page(f'{14+start//4:02d}_Portas_I2C_{start}_{start+3}',f'Portas I2C {start} a {start+3} / JST-PH 2 mm','Pinout: 1 GND / 2 3V3 / 3 SDA / 4 SCL. Conector PH de 2 mm; nao e Qwiic/STEMMA mecanicamente.\n100 nF por porta e pull-ups 4.7k. Orcamento de 3V3 compartilhado: 1 A total.')
 for ch in range(start,start+4):
  p.J([G,V,f'I2C{ch}_SDA',f'I2C{ch}_SCL'],f'I2C CH{ch}',PH,mpn='B4B-PH-K')
  for sig in ['SDA','SCL']:p.R(f'I2C{ch}_{sig}',V,'4.7k')
  p.C(V,G,'100n 10V')
#16 IMU OLED
p=Page('16_IMU_OLED','IMU LSM6DS3TR-C / modulo OLED','IMU em I2C modo 1: SDx/SCx aterrados, CS em 3V3, SA0=0 -> endereco 0x6A.\nOLED modulo 0.96 pol. 128x64, 3.3 V, SDA/SCL; escolher modulo com pinout indicado.\nIMU por polling: INT1/INT2 disponiveis em header de teste, sem consumir GPIO extra.')
p.add('LSM6DS3TR-C',{1:G,2:G,3:G,14:'I2C_INT_SDA',13:'I2C_INT_SCL',12:V,5:V,6:G,7:G,8:V,11:None,10:None,4:'IMU_INT1',9:'IMU_INT2'},mpn='LSM6DS3TR-C')
p.C(V,G,'100n 10V');p.C(V,G,'100n 10V');p.C(V,G,'1u 10V');p.J(['IMU_INT1','IMU_INT2',G],'IMU INT test',HEAD(3))
for sig in ['SDA','SCL']:p.R('I2C_INT_'+sig,V,'4.7k')
p.J([G,V,'I2C_INT_SCL','I2C_INT_SDA'],'OLED 128x64 I2C',HEAD(4),mpn='Modulo OLED SSD1306 3V3 - pinout GND VCC SCL SDA',note='Modelo 3D do conector; modulo exato ainda nao escolhido')
p.C(V,G,'10u 10V',fp='Capacitor_SMD:C_0805_2012Metric')
#17 UI
p=Page('17_Interface','Botoes / RGB / buzzer / expansao','Header: GPIO3/45/46 sao strapping; nao forcar niveis durante reset. GPIO46 apenas entrada.\nGPIO45 precisa permanecer LOW para flash 3.3V; GPIO3 seleciona origem JTAG.\nBuzzer piezo passivo 5 V com resistor de descarga e diodo de clamp. RGB com buffer AHCT e resistor serie.')
for b in range(1,5):
 p.add('SW_Push',{'1':f'BTN{b}','2':G},f'BTN{b}','Button_Switch_SMD:SW_SPST_TL3342',mpn='TL3342F160QG');p.R(f'BTN{b}',V,'10k');p.C(f'BTN{b}',G,'100n 10V')
p.add('74AHCT1G125',{'1':G,'2':'RGB_DATA','3':G,'4':'RGB_5V','5':V5},'74AHCT1G125','Package_TO_SOT_SMD:SOT-23-5',mpn='74AHCT1G125GV')
p.R('RGB_5V','RGB_DIN','330');p.R('RGB_DATA',G,'100k');p.C(V5,G,'100n 10V')
p.add('WS2812B-2020',{'1':None,'2':G,'3':'RGB_DIN','4':V5});p.C(V5,G,'100n 10V')
p.R('BUZZER_PWM','BUZZER_GATE','1k');p.R('BUZZER_GATE',G,'100k');p.add('Q_NMOS_GSD',{'1':'BUZZER_GATE','2':G,'3':'BUZZER_LOW'},'AO3400A','Package_TO_SOT_SMD:SOT-23',mpn='AO3400A')
p.add('Buzzer',{'1':V5,'2':'BUZZER_LOW'},'Buzzer passivo 5V','Buzzer_Beeper:Buzzer_Murata_PKMCS0909E',mpn='PKMCS0909E4000-R1')
p.R(V5,'BUZZER_LOW','1k',note='Descarga do piezo quando MOSFET desliga')
p.add('D_Schottky',{'1':V5,'2':'BUZZER_LOW'},'SS14','Diode_SMD:D_SMA',mpn='SS14')
p.R('GPIO45_STRAP',G,'10k');p.R('GPIO46_STRAP',G,'10k');p.R('GPIO3_STRAP',G,'10k')
p.J([G,V,V5,'GPIO3_STRAP','GPIO45_STRAP','GPIO46_STRAP'],'GPIO LIVRES / STRAP',HEAD(6))


# Rev. C: reduction requested by user. Keep references stable; removed numbers stay unused.
removed_refs = {'R78', 'R74', 'R97', 'R96', 'C90', 'R109', 'C89', 'R101', 'R110', 'C87', 'R57', 'R56', 'R61', 'R100', 'R64', 'R80', 'R62', 'R98', 'R99', 'R111', 'R67', 'R105', 'R104', 'R72', 'R103', 'C91', 'R108', 'R102', 'R63', 'C93', 'R76', 'R84', 'R107', 'R68', 'R82', 'R70', 'R106', 'R66', 'C86', 'R59', 'R60', 'C92', 'C88', 'R69'}
net_aliases = {'ENC1_A_RAW': 'ENC1_A', 'ENC1_B_RAW': 'ENC1_B', 'ENC2_A_RAW': 'ENC2_A', 'ENC2_B_RAW': 'ENC2_B', 'ENC3_A_RAW': 'ENC3_A', 'ENC3_B_RAW': 'ENC3_B', 'ENC4_A_RAW': 'ENC4_A', 'ENC4_B_RAW': 'ENC4_B', 'DRV1_AISEN': 'GND', 'DRV1_BISEN': 'GND', 'DRV2_AISEN': 'GND', 'DRV2_BISEN': 'GND'}
page_notes = {'09_Motores_1_2': 'DRV8833PWP: alimentacao 9 V / 2 A totais nos quatro motores. Sem passivos nas saidas de potencia.\nAIN/BIN usam pull-downs internos. AISEN/BISEN ligados direto a GND: sem regulacao por shunt, como antes.\nMantidos capacitores de VM, VCP, VINT e reserva de energia; nFAULT precisa de pull-up. Sleep acompanha ESP_EN.\nPinout XH preservado do projeto salvo: 1 MOTOR_A / 2 3V3 / 3 ENC_A / 4 ENC_B / 5 GND / 6 MOTOR_B.', '10_Motores_3_4': 'DRV8833PWP: alimentacao 9 V / 2 A totais nos quatro motores. Sem passivos nas saidas de potencia.\nAIN/BIN usam pull-downs internos. AISEN/BISEN ligados direto a GND: sem regulacao por shunt, como antes.\nMantidos capacitores de VM, VCP, VINT e reserva de energia; nFAULT precisa de pull-up. Sleep acompanha ESP_EN.\nPinout XH preservado do projeto salvo: 1 MOTOR_A / 2 3V3 / 3 ENC_A / 4 ENC_B / 5 GND / 6 MOTOR_B.', '11_Encoders': 'Sinais A/B de 3.3 V ligados diretamente ao ESP32, sem resistores em serie.\nMantidos somente pull-ups 10k para saidas open-collector/open-drain: tipo do encoder ainda nao confirmado.\nRetirar esses pull-ups somente com saida push-pull ou pull-ups proprios confirmados. Nao aplicar 5 V.', '13_I2C_Switch': 'Endereco 7 bits 0x70. RESET acompanha ESP_EN. Mantidos os dois pull-ups do barramento principal.\nPortas externas sem R/C: cada modulo sensor deve fornecer pull-ups SDA/SCL para 3V3 e desacoplamento.\nPreferir habilitar um canal por vez; nao usar pull-ups para 5 V.', '14_Portas_I2C_0_3': 'Pinout: 1 GND / 2 3V3 / 3 SDA / 4 SCL. Conector JST-PH de 2 mm.\nSem resistores ou capacitores por porta. Modulos sensores devem ter pull-ups de 3V3 e desacoplamento local.\nOrcamento da fonte 3V3 compartilhado: 1 A total; modulos com pull-ups confirmados pelo usuario.', '15_Portas_I2C_4_7': 'Pinout: 1 GND / 2 3V3 / 3 SDA / 4 SCL. Conector JST-PH de 2 mm.\nSem resistores ou capacitores por porta. Modulos sensores devem ter pull-ups de 3V3 e desacoplamento local.\nOrcamento da fonte 3V3 compartilhado: 1 A total; modulos com pull-ups confirmados pelo usuario.'}
for c in parts:
 c['net']={k:net_aliases.get(v,v) for k,v in c['net'].items()}
 if c['mpn']=='B6B-XH-A':
  m=int(c['value'][1]);c['net']={'1':f'M{m}_A','2':V,'3':f'ENC{m}_A','4':f'ENC{m}_B','5':G,'6':f'M{m}_B'}
parts[:]=[c for c in parts if c['ref'] not in removed_refs]
for page in pages:
 page.parts[:]=[c for c in page.parts if c['ref'] not in removed_refs]
 if page.slug in page_notes:page.note=page_notes[page.slug]

# Rev. D: no individual resistors/capacitors on servo connectors.
servo_removed = {'R87', 'C83', 'C82', 'R88', 'R86', 'C81', 'R91', 'C80', 'R90', 'R93', 'R92', 'R89'}
servo_aliases = {'SERVO1_OUT': 'SERVO1_PWM', 'SERVO2_OUT': 'SERVO2_PWM', 'SERVO3_OUT': 'SERVO3_PWM', 'SERVO4_OUT': 'SERVO4_PWM'}
parts[:]=[c for c in parts if c['ref'] not in servo_removed]
for c in parts:c['net']={k:servo_aliases.get(v,v) for k,v in c['net'].items()}
for page in pages:
 page.parts[:]=[c for c in page.parts if c['ref'] not in servo_removed]
 if page.slug=='12_Servos':page.note='Pinout: 1 GND / 2 +5V / 3 PWM direto do ESP32 (3.3 V). Sem resistores ou capacitores por porta.\nFonte 5V / 4A compartilhada; capacitores da fonte mantidos. Confirmar nivel PWM aceito pelo lote SG90.\nSem pull-down externo: firmware deve iniciar PWM com nivel definido; movimento durante boot nao e impedido por hardware.'

# Rev. E: battery input and ADC only; USB data, no charging/PD/BMS/9V boost.
e_removed={c['ref'] for c in parts if c['page'] in ['02_Carregador','05_Fonte_9V'] or (c['page']=='03_Protecao_2S' and c['ref'] not in ['J4','F1']) or (c['page']=='01_USB_PD' and c['ref'] not in ['J1','U2','R9','R10','C3','#FLG1','#FLG2'])}
e_removed.add('R125')
parts[:]=[c for c in parts if c['ref'] not in e_removed]
pages[:]=[p for p in pages if p.slug not in ['02_Carregador','05_Fonte_9V']]
for p in pages:p.parts[:]=[c for c in p.parts if c['ref'] not in e_removed]
e_alias={'VBAT_PROT':'VBAT_FUSED','VSYS_AON':'VBAT_FUSED','BAT_NEG_RAW':G,'9V_MOTOR':'VBAT_SYSTEM','GPIO3_STRAP':'VBAT_ADC'}
for c in parts:
 c['net']={k:e_alias.get(v,v) for k,v in c['net'].items()}
 if c['ref']=='J1':c['value']='USB-C dados USB2'
 if c['ref']=='J28':
  c['net']['4']=None;c['value']='GPIO45/46 / pino 4 NC';c['note']='GPIO3 reservado exclusivamente ao ADC da bateria; pino 4 nao conectado.'
 if c['ref']=='F1':c['note']='Fusivel de entrada mantido; curva e corrente devem ser validadas com a bateria e as cargas.'
for p in pages:
 if p.slug=='01_USB_PD':
  p.slug='01_USB_Dados';p.title='USB-C / dados e programacao'
  p.note='USB nativo ESP32: a bateria e a chave ON alimentam o controlador. Sem carga, PD ou alimentacao por USB.\nVBUS_USB permanece isolado da bateria e das fontes. Rd 5k1 em cada CC; protecao ESD e serie de dados mantidas.'
  p.R('USB_CC1',G,'5.1k 1%',ref='R126');p.R('USB_CC2',G,'5.1k 1%',ref='R127')
 if p.slug=='03_Protecao_2S':
  p.slug='03_Bateria_ADC';p.title='Bateria 2S / fusivel / leitura de tensao'
  p.note='XT30: 1 positivo / 2 GND. Bateria 2S Li-ion: 8.4 V maxima. Sem carregador, BMS ou balanceamento.\nLeitura apos chave geral: R128=100k, R129=47k, C104=100n. VBAT_ADC=VBAT_SYSTEM x 47/147.\n8.4 V -> 2.686 V no GPIO3 / ADC1_CH2. Firmware: calibrar ADC, filtrar e bloquear motores por baixa tensao.\nLimite de corte pendente da bateria; esta leitura nao mede nem protege individualmente as celulas.'
  p.R('VBAT_SYSTEM','VBAT_ADC','100k 1%',ref='R128',note='Divisor superior ADC; leitura apos chave geral')
  p.R('VBAT_ADC',G,'47k 1%',ref='R129',note='Divisor inferior ADC; ganho nominal 147/47')
  p.C('VBAT_ADC',G,'100n 10V',ref='C104',note='Filtro ADC; instalar junto ao GPIO3')
  p.F('VBAT_FUSED')
 if p.slug=='04_Chave_Geral':p.note='Entrada VBAT_FUSED vinda do XT30 e fusivel. SW1 comanda dois MOSFETs com fontes comuns.\nOFF desliga motores, fontes, ESP32 e divisor ADC. ON liga VBAT_SYSTEM diretamente a bateria atraves da chave.\nSem carregador ou circuito de gerenciamento de bateria.'
 if p.slug in ['09_Motores_1_2','10_Motores_3_4']:p.note=p.note.replace('alimentacao 9 V / 2 A totais nos quatro motores','alimentacao direta VBAT_SYSTEM (2S, ate 8.4 V)').replace('Sleep acompanha ESP_EN.','Sleep acompanha ESP_EN; bloqueio por baixa tensao via firmware.')
 if p.slug=='08_ESP32':p.note=p.note.replace('GPIO3/45/46 restantes sao strapping: ver folha expansao. IO46 apenas entrada.','GPIO3 = VBAT_ADC / ADC1_CH2; nao habilitar pull-up/down. GPIO45/46 no header; IO46 apenas entrada.')
 if p.slug=='17_Interface':p.note='Header: pinos 1 GND / 2 3V3 / 3 5V / 4 NC / 5 GPIO45 / 6 GPIO46.\nGPIO3 reservado ao ADC da bateria. GPIO45 deve permanecer LOW no reset; GPIO46 apenas entrada.\nBuzzer piezo passivo 5 V e RGB preservados. Nao alterar eFuses de selecao JTAG sem revisar GPIO3.'
 for c in p.parts:c['page']=p.slug
gpio[3]='VBAT_ADC'

# Rev. F: one buck for 5V, then fixed AMS1117-3.3 linear regulator.
standard('Regulator_Linear','AMS1117-3.3')
f_removed={'R50','R51','R52','R53','C60','C61','C65','L4'}
f_removed.update(c['ref'] for c in parts if c['key']=='PWR_FLAG' and c['net'].get('1')==V)
parts[:]=[c for c in parts if c['ref'] not in f_removed]
for p in pages:p.parts[:]=[c for c in p.parts if c['ref'] not in f_removed]
for c in parts:
 if c['ref']=='U8':c.update(key='AMS1117-3.3',net={'1':G,'2':V,'3':V5},value='AMS1117-3.3',fp='Package_TO_SOT_SMD:SOT-223-3_TabPin2',mpn='AMS1117-3.3',note='Entrada 5V; pino 1 GND, 2/aba 3V3, 3 VIN. Dissipacao aproximada 1.7 x Iout; corrente continua depende do cobre e temperatura.')
 if c['ref'] in ['C62','C63']:c['net']={'1':V5,'2':G}
 if c['ref']=='C64':c.update(key='C_Polarized',value='22u 10V tantalo',fp='Capacitor_Tantalum_SMD:CP_EIA-3528-21_Kemet-B',mpn='22uF 10V tantalo solido EIA3528-21',note='Capacitor de estabilidade AMS1117; tantalo convencional, nao substituir por apenas ceramico sem validar o CI do fornecedor.')
 if c['ref']=='U7':c['net']['1']=None;c['note']='EN intencionalmente aberto: habilitacao automatica por pull-up interno, conforme tabela de pinos TI. Evita dependencia circular 5V/3V3.'
for p in pages:
 if p.slug=='07_Fonte_3V3':
  p.title='Fonte logica / AMS1117-3.3 / entrada 5 V'
  p.note='U8 AMS1117-3.3 SOT-223: 1 GND / 2 e aba 3V3 / 3 entrada 5V_SERVO. Sem buck de 3.3 V.\nC62/C63 na entrada; C64 22uF de tantalo solido na saida, necessario a estabilidade.\nDissipacao aproximada: (5-3.3) x Iout = 0.85 W a 500 mA; corrente continua limitada pelo projeto termico.\nCorrente da logica soma-se a dos servos no buck de 5 V. Nao assumir o antigo orcamento de 1 A sem validacao.'
 if p.slug=='06_Fonte_5V':
  p.title='Buck unico / 5 V / servos e logica'
  p.note='TPS56637: 73.2k/10k -> 4.992 V. Fonte de 5 V compartilhada por servos, AMS1117, RGB e buzzer.\nEN aberto intencionalmente: pull-up interno permite partida com a chave geral, sem depender de 3V3.\nOrcamento de 4 A total: descontar consumo da logica e demais cargas antes de definir corrente dos servos.'
 if p.slug=='12_Servos':p.note=p.note.replace('Fonte 5V / 4A compartilhada;','Fonte 5V / 4A compartilhada com AMS1117/logica, RGB e buzzer;')
 if p.slug.startswith(('14_','15_')):p.note=p.note.replace('Orcamento da fonte 3V3 compartilhado: 1 A total;','3V3 limitada pela corrente e dissipacao do AMS1117;')

# Rev. G: USB/buck power selection and branch fuses, no servo gating.
custom('TPS2121RUXR',[(str(i),n,t,side) for i,n,t,side in [
 (7,'IN1_BUCK','power_in','L'),(2,'IN2_USB','power_in','L'),(6,'PR1','input','L'),(3,'CP2','input','L'),
 (5,'OV1','input','L'),(4,'OV2','input','L'),(1,'OUT','power_out','R'),(8,'OUT','passive','R'),
 (9,'ST_UNUSED_GND','passive','R'),(10,'ILM','passive','R'),(11,'SS','passive','R'),(12,'GND','power_in','R')]],
 'Package_DFN_QFN:Texas_VQFN-HR-12_2x2.5mm_P0.5mm', 'https://www.ti.com/lit/ds/symlink/tps2121.pdf',
 'Dual input power mux; always-on reverse current blocking; XCOMP priority for buck')
for c in parts:
 # Raw battery goes straight to the main switch; fuse now only serves the H bridges.
 c['net']={pin:('VBAT_RAW' if net=='VBAT_FUSED' else net) for pin,net in c['net'].items()}
 if c['page']=='06_Fonte_5V':c['net']={pin:('5V_BUCK' if net==V5 else net) for pin,net in c['net'].items()}
 if c['page'] in ['09_Motores_1_2','10_Motores_3_4']:
  c['net']={pin:('VM_MOTOR' if net=='VBAT_SYSTEM' else net) for pin,net in c['net'].items()}
 if c['ref']=='F1':c.update(net={'1':'VBAT_SYSTEM','2':'VM_MOTOR'},value='6A 24V lento',fp='Fuse:Fuse_1206_3216Metric',mpn='0469006.WR',note='Littelfuse 469; exclusivo das duas pontes H; interrupcao 60 A a 24 VDC. Confirmar corrente de curto da bateria e I2t de partida; 4.8 A continuo a 25 C antes de derating termico.')
 if c['ref']=='J1':c['value']='USB-C 5V + dados';c['note']='Sem PD. Fonte USB-C 5 V/3 A dedicada; corrente total compartilhada. Sem deteccao de Rp ou bloqueio de servos; nao assume disponibilidade de 3 A em portas de PC.'
 if c['ref']=='U2':c['net']['5']=V5;c['note']='Referencia ESD na linha interna de 5 V apos F2; sem ligacao direta entre VBUS_USB e a linha interna pelo pino de referencia.'
# A single flag on raw battery, plus one on the fused motor rail.
flags=[c for c in parts if c['key']=='PWR_FLAG' and c['net'].get('1')=='VBAT_RAW']
for c in flags[1:]:
 parts.remove(c)
 for p in pages:
  if c in p.parts:p.parts.remove(c)
for p in pages:
 if p.slug=='01_USB_Dados':
  p.title='USB-C / 5 V e dados / sem PD'
  p.note='USB-C 5 V -> TPS2121 -> fusivel F2 -> servos e AMS1117/logica. Sem Power Delivery.\nRd 5k1 em cada CC; fonte dedicada 5 V/3 A. Servos sem bloqueio; consumo limitado pela fonte/cabo.\nUSB nao alimenta os motores. Protecao USBLC6 referencia os 5 V internos; GND comum.'
 if p.slug=='03_Bateria_ADC':
  p.note=p.note.replace('Sem carregador, BMS ou balanceamento.','Sem carregador, BMS ou balanceamento.').replace('Leitura apos chave geral:', 'F1 6 A somente no ramo VM_MOTOR das pontes H; buck fora de F1.\nLeitura apos chave geral:')
  p.F('VM_MOTOR')
 if p.slug=='04_Chave_Geral':p.note='Entrada VBAT_RAW direta do XT30. SW1 comanda os PMOS; saida VBAT_SYSTEM para buck e ramo dos motores.\nF1 6 A somente entre VBAT_SYSTEM e VM_MOTOR. Buck NAO passa por F1.\nOFF corta a bateria, mas USB conectada mantem logica e servos ligados. Remover USB para desligamento total.'
 if p.slug=='06_Fonte_5V':p.note='TPS56637: 73.2k/10k -> 4.992 V em 5V_BUCK, entrada IN1 do seletor TPS2121.\nEN aberto: partida automatica com a chave geral. Buck ligado a VBAT_SYSTEM, fora do fusivel dos motores.\nMeta 4 A compartilhados; saida do seletor passa pelo fusivel F2 5 A antes de servos e logica.'
 if p.slug=='07_Fonte_3V3':p.note=p.note.replace('Corrente da logica soma-se a dos servos no buck de 5 V.', '5V_SERVO vem do seletor e F2; USB ou buck alimentam logica e servos.')
 if p.slug in ['09_Motores_1_2','10_Motores_3_4']:
  p.note=p.note.replace('alimentacao direta VBAT_SYSTEM (2S, ate 8.4 V)', 'VM_MOTOR: bateria 2S apos chave e F1 6 A; ate 8.4 V')
 if p.slug=='12_Servos':p.note='Quatro SG90: 5V_SERVO apos TPS2121 e fusivel F2 5 A; alimentacao pelo buck ou USB.\nPWM direto 3.3 V; sem RC, chaveamento ou bloqueio de servos por fonte.\nCorrente compartilhada com logica/RGB/buzzer; USB depende da capacidade real da fonte e cabo.'
p=Page('18_Seletor_5V','Seletor USB / buck / fusivel 5 V','TPS2121: IN1=5V_BUCK prioritario; IN2=VBUS_USB. Bloqueio de retorno nas duas entradas.\nOUT -> F2 5 A -> 5V_SERVO -> servos, AMS1117/logica, RGB e buzzer. Sem caminho de potencia para motores.\nXCOMP: PR1=0.5 x buck; CP2=10/22.4 x USB. Troca nominal em buck=0.893 x USB.\nR134=22.1k: protecao interna 4.5 A tipica (4..5 A); nao limita servos individualmente. Validar termica.')
p.add('TPS2121RUXR',{7:'5V_BUCK',2:'VBUS_USB',6:'MUX_PR1',3:'MUX_CP2',5:G,4:G,1:'5V_MUX',8:'5V_MUX',9:G,10:'MUX_ILM',11:'MUX_SS',12:G},ref='U15',note='XCOMP autonomo; OV1/OV2 desativados a GND; ST nao usado a GND conforme fabricante. Requer cobre para dissipacao; 4.5 A continuo e limite do CI, sujeito a temperatura.')
p.R('5V_BUCK','MUX_PR1','10k 1%',ref='R130');p.R('MUX_PR1',G,'10k 1%',ref='R131')
p.R('VBUS_USB','MUX_CP2','12.4k 1%',ref='R132');p.R('MUX_CP2',G,'10k 1%',ref='R133')
p.R('MUX_ILM',G,'22.1k 1%',ref='R134',note='TI: limite tipico 4.5 A, faixa 4..5 A; protecao comum ao circuito, nao controle de servos.')
p.C('MUX_SS',G,'100n 16V',ref='C105',note='Soft start ~6.4 ms em 5 V; slew tipico 780 V/s')
p.C('5V_BUCK',G,'100n 16V',ref='C106',note='Desacoplamento junto a IN1; capacitores bulk permanecem no buck')
p.C('VBUS_USB',G,'100n 16V',ref='C107',note='Desacoplamento junto a IN2; C3 1u permanece na entrada USB')
p.C('5V_MUX',G,'22u 10V X7R',ref='C108',fp='Capacitor_SMD:C_0805_2012Metric',note='Capacitor na saida do mux; capacidade efetiva depende de bias DC. Ensaiar transientes dos servos.')
p.add('Fuse',{'1':'5V_MUX','2':V5},'5A 32V lento','Fuse:Fuse_1206_3216Metric',ref='F2',mpn='0469005.WR',note='Littelfuse 469; comum a USB e buck. 4 A continuo a 25 C antes de derating termico; protecao primaria de curto pelo TPS2121, que pode atuar antes do fusivel.')
p.F('5V_BUCK')

# Rev. H: shared upstream I2C bus frees GPIO39/40 for two more servos.
h_removed={'R112','R113'}
parts[:]=[c for c in parts if c['ref'] not in h_removed]
for p in pages:p.parts[:]=[c for c in p.parts if c['ref'] not in h_removed]
h_nets={'I2C_INT_SDA':'I2C_SDA','I2C_EXT_SDA':'I2C_SDA','I2C_INT_SCL':'I2C_SCL','I2C_EXT_SCL':'I2C_SCL'}
for c in parts:
 c['net']={pin:h_nets.get(net,net) for pin,net in c['net'].items()}
 if c['ref']=='U9':c['net']['32']='SERVO5_PWM';c['net']['33']='SERVO6_PWM'
 if c['ref'] in ['R94','R95']:c['note']='Unico par de pull-ups do barramento principal compartilhado. Modulos externos mantem seus proprios pull-ups 3.3 V.'
for pin in [1,2]:gpio[pin]=h_nets[gpio[pin]]
gpio[39]='SERVO5_PWM';gpio[40]='SERVO6_PWM'
for p in pages:
 if p.slug=='08_ESP32':p.note+='\nI2C unico: GPIO1 SDA / GPIO2 SCL. Servos 5/6: GPIO39/40; nenhum PCA9685.'
 if p.slug=='12_Servos':
  p.title='Seis servos SG90 / PWM nativo'
  p.note='Seis SG90: 1 GND / 2 5V_SERVO apos F2 5 A / 3 PWM direto do ESP32 em 3.3 V.\nServos 1..6: GPIO35, 36, 37, 38, 39, 40. Sem RC por porta e sem PCA9685.\nCorrente total compartilhada com logica/RGB/buzzer; seis conectores nao aumentam a capacidade da fonte.'
  for i,j in [(5,29),(6,30)]:p.J([G,V5,f'SERVO{i}_PWM'],f'SERVO {i} SG90',HEAD(3),ref=f'J{j}',note=f'PWM direto GPIO{34+i}; mesmo pinout dos quatro servos existentes.')
 if p.slug=='13_I2C_Switch':
  p.title='I2C compartilhado / TCA9548A / oito portas'
  p.note='GPIO1 SDA / GPIO2 SCL: TCA9548A, IMU e OLED no mesmo barramento principal.\nR94/R95 4k7 sao o unico par de pull-ups na placa para o barramento principal; R112/R113 removidos.\nTCA=0x70; IMU=0x6A; endereco OLED depende do modulo. Nao repetir esses enderecos nas portas externas.\nSelecionar um canal por vez; oito pares externos preservados. Modulos externos com pull-ups a 3.3 V.'
 if p.slug=='16_IMU_OLED':
  p.note='IMU LSM6DS3TR-C em 0x6A e modulo OLED compartilham I2C_SDA/SCL com a entrada do TCA9548A.\nGPIO1 SDA / GPIO2 SCL; pull-ups R94/R95 na folha do TCA; sem par duplicado nesta folha.\nOLED SSD1306: confirmar endereco no modulo adquirido (usual 0x3C/0x3D).\nSensores externos nao podem repetir endereco da IMU, OLED ou TCA, mesmo em canais separados.'

# Rev. I: passive SMD rail indicators, no GPIO usage.
p=Page('19_LEDs_Alimentacao','LEDs de alimentacao / bateria / 5 V / 3.3 V','D5 verde: VBAT_SYSTEM apos chave geral, antes do fusivel exclusivo dos motores.\nD6 amarelo: 5V_SERVO apos seletor e F2; acende com USB ou buck. D7 vermelho: saida 3V3 do AMS1117.\nLEDs SMD 0603, cada um com resistor 0603 1% / 0.1 W. Sem consumo de GPIO.\nIndicam presenca de tensao; nao indicam carga da bateria nem garantem tensao regulada.')
for rail,node,res,rr,dr,color,mpn in [
 ('VBAT_SYSTEM','LED_BAT_A','3.3k 1% 0.1W','R135','D5','Verde','APT1608SGC'),
 ('5V_SERVO','LED_5V_A','1.5k 1% 0.1W','R136','D6','Amarelo','APT1608YC'),
 ('3V3','LED_3V3_A','680 1% 0.1W','R137','D7','Vermelho','APT1608SURCK')]:
 p.R(rail,node,res,ref=rr,note='Resistor individual obrigatorio para limitar corrente do LED; brilho a conferir em prototipo.')
 p.add('LED',{'1':G,'2':node},color+' 0603','LED_SMD:LED_0603_1608Metric',ref=dr,mpn=mpn,note='Indicador de presenca de tensao; catodo pino 1 em GND, anodo pino 2 no resistor. Kingbright '+mpn)

# General-purpose buttons use ESP32 internal pull-ups; keep BOOT/RESET hardware.
remove_button_resistors={'R114','R115','R116','R117'}
parts[:]=[c for c in parts if c['ref'] not in remove_button_resistors]
for page in pages:
 page.parts[:]=[c for c in page.parts if c['ref'] not in remove_button_resistors]

# The OLED is an external module. Local mating footprint with a clearly approximate module envelope.
for c in parts:
 if c['value']=='OLED 128x64 I2C':
  oled_src=FP/'Connector_PinHeader_2.54mm.pretty/PinHeader_1x04_P2.54mm_Vertical.kicad_mod'
  oa=parse(oled_src.read_text());oa[1]='OLED_096_GENERIC_4PIN';oa=[z for z in oa if tag(z)!='model']
  (ROOT/'libraries/RDK_Lite.pretty/OLED_096_GENERIC_4PIN.kicad_mod').write_text(dump(oa))
  fps['custom:OLED_096_GENERIC_4PIN']={'name':'OLED_096_GENERIC_4PIN','custom':True,'body':(27,27),'height':3,'source':'Generic 0.96 inch OLED envelope only; header pinout GND/VCC/SCL/SDA; mechanical module selection pending'}
  c['fp']='custom:OLED_096_GENERIC_4PIN'

# Footprints and portable 3D models. KiCad models are community package models, not manufacturer guarantees.
model_manifest=[]
def approx_model(name,body,height,padobjs):
 # VRML units are 2.54 mm in KiCad. Geometry uses footprint coordinates with Y reversed.
 def box(x,y,z,dx,dy,dz,col):return f'Transform {{ translation {x/2.54:.5f} {-y/2.54:.5f} {z/2.54:.5f} children [ Shape {{ appearance Appearance {{ material Material {{ diffuseColor {col} }} }} geometry Box {{ size {dx/2.54:.5f} {dy/2.54:.5f} {dz/2.54:.5f} }} }} ] }}\n'
 t='#VRML V2.0 utf8\n# Approximate package envelope; not a manufacturer mechanical model.\n'+box(0,0,height/2+.12,body[0],body[1],height,'0.16 0.18 0.20')
 for pa in padobjs:
  a=sub(pa,'at');sz=sub(pa,'size')
  if a and sz:t+=box(float(a[1]),float(a[2]),.08,float(sz[1]),float(sz[2]),.16,'0.72 0.73 0.76')
 out=ROOT/'libraries/3dmodels'/(name+'_APPROX.wrl');out.write_text(t);return out.name

def installfp(identifier):
 if identifier.startswith('RDK_Lite:'):return identifier
 if identifier in fps and 'installed' in fps[identifier]:return 'RDK_Lite:'+fps[identifier]['name']
 if identifier.startswith('custom:'):meta=fps[identifier];name=meta['name'];src=ROOT/'libraries/RDK_Lite.pretty'/(name+'.kicad_mod')
 else:
  lib,n=identifier.split(':');name=lib+'__'+n;src=FP/(lib+'.pretty')/(n+'.kicad_mod');meta={'name':name,'custom':False,'source':identifier};fps[identifier]=meta
 if 'Texas_VQFN-HR-12_2x2.5mm' in name:meta['height']=0.5
 if not src.exists():raise FileNotFoundError(src)
 a=parse(src.read_text());a[1]=name;mods=allsub(a,'model');a=[z for z in a if tag(z)!='model'];found=[]
 for md in mods:
  rel=re.sub(r'^\$\{[^}]+\}/','',md[1]);base=MODELS/rel
  # Prefer installed STEP; then WRL fallback.
  if not base.exists():
   alternate=base.with_suffix('.wrl') if base.suffix=='.step' else base.with_suffix('.step')
   if alternate.exists():base=alternate
  if base.exists():
   dest=base.parent.name.replace('.3dshapes','')+'__'+base.name;shutil.copyfile(base,ROOT/'libraries/3dmodels'/dest);md[1]='${KIPRJMOD}/libraries/3dmodels/'+dest;a.append(md);found.append(dest)
 if not found:
  body=meta.get('body')
  if not body:
   pts=[]
   for g in a:
    if tag(g) in ['fp_rect','fp_line'] and sub(g,'layer') and sub(g,'layer')[1]=='F.Fab':
     for k in ['start','end']:
      pt=sub(g,k)
      if pt:pts.append((float(pt[1]),float(pt[2])))
   if pts:body=(max(x for x,y in pts)-min(x for x,y in pts),max(y for x,y in pts)-min(y for x,y in pts))
   else:body=(3,3)
  fn=approx_model(name,body,meta.get('height',1.0),allsub(a,'pad'));found=[fn];a.append(parse(f'(model "${{KIPRJMOD}}/libraries/3dmodels/{fn}" (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0)))'));meta['approx']=True
 else:meta['approx']=False
 (ROOT/'libraries/RDK_Lite.pretty'/(name+'.kicad_mod')).write_text(dump(a)+'\n');meta['installed']=True
 model_manifest.append({'footprint':name,'source':meta['source'],'models':found,'quality':'aproximado - envelope' if meta['approx'] else 'modelo comunitario KiCad','custom_footprint':meta['custom']})
 return 'RDK_Lite:'+name

for c in parts:
 if c['key']=='PWR_FLAG':c['fp']='';continue
 c['fp']=installfp(c['fp'])
# Detailed 3D overrides selected for this project; keep them instead of fallback envelopes.
override_path=ROOT/'docs/model_overrides.json'
if override_path.exists():
 for name,override in json.loads(override_path.read_text()).items():
  fp_path=ROOT/'libraries/RDK_Lite.pretty'/(name+'.kicad_mod')
  if not fp_path.exists():continue
  a=parse(fp_path.read_text());a=[x for x in a if tag(x)!='model']
  a.append([S('model'),'${KIPRJMOD}/libraries/3dmodels/'+override['filename'],[S('offset'),[S('xyz'),*override['offset']]],[S('scale'),[S('xyz'),1,1,1]],[S('rotate'),[S('xyz'),*override['rotate']]]])
  fp_path.write_text(dump(a)+'\n')
  for m in model_manifest:
   if m['footprint']==name:m.update({k:override[k] for k in ['models','source','quality','license']})

# Electrical types specialized only for the documented operating mode (not ERC exclusions).
for pin in pins('TPS25730D'):
 if sub(pin,'name')[1]=='PPHV':pin[1]=S('power_out')
 if sub(pin,'name')[1]=='I2Ct_SDA':pin[1]=S('input') # unused grounded I2C, expressly allowed in TI pin table
for pin in pins('DRV8833PWP'):
 if sub(pin,'name')[1] in ['AISEN','BISEN']:pin[1]=S('passive') # bridge ground terminals directly grounded per TI when current regulation unused
for pin in pins('LSM6DS3TR-C'):
 if sub(pin,'number')[1] in ['1','2']:pin[1]=S('input')
# Use instance footprint variants; library symbol default points to the first actual choice.
for key,a in local.items():
 matches=[c for c in parts if c['key']==key and c['fp']]
 if matches:
  prop=sub(a,'property')
  for z in allsub(a,'property'):
   if z[1]=='Footprint':z[2]=matches[0]['fp']
(ROOT/'libraries/RDK_Lite.kicad_sym').write_text(dump([S('kicad_symbol_lib'),[S('version'),20241209],[S('generator'),'rdk_lite']]+list(local.values()))+'\n')
(ROOT/'sym-lib-table').write_text('(sym_lib_table (version 7) (lib (name "RDK_Lite") (type "KiCad") (uri "${KIPRJMOD}/libraries/RDK_Lite.kicad_sym") (options "") (descr "Open-RDK Lite - biblioteca portatil")))\n')
(ROOT/'fp-lib-table').write_text('(fp_lib_table (version 7) (lib (name "RDK_Lite") (type "KiCad") (uri "${KIPRJMOD}/libraries/RDK_Lite.pretty") (options "") (descr "Footprints com modelos locais")))\n')

# Native multi-sheet schematic writer, with connected wire stubs and named global nets.
# Component cell packing bounds include labels and properties, not just symbol outlines.
rootid=u('root')
def effects(size=1.016,justify=''):return f'(effects (font (size {size} {size}))'+(f' (justify {justify})' if justify else '')+')'
def txt(t,x,y,size=1.27):return f'(text {q(t)} (at {x:.4f} {y:.4f} 0) {effects(size,"left top")} (uuid {q(u(t+str(x)+str(y)))}))'
def geom(c):
 ps=pins(c['key']);coords=[(float(sub(p,'at')[1]),-float(sub(p,'at')[2])) for p in ps]
 # Label lanes 28 mm either side, space for vertical pins.
 minx=min(x for x,y in coords);maxx=max(x for x,y in coords);miny=min(y for x,y in coords);maxy=max(y for x,y in coords)
 return (minx-19.05,maxx+25.4,miny-12.7,maxy+10.16)
def component(c,x,y,sheetid):
 key=c['key'];ref=c['ref'];sid=u(ref);a=local[key];result=[]
 # custom compact instance property placement above the symbol, below vertical pin-label margin
 ps=pins(key);bottom=min(float(sub(pin,'at')[2]) for pin in ps);top=max(float(sub(pin,'at')[2]) for pin in ps)
 sy=y-top-9.525
 ispassive=key in ['R','C','C_Polarized','L','D_Schottky','Fuse']
 st=f'(symbol (lib_id {q("RDK_Lite:"+key)}) (at {x:.4f} {y:.4f} 0) (unit 1) (in_bom {"no" if key=="PWR_FLAG" else "yes"}) (on_board {"no" if key=="PWR_FLAG" else "yes"}) (dnp {"yes" if c["dnp"] else "no"}) (uuid {q(sid)})'
 for name,val,py,hide in [('Reference',ref,sy,False),('Value',c['value'],sy+2.1,False),('Footprint',c['fp'],y,True),('Datasheet',next((p[2] for p in allsub(a,'property') if p[1]=='Datasheet'),''),y,True),('MPN',c['mpn'],y,True),('Nota',c['note'],y,True)]:
  pxprop=x
  if ispassive and name in ['Reference','Value']:
   pxprop=x+5.08;py=y-1.27 if name=='Reference' else y+1.27
  st+=f'(property {q(name)} {q(val)} (at {pxprop:.4f} {py:.4f} 0) (effects (font (size 1.016 1.016))'+(' (justify left)' if ispassive and not hide else '')+(' (hide yes)' if hide else '')+'))'
 for pin in ps:st+=f'(pin {q(sub(pin,"number")[1])} (uuid {q(u(ref+"/pin/"+sub(pin,"number")[1]))}))'
 st+=f'(instances (project "RDK_Lite" (path {q("/"+rootid+"/"+sheetid)} (reference {q(ref)}) (unit 1)))))';result.append(st)
 used=set()
 for pin in ps:
  no=sub(pin,'number')[1];at=sub(pin,'at');px=round(x+float(at[1]),4);py=round(y-float(at[2]),4);angle=int(at[3]);net=c['net'][no]
  pos=(px,py)
  if pos in used:continue
  used.add(pos)
  if net is None:result.append(f'(no_connect (at {px} {py}) (uuid {q(u(ref+"/nc/"+no))}))');continue
  # Pin orientation points into the body; wires extend outwards.
  dx,dy={0:(-5.08,0),180:(5.08,0),90:(0,5.08),270:(0,-5.08)}[angle];ex=round(px+dx,4);ey=round(py+dy,4)
  result.append(f'(wire (pts (xy {px} {py}) (xy {ex} {ey})) (stroke (width 0) (type default)) (uuid {q(u(ref+"/wire/"+no))}))')
  la=0 if dx>=0 else 180
  result.append(f'(global_label {q(net)} (shape bidirectional) (at {ex} {ey} {la}) {effects(1.016,"right" if la==180 else "left")} (uuid {q(u(ref+"/label/"+no))}))')
 return '\n'.join(result)

def schematic_header(id,title,page='A2'):
 return f'(kicad_sch (version 20250114) (generator "eeschema") (uuid {q(id)}) (paper {q(page)}) (title_block (title {q(title)}) (date "2026-09-28") (rev "I") (company "Open-RDK Lite") (comment 1 "Esquematico para revisao; validacao eletrica pendente."))'
# Large sheets for charger/UI; consistent 1.27mm grid.
for idx,p in enumerate(pages,2):
 sheetid=u('sheet/'+p.slug);id=u('file/'+p.slug)
 selected={c['key'] for c in p.parts};libsyms=[]
 for key in sorted(selected):a=copy.deepcopy(local[key]);a[1]='RDK_Lite:'+key;libsyms.append(dump(a))
 out=schematic_header(id,p.title)+' (lib_symbols '+' '.join(libsyms)+')\n'+txt(p.title,12.7,15.24,2.54)+txt(p.note,12.7,22.86,1.27)
 # Shelf pack with 5mm component-cell margins; use A1 only when A2 cannot fit.
 placements=[];x0=12.7;y0=45.72;x=x0;y=y0;rowh=0;width=568 if len(p.parts)>40 else 394
 if len(p.parts)<=40:out=out.replace('(paper "A2")','(paper "A3")')
 for c in p.parts:
  mnx,mxx,mny,mxy=geom(c);w=max(45.72,mxx-mnx);h=max(30.48,mxy-mny)
  w=math.ceil(w/2.54)*2.54;h=math.ceil(h/2.54)*2.54
  if x+w>width:x=x0;y+=rowh+5.08;rowh=0
  cx=round((x-mnx)/1.27)*1.27;cy=round((y-mny)/1.27)*1.27;placements.append((c,cx,cy));x+=w+2.54;rowh=max(rowh,h)
 if y+rowh>255 and len(p.parts)<=40:
  out=out.replace('(paper "A3")','(paper "A2")')
 if y+rowh>380:
  # A1 height595; same width leaves intentional whitespace on right for review notes.
  out=out.replace('(paper "A2")','(paper "A1")')
 assert y+rowh<540,(p.slug,y,rowh)
 for c,cx,cy in placements:out+=component(c,cx,cy,sheetid)+'\n'
 out+='(embedded_fonts no))\n';(ROOT/(p.slug+'.kicad_sch')).write_text(out)
root=schematic_header(rootid,'Open-RDK Lite - indice','A3')+' (lib_symbols)\n'
root+=txt('OPEN-RDK LITE',15.24,12.7,3.81)+txt('Controlador ESP32-S3 | Rev. I | somente esquematico',15.24,20.32,1.778)
root+=txt('2S / leitura ADC / motores na bateria | USB-C 5V + dados | 4 motores + encoders | 6 SG90 | I2C unico / 8 portas I2C',15.24,27.94,1.27)
for i,p in enumerate(pages):
 x=15.24+(i%3)*132.08;y=45.72+(i//3)*33.02;sid=u('sheet/'+p.slug)
 root+=f'(sheet (at {x} {y}) (size 119.38 20.32) (stroke (width 0.254) (type default)) (fill (color 0 0 0 0)) (uuid {q(sid)}) (property "Sheetname" {q(p.slug)} (at {x} {y-1.27} 0) {effects(1.27,"left bottom")}) (property "Sheetfile" {q(p.slug+".kicad_sch")} (at {x} {y+21.59} 0) {effects(1.016,"left top")}) (instances (project "RDK_Lite" (path {q("/"+rootid)} (page {q(i+2)})))))\n'
 root+=txt(p.title,x+3,y+6,1.016)
root+=txt('Bibliotecas: ./libraries | Mapa GPIO e requisitos de firmware: ./docs | Verificacao: ./verification',15.24,254,1.016)
root+='(sheet_instances (path "/" (page "1"))) (embedded_fonts no))\n';(ROOT/'RDK_Lite.kicad_sch').write_text(root)
(ROOT/'RDK_Lite.kicad_pro').write_text(json.dumps({'meta':{'filename':'RDK_Lite.kicad_pro','version':1},'schematic':{'drawing':{'default_line_thickness':6.0,'default_text_size':50.0},'meta':{'version':1}},'text_variables':{'REVISION':'I'}},indent=2))
(ROOT/'docs/componentes.json').write_text(json.dumps(parts,ensure_ascii=False,indent=2));(ROOT/'docs/modelos_3d.json').write_text(json.dumps(model_manifest,ensure_ascii=False,indent=2));(ROOT/'docs/gpio.json').write_text(json.dumps(gpio,ensure_ascii=False,indent=2))
with (ROOT/'docs/BOM.csv').open('w',newline='') as f:
 w=csv.writer(f);w.writerow(['Referencia','Valor','MPN','Footprint','Folha','Nota'])
 for c in parts:
  if c['key']!='PWR_FLAG':w.writerow([c[k] for k in ['ref','value','mpn','fp','page','note']])
print('Generated',len(pages)+1,'sheets;',len(parts),'symbols;',len(model_manifest),'footprints;',sum(m['quality'].startswith('aproximado') for m in model_manifest),'approximate models')
