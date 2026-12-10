import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ECO_PATCHES, FLOWER_SPECIES } from './ecology-config.js';
import { PATCHES } from './habitat-config.js';

const fract=n=>n-Math.floor(n),random=n=>fract(Math.sin(n*127.1+311.7)*43758.5453);
const damp=THREE.MathUtils.damp, clamp=THREE.MathUtils.clamp;

function curvedPetal() {
  const points=[0,.13,0],indices=[];
  for(let i=0;i<10;i++){const a=i*Math.PI/5;points.push(Math.sin(a),.05+Math.pow(Math.cos(a),2)*.12,Math.cos(a));}
  for(let i=0;i<10;i++)indices.push(0,i+1,(i+1)%10+1);
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(points,3));g.setIndex(indices);g.computeVertexNormals();return g;
}
function curvedLeaf() {
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,-.32,.36,.08,.32,.36,.08,-.20,.74,.23,.20,.74,.23,0,1,.42],3));g.setIndex([0,1,2,1,3,2,2,3,4,3,5,4]);g.computeVertexNormals();return g;
}
function foxgloveBell(){
  const shape=[new THREE.Vector2(.20,-.6),new THREE.Vector2(.53,-.52),new THREE.Vector2(.64,-.28),new THREE.Vector2(.58,.28),new THREE.Vector2(.35,.62),new THREE.Vector2(.11,.75)];
  return new THREE.LatheGeometry(shape,8);
}

// Shared by ambient patches and the two habitats: four simple flower shapes with fine curved petals.
export function createBotanicalGeometry(species) {
  const parts=[],matrix=new THREE.Matrix4(),q=new THREE.Quaternion();
  const shapes={ball:new THREE.IcosahedronGeometry(1,0),stem:new THREE.CylinderGeometry(1,1,1,5),petal:curvedPetal(),leaf:curvedLeaf(),bell:foxgloveBell()};
  function add(type,p,s,color,rotation=[0,0,0]){const source=shapes[type],g=source.index?source.toNonIndexed():source.clone();g.deleteAttribute('uv');q.setFromEuler(new THREE.Euler(...rotation));matrix.compose(new THREE.Vector3(...p),q,new THREE.Vector3(...s));g.applyMatrix4(matrix);const c=new THREE.Color(color),colors=new Float32Array(g.attributes.position.count*3);for(let i=0;i<g.attributes.position.count;i++)c.toArray(colors,i*3);g.setAttribute('color',new THREE.BufferAttribute(colors,3));parts.push(g);}
  const h=species===2?.47:species===3?.57:species===1?.27:.31;
  add('stem',[0,h*.5,0],[.008,h,.008],0x6c8654);
  for(const side of [-1,1])add('leaf',[0,h*.22,0],[species===3?.10:.065,.14,.08],0x8ba66c,[0,side*.9,side*.72]);
  if(species===0){
    for(let i=0;i<10;i++){const a=i*Math.PI/5;add('petal',[Math.sin(a)*.068,h,Math.cos(a)*.068],[.026,.055,.075],i%2?0xfff5e4:0xf4e7ce,[0,a,0]);}
    add('ball',[0,h+.027,0],[.046,.028,.046],0xd8b04c);
  }else if(species===1){
    for(let i=0;i<5;i++){const a=i*Math.PI*2/5;add('petal',[Math.sin(a)*.036,h,Math.cos(a)*.036],[.052,.15,.058],i%2?0xf0cd68:0xe7b947,[Math.cos(a)*.15,a,-Math.sin(a)*.15]);}
    for(let i=0;i<5;i++){const a=i*2.4;add('ball',[Math.sin(a)*.017,h+.032,Math.cos(a)*.017],[.012,.019,.012],0xbb8c39);}
  }else if(species===2){
    for(let level=0;level<5;level++)for(let i=0;i<3;i++){const a=i*2.094+level*.73,taper=1-level*.12;add('ball',[Math.cos(a)*.026*taper,h+level*.039,Math.sin(a)*.026*taper],[.031*taper,.037,.029*taper],i%2?0xb6a6d2:0x9b8abd,[0,a,.1]);}
  }else{
    for(let i=0;i<5;i++){const a=i*2.4,ss=1-i*.09;add('bell',[Math.cos(a)*.037,h-.06-i*.067,Math.sin(a)*.037],[.09*ss,.085*ss,.09*ss],i%2?0xd3a3b8:0xc18ca9,[Math.cos(a)*.55,a,-Math.sin(a)*.55]);add('ball',[Math.cos(a)*.046,h-.10-i*.067,Math.sin(a)*.046],[.019,.009,.019],0xf3d9da);}
    add('ball',[0,h+.02,0],[.025,.038,.025],0xc39caf);
  }
  const result=mergeGeometries(parts);parts.forEach(g=>g.dispose());Object.values(shapes).forEach(g=>g.dispose());return result;
}

