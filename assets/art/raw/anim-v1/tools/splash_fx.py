import math, random
from PIL import Image, ImageDraw
OUT='/workspace/projects/party-game-art/assets/art/raw/anim-v1/fx'
import os; os.makedirs(OUT,exist_ok=True)
SS=4; N=512
BLK=(0,0,0,255); W1=(20,184,184,255); W2=(127,227,224,255); WH=(255,255,255,255)
OW=9*SS  # outline half width? full stroke ~ OW
def new(): return Image.new('RGBA',(N*SS,N*SS),(0,0,0,0))
def P(x,y): return (x*SS,y*SS)
PEND=[]; BANDS=[]; HLS=[]; STR=[]
def layer_shape(im,draw_fn,fill):
    PEND.append((draw_fn,fill))
def flush(im):
    d=ImageDraw.Draw(im)
    for fn,fl in PEND: fn(d,BLK,OW)
    for fn,fl in PEND: fn(d,fl,0)
    PEND.clear()
def ellipse(cx,cy,rx,ry):
    def f(d,c,g): d.ellipse([ (cx-rx)*SS-g,(cy-ry)*SS-g,(cx+rx)*SS+g,(cy+ry)*SS+g ],fill=c)
    return f
def ring(cx,cy,rx,ry,wd,col):
    def f(d,c,g):
        d.ellipse([(cx-rx)*SS-g,(cy-ry)*SS-g,(cx+rx)*SS+g,(cy+ry)*SS+g],fill=None,outline=c,width=int(wd*SS)+2*g)
    return f
def bez(p0,p1,p2,t): return ((1-t)**2*p0[0]+2*(1-t)*t*p1[0]+t*t*p2[0],(1-t)**2*p0[1]+2*(1-t)*t*p1[1]+t*t*p2[1])
def tongue(x0,y0,x1,y1,bend,w0,w1):
    """tapered curved tongue from base (x0,y0) to tip (x1,y1), control offset 'bend' perpendicular"""
    mx,my=(x0+x1)/2,(y0+y1)/2; dx,dy=x1-x0,y1-y0; L=math.hypot(dx,dy); nx,ny=-dy/L,dx/L
    c=(mx+nx*bend,my+ny*bend)
    L_=[];R_=[]
    for i in range(21):
        t=i/20; px,py=bez((x0,y0),c,(x1,y1),t); t2=min(t+0.01,1); qx,qy=bez((x0,y0),c,(x1,y1),t2)
        tx,ty=qx-px,qy-py; tl=math.hypot(tx,ty) or 1; ox,oy=-ty/tl,tx/tl
        w=(w0*(1-t)+w1*t)/2
        L_.append((px+ox*w,py+oy*w)); R_.append((px-ox*w,py-oy*w))
    pts=L_+R_[::-1]
    def f(d,c,g):
        poly=[(x*SS,y*SS) for x,y in pts]
        d.polygon(poly,fill=c)
        if g: d.line(poly+[poly[0]],fill=c,width=2*g,joint='curve'); 
        # round tip knob
        r=w1/2*SS+ g
        d.ellipse([x1*SS-r,y1*SS-r,x1*SS+r,y1*SS+r],fill=c)
    return f
def drop(cx,cy,r,ang=0):
    """teardrop, tip pointing 'up' rotated by ang degrees"""
    a=math.radians(ang)
    def rot(x,y): return (cx+x*math.cos(a)-y*math.sin(a), cy+x*math.sin(a)+y*math.cos(a))
    tip=rot(0,-2.3*r); b1=rot(-0.92*r,-0.45*r); b2=rot(0.92*r,-0.45*r)
    def f(d,c,g):
        rr=r*SS+g; d.ellipse([cx*SS-rr,cy*SS-rr,cx*SS+rr,cy*SS+rr],fill=c)
        tri=[(tip[0]*SS,tip[1]*SS),(b1[0]*SS,b1[1]*SS),(b2[0]*SS,b2[1]*SS)]
        d.polygon(tri,fill=c)
        if g: d.line(tri+[tri[0]],fill=c,width=2*g,joint='curve')
    return f
def hl(im,cx,cy,r,ang=0):
    HLS.append((cx,cy,r,ang))
def _hl(im,cx,cy,r,ang=0):
    a=math.radians(ang); x=cx+(-0.35*r)*math.cos(a)-(0.1*r)*math.sin(a); y=cy+(-0.35*r)*math.sin(a)+(0.1*r)*math.cos(a)
    d=ImageDraw.Draw(im); rr=max(2,r*0.22)*SS; d.ellipse([x*SS-rr,y*SS-rr,x*SS+rr,y*SS+rr],fill=WH)
def add_drop(im,cx,cy,r,ang=0):
    layer_shape(im,drop(cx,cy,r,ang),W1); hl(im,cx,cy,r,ang)
