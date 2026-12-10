import cv2, numpy as np, glob, os
U='/mnt/user-data/uploads/'
names={'c2c80148':'2902','05b2ac42':'2901','eacae298':'2900','cb825e6d':'2899','a352330a':'2898'}
out=[]
for k,n in names.items():
    im=cv2.imread(U+k+'-image.jpg'); h,w=im.shape[:2]; s=900/max(h,w); sm=cv2.resize(im,None,fx=s,fy=s,interpolation=cv2.INTER_AREA)
    hsv=cv2.cvtColor(sm,cv2.COLOR_BGR2HSV)
    lime=cv2.inRange(hsv,(22,90,110),(48,255,255))                 # yellow-green lawn
    blue=cv2.inRange(hsv,(100,120,40),(135,255,255))
    m=cv2.morphologyEx(lime|blue,cv2.MORPH_CLOSE,np.ones((25,25),np.uint8))
    cnts,_=cv2.findContours(m,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE); c=max(cnts,key=cv2.contourArea)
    hull=cv2.convexHull(c); peri=cv2.arcLength(hull,True)
    for eps in np.linspace(0.01,0.08,30):
        ap=cv2.approxPolyDP(hull,eps*peri,True)
        if len(ap)==4: break
    vis=sm.copy(); cv2.polylines(vis,[ap],True,(0,0,255),3)
    for i,p in enumerate(ap[:,0]): cv2.putText(vis,str(i),tuple(int(v) for v in p),cv2.FONT_HERSHEY_SIMPLEX,1.2,(255,0,0),3)
    print(n,len(ap),(ap[:,0]/s).round(0).tolist())
    out.append(cv2.resize(vis,(300,int(300*vis.shape[0]/vis.shape[1]))))
H=max(o.shape[0] for o in out); pad=[cv2.copyMakeBorder(o,0,H-o.shape[0],0,0,cv2.BORDER_CONSTANT) for o in out]
cv2.imwrite('seg.png',np.hstack(pad))
