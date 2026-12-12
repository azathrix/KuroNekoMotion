"""Prepare the art before running build.mjs. Requires Pillow and NumPy."""
from pathlib import Path
from PIL import Image,ImageDraw,ImageFilter
import numpy as np,json

root=Path(__file__).resolve().parents[2]
base=root/'art/moonbell'
dest=root/'dist/assets/moonbell';dest.mkdir(exist_ok=True,parents=True)
proofs=root/'release/moonbell-art';proofs.mkdir(exist_ok=True,parents=True)
def src(name):return Image.open(base/('moonbell-'+name+'.png'))
def key(im):
    pix=np.array(im.convert('RGBA')).astype(np.float32)
    r,g,b,a=pix.transpose(2,0,1)
    if im.mode=='RGB':
        spill=g-np.maximum(r,b)
        a[:]=255*(1.-((spill-8)/(213.-np.maximum(r,b).clip(0,182))).clip(0,1))
        g[:]=np.minimum(g,(r*.36+b*.64)+2)
        # Outside antialiased ink, subtract the reflected green matte.
        for c in [r,b]:c[:]=(c-12*(1.-a/255))/np.maximum(.22,a/255)
    a[a<24]=0
    a[a>242]=255
    return Image.fromarray(pix.clip(0,255).astype('uint8'))

def atlas(out,pieces,cols):
    size=656;w=cols*size;h=((len(pieces)+cols-1)//cols)*size
    page=Image.new('RGBA',(w,h));meta={}
    for j,(name,piece,x,y) in enumerate(pieces):
        box=piece.getchannel('A').point(lambda a:255 if a>65 else 0).getbbox()
        cut=piece.crop((box[0]-3,box[1]-3,box[2]+3,box[3]+3))
        ox,oy=(j%cols)*size+6,(j//cols)*size+6
        assert cut.width<=644 and cut.height<=644,(name,cut.size)
        page.paste(cut,(ox,oy));meta[name]=[ox,oy,*cut.size,box[0]+x-3,box[1]+y-3,box[3]+y]
    page=page.crop((0,0,max(v[0]+v[2] for v in meta.values())+4,max(v[1]+v[3] for v in meta.values())+4))
    page.save(dest/(out+'.webp'),quality=95,method=5)
    print(out,page.size,len(pieces))
    page=Image.open(dest/(out+'.webp'))
    chart=Image.new('RGB',(cols*328,h//2),'#174565');pen=ImageDraw.Draw(chart)
    for j,(name,v) in enumerate(meta.items()):
        ox,oy,W,H,x,y,_=v;im=page.crop((ox,oy,ox+W,oy+H)).resize((W//2,H//2),Image.Resampling.LANCZOS)
        px,py=(j%cols)*328,(j//cols)*328
        chart.paste(im,(px+x//2+10,py+y//2),im);pen.text((px+4,py+4),name)
        for z in range(100,620,100):
            pen.text((px+z//2,py+315),str(z));pen.text((px,py+z//2),str(z))
    chart.save(proofs/('mb-cels-'+out+'.jpg'),quality=95)
    return {'width':page.width,'height':page.height,'frames':meta}

def cuts(sheet,names):
    page=key(src(sheet));assert page.size==(1254,1254)
    for j,name in enumerate(names.split()):
        x,y=j%2*627,j//2*627
        midX={'mio':550,'gather':593}.get(sheet,627) if y else (562 if sheet=='step' else 627)
        midY={'gather':646,'step':586}.get(sheet,627)
        left,top=midX if x else 0,midY if y else 0
        piece=page.crop((left,top,1254 if x else midX,1254 if y else midY))
        if sheet=='mio' and j==0:
            # The idle ribbons are animated separately, leaving their knot intact.
            ImageDraw.Draw(piece).polygon([(0,90),(222,92),(254,116),(262,119),(254,131),(246,139),(231,151),(223,190),(166,238),(0,233)],(0,0,0,0))
            blink=piece.copy();box=(309,69,333,87)
            eyelid=page.crop((box[0]+627,box[1],box[2]+627,box[3]))
            mask=Image.new('L',eyelid.size,0);ImageDraw.Draw(mask).ellipse((1,1,23,17),fill=255);mask=mask.filter(ImageFilter.GaussianBlur(.9))
            blink.paste(eyelid,box,mask)
            yield 'blink',blink,0,0
        if name!='skip':yield name,piece,left-x,top-y

frames=[]
for s,names in [('mio','idle skip brace palm'),('gather','chant wind dash sweep'),('rise','low open rise high'),('sky','tuck jump spin apex'),('fall','dive land kneel up'),('step','recover hop touch ready')]:
    frames.extend(cuts(s,names))
info={'mio':atlas('mio',frames,5),'lantern':atlas('lantern',list(cuts('wisp','float drift hurt thrown')),2)}
(proofs/'mb-atlas.json').write_text(json.dumps(info,indent=2),encoding='utf-8')
src('court').resize((1600,900),Image.Resampling.LANCZOS).save(dest/'court.webp',quality=95,method=5)
