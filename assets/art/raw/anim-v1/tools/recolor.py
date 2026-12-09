#!/usr/bin/env python3
"""Локальная перекраска куба-персонажа в цвет игрока (без fal, $0).
usage: recolor.py <sprite.png> <out_dir> [stem]
Маска = связные области «жёлтого семейства» (hue 25..65, S>0.4, V>0.3) площадью >= MINAREA и средним hue >= MINHUE —
это тело/голова. Язык/рот (оранж) — мелкая отдельная область, наушник синий, щёки розовые, глаза и обводка не трогаются.
Перекраска мультипликативная: rgb * (цвет_игрока / базовый_жёлтый) — тени и градации сохраняются; альфа не меняется."""
import sys, os, json, colorsys
import numpy as np
from PIL import Image
PLAYERS=[('pink','#FF90E8'),('yellow','#FFC900'),('teal','#23A094'),('tomato','#DC341E'),('lime','#F1F333'),
 ('periwinkle','#90A8ED'),('orange','#FF7A00'),('violet','#6C4CFF'),('green','#3DDC84'),('snow','#F4F4F0')]
MINAREA=250
MINHUE=36.0  # язык во рту — оранж (hue ~33), тело/руки/ноги/тени — hue 37..46
def hexrgb(h): h=h.lstrip('#'); return np.array([int(h[i:i+2],16) for i in (0,2,4)],float)
def hue_of(a):
    r,g,b=[a[...,i].astype(float)/255 for i in range(3)]
    mx=np.maximum(np.maximum(r,g),b); d=np.maximum(mx-np.minimum(np.minimum(r,g),b),1e-9)
    return np.where(mx==r,((g-b)/d)%6,np.where(mx==g,(b-r)/d+2,(r-g)/d+4))*60
def yellow_family(a):
    r,g,b=[a[...,i].astype(float)/255 for i in range(3)]
    mx=np.maximum(np.maximum(r,g),b); mn=np.minimum(np.minimum(r,g),b); d=mx-mn+1e-9
    s=d/(mx+1e-9); v=mx
    h=np.where(mx==r,((g-b)/d)%6,np.where(mx==g,(b-r)/d+2,(r-g)/d+4))*60
    return (h>=25)&(h<=65)&(s>0.4)&(v>0.3)
def components(mask):
    H,W=mask.shape; lab=np.zeros((H,W),np.int32); n=0; areas=[]
    ys,xs=np.nonzero(mask)
    for y0,x0 in zip(ys,xs):
        if lab[y0,x0]: continue
        n+=1; st=[(y0,x0)]; lab[y0,x0]=n; c=0
        while st:
            y,x=st.pop(); c+=1
            for dy,dx in((1,0),(-1,0),(0,1),(0,-1)):
                yy,xx=y+dy,x+dx
                if 0<=yy<H and 0<=xx<W and mask[yy,xx] and not lab[yy,xx]: lab[yy,xx]=n; st.append((yy,xx))
        areas.append(c)
    return lab,np.array(areas)
def body_mask(rgba):
    a=rgba[...,:3]; al=rgba[...,3]>0
    m=yellow_family(a)&al
    lab,areas=components(m)
    hue=hue_of(a)
    keep=[i+1 for i,ar in enumerate(areas) if ar>=MINAREA and hue[lab==i+1].mean()>=MINHUE]
    return np.isin(lab,keep)
def base_color(rgba,mask):
    px=rgba[...,:3][mask].astype(float); v=px.max(1)
    top=px[v>=np.percentile(v,60)]  # самая светлая «плоская» заливка
    return np.median(top,axis=0)
def recolor(rgba,mask,base,target):
    out=rgba.copy(); f=hexrgb(target)/base
    px=rgba[...,:3].astype(float)*f
    out[...,:3][mask]=np.clip(px[mask],0,255).astype(np.uint8)
    return out
if __name__=='__main__':
    src,outdir=sys.argv[1:3]; stem=sys.argv[3] if len(sys.argv)>3 else os.path.splitext(os.path.basename(src))[0]
    os.makedirs(outdir,exist_ok=True)
    rgba=np.asarray(Image.open(src).convert('RGBA')).copy(); m=body_mask(rgba); base=base_color(rgba,m)
    rep={'base_rgb':[int(x) for x in base],'mask_px':int(m.sum()),'variants':{}}
    for name,hx in PLAYERS:
        o=recolor(rgba,m,base,hx); Image.fromarray(o,'RGBA').save(f'{outdir}/{stem}-{name}.png',optimize=True)
        same_alpha=bool((o[...,3]==rgba[...,3]).all()); outside=bool((o[~m]==rgba[~m]).all())
        dark=(rgba[...,:3].max(2)<70)&(rgba[...,3]>0); dark_same=bool((o[dark]==rgba[dark]).all())
        rep['variants'][name]={'hex':hx,'alpha_identical':same_alpha,'pixels_outside_mask_identical':outside,'outline_and_eyes_identical':dark_same}
    json.dump(rep,open(f'{outdir}/{stem}-recolor-report.json','w'),indent=1)
    print(json.dumps(rep)[:600])