def base(im,cx,cy,rx,ry):
    layer_shape(im,ellipse(cx,cy,rx,ry),W1)
    BANDS.append((cx,cy,rx,ry))
def crown(im,cx,cy,tongues,w0,w1,bend):
    for (ang,ln,bd) in tongues:
        a=math.radians(ang); x1=cx+math.sin(a)*ln; y1=cy-math.cos(a)*ln*0.95
        x0=cx+math.sin(a)*ln*0.18; y0=cy
        layer_shape(im,tongue(x0,y0,x1,y1,bd*bend,w0,w1),W1)
    STR.extend([(cx,cy,ang,ln) for (ang,ln,bd) in tongues])
def stripes(im):
    d=ImageDraw.Draw(im)
    for (cx,cy,ang,ln) in STR:
        a=math.radians(ang); x1=cx+math.sin(a)*ln*0.8; y1=cy-math.cos(a)*ln*0.8*0.95
        x0=cx+math.sin(a)*ln*0.3; y0=cy-6
        d.line([(x0*SS-8*SS*0.6,y0*SS),(x1*SS-6*SS*0.6,y1*SS)],fill=W2,width=int(5*SS))
def finish(im):
    flush(im); d=ImageDraw.Draw(im)
    for (cx,cy,rx,ry) in BANDS:
        d.ellipse([(cx-rx*0.72)*SS,(cy-ry*0.55)*SS,(cx+rx*0.72)*SS,(cy+ry*0.55)*SS],fill=W2)
        d.ellipse([(cx-rx*0.5)*SS,(cy-ry*0.35)*SS,(cx+rx*0.5)*SS,(cy+ry*0.35)*SS],fill=W1)
    BANDS.clear()
    stripes(im); STR.clear()
    for h in HLS: _hl(im,*h)
    HLS.clear(); return im
def frame1():
    im=new(); cx,cy=256,390
    base(im,cx,cy,175,48)
    crown(im,cx,cy-4,[(-22,95,6),(0,125,0),(22,95,-6)],34,16,1.0)
    for x,y,r,a in [(150,300,13,-25),(365,290,15,22),(256,235,10,0)]: add_drop(im,x,y,r,a)
    return finish(im)
def frame2():
    im=new(); cx,cy=256,410
    base(im,cx,cy,195,52)
    T=[(-68,185,1),(-45,235,1),(-22,285,0.6),(0,320,0),(22,285,-0.6),(45,235,-1),(68,185,-1)]
    crown(im,cx,cy-4,[(a,l*0.8,b) for a,l,b in T],52,24,1.0)
    for x,y,r,a in [(70,200,14,-40),(105,110,11,-20),(180,60,13,-8),(335,52,12,10),(415,110,15,24),(445,215,12,45),(250,28,10,0),(40,300,9,-60),(470,320,10,60)]: add_drop(im,x,y,r,a)
    return finish(im)
def frame3():
    im=new(); cx,cy=256,415
    base(im,cx,cy,215,58)
    T=[(-72,120,-1),(-48,160,-1),(-22,150,-0.7),(0,120,0),(22,150,0.7),(48,160,1),(72,120,1)]
    crown(im,cx,cy-4,[(a,l,b) for a,l,b in T],58,34,1.2)
    for x,y,r,a in [(60,300,13,170),(120,230,11,185),(400,230,12,175),(455,300,13,190),(256,200,10,180)]: add_drop(im,x,y,r,a)
    return finish(im)
def frame4():
    im=new(); cx,cy=256,410
    for rx,ry,col in [(215,60,W1),(150,42,W1),(85,24,W1)]:
        layer_shape(im,ring(cx,cy,rx,ry,12,W2),W2)
    for x,y,r,a in [(220,330,10,0),(300,300,12,10),(180,360,8,-10)]: add_drop(im,x,y,r,a)
    return finish(im)
fr=[frame1(),frame2(),frame3(),frame4()]
sheet=Image.new('RGBA',(N*4,N),(0,0,0,0))
for i,f in enumerate(fr):
    s=f.resize((N,N),Image.LANCZOS); s.save(f'{OUT}/splash-{i+1}.png',optimize=True); sheet.paste(s,(i*N,0))
sheet.save(f'{OUT}/splash-sheet.png',optimize=True)
# droplets sheet 4x2
D=new(); 
sizes=[(10,0),(14,10),(18,-8),(24,0),(12,20),(16,-18),(22,8),(30,0)]
dd=Image.new('RGBA',(N*SS,N*SS//2*1),(0,0,0,0))
im=Image.new('RGBA',(N*SS,N*SS//2),(0,0,0,0))
for i,(r,a) in enumerate(sizes):
    cx=(i%4)*128+64; cy=(i//4)*128+80
    layer_shape(im,drop(cx,cy,r,a),W1); hl(im,cx,cy,r,a)
finish(im); im.resize((N,N//2),Image.LANCZOS).save(f'{OUT}/droplets-sheet.png',optimize=True)
print('ok')
