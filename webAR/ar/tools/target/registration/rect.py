"""Register photos of the painted print to the STL top view (see tools/target/README.md).
The four board corners of each photo give a first homography; ECC then refines it against the STL height map.
Edit U (the folder with the photos) and `names`/`quads` for new photos; run from this folder.
Writes full_<n>.png (the rectified 1000 x 1037 frame) and rect.json (H0, W). A target pixel x of that frame is at photo pixel inv(H0) @ W @ x.
The photo is resampled ONCE (inv(H0) @ W straight from the original), so no border is lost to a second warp.
The model_*.png files are full_<n>.png cropped to [:1005, :965]; the top rows and any finger in the picture were filled in afterwards (cv2.inpaint)."""
import cv2, numpy as np, json
U='/mnt/user-data/uploads/'
names={'new1':'6d0b830a-image.jpg','new2':'c9927045-image.jpg'}   # 4bc0dd41-image.jpg is the same shot as new1 in monochrome: not used
quads={ # target TL,TR,BR,BL as photo pixels. Target orientation = stadium lower-left, buildings on top.
        # In these photos the buildings are on the photo's right edge: target TL = photo TR, TR = photo BR, BR = photo BL, BL = photo TL.
 'new1':[[1443,707],[1425,1629],[495,1629],[475,713]],
 'new2':[[1606,684],[1577,1832],[412,1855],[372,696]],
}
TW,TH=1000,1037
h=np.load('stl_heightmap_1000x1037.npz')['hm'].astype(np.float32)   # STL top view in the target frame (mm), mirrored left-right, 1000 x 1037 px
ground=np.bincount(np.round(h*10).astype(int).ravel()).argmax()/10
print('ground level mm',ground)
def classes(bgr):                                            # colour classes of the repainted model (HSV, OpenCV scale)
    hsv=cv2.cvtColor(bgr,cv2.COLOR_BGR2HSV)
    river=cv2.inRange(hsv,(88,50,110),(112,255,255))         # light blue rivers
    lime=cv2.inRange(hsv,(25,70,90),(52,255,255))            # lawn
    orange=cv2.inRange(hsv,(5,120,120),(22,255,255))
    red=cv2.inRange(hsv,(0,120,60),(5,255,255))|cv2.inRange(hsv,(165,100,60),(179,255,255))
    grey=cv2.inRange(hsv,(0,0,60),(179,45,235))              # white / grey blocks, stadium ring
    return river>0,orange>0,grey>0,red>0,lime>0
f_stl=((h>ground+1.5).astype(np.float32)-(h<ground-0.5).astype(np.float32))
def feat_photo(bgr):
    r,o,g,rd,l=classes(bgr); return (o|g|rd).astype(np.float32)-r.astype(np.float32)
fs=cv2.GaussianBlur(f_stl,(0,0),4)
out={}
for n,q in quads.items():
    im=cv2.imread(U+names[n])
    src=np.float32(q); dst=np.float32([[0,0],[TW,0],[TW,TH],[0,TH]])
    H0=cv2.getPerspectiveTransform(src,dst)
    rect=cv2.warpPerspective(im,H0,(TW,TH),flags=cv2.INTER_AREA)
    fp=cv2.GaussianBlur(feat_photo(rect),(0,0),4)
    # ECC homography, coarse to fine, mapping photo-rect -> stl frame
    W=np.eye(3,dtype=np.float32)
    for lvl,k in enumerate([0.25,0.5,1.0]):
        a=cv2.resize(fs,None,fx=k,fy=k); b=cv2.resize(fp,None,fx=k,fy=k)
        Wl=W.copy(); Wl[0,2]*=k; Wl[1,2]*=k; Wl[2,0]/=k; Wl[2,1]/=k
        try: _,Wl=cv2.findTransformECC(a,b,Wl,cv2.MOTION_HOMOGRAPHY,(cv2.TERM_CRITERIA_EPS|cv2.TERM_CRITERIA_COUNT,300,1e-7),None,5)
        except cv2.error as e: print(n,'ecc fail lvl',lvl,str(e)[:80]); break
        W=Wl.copy(); W[0,2]/=k; W[1,2]/=k; W[2,0]*=k; W[2,1]*=k
    refined=cv2.warpPerspective(rect,W,(TW,TH),flags=cv2.INTER_AREA+cv2.WARP_INVERSE_MAP)
    c0=np.corrcoef(fp.ravel(),fs.ravel())[0,1]
    c1=np.corrcoef(cv2.GaussianBlur(feat_photo(refined),(0,0),4).ravel(),fs.ravel())[0,1]
    print(n,'corr before %.3f after %.3f'%(c0,c1))
    M=np.linalg.inv(H0)@W                                     # target pixel -> photo pixel
    full=cv2.warpPerspective(im,M,(TW,TH),flags=cv2.INTER_AREA+cv2.WARP_INVERSE_MAP)
    cv2.imwrite(f'full_{n}.png',full)
    out[n]=dict(H0=H0.tolist(),W=W.tolist())
json.dump(out,open('rect.json','w'))
g=cv2.Sobel(h,cv2.CV_32F,1,0)**2+cv2.Sobel(h,cv2.CV_32F,0,1)**2; E=np.sqrt(g)>2.0   # STL edges, drawn in red over the result to check the registration by eye
tiles=[]
for n in quads:
    im=cv2.imread(f'full_{n}.png'); im[E]=(0,0,255); tiles.append(cv2.resize(im,(600,622)))
cv2.imwrite('overlay.png',np.hstack(tiles))