// One small procedural point sprite is shared by all nectar points in a patch (a PointsMaterial, so the AR opacity fade applies).
export function nectarTexture(){
  const size=32,data=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){const d=Math.hypot((x+.5-size/2)/(size/2),(y+.5-size/2)/(size/2)),a=Math.exp(-d*d*5.5)*Math.max(0,1-d);const i=(y*size+x)*4;data[i]=255;data[i+1]=239;data[i+2]=184;data[i+3]=Math.round(a*255);}
  const texture=new THREE.DataTexture(data,size,size,THREE.RGBAFormat);texture.needsUpdate=true;return texture;
}

// Follows the printed model: only horizontal ground and channel faces get colour; roof and wall faces are always discarded.
export function createEcologyOverlay({root,geometry,surface}) {
  const group=new THREE.Group();group.name='ecology-across-the-real-print';root.add(group);
  const U={uTime:{value:0},uWind:{value:0},uRain:{value:0},uDir:{value:new THREE.Vector2(1,0)},uVisibility:{value:1},uLight:{value:1},uWarmth:{value:0},uVision:{value:0},uBladeWidth:{value:1},uTurfLow:{value:new THREE.Color(0x438c20)},uTurfHigh:{value:new THREE.Color(0x6eaf35)}};
  const skinMat=new THREE.ShaderMaterial({transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,uniforms:U,
    vertexShader:'varying vec3 vP; varying vec3 vN; void main(){vP=position;vN=normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader:`uniform float uTime,uRain,uWind,uVisibility,uLight,uVision;uniform vec2 uDir;uniform vec3 uTurfLow,uTurfHigh;varying vec3 vP,vN;
      float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
      void main(){if(vN.y<.98)discard;float ground=1.-step(.018,abs(vP.y-.6));float channel=1.-step(.018,abs(vP.y-.33));if(ground+channel<.5)discard;
        float n=noise(vP.xz*1.1),n2=noise(vP.xz*4.);vec3 c;float alpha;
        if(channel>.5){float wave=sin(vP.x*18.+vP.z*9.-uTime*1.2)+sin(vP.z*24.+uTime*.8);float sheen=pow(max(0.,wave*.5),8.);c=mix(vec3(.39,.57,.62),vec3(.61,.76,.75),.5+wave*.16)+sheen*.18;alpha=.40+sheen*.12;}
        else{float grain=noise(vP.xz*54.);float fiber=pow(abs(sin(dot(vP.xz,vec2(-uDir.y,uDir.x))*205.+noise(vP.xz*31.)*8.)),8.);float gust=sin(dot(vP.xz,uDir)*1.10-uTime*(.55+uWind*.9)+sin(dot(vP.xz,vec2(-uDir.y,uDir.x))*.65)*.45)*.5+.5;c=mix(uTurfLow,uTurfHigh,n*.55+grain*.45);c+=fiber*vec3(.012,.025,.003)+gust*uWind*vec3(.010,.028,.004);c*=.94+noise(vP.xz*6.)*.12;alpha=.90+.06*smoothstep(.24,.72,n);}
        c*=uLight*(1.-uRain*.08);c=mix(c,vec3(c.g*.8,c.g,c.b+.15),uVision*.6);gl_FragColor=vec4(c,alpha*uVisibility);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`});
  skinMat.userData.trackingUniform=U.uVisibility;
  const skin=new THREE.Mesh(geometry,skinMat);skin.name='ground-and-original-channel-only';skin.renderOrder=1;group.add(skin);

  // Uniform turf sampling on the horizontal STL triangles (the 256 supporting faces were checked against the upper surface); nothing grows
  // on roofs, walls or the channel.
  const clusters=[],records=[],bases=[],params=[],colors=[],position=geometry.attributes.position,normal=geometry.attributes.normal;
  const clear=(x,z)=>Math.abs(x)<7.15&&Math.abs(z)<7.4&&Math.abs(surface(x,z).y-.6)<.025;
  let groundArea=0;
  for(let i=0;i<position.count;i+=3){
    if(normal.getY(i)<.98||[0,1,2].some(k=>Math.abs(position.getY(i+k)-.6)>.018))continue;
    const a=new THREE.Vector3().fromBufferAttribute(position,i),b=new THREE.Vector3().fromBufferAttribute(position,i+1),c=new THREE.Vector3().fromBufferAttribute(position,i+2);
    const mid=a.clone().add(b).add(c).multiplyScalar(1/3);if(Math.abs(surface(mid.x,mid.z).y-.6)>.025)continue;
    const area=new THREE.Triangle(a,b,c).getArea();groundArea+=area;const count=Math.round(area*600);
    for(let j=0;j<count;j++){const seed=i*331+j*17,u=Math.sqrt(random(seed+3)),v=random(seed+4);const x=a.x*(1-u)+b.x*u*(1-v)+c.x*u*v,z=a.z*(1-u)+b.z*u*(1-v)+c.z*u*v;if(((x+6)/.88)**2+((z+5.18)/1.05)**2<1)continue;records.push({x,z,seed,order:random(seed+11)});}
  }
  // Random order keeps low quality equally dense over the whole board.
  records.sort((a,b)=>a.order-b.order);
  for(let i=0;i<records.length;i++){
    const {x,z,seed}=records[i],a=random(seed+6)*Math.PI*2,h=.12+random(seed+7)*.16;
    const colour=new THREE.Color([0x69ae32,0x79ba3d,0x8bc54b,0x5fa52b,0x71b638][i%5]);colour.multiplyScalar(.90+random(seed+8)*.20);
    bases.push(x,.608,z);params.push(h,a,random(seed+9)*6.28,.0115+random(seed+10)*.0105);colors.push(colour.r,colour.g,colour.b);
    if(i%160===0)clusters.push([x,z]);
  }
  const grassGeo=new THREE.InstancedBufferGeometry();grassGeo.setAttribute('position',new THREE.Float32BufferAttribute([-.72,0,0,.72,0,0,-1,.32,0,1,.32,0,-.55,.72,0,.55,.72,0,0,1,0],3));grassGeo.setIndex([0,1,2,1,3,2,2,3,4,3,5,4,4,5,6]);
  grassGeo.setAttribute('aBase',new THREE.InstancedBufferAttribute(new Float32Array(bases),3));grassGeo.setAttribute('aPar',new THREE.InstancedBufferAttribute(new Float32Array(params),4));grassGeo.setAttribute('aCol',new THREE.InstancedBufferAttribute(new Float32Array(colors),3));grassGeo.instanceCount=bases.length/3;
  const grassMat=new THREE.ShaderMaterial({uniforms:U,side:THREE.DoubleSide,transparent:true,depthWrite:true,
    vertexShader:`attribute vec3 aBase,aCol;attribute vec4 aPar;uniform float uTime,uWind,uBladeWidth;uniform vec2 uDir;varying vec3 vCol;varying float vT,vGust,vSide,vFacing;
      void main(){
        float t=position.y,h=aPar.x;vec2 across=vec2(-uDir.y,uDir.x);
        float broad=sin(dot(aBase.xz,uDir)*1.10-uTime*(.55+uWind*.9)+sin(dot(aBase.xz,across)*.65)*.45)*.5+.5;
        float fine=sin(uTime*2.4+dot(aBase.xz,uDir)*3.5+aPar.z*.25)*.035;
        float bend=.05+uWind*(.10+.48*broad)+fine;
        vec2 facing=vec2(cos(aPar.y),sin(aPar.y));
        vec3 p=vec3(position.x*aPar.w*uBladeWidth*facing.x,t*h,position.x*aPar.w*uBladeWidth*facing.y);
        // A natural arch plus the travelling gust makes overlapping ribbons,
        // with rooted bases and softer, tapering tips rather than upright needles.
        p.xz+=facing*h*(.22+.20*sin(aPar.z))*t*t+uDir*bend*h*t*t;
        p.y-=bend*h*t*t*.17;
        vCol=aCol;vT=t;vGust=broad;vSide=position.x;vFacing=.86+.14*abs(dot(facing,normalize(vec2(.6,.8))));
        gl_Position=projectionMatrix*modelViewMatrix*vec4(aBase+p,1.);
      }`,
    fragmentShader:`uniform float uRain,uWind,uVisibility,uLight,uWarmth,uVision;varying vec3 vCol;varying float vT,vGust,vSide,vFacing;
      void main(){
        float ridge=.90+.10*(1.-abs(vSide));
        vec3 c=vCol*mix(.42,1.13,smoothstep(0.,.86,vT))*ridge*vFacing;
        c+=vec3(.014,.033,.003)*vT*vT+vGust*uWind*vec3(.008,.027,.002)*vT;
        c*=mix(1.,.88,uRain)*uLight;
        c.r+=uWarmth*.045;c.b-=uWarmth*.018;
        c=mix(c,vec3(c.g*.68,c.g*.86,c.b+.11),uVision*.65);
        gl_FragColor=vec4(max(c,vec3(0.)),uVisibility);
        // aCol and all material lighting are linear; use the same output
        // conversion as Three's standard materials and the physical maquette.
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`});
  grassMat.userData.trackingUniform=U.uVisibility;
  const grass=new THREE.Mesh(grassGeo,grassMat);grass.name='continuous-fine-curved-lawn';grass.frustumCulled=false;group.add(grass);

  // Sparse white daisies are ground detail, separate from the ten nectar resources; one instanced batch.
  const accentRecords=[],accentDummy=new THREE.Object3D();
  for(let i=0;i<records.length&&accentRecords.length<56;i+=541){const r=records[i];if(ECO_PATCHES.some(p=>Math.hypot(p.x-r.x,p.z-r.z)<.8)||PATCHES.some(p=>Math.hypot(p.x-r.x,p.z-r.z)<1.1)||accentRecords.some(p=>Math.hypot(p.x-r.x,p.z-r.z)<.62))continue;accentRecords.push({x:r.x,z:r.z,scale:.62+random(r.seed+21)*.22,phase:random(r.seed+22)*6.28});}
  const accents=new THREE.InstancedMesh(createBotanicalGeometry(0),new THREE.MeshStandardMaterial({color:0xffffff,vertexColors:true,roughness:.94,side:THREE.DoubleSide}),accentRecords.length);accents.name='tiny-white-lawn-flowers';accents.frustumCulled=false;accents.castShadow=false;accents.instanceMatrix.setUsage(THREE.DynamicDrawUsage);group.add(accents);

  // Four flower geometries are reused for ten patches; only instance transforms change per frame.
  const flowerMaterial=new THREE.MeshStandardMaterial({color:0xffffff,vertexColors:true,roughness:.94,flatShading:false,side:THREE.DoubleSide});
  const flowerMeshes=Array.from({length:4},(_,i)=>{const mesh=new THREE.InstancedMesh(createBotanicalGeometry(i),flowerMaterial,128);mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);mesh.count=0;mesh.castShadow=true;mesh.receiveShadow=true;mesh.frustumCulled=false;group.add(mesh);return mesh;});
  const patches=new Map(),dummy=new THREE.Object3D(),glowTexture=nectarTexture();
  for(let n=0;n<ECO_PATCHES.length;n++){
    const config=ECO_PATCHES[n],flowers=[];
    for(let i=0;i<25;i++){const a=i*2.399963+random(n+32)*6.28,r=Math.sqrt((i+.3)/25)*.59,x=config.x+Math.cos(a)*r,z=config.z+Math.sin(a)*r*.82;if(!clear(x,z))continue;flowers.push({x,z,scale:.75+random(n*31+i)*.45,rotation:random(n*37+i)*6.28,phase:random(n*23+i)*6.28,species:i%8===0?(config.species+1)%4:config.species});}
    const anchor=new THREE.Object3D();anchor.position.set(config.x,config.baseY+.85,config.z);group.add(anchor);
    const hit=new THREE.Mesh(new THREE.CylinderGeometry(.69,.69,.8,12),new THREE.MeshBasicMaterial({visible:false}));hit.position.set(config.x,config.baseY+.4,config.z);hit.userData.patchId=config.id;group.add(hit);
    const glowGeo=new THREE.BufferGeometry(),glowArray=new Float32Array(6*3);glowGeo.setAttribute('position',new THREE.BufferAttribute(glowArray,3));const glow=new THREE.Points(glowGeo,new THREE.PointsMaterial({color:0xffe6a2,map:glowTexture,size:.20,transparent:true,opacity:.30,depthWrite:false,blending:THREE.AdditiveBlending}));glow.frustumCulled=false;group.add(glow);patches.set(config.id,{config,flowers,amount:1,nectar:1,hit,anchor,glow,glowArray});
  }

  // A few small shrubs and young trees on edge ground only, instanced, clear of all printed buildings.
  const treeSites=[],edgeCandidates=clusters.filter(([x,z])=>Math.abs(x)>5.9||Math.abs(z)>6.15);
  for(const[x,z]of edgeCandidates){if(treeSites.length>=7)break;if(treeSites.some(p=>Math.hypot(p.x-x,p.z-z)<2.6)||ECO_PATCHES.some(p=>Math.hypot(p.x-x,p.z-z)<.78)||PATCHES.some(p=>Math.hypot(p.x-x,p.z-z)<1.4))continue;let safe=true;for(let j=0;j<8;j++){const a=j*Math.PI/4;if(!clear(x+.34*Math.cos(a),z+.34*Math.sin(a))){safe=false;break;}}if(safe)treeSites.push({x,z,h:.8+random(treeSites.length+43)*.55});}
  const trunkMat=new THREE.MeshStandardMaterial({color:0x9b9271,roughness:1,flatShading:true}),canopyMat=new THREE.MeshStandardMaterial({color:0xffffff,vertexColors:false,roughness:1,flatShading:true});
  const trunks=new THREE.InstancedMesh(new THREE.CylinderGeometry(.025,.045,1,5),trunkMat,treeSites.length),crowns=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1,1),canopyMat,treeSites.length*3);trunks.castShadow=true;crowns.castShadow=true;trunks.receiveShadow=crowns.receiveShadow=true;
  for(let i=0;i<treeSites.length;i++){const p=treeSites[i];dummy.position.set(p.x,.6+p.h*.34,p.z);dummy.scale.set(1,p.h*.68,1);dummy.rotation.set(0,0,0);dummy.updateMatrix();trunks.setMatrixAt(i,dummy.matrix);for(let j=0;j<3;j++){const a=j*2.09;dummy.position.set(p.x+Math.cos(a)*.13,.6+p.h*.70+(j===0?.13:0),p.z+Math.sin(a)*.13);dummy.scale.set(.26,.32,.24).multiplyScalar(p.h);dummy.rotation.set(.12*j,j,.2);dummy.updateMatrix();crowns.setMatrixAt(i*3+j,dummy.matrix);crowns.setColorAt(i*3+j,new THREE.Color([0x91aa7d,0xa2b28a,0x7f9b6c][j]));}}
  group.add(trunks,crowns);

  const hoverfly=new THREE.Group();hoverfly.name='decorative-hoverfly';group.add(hoverfly);
  const hoverBody=new THREE.Mesh(new THREE.SphereGeometry(1,8,5),new THREE.MeshStandardMaterial({color:0xa99953,roughness:.9}));hoverBody.scale.set(.045,.045,.11);hoverfly.add(hoverBody);
  const head=new THREE.Mesh(new THREE.SphereGeometry(.045,7,4),new THREE.MeshStandardMaterial({color:0x595b44,roughness:1}));head.position.z=.10;hoverfly.add(head);
  const wingMat=new THREE.MeshBasicMaterial({color:0xe4eee4,transparent:true,opacity:.40,side:THREE.DoubleSide,depthWrite:false}),hoverWings=[];
  for(const sign of [-1,1]){const wing=new THREE.Mesh(new THREE.SphereGeometry(1,6,4),wingMat);wing.scale.set(.14,.007,.044);wing.position.set(sign*.09,.035,.01);hoverfly.add(wing);hoverWings.push({wing,sign});}
  let vision=false,quality=1,selectedId=null;
  const selection=new THREE.Mesh(new THREE.RingGeometry(.65,.67,40),new THREE.MeshBasicMaterial({color:0xdfbe66,transparent:true,opacity:.6,depthWrite:false,side:THREE.DoubleSide}));selection.rotation.x=-Math.PI/2;selection.visible=false;group.add(selection);
  function update(snapshot,dt,light={brightness:1,warmth:0}) {
    const t=snapshot.time||0,wind=snapshot.weatherMix?.wind||0,rain=snapshot.weatherMix?.rain||0;U.uTime.value=t;U.uWind.value=wind;U.uRain.value=rain;U.uLight.value=clamp(light.brightness??1,.72,1.35);U.uWarmth.value=light.warmth||0;
    const angle=THREE.MathUtils.degToRad(snapshot.windDirection??snapshot.atmosphere?.windDirection??0);U.uDir.value.set(Math.cos(angle),Math.sin(angle));
    for(let i=0;i<accentRecords.length;i++){const p=accentRecords[i],broad=Math.sin((p.x*Math.cos(angle)+p.z*Math.sin(angle))*1.1-t*(.55+wind*.9));const lean=.035*Math.sin(t*1.9+p.phase)+wind*(.08+.055*broad);accentDummy.position.set(p.x,.612,p.z);accentDummy.rotation.set(lean*Math.sin(angle),p.phase,-lean*Math.cos(angle));accentDummy.scale.setScalar(p.scale);accentDummy.updateMatrix();accents.setMatrixAt(i,accentDummy.matrix);}accents.instanceMatrix.needsUpdate=true;
    const states=new Map((snapshot.patches||[]).map(p=>[p.id,p])),counts=[0,0,0,0];
    for(const patch of patches.values()){
      const state=states.get(patch.config.id)||patch.config;patch.amount=damp(patch.amount,state.active?1:0,5,dt);patch.nectar=damp(patch.nectar,clamp(state.nectar??1,0,1),5,dt);
      patch.glow.visible=patch.amount>.05&&patch.nectar>.025;patch.glow.material.opacity=patch.amount*patch.nectar*(.22+.04*Math.sin(t*1.8+patch.config.x));patch.glow.material.size=.12+.10*patch.nectar;
      for(let k=0;k<6;k++){const f=patch.flowers[Math.floor(k*patch.flowers.length/6)];if(!f)continue;patch.glowArray[k*3]=f.x;patch.glowArray[k*3+1]=.614+FLOWER_SPECIES[f.species].height*f.scale*patch.amount+.025+Math.sin(t*1.3+k)*.012;patch.glowArray[k*3+2]=f.z;}patch.glow.geometry.attributes.position.needsUpdate=true;
      for(let i=0;i<patch.flowers.length;i++){
        const f=patch.flowers[i],mesh=flowerMeshes[f.species];if(counts[f.species]>=128)continue;
        const grow=Math.max(.001,patch.amount),lean=(Math.sin(t*2+f.phase)*(.035+.12*wind)+wind*.08);
        dummy.position.set(f.x,.614,f.z);dummy.rotation.set(lean*Math.sin(angle),f.rotation,-lean*Math.cos(angle));dummy.scale.setScalar(f.scale*grow);dummy.updateMatrix();mesh.setMatrixAt(counts[f.species]++,dummy.matrix);
      }
    }
    flowerMeshes.forEach((mesh,i)=>{mesh.count=counts[i];mesh.instanceMatrix.needsUpdate=true;});
    const selected=patches.get(selectedId);selection.visible=!!selected;if(selected)selection.position.set(selected.config.x,.633,selected.config.z);
    // The hoverfly is decoration, not an extra agent.
    hoverfly.visible=rain<.45;const p=ECO_PATCHES[4],phase=t*.23;hoverfly.position.set(p.x+Math.cos(phase)*.55,1.10+Math.sin(t*3.7)*.035,p.z+Math.sin(phase)*.43);hoverfly.rotation.y=-phase;for(const{wing,sign}of hoverWings)wing.rotation.z=sign*Math.sin(t*72)*.65;
  }
  return {group,patches,update,treeSites,
    setVisibility(a){U.uVisibility.value=clamp(a,0,1);},
    setVision(enabled){vision=!!enabled;U.uVision.value=vision?1:0;flowerMaterial.color.set(vision?0xb4baff:0xffffff);},
    selectPatch(id){selectedId=id;},
    setQuality(level){quality=level===0?0:1;grassGeo.instanceCount=Math.floor(bases.length/3*(quality?1:.70));U.uBladeWidth.value=quality?1:1.28;flowerMeshes.forEach(m=>m.castShadow=quality>0);},
    get stats(){return{ambientPatches:patches.size,ambientFlowers:[...patches.values()].reduce((n,p)=>n+p.flowers.length,0),grassClusters:0,grassBlades:bases.length/3,groundArea,grassStyle:'dense layered fresh-green lawn',lawnTriangles:bases.length/3*5,whiteLawnAccents:accentRecords.length,nectarGlowPoints:patches.size*6,smallEdgeTrees:treeSites.length,backgroundHoverflies:1};},
  };
}
