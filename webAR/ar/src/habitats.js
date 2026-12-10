import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createBotanicalGeometry, nectarTexture } from './ecology-overlay.js';
import { FLOWER_SPECIES } from './ecology-config.js';

const rand = n => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
const C = { grass: 0x8b9e70, dark: 0x657f52, leaf: 0x9aac78, ivory: 0xfff4dc, pink: 0xe5b4ad, purple: 0xa399c4, gold: 0xe9bd58, soil: 0xb2aa8a, wood: 0xb5956c, stone: 0xc1c4af, seed: 0xaa9673 };
const material = (options={}) => new THREE.MeshStandardMaterial({ color:0xffffff, vertexColors:true, roughness:.94, flatShading:true, ...options });

// Geometry is merged by material, so there is no draw call per leaf or petal.
function batchBuilder() {
  const groups = new Map(), matrix = new THREE.Matrix4(), q = new THREE.Quaternion(), color = new THREE.Color();
  const templates = { ball:new THREE.SphereGeometry(1,7,5), stem:new THREE.CylinderGeometry(1,1,1,5), box:new THREE.BoxGeometry(1,1,1) };
  function add(group, shape, at, scale, tint, rotation=[0,0,0]) {
    const source=typeof shape==='string'?templates[shape]:shape;
    const g=source.index?source.toNonIndexed():source.clone();g.deleteAttribute('uv');
    q.setFromEuler(new THREE.Euler(...rotation));matrix.compose(new THREE.Vector3(...at),q,new THREE.Vector3(...scale));g.applyMatrix4(matrix);
    if(tint!==null){const count=g.attributes.position.count,colors=new Float32Array(count*3);color.set(tint);for(let i=0;i<count;i++)color.toArray(colors,i*3);g.setAttribute('color',new THREE.BufferAttribute(colors,3));}
    if(!groups.has(group))groups.set(group,[]);groups.get(group).push(g);
  }
  function finish(group,mat,parent,shadow=true){const parts=groups.get(group);if(!parts?.length)return null;const geo=mergeGeometries(parts);const mesh=new THREE.Mesh(geo,mat);mesh.castShadow=shadow;mesh.receiveShadow=true;parent.add(mesh);parts.forEach(g=>g.dispose());return mesh;}
  return {add,finish,dispose(){Object.values(templates).forEach(g=>g.dispose());}};
}

