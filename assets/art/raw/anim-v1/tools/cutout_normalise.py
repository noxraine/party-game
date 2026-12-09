import numpy as np, json, os, sys
from PIL import Image
R='/workspace/projects/party-game-art/assets/art/raw/anim-v1'
CREAM=np.array([255,246,236]); TAN=np.array([206,184,152])
SEL={ # sprite name -> source file (relative to R)
 'idle-1':'src/idle-neutral.png','joy':'src/joy.png',
 'walk-1':'src/walk-1.png','walk-2':'src/walk-2.png','walk-3':'src/walk-3.png','walk-4':'src3/walk-4b.png',
 'push':'src4/push-d.png','fall-1':'src3/fall-1b.png','fall-2':'src3/fall-2b.png',
 'water-chest':'src5/water-splash-b.png','climb-1':'src5/climb-1f.png','climb-2':'src/climb-2.png',
 'glass-hold':'src/glass-hold.png','sip':'src/sip.png','receive-surprised':'src3/receive-surprised-c.png','receive-happy':'src3/receive-happy.png'}
def shift(m,dy,dx):
    o=np.zeros_like(m)
    H,W=m.shape
    ys=slice(max(dy,0),H+min(dy,0)); yd=slice(max(-dy,0),H+min(-dy,0))
    xs=slice(max(dx,0),W+min(dx,0)); xd=slice(max(-dx,0),W+min(-dx,0))
    o[ys,xs]=m[yd,xd]; return o
def dil(m): 
    o=m.copy()
    for dy,dx in((1,0),(-1,0),(0,1),(0,-1)): o|=shift(m,dy,dx)
    return o
def bgmask(a):
    d1=np.sqrt(((a-CREAM)**2).sum(2)); d2=np.sqrt(((a-TAN)**2).sum(2))
    seg=TAN-CREAM; t=np.clip(((a-CREAM)@seg)/(seg@seg),0,1.15)
    dseg=np.sqrt(((a-(CREAM+t[...,None]*seg))**2).sum(2))
    cand=(d1<34)|(d2<44)|(dseg<16)
    reach=np.zeros_like(cand); reach[0,:]=cand[0,:];reach[-1,:]=cand[-1,:];reach[:,0]=cand[:,0];reach[:,-1]=cand[:,-1]
    while True:
        n=(dil(reach))&cand
        if (n==reach).all(): break
        reach=n
    # big enclosed cream holes: erode hard, keep survivors, regrow inside cand
    tight=(d1<12)&~reach
    e=tight.copy()
    for _ in range(14):
        n=e.copy()
        for dy,dx in((1,0),(-1,0),(0,1),(0,-1)): n&=shift(e,dy,dx)
        e=n
    g=e
    for _ in range(30): g=dil(g)&((d1<34)&~reach)
    return reach|g
def cutout(path):
    a=np.asarray(Image.open(path).convert('RGB')).astype(float)
    bg=bgmask(a)
    fg=~bg
    for _ in range(2):
        edge=fg&dil(bg)
        dist=np.sqrt(((a-CREAM)**2).sum(2))
        kill=edge&(dist<150)
        fg=fg&~kill; bg=~fg
    # drop thin ring/speck residue: opening by reconstruction
    e=fg.copy()
    for _ in range(3):
        n=e.copy()
        for dy,dx in((1,0),(-1,0),(0,1),(0,-1)): n&=shift(e,dy,dx)
        e=n
    g=e
    for _ in range(5): g=dil(g)&fg
    fg=g
    return a.astype(np.uint8),fg
def waterfix(a,fg):
    r,g,b=[a[...,i].astype(int) for i in range(3)]
    lum=(0.3*r+0.59*g+0.11*b)
    m=fg&(b>r+28)&(lum>118)
    out=a.copy()
    hi0=(m&(lum>175)).astype(float)
    k=7; pad=np.pad(hi0,k//2,mode='edge'); cs=pad.cumsum(0).cumsum(1)
    cs=np.pad(cs,((1,0),(1,0)))
    H,W=hi0.shape
    box=(cs[k:k+H,k:k+W]-cs[:H,k:k+W]-cs[k:k+H,:W]+cs[:H,:W])/(k*k)
    hi=m&(box>0.5); lo=m&~hi
    out[lo]=(20,184,184); out[hi]=(127,227,224)
    return out
def sprite_rgba(name):
    a,fg=cutout(os.path.join(R,SEL[name]))
    if name in('water-chest','climb-1','climb-2','receive-happy'): a=waterfix(a,fg) if name!='receive-happy' else a
    ys,xs=np.where(fg)
    box=(xs.min(),ys.min(),xs.max()+1,ys.max()+1)
    rgba=np.dstack([a,(fg*255).astype(np.uint8)])
    im=Image.fromarray(rgba,'RGBA').crop(box)
    return im
def to_canvas(im,S=768,scale=0.75,base=720,cx=None):
    w,h=im.size; nw,nh=round(w*scale),round(h*scale)
    p=im.convert('RGBa').resize((nw,nh),Image.LANCZOS).convert('RGBA')
    c=Image.new('RGBA',(S,S),(0,0,0,0))
    x=S//2-nw//2 if cx is None else int(S//2-cx*scale)
    c.alpha_composite(p,(x,base-nh)) if x>=0 and base-nh>=0 else c.paste(p,(x,base-nh))
    return c
def centroid_x(im):
    al=np.asarray(im)[...,3]>0; xs=np.where(al)[1]; return xs.mean()
if __name__=='__main__':
    os.makedirs(R+'/sprites',exist_ok=True)
    cut={}
    for n in SEL:
        im=sprite_rgba(n); cut[n]=im
        cx=centroid_x(im) if n.startswith('walk') or n.startswith('idle') else None
        c=to_canvas(im,cx=cx)
        c.save(f'{R}/sprites/{n}.png',optimize=True)
        print(n,im.size)
    # local squash from idle-1
    im=cut['idle-1']; w,h=im.size
    sq=im.resize((round(w*1.04),round(h*0.93)),Image.LANCZOS)
    cx=centroid_x(im)*1.04
    to_canvas(sq,cx=cx).save(f'{R}/sprites/idle-2.png',optimize=True)
