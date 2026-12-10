"""Register photos of the painted print to the STL top view (see tools/target/README.md).
The four board corners of each photo (found with seg.py) give a first homography; ECC then refines it against the STL height map.
Edit U (the folder with the photos) and `names`/`quads` for new photos; run from this folder. Writes rect_<n>.png (the rectified photo) and rect.json (H0, W).
A target pixel x of the 1000 x 1037 frame is at photo pixel inv(H0) @ W @ x."""
import cv2, numpy as np, json
U='/mnt/user-data/uploads/'
names={'2902':'c2c80148','2901':'05b2ac42','2900':'eacae298','2899':'cb825e6d','2898':'a352330a'}
quads={ # TL,TR,BR,BL in the photo (found by seg.py), target orientation = stadium lower-left, buildings on top
 '2902':[[240,375],[1929,180],[1666,2361],[358,1783]],
 '2901':[[238,195],[1832,335],[1629,1697],[392,1981]],
 '2900':[[37,312],[1855,275],[1789,2124],[117,2081]],
 '2899':[[0,461],[1863,381],[1806,2207],[180,2184]],
 # 2898 is the board rotated 180 deg: target TL = photo BR
 '2898':[[1577,2321],[120,2267],[218,804],[1568,813]],
}
TW,TH=1000,1037
h=np.load('stl_heightmap_1000x1037.npz')['hm'].astype(np.float32)   # STL top view in the target frame (mm), mirrored left-right, 1000 x 1037 px; ground=np.bincount(np.round(h*10).astype(int).ravel()).argmax()/10
print('ground level mm',ground)
def classes(bgr):
    hsv=cv2.cvtColor(bgr,cv2.COLOR_BGR2HSV)
    blue=cv2.inRange(hsv,(100,110,35),(135,255,255))
    orange=cv2.inRange(hsv,(5,120,120),(21,255,255))
    grey=cv2.inRange(hsv,(0,0,60),(179,45,190))
    return blue>0,orange>0,grey>0
f_stl=((h>ground+1.5).astype(np.float32)-(h<ground-0.5).astype(np.float32))
def feat_photo(bgr):
    b,o,g=classes(bgr); return (o|g).astype(np.float32)-b.astype(np.float32)
out={}
for n,q in quads.items():
    im=cv2.imread(U+names[n]+'-image.jpg')
    src=np.float32(q); dst=np.float32([[0,0],[TW,0],[TW,TH],[0,TH]])
    H0=cv2.getPerspectiveTransform(src,dst)
    rect=cv2.warpPerspective(im,H0,(TW,TH),flags=cv2.INTER_AREA)
    fp=cv2.GaussianBlur(feat_photo(rect),(0,0),4); fs=cv2.GaussianBlur(f_stl,(0,0),4)
    # ECC homography, coarse to fine, mapping photo-rect -> stl frame
    W=np.eye(3,dtype=np.float32)
    for lvl,k in enumerate([0.25,0.5,1.0]):
        a=cv2.resize(fs,None,fx=k,fy=k); b=cv2.resize(fp,None,fx=k,fy=k)
        Wl=W.copy(); Wl[0,2]*=k; Wl[1,2]*=k; Wl[2,0]/=k; Wl[2,1]/=k
        try:
            _,Wl=cv2.findTransformECC(a,b,Wl,cv2.MOTION_HOMOGRAPHY,(cv2.TERM_CRITERIA_EPS|cv2.TERM_CRITERIA_COUNT,200,1e-6),None,5)
        except cv2.error as e: print(n,'ecc fail lvl',lvl,str(e)[:60]); break
        W=Wl.copy(); W[0,2]/=k; W[1,2]/=k; W[2,0]*=k; W[2,1]*=k
    refined=cv2.warpPerspective(rect,W,(TW,TH),flags=cv2.INTER_AREA+cv2.WARP_INVERSE_MAP)
    c0=np.corrcoef(fp.ravel(),fs.ravel())[0,1]
    fp2=cv2.GaussianBlur(feat_photo(refined),(0,0),4); c1=np.corrcoef(fp2.ravel(),fs.ravel())[0,1]
    print(n,'corr before %.3f after %.3f'%(c0,c1), 'shift of corners px',np.round(cv2.perspectiveTransform(np.float32([[[0,0],[TW,0],[TW,TH],[0,TH]]]),np.linalg.inv(W))[0]-np.float32([[0,0],[TW,0],[TW,TH],[0,TH]]),1).tolist())
    cv2.imwrite(f'rect_{n}.png',refined); cv2.imwrite(f'rect0_{n}.png',rect)
    out[n]=dict(H0=H0.tolist(),W=W.tolist())
json.dump(out,open('rect.json','w'))
# overlay of STL edges on refined photos
def edges(): 
    g=cv2.Sobel(h,cv2.CV_32F,1,0)**2+cv2.Sobel(h,cv2.CV_32F,0,1)**2; return (np.sqrt(g)>2.0)
E=edges()
tiles=[]
for n in quads:
    im=cv2.imread(f'rect_{n}.png'); im[E]=(0,0,255); tiles.append(cv2.resize(im,(400,415)))
cv2.imwrite('overlay.png',np.hstack(tiles))