function swayMaterial(seed,config) {
  const uniforms={uHabitatTime:{value:0},uHabitatWind:{value:0},uHabitatSeed:{value:seed},uHabitatOrigin:{value:new THREE.Vector2(config.x,config.z)},uHabitatDir:{value:new THREE.Vector2(1,0)}};
  const patch=shader=>{Object.assign(shader.uniforms,uniforms);shader.vertexShader='uniform float uHabitatTime,uHabitatWind,uHabitatSeed; uniform vec2 uHabitatOrigin,uHabitatDir;\n'+shader.vertexShader;shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
    float h=pow(max(position.y-.035,0.0),1.45);
    vec2 worldXZ=position.xz+uHabitatOrigin;vec2 across=vec2(-uHabitatDir.y,uHabitatDir.x);float gust=sin(dot(worldXZ,uHabitatDir)*1.10-uHabitatTime*(.55+uHabitatWind*.9)+sin(dot(worldXZ,across)*.65)*.45)*.5+.5;
    transformed.xz+=uHabitatDir*(.008*sin(uHabitatTime*2.+position.x)+uHabitatWind*(.03+.10*gust))*h;`);};
  const mat=material({side:THREE.DoubleSide});mat.onBeforeCompile=patch;mat.customProgramCacheKey=()=> 'habitat-sway-v3';
  const depth=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking});depth.onBeforeCompile=patch;depth.customProgramCacheKey=()=> 'habitat-sway-depth-v3';
  return {mat,depth,uniforms};
}

function ring(radius, color, opacity, width=.025) {
  const mesh=new THREE.Mesh(new THREE.RingGeometry(radius-width,radius,48),new THREE.MeshBasicMaterial({color,transparent:true,opacity,side:THREE.DoubleSide,depthWrite:false}));
  mesh.rotation.x=-Math.PI/2;mesh.position.y=.033;return mesh;
}

export function createHabitat(config, index, sampleSurface) {
  const seed=37+index*177, wild=config.type==='wild';
  const root=new THREE.Group();root.name=`habitat-${config.id}`;root.position.set(config.x,config.baseY+.012,config.z);
  const environment=new THREE.Group(),growth=new THREE.Group();root.add(environment,growth);
  const batch=batchBuilder(), sway=swayMaterial(seed,config), permanentSway=swayMaterial(seed+20,config);
  const flowerMat=material({side:THREE.DoubleSide,flatShading:false}), centreMat=material(), staticMat=material();
  const rx=1.32,rz=wild?.92:.88;
  let amount=config.active?1:0, planting=false, selected=false, beeVision=false;
  const candidate=(x,z)=>!sampleSurface||Math.abs(sampleSurface(config.x+x,config.z+z).y-config.baseY)<.065;
  const add=batch.add;
  const leafGeometry=new THREE.BufferGeometry();
  leafGeometry.setAttribute('position',new THREE.Float32BufferAttribute([-.4,0,0,.4,0,0,-.34,.34,.03,.34,.34,.03,-.18,.73,.14,.18,.73,.14,0,1,.32],3));leafGeometry.setIndex([0,1,2,1,3,2,2,3,4,3,5,4,4,5,6]);leafGeometry.computeVertexNormals();
  const grassCount=wild?280:240;
  for(let i=0;i<grassCount;i++) {
    const a=i*2.39996,r=Math.sqrt(rand(seed+i*13)),x=Math.cos(a)*rx*r,z=Math.sin(a)*rz*r;
    if(!candidate(x,z))continue;
    const h=.05+rand(seed+i)*.085;
    add('undergrowth',leafGeometry,[x,.012,z],[.018,h,.08],i%3?C.grass:C.dark,[0,a,(rand(i+61)-.5)*.12]);
  }
  // Material and structure give each habitat a recognisable silhouette before planting.
  if(wild) {
    add('static','stem',[.64,.15,.46],[.12,.75,.12],0x94856a,[0,0,1.65]);
    add('static','stem',[.6,.15,.46],[.125,.02,.125],0xb7a57d,[0,0,1.65]);
    for(let i=0;i<16;i++){const a=i*2.4,r=.3+rand(i+seed)*.7;add('static','ball',[Math.cos(a)*r,.035,Math.sin(a)*r*.65],[.09,.012,.035],i%2?0xbaa17a:0xc5b28c,[0,a,0]);}
  } else {
    // A visible timber edge marks a planted resource without boxing in the meadow.
    add('static','box',[.12,.055,.81],[1.5,.09,.045],0xbda47a,[0,.08,0]);
    for(let i=0;i<6;i++)add('static','ball',[.87+i*.035,.055,-.45+i*.16],[.10,.06,.07],i%2?0xc8c9b2:0xb0b89f);
  }
  for(let i=0;i<11;i++){const a=i*2.4,r=.6+rand(i+seed)*.3,x=Math.cos(a)*rx*r,z=Math.sin(a)*rz*r;if(candidate(x,z))add('static','ball',[x,.045,z],[.06+rand(i)*.045,.045,.07],i%2?C.stone:0xb3b5a1);}
  // Each habitat has a clear dominant species, with a few companion flowers.
  const flowerCount=wild?34:42,dominant=wild?2:0;
  const botanical=Array.from({length:4},(_,i)=>createBotanicalGeometry(i));
  const nectarPositions=[];let flowersMade=0;
  for(let i=0;i<flowerCount;i++) {
    const a=i*2.399963,r=Math.sqrt((i+.8)/flowerCount)*.89;
    let x=Math.cos(a)*rx*r,z=Math.sin(a)*rz*r;
    if(!candidate(x,z))continue;
    const species=i%7===0?(dominant===0?1:0):dominant,bottom=.015;
    const desired=(config.landingY-config.baseY-.28-bottom)*(.83+rand(i*3+seed)*.30);
    const scale=Math.max(.4,desired/FLOWER_SPECIES[species].height);
    add('flowers',botanical[species],[x,bottom,z],[scale,scale,scale],null,[0,a,(rand(i+11)-.5)*.06]);flowersMade++;
    if(i%5===0)nectarPositions.push([x,bottom+FLOWER_SPECIES[species].height*scale+.025,z]);
    if(i%11===0){add('undergrowth','stem',[x,.09,z],[.008,.16,.008],C.dark);add('undergrowth','ball',[x,.18,z],[.022,.035,.022],0xa2aa83);}
  }
  botanical.forEach(g=>g.dispose());
  batch.finish('static',staticMat,environment);
  const under=batch.finish('undergrowth',permanentSway.mat,environment,false);if(under)under.customDepthMaterial=permanentSway.depth;
  const stems=batch.finish('stems',sway.mat,growth);if(stems)stems.customDepthMaterial=sway.depth;
  // Flowers share the sway deformation with their stems, including their shadow pass.
  flowerMat.onBeforeCompile=sway.mat.onBeforeCompile;flowerMat.customProgramCacheKey=sway.mat.customProgramCacheKey;
  centreMat.onBeforeCompile=sway.mat.onBeforeCompile;centreMat.customProgramCacheKey=sway.mat.customProgramCacheKey;
  for(const [role,mat]of [['flowers',flowerMat],['centres',centreMat]]){const mesh=batch.finish(role,mat,growth);if(mesh)mesh.customDepthMaterial=sway.depth;}
  batch.dispose();leafGeometry.dispose();

  const canopy=new THREE.Mesh(new THREE.SphereGeometry(1,9,5),new THREE.MeshStandardMaterial({color:0x82996c,roughness:.95,flatShading:true}));canopy.position.set(.72,config.landingY-config.baseY-.30,-.07);canopy.scale.set(.25,.014,.14);canopy.rotation.z=-.15;canopy.castShadow=true;canopy.receiveShadow=true;growth.add(canopy);
  const canopySupport=new THREE.Mesh(new THREE.CylinderGeometry(.014,.02,1,5),new THREE.MeshStandardMaterial({color:C.dark,roughness:1}));canopySupport.position.set(canopy.position.x,canopy.position.y*.5,-.07);canopySupport.scale.y=canopy.position.y;canopySupport.rotation.z=-.07;growth.add(canopySupport);
  const halo=ring(1.24,0xd5b75f,.0);halo.scale.y=.76;root.add(halo);
  const dormant=ring(.59,0xa4ae8e,.23,.022);root.add(dormant);
  const plusMat=new THREE.MeshBasicMaterial({color:0xadb785,transparent:true,opacity:.7,depthWrite:false});
  const plus=new THREE.Group();for(const s of [[.22,.018,.035],[.035,.018,.22]]){const m=new THREE.Mesh(new THREE.BoxGeometry(...s),plusMat);m.position.y=.041;plus.add(m);}root.add(plus);
  const heat=new THREE.Mesh(new THREE.CircleGeometry(1.35,36),new THREE.MeshBasicMaterial({color:0xefb557,transparent:true,opacity:0,depthWrite:false,side:THREE.DoubleSide}));heat.rotation.x=-Math.PI/2;heat.scale.y=.75;heat.position.y=.024;root.add(heat);
  const hit=new THREE.Mesh(new THREE.CylinderGeometry(1.28,1.28,1.3,16),new THREE.MeshBasicMaterial({visible:false}));hit.position.y=.65;hit.userData.patchId=config.id;root.add(hit);
  const anchor=new THREE.Object3D();anchor.position.set(0,1.35,0);root.add(anchor);
  const flag=new THREE.Group();flag.position.set(-rx*.75,.03,rz*.82);root.add(flag);
  const flagPole=new THREE.Mesh(new THREE.CylinderGeometry(.012,.015,.45,5),new THREE.MeshStandardMaterial({color:0x9c967b,roughness:1}));flagPole.position.y=.225;flag.add(flagPole);
  const flagGeo=new THREE.BufferGeometry();flagGeo.setAttribute('position',new THREE.Float32BufferAttribute([0,.43,0,.19,.38,0,0,.31,0],3));flagGeo.computeVertexNormals();flag.add(new THREE.Mesh(flagGeo,new THREE.MeshStandardMaterial({color:0xd4bd63,roughness:1,side:THREE.DoubleSide})));flag.visible=false;
  const fence=new THREE.Group();fence.name='temporarily-closed-habitat';root.add(fence);
  const fenceBatch=batchBuilder();
  for(let k=0;k<5;k++)fenceBatch.add('fence','box',[-1.05+k*.53,.22,-.77],[.045,.44,.045],0xb6976e);
  for(const y of [.17,.32])fenceBatch.add('fence','box',[0,y,-.77],[2.2,.035,.035],0xc4a77f);
  fenceBatch.finish('fence',material(),fence);fenceBatch.dispose();fence.visible=false;
  // A small visible flower box is the physical cue for a planted resource.
  const plantedBox=new THREE.Group();plantedBox.position.set(rx*.72,.02,rz*.67);root.add(plantedBox);
  const resourceBox=new THREE.Mesh(new THREE.BoxGeometry(.33,.12,.25),new THREE.MeshStandardMaterial({color:0xc5a37b,roughness:1}));resourceBox.position.y=.06;plantedBox.add(resourceBox);
  const boxSoil=new THREE.Mesh(new THREE.BoxGeometry(.28,.02,.2),new THREE.MeshStandardMaterial({color:0x8e896a,roughness:1}));boxSoil.position.y=.13;plantedBox.add(boxSoil);
  const nectarGeo=new THREE.BufferGeometry(),nectarArray=new Float32Array(nectarPositions.length*3);nectarPositions.forEach((p,i)=>nectarArray.set(p,i*3));nectarGeo.setAttribute('position',new THREE.BufferAttribute(nectarArray,3));const nectarGlow=new THREE.Points(nectarGeo,new THREE.PointsMaterial({color:0xffe6a2,map:nectarTexture(),size:.19,transparent:true,opacity:.26,depthWrite:false,blending:THREE.AdditiveBlending}));nectarGlow.frustumCulled=false;growth.add(nectarGlow);
  growth.scale.setScalar(Math.max(.001,amount));growth.visible=amount>.01;
  return {
    id:config.id,config,root,hit,anchor,heat,halo,swayDepth:sway.depth,extraDepth:permanentSway.depth,
    setPlantingMode(value){planting=!!value;},setSelected(value){selected=!!value;},
    setVision(value){beeVision=!!value;flowerMat.color.set(beeVision?0xabb7ff:0xffffff);centreMat.color.set(beeVision?0xf8f040:0xffffff);centreMat.emissive.set(beeVision?0x9e9317:0);centreMat.emissiveIntensity=beeVision?.25:0;},
    update(data,snapshot,dt,heatmap){
      const time=snapshot.time||0,wind=snapshot.weatherMix?.wind||0;amount=THREE.MathUtils.damp(amount,data.active?1:0,6,dt);
      growth.visible=amount>.01;growth.scale.setScalar(Math.max(.001,amount));
      const angle=THREE.MathUtils.degToRad(snapshot.windDirection??snapshot.atmosphere?.windDirection??0);for(const s of [sway,permanentSway]){s.uniforms.uHabitatTime.value=time;s.uniforms.uHabitatWind.value=wind;s.uniforms.uHabitatDir.value.set(Math.cos(angle),Math.sin(angle));}
      canopy.rotation.z=-.15+Math.sin(time*2+index)*wind*.045;
      // Shared resource state drives a faint light at the flower heads; harvesting dims it.
      const nectar=THREE.MathUtils.clamp(data.nectar??1,0,1);flowerMat.emissive.set(beeVision?0x263b80:0x7b5944);flowerMat.emissiveIntensity=beeVision?.11:0;nectarGlow.visible=nectar>.025;nectarGlow.material.opacity=nectar*(.23+.035*Math.sin(time*1.7+index));nectarGlow.material.size=.11+nectar*.10;for(let i=0;i<nectarPositions.length;i++)nectarArray[i*3+1]=nectarPositions[i][1]+Math.sin(time*1.3+i)*.012;nectarGeo.attributes.position.needsUpdate=true;
      plantedBox.visible=!!data.active;dormant.visible=amount<.1;plus.visible=planting&&!data.active;
      dormant.material.opacity=planting?.55+.20*Math.sin(time*2):.22;
      halo.visible=selected||(planting&&!data.active)||(snapshot.targetId===config.id&&snapshot.bee?.action==='collecting');
      halo.material.color.set(selected?0xe1bf58:beeVision?0x95afe3:0xb1bb86);halo.material.opacity=selected?.8:planting?.55:.32;
      flag.visible=!!data.observed||(snapshot.garden?.observed||[]).includes(config.id);
      fence.visible=snapshot.garden?.mission?.closedPatchId===config.id;
      heat.material.opacity=heatmap&&data.active?.12+Math.min(1,(snapshot.visits?.[config.id]||0)/5)*.35:0;
    },
    stats:{flowers:flowersMade,grass:grassCount,nectarGlowPoints:nectarPositions.length},
  };
}

export function createBackgroundLife(patches) {
  const root=new THREE.Group();root.name='quiet-background-life';
  const butterfly=new THREE.Group();root.add(butterfly);
  const mat=new THREE.MeshStandardMaterial({color:0xe8cba9,roughness:.85,side:THREE.DoubleSide});
  const body=new THREE.Mesh(new THREE.SphereGeometry(1,6,4),new THREE.MeshStandardMaterial({color:0x7f775e,roughness:1}));body.scale.set(.019,.025,.09);butterfly.add(body);
  const wings=[];
  for(const sign of [-1,1]){const wing=new THREE.Mesh(new THREE.SphereGeometry(1,7,5),mat);wing.scale.set(.13,.009,.1);wing.position.set(sign*.10,0,0);butterfly.add(wing);wings.push({wing,sign});}
  const ladybug=new THREE.Group();root.add(ladybug);
  const shell=new THREE.Mesh(new THREE.SphereGeometry(1,8,5),new THREE.MeshStandardMaterial({color:0xbb7764,roughness:.85}));shell.scale.set(.047,.035,.063);ladybug.add(shell);
  const spots=new THREE.BufferGeometry();spots.setAttribute('position',new THREE.Float32BufferAttribute([-.024,.03,-.024,.023,.031,-.023,-.025,.03,.024,.024,.03,.025],3));ladybug.add(new THREE.Points(spots,new THREE.PointsMaterial({color:0x554b39,size:.016})));
  const wild=patches.find(p=>p.id==='east');
  return {root,update(snapshot){const t=snapshot.time||0,rain=snapshot.weatherMix?.rain||0;const active=(snapshot.patches||[]).some(p=>p.id==='east'&&p.active);butterfly.visible=rain<.35&&active;const a=t*.16;butterfly.position.set(wild.x+.8*Math.cos(a),wild.baseY+.9+.20*Math.sin(a*2),wild.z+.7*Math.sin(a));butterfly.rotation.y=-a;for(const{wing,sign}of wings)wing.rotation.z=sign*(.3+Math.sin(t*13)*.7);ladybug.visible=true;ladybug.position.set(wild.x+.54+.13*Math.sin(t*.13),wild.baseY+.28,wild.z+.46);ladybug.rotation.y=Math.PI*.5;}};
}
