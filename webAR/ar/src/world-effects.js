import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SWEEP_SECONDS } from './park-model.js';

const rand = n => { const x = Math.sin(n * 127.1 + 41.7) * 43758.5453; return x - Math.floor(x); };
const clamp = THREE.MathUtils.clamp;
const CLOUD_BANKS = [
  {x:-4.7,y:7.05,z:-3.4,size:.92},
  {x:4.8,y:6.85,z:1.4,size:.90},
  {x:-2.0,y:7.00,z:4.7,size:.94},
  {x:1.8,y:7.80,z:-5.1,size:1.00},
  {x:3.0,y:7.50,z:5.0,size:1.02},
  {x:-5.0,y:6.55,z:.5,size:.88},
  {x:0.2,y:8.10,z:-1.2,size:1.08},
  {x:-2.4,y:7.65,z:1.8,size:1.04},
  {x:2.6,y:7.35,z:-2.2,size:.98},
];
const RAIN_COUNT=240, RIPPLE_COUNT=96, PUDDLE_COUNT=24, STREAM_COUNT=14, STREAM_SEGMENTS=36;

const vertex = `varying vec3 vLocal; varying float vUp;
void main(){vLocal=position;vUp=max(normal.y,0.0);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`;

/** All precipitation is anchored to sampled upper surfaces of the actual STL. */
export function createWorldEffects({root, geometry}) {
  const group = new THREE.Group(); group.name = 'weather-on-the-real-maquette'; root.add(group);
  const shared = { time:{value:0}, rain:{value:0}, wind:{value:0}, visibility:{value:1} };
  const sampleMesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
  sampleMesh.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(); const down = new THREE.Vector3(0,-1,0);
  const surface = (x,z) => {
    ray.set(new THREE.Vector3(x,12,z),down);
    const hit=ray.intersectObject(sampleMesh,false).find(h=>h.face.normal.y>.1);
    return {x,z,y:hit?.point.y ?? .6,normal:hit?.face.normal.clone().normalize() ?? new THREE.Vector3(0,1,0)};
  };
  // A fixed set of upper-surface hits is shared by rain, splashes and retained water; no per-frame raycasts, each drop interpolates from
  // its cloud to its hit.
  const samples=Array.from({length:RAIN_COUNT},(_,i)=>{
    const cloudIndex=i%CLOUD_BANKS.length,bank=CLOUD_BANKS[cloudIndex];
    const angle=rand(i*3+9)*Math.PI*2,radius=Math.sqrt(rand(i*3+10));
    return {...surface(bank.x+Math.cos(angle)*radius*1.42,bank.z+Math.sin(angle)*radius*1.05),cloudIndex};
  });
  [[2.6,-3],[4,-3],[2.6,-4.5],[-3.8,4],[-4.6,4.1],[-5.5,5.7],[5.7,5.1],[.5,-1.3]].forEach(([x,z],i)=>{
    const cloudIndex=CLOUD_BANKS.reduce((best,c,j)=>Math.hypot(c.x-x,c.z-z)<Math.hypot(CLOUD_BANKS[best].x-x,CLOUD_BANKS[best].z-z)?j:best,0);
    samples[i]={...surface(x,z),cloudIndex};
  });
  const splashSamples=Array.from({length:RIPPLE_COUNT},(_,i)=>samples[i<8?i:Math.floor(i*samples.length/RIPPLE_COUNT)]);
  const splashIndices=splashSamples.map(p=>samples.indexOf(p));
  sampleMesh.material.dispose();

  const shadowUniforms={uTime:shared.time,uRain:shared.rain,uWind:shared.wind,uVisibility:shared.visibility};
  const cloudShade=new THREE.ShaderMaterial({
    uniforms:shadowUniforms,vertexShader:vertex,
    fragmentShader:`uniform float uTime,uRain,uWind,uVisibility;varying vec3 vLocal;varying float vUp;
    float puff(vec2 p,vec2 c,vec2 s){vec2 q=(p-c)/s;return exp(-dot(q,q)*1.8);}
    void main(){float travel=mod(uTime*(.15+.1*uWind)+8.,26.)-13.;vec2 p=vLocal.xz;
      float a=puff(p,vec2(travel,-1.5),vec2(3.5,2.7))+puff(p,vec2(travel+2.7,.1),vec2(2.5,2.1))*.7;
      float b=puff(p,vec2(-travel*.75,4.2),vec2(3.1,2.2));
      float alpha=clamp(a+b*.6,0.,1.)*(.07+.12*uRain+.035*uWind)*vUp*uVisibility;
      gl_FragColor=vec4(.24,.31,.28,alpha);}`,
    transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2,
  });
  cloudShade.userData.trackingUniform=shared.visibility;
  const shadeMesh=new THREE.Mesh(geometry,cloudShade);shadeMesh.renderOrder=2;shadeMesh.name='moving-cloud-shadow';group.add(shadeMesh);

  // Seven faceted lobes per bank read as one small cloud; banks stay around the perimeter so the stadium and bee route remain visible.
  const cloudGeo=new THREE.IcosahedronGeometry(1,1),clouds=[];
  const cloudWhite=new THREE.Color(0xf7f8f0),cloudWind=new THREE.Color(0xd2dce0),cloudRain=new THREE.Color(0x4a5d68);  const framingPoints=[];
  for(let c=0;c<CLOUD_BANKS.length;c++){
    const bank=CLOUD_BANKS[c],parts=[],matrix=new THREE.Matrix4();
    [[-1.05,0,0,.70],[0,.20,.02,.95],[1.02,-.06,.06,.70],[-.30,-.24,.38,.72],[.70,.18,-.32,.65],[-.74,.30,-.18,.60],[.25,.58,-.05,.61]].forEach(([x,y,z,size])=>{
      matrix.compose(new THREE.Vector3(x,y,z),new THREE.Quaternion(),new THREE.Vector3(size,size*.76,size*.80));parts.push(cloudGeo.clone().applyMatrix4(matrix));
    });
    const mat=new THREE.MeshStandardMaterial({color:cloudWhite,roughness:1,flatShading:true,transparent:true,opacity:0,depthWrite:false});
    const mesh=new THREE.Mesh(mergeGeometries(parts),mat);mesh.name=`weather-cloud-bank-${c}`;mesh.position.set(bank.x,bank.y,bank.z);group.add(mesh);clouds.push(mesh);parts.forEach(p=>p.dispose());
    // Include the maximum wind stretch, rotation and drift, not just today's shape.
    mesh.geometry.computeBoundingSphere();const extent=mesh.geometry.boundingSphere.radius*bank.size*1.38+.56;
    for(const x of [-extent,extent])for(const y of [-.75*1.15,1.12*1.15])for(const z of [-extent,extent])framingPoints.push({x:bank.x+x,y:bank.y+y,z:bank.z+z});
  }
  cloudGeo.dispose();
  const sun=new THREE.Group();sun.name='illustrative-sun';sun.position.set(-3.8,8.2,4.8);group.add(sun);
  const sunCore=new THREE.Mesh(new THREE.IcosahedronGeometry(.58,2),new THREE.MeshBasicMaterial({color:0xffbd4a,transparent:true,opacity:0,depthWrite:false,toneMapped:false}));sun.add(sunCore);
  const sunHalo=new THREE.Mesh(new THREE.SphereGeometry(.78,16,10),new THREE.MeshBasicMaterial({color:0xffe7ac,transparent:true,opacity:0,depthWrite:false,side:THREE.BackSide}));sun.add(sunHalo);
  const sunRays=[];
  for(let i=0;i<8;i++){
    const a=i/8*Math.PI*2,direction=new THREE.Vector3(Math.cos(a),Math.sin(a),Math.sin(a*2)*.38).normalize();
    const rayMesh=new THREE.Mesh(new THREE.CapsuleGeometry(.035,.16,2,4),new THREE.MeshBasicMaterial({color:0xffc55d,transparent:true,opacity:0,depthWrite:false,toneMapped:false}));
    rayMesh.position.copy(direction).multiplyScalar(.82);rayMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),direction);sun.add(rayMesh);sunRays.push(rayMesh);
  }
  for(const x of [-.95,.95])for(const y of [-.95,.95])for(const z of [-.8,.8])framingPoints.push({x:sun.position.x+x,y:sun.position.y+y,z:sun.position.z+z});

  const drops=new Float32Array(samples.length*6),dropColors=new Float32Array(samples.length*6),dropGeo=new THREE.BufferGeometry();
  dropGeo.setAttribute('position',new THREE.BufferAttribute(drops,3).setUsage(THREE.DynamicDrawUsage));
  const rainColor=new THREE.Color();
  for(let i=0;i<samples.length;i++){
    rainColor.set(i%3===0?0x6f9eaf:i%3===1?0x91b9c4:0xb2d1d5);
    for(let end=0;end<2;end++)dropColors.set([rainColor.r,rainColor.g,rainColor.b],i*6+end*3);
  }
  dropGeo.setAttribute('color',new THREE.BufferAttribute(dropColors,3));
  const rain=new THREE.LineSegments(dropGeo,new THREE.LineBasicMaterial({vertexColors:true,transparent:true,opacity:0,depthWrite:false}));rain.name='cloud-linked-rain';rain.frustumCulled=false;
  rain.userData.impacts=samples.map(p=>Object.freeze({x:p.x,y:p.y,z:p.z,cloudIndex:p.cloudIndex}));group.add(rain);
  const beadMat=new THREE.MeshBasicMaterial({color:0x8bb2c2,transparent:true,opacity:0,depthWrite:false});
  const beads=new THREE.InstancedMesh(new THREE.OctahedronGeometry(1,0),beadMat,60);beads.name='rain-droplet-beads';beads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);beads.frustumCulled=false;group.add(beads);
  const rippleMat=new THREE.MeshBasicMaterial({color:0x79a8b5,transparent:true,opacity:.38,depthWrite:false,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2});
  const ripples=new THREE.InstancedMesh(new THREE.RingGeometry(.78,1,20),rippleMat,splashSamples.length);ripples.name='surface-rain-ripples';ripples.instanceMatrix.setUsage(THREE.DynamicDrawUsage);ripples.frustumCulled=false;group.add(ripples);
  const waterMat=new THREE.MeshBasicMaterial({color:0x8cafb5,transparent:true,opacity:0,depthWrite:false,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
  const water=new THREE.InstancedMesh(new THREE.CircleGeometry(1,20),waterMat,PUDDLE_COUNT);water.name='surface-rain-puddles';water.frustumCulled=false;group.add(water);
  const mat4=new THREE.Matrix4(),pos=new THREE.Vector3(),scale=new THREE.Vector3(),quat=new THREE.Quaternion(),planeNormal=new THREE.Vector3(0,0,1);
  for(let i=0;i<PUDDLE_COUNT;i++){
    const p=splashSamples[Math.floor(i*splashSamples.length/PUDDLE_COUNT)];quat.setFromUnitVectors(planeNormal,p.normal);pos.set(p.x,p.y+.009,p.z);scale.set(.20+rand(i+91)*.38,.10+rand(i+92)*.2,1);mat4.compose(pos,quat,scale);water.setMatrixAt(i,mat4);
  }

  // Narrow crossed ribbons stay readable on iOS (it ignores wide WebGL lines); the ends are tapered. No screen-sized transparent weather
  // sheets.
  const windVertices=new Float32Array(STREAM_COUNT*STREAM_SEGMENTS*12*3),windAlpha=new Float32Array(STREAM_COUNT*STREAM_SEGMENTS*12),windAlong=new Float32Array(windAlpha.length),windGeo=new THREE.BufferGeometry();
  windGeo.setAttribute('position',new THREE.BufferAttribute(windVertices,3).setUsage(THREE.DynamicDrawUsage));
  windGeo.setAttribute('aFade',new THREE.BufferAttribute(windAlpha,1));
  windGeo.setAttribute('aAlong',new THREE.BufferAttribute(windAlong,1));
  for(let line=0;line<STREAM_COUNT;line++)for(let k=0;k<STREAM_SEGMENTS;k++){
    const a=Math.sin(k/STREAM_SEGMENTS*Math.PI),b=Math.sin((k+1)/STREAM_SEGMENTS*Math.PI),offset=(line*STREAM_SEGMENTS+k)*12;
    windAlpha.set([a,a,b,b,a,b,a,a,b,b,a,b],offset);
    const u=k/STREAM_SEGMENTS,v=(k+1)/STREAM_SEGMENTS;windAlong.set([u,u,v,v,u,v,u,u,v,v,u,v],offset);
  }
  const windMat=new THREE.ShaderMaterial({uniforms:{uTime:shared.time,uWind:shared.wind,uRain:shared.rain,uVisibility:shared.visibility},transparent:true,depthWrite:false,side:THREE.DoubleSide,
    vertexShader:`attribute float aFade,aAlong;varying float vFade,vAlong;varying vec2 vGround;void main(){vFade=aFade;vAlong=aAlong;vGround=position.xz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`uniform float uTime,uWind,uRain,uVisibility;varying float vFade,vAlong;varying vec2 vGround;void main(){float strength=smoothstep(.12,.85,uWind);float flow=.38+.62*pow(.5+.5*sin(vAlong*10.-uTime*(2.+uWind*2.)),2.);float edge=1.-smoothstep(6.6,7.35,max(abs(vGround.x),abs(vGround.y)));gl_FragColor=vec4(.68,.83,.83,vFade*flow*edge*strength*(.78-.22*uRain)*uVisibility);}`});
  windMat.userData.trackingUniform=shared.visibility;
  const wind=new THREE.Mesh(windGeo,windMat);wind.name='overhead-wind-streams';wind.frustumCulled=false;group.add(wind);
  const drifting=new Float32Array(54*3),driftGeo=new THREE.BufferGeometry();driftGeo.setAttribute('position',new THREE.BufferAttribute(drifting,3).setUsage(THREE.DynamicDrawUsage));
  const drift=new THREE.Points(driftGeo,new THREE.PointsMaterial({color:0xe6c46d,size:.055,transparent:true,opacity:.45,depthWrite:false}));drift.name='windborne-pollen';drift.frustumCulled=false;group.add(drift);
  let quality='high';
  function setQuality(value){
    quality=value==='low'||value===0?'low':'high';
    rain.geometry.setDrawRange(0,(quality==='low'?144:samples.length)*2);beads.count=quality==='low'?36:60;
    ripples.count=quality==='low'?64:splashSamples.length;windGeo.setDrawRange(0,(quality==='low'?9:STREAM_COUNT)*STREAM_SEGMENTS*12);driftGeo.setDrawRange(0,quality==='low'?32:54);
  }
  setQuality('high');

  const edgeGeometry=new THREE.EdgesGeometry(geometry,28);
  const scanUniforms={uSweep:{value:-9},uStrength:{value:0},uVisibility:shared.visibility};
  const scanMat=new THREE.ShaderMaterial({uniforms:scanUniforms,transparent:true,depthWrite:false,
    vertexShader:`varying vec3 vLocal;void main(){vLocal=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader:`uniform float uSweep,uStrength,uVisibility;varying vec3 vLocal;void main(){float glow=exp(-pow((vLocal.z-uSweep)*1.8,2.));float trace=step(vLocal.z,uSweep)*.15;gl_FragColor=vec4(.91,.70,.27,(glow+trace)*uStrength*uVisibility);}`});
  scanMat.userData.trackingUniform=shared.visibility;
  const scan=new THREE.LineSegments(edgeGeometry,scanMat);scan.position.y=.007;scan.renderOrder=5;group.add(scan);

  const mistGeo=new THREE.PlaneGeometry(1,1);const mist=[];
  const mistCanvas=document.createElement('canvas');mistCanvas.width=128;mistCanvas.height=64;const ctx=mistCanvas.getContext('2d');
  const g=ctx.createRadialGradient(64,32,0,64,32,60);g.addColorStop(0,'rgba(242,247,239,.4)');g.addColorStop(1,'rgba(242,247,239,0)');ctx.scale(1,.5);ctx.fillStyle=g;ctx.fillRect(0,0,128,128);
  const mistTexture=new THREE.CanvasTexture(mistCanvas);
  for(let i=0;i<3;i++){const m=new THREE.Mesh(mistGeo,new THREE.MeshBasicMaterial({map:mistTexture,transparent:true,opacity:0,depthWrite:false,side:THREE.DoubleSide}));m.rotation.x=-Math.PI/2;m.position.set(-3+i*3,.8,-1+i*2);m.scale.set(5.5,3,1);group.add(m);mist.push(m);}
  const rainbowGeo=new THREE.BufferGeometry();const rainbowPos=[],rainbowCol=[];const colors=[0xe6a58f,0xe5ba83,0xe1cf91,0xa9c6a1,0x9ebdc5,0xaaa9ca];
  for(let j=0;j<6;j++)for(let i=0;i<56;i++){
    const a=i/56*Math.PI,b=(i+1)/56*Math.PI,r=3.0+j*.065;
    const vertices=[[Math.cos(a)*r,Math.sin(a)*r],[Math.cos(b)*r,Math.sin(b)*r],[Math.cos(a)*(r+.07),Math.sin(a)*(r+.07)],[Math.cos(b)*r,Math.sin(b)*r],[Math.cos(b)*(r+.07),Math.sin(b)*(r+.07)],[Math.cos(a)*(r+.07),Math.sin(a)*(r+.07)]];
    const color=new THREE.Color(colors[j]);vertices.forEach(([x,y])=>{rainbowPos.push(x,y,0);rainbowCol.push(color.r,color.g,color.b);});
  }
  rainbowGeo.setAttribute('position',new THREE.Float32BufferAttribute(rainbowPos,3));rainbowGeo.setAttribute('color',new THREE.Float32BufferAttribute(rainbowCol,3));
  const rainbow=new THREE.Mesh(rainbowGeo,new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,opacity:0,side:THREE.DoubleSide,depthWrite:false}));rainbow.position.set(-.8,1.1,4.3);rainbow.rotation.y=-.5;group.add(rainbow);

  let intro=0,introRequested=false,wetness=0,lastTime=0,lastWeather='sunny',fallbackAfterRain=0;
  function update(snapshot,dt){
    const t=snapshot.time||0,r=snapshot.weatherMix?.rain||0,w=snapshot.weatherMix?.wind||0;
    const elapsed=snapshot.paused?0:Math.max(0,Math.min(.15,dt*(snapshot.speed||1)));
    if(t<lastTime){wetness=0;fallbackAfterRain=0;lastWeather=snapshot.weather;if(!introRequested)intro=0;}
    introRequested=false;
    if(lastWeather==='rainy'&&snapshot.weather==='sunny')fallbackAfterRain=12;
    lastWeather=snapshot.weather;lastTime=t;
    fallbackAfterRain=Math.max(0,fallbackAfterRain-elapsed);
    let afterRain=snapshot.atmosphere?.afterRain;
    if(!Number.isFinite(afterRain))afterRain=fallbackAfterRain>0?Math.sin(Math.PI*(12-fallbackAfterRain)/12):0;
    afterRain=clamp(afterRain,0,1);
    shared.time.value=t;shared.rain.value=r;shared.wind.value=w;
    const dir=THREE.MathUtils.degToRad(snapshot.windDirection ?? snapshot.atmosphere?.windDirection ?? 0),dx=Math.cos(dir),dz=Math.sin(dir);
    const lw = snapshot.liveWeather;
    const rainMm = lw ? lw.rain_mm_h : r * 2.5;
    const rainIntensity = lw ? clamp(rainMm / 2.8, 0, 1) : r;
    const windMs = lw ? lw.wind_ms : w * 7.5;
    const windLevel = lw ? clamp(windMs / 8.5, 0, 1) : w;
    const cloudCover = lw ? clamp(lw.cloud_cover, 0, 1) : clamp(0.2 + r * 0.75 + w * 0.25, 0, 1);

    // Proportional cloud count: 0-1 wisps in clear sun, up to all 9 banks in heavy rain/overcast
    const cloudFactor = clamp(Math.max(cloudCover * 0.75, rainIntensity * 1.15), 0, 1);
    const targetClouds = cloudFactor * clouds.length;
    const gust = clamp((windLevel - .12) / .88, 0, 1) * (1 - rainIntensity * .75);

    for (let i = 0; i < clouds.length; i++) {
      const c = clouds[i], bank = CLOUD_BANKS[i];
      const presence = clamp(targetClouds - i, 0, 1);
      const size = bank.size * (0.62 + 0.45 * rainIntensity + 0.18 * cloudCover);
      c.visible = presence > 0.02;
      c.material.opacity = presence * (0.78 + 0.18 * rainIntensity);
      c.material.color
        .copy(cloudWhite)
        .lerp(cloudWind, clamp(cloudCover * 0.75 + gust * 0.35, 0, 1))
        .lerp(cloudRain, clamp(rainIntensity * 0.95 + cloudCover * 0.25, 0, 1));
      c.scale.set(size * (1 + .34 * gust), size * (1 - .18 * gust) * (1.05 + 0.2 * rainIntensity), size * (1 - .08 * gust));
      c.rotation.y = -dir;
      const travel = Math.sin(t * (.08 + .08 * windLevel) + i * 1.7) * (.16 + .42 * windLevel);
      c.position.set(bank.x + dx * travel, bank.y - rainIntensity * 0.55 + Math.sin(t * .11 + i) * .045, bank.z + dz * travel);
    }

    // Sun brightness + elevation from UV & time of day
    const uvNorm = lw ? clamp(lw.uv_index / 5.5, 0, 1) : clamp(snapshot.weatherMix?.sun ?? 1, 0, 1);
    const simHour = lw ? lw.sim_hour : 13;
    const sunArc = (simHour >= 6 && simHour <= 20) ? Math.sin(((simHour - 6) / 14) * Math.PI) : 0;
    const sunshine = clamp(uvNorm * (1 - rainIntensity * 0.85) * (1 - cloudCover * 0.45), 0, 1);
    sun.position.set(-5.2 + (simHour - 6) * 0.65, 4.8 + sunArc * 4.2, 4.8);
    sun.visible = sunshine > .03 && sunArc > 0.02;
    sunCore.material.opacity = .98 * sunshine;
    sunHalo.material.opacity = .18 * sunshine;
    sunRays.forEach((ray, i) => {
      ray.material.opacity = .82 * sunshine;
      ray.scale.setScalar(0.85 + sunshine * 0.35 + Math.sin(t * .8 + i) * .045);
    });

    // Scale active raindrop count, speed, streak length, slant, beads, and ripples with rainfall
    const maxDrops = quality === 'low' ? 144 : samples.length;
    const activeDrops = rainIntensity > 0.02 ? Math.max(12, Math.round(maxDrops * Math.pow(rainIntensity, 0.75))) : 0;
    const maxBeads = quality === 'low' ? 36 : 60;
    const maxRipples = quality === 'low' ? 64 : splashSamples.length;

    rain.visible = activeDrops > 0;
    rain.geometry.setDrawRange(0, activeDrops * 2);
    rain.material.opacity = clamp(0.28 + 0.62 * rainIntensity, 0, 0.92);

    beads.visible = rainIntensity > 0.04;
    beads.count = Math.round(maxBeads * rainIntensity);
    beadMat.opacity = 0.25 + 0.55 * rainIntensity;

    ripples.visible = rainIntensity > 0.03;
    ripples.count = Math.round(maxRipples * rainIntensity);
    rippleMat.opacity = 0.22 + 0.48 * rainIntensity;

    const fallSpeed = 0.55 + 0.75 * rainIntensity;
    const streakLen = 0.16 + 0.32 * rainIntensity;
    const slantAmt = windLevel * (0.35 + 0.55 * rainIntensity);

    for (let i = 0; i < activeDrops; i++) {
      const p = samples[i], bank = CLOUD_BANKS[p.cloudIndex], cloud = clouds[p.cloudIndex];
      const k = i * 6;
      if (!cloud.visible) {
        drops[k] = drops[k+1] = drops[k+2] = drops[k+3] = drops[k+4] = drops[k+5] = -999;
        continue;
      }
      const u = (t * (fallSpeed + rand(i + 39) * .28) + rand(i + 31)) % 1, fall = 1 - u;
      const top = cloud.position.y - .38 * cloud.scale.y;
      const ox = clamp(p.x - bank.x, -1.35, 1.35), oz = clamp(p.z - bank.z, -.85, .85);
      const startX = cloud.position.x + ox - dx * slantAmt, startZ = cloud.position.z + oz - dz * slantAmt;
      const y = p.y + .012 + fall * (top - p.y - .012);
      const tail = Math.min(1, u + (streakLen + rand(i + 40) * .18) / Math.max(0.5, top - p.y));
      drops[k] = p.x + (startX - p.x) * fall;
      drops[k+1] = y;
      drops[k+2] = p.z + (startZ - p.z) * fall;
      drops[k+3] = p.x + (startX - p.x) * (1 - tail);
      drops[k+4] = Math.max(p.y + .012, p.y + .012 + (1 - tail) * (top - p.y - .012));
      drops[k+5] = p.z + (startZ - p.z) * (1 - tail);
      if (i < beads.count) {
        pos.set(drops[k], y, drops[k+2]);
        const height = Math.min(.05 + rainIntensity * .06 + rand(i + 87) * .04, Math.max(0, y - p.y - .012));
        scale.set(.022 + rainIntensity * .014, height, .022 + rainIntensity * .014);
        quat.identity(); mat4.compose(pos, quat, scale); beads.setMatrixAt(i, mat4);
      }
    }
    for (let i = 0; i < ripples.count; i++) {
      const p = splashSamples[i], sourceIndex = splashIndices[i];
      const u = (t * (fallSpeed + rand(sourceIndex + 39) * .28) + rand(sourceIndex + 31)) % 1;
      const life = u / .24, diameter = life < 1 ? (.025 + life * (.22 + rainIntensity * .18)) : 0;
      pos.set(p.x, p.y + .018, p.z); quat.setFromUnitVectors(planeNormal, p.normal); scale.set(diameter, diameter, 1);
      mat4.compose(pos, quat, scale); ripples.setMatrixAt(i, mat4);
    }
    dropGeo.attributes.position.needsUpdate = true;
    beads.instanceMatrix.needsUpdate = true;
    ripples.instanceMatrix.needsUpdate = true;
    wetness = THREE.MathUtils.damp(wetness, rainIntensity, rainIntensity > .1 ? .4 : .12, elapsed);
    water.visible = wetness > .02; waterMat.opacity = wetness * .28;
        
    const activeStreams=quality==='low'?9:STREAM_COUNT;
    for(let line=0;line<activeStreams;line++){
      const travel=(rand(line+58)-.5)*5.2+Math.sin(t*(.13+w*.08)+line*1.43)*.9,perpendicular=(rand(line+51)-.5)*10.8;
      const baseHeight=line%3===0?3.7+rand(line+52)*1.2:1.15+rand(line+52)*1.5,length=3.6+rand(line+53)*2.0;
      for(let k=0;k<STREAM_SEGMENTS;k++){
        const f=k/STREAM_SEGMENTS,g=(k+1)/STREAM_SEGMENTS,alongA=travel+(f-.5)*length,alongB=travel+(g-.5)*length;
        const curveA=perpendicular+Math.sin(f*Math.PI*1.8+line)*(.22+.20*gust),curveB=perpendicular+Math.sin(g*Math.PI*1.8+line)*(.22+.20*gust);
        const ax=alongA*dx-curveA*dz,ay=baseHeight+Math.sin(f*Math.PI*1.4+line)*.16,az=alongA*dz+curveA*dx;
        const bx=alongB*dx-curveB*dz,by=baseHeight+Math.sin(g*Math.PI*1.4+line)*.16,bz=alongB*dz+curveB*dx,width=.020+rand(line+57)*.012;
        const index=(line*STREAM_SEGMENTS+k)*36;
        for(let cross=0;cross<2;cross++){
          const ox=cross===0?-dz*width:0,oy=cross===1?width:0,oz=cross===0?dx*width:0,j=index+cross*18;
          windVertices[j]=ax-ox;windVertices[j+1]=ay-oy;windVertices[j+2]=az-oz;
          windVertices[j+3]=ax+ox;windVertices[j+4]=ay+oy;windVertices[j+5]=az+oz;
          windVertices[j+6]=bx-ox;windVertices[j+7]=by-oy;windVertices[j+8]=bz-oz;
          windVertices[j+9]=bx-ox;windVertices[j+10]=by-oy;windVertices[j+11]=bz-oz;
          windVertices[j+12]=ax+ox;windVertices[j+13]=ay+oy;windVertices[j+14]=az+oz;
          windVertices[j+15]=bx+ox;windVertices[j+16]=by+oy;windVertices[j+17]=bz+oz;
        }
      }
    }
    wind.visible=w>.12;windGeo.attributes.position.needsUpdate=true;

    drift.visible=w>.15&&r<.6;drift.material.opacity=.44*w*(1-r);
    for(let i=0;i<54;i++){
      const perp=(rand(i+72)-.5)*11.6,reach=Math.sqrt(6.8*6.8-perp*perp),along=((t*(.5+w)+rand(i+71)*reach*2)%(reach*2))-reach;
      drifting[i*3]=along*dx-perp*dz;drifting[i*3+1]=.9+rand(i+73)*1.8+Math.sin(t+i)*.06;drifting[i*3+2]=along*dz+perp*dx;
    }driftGeo.attributes.position.needsUpdate=true;
    intro=Math.max(0,intro-(snapshot.paused?0:dt));scan.visible=intro>0;scanUniforms.uSweep.value=-8+(1-intro/SWEEP_SECONDS)*17;scanUniforms.uStrength.value=Math.min(1,intro*.8/(SWEEP_SECONDS/3.3));
    rainbow.visible=afterRain>.01;rainbow.material.opacity=afterRain*.36;
    mist.forEach((m,i)=>{m.visible=afterRain>.01;m.material.opacity=afterRain*.28;m.position.x=-3+i*3+Math.sin(t*.17+i)*.5;});
  }
  function setVisibility(alpha){shared.visibility.value=clamp(alpha,0,1);}
  function playIntro(){intro=SWEEP_SECONDS;introRequested=true;}
  const bounds=new THREE.Box3().setFromPoints(framingPoints.map(p=>new THREE.Vector3(p.x,p.y,p.z)));
  return {group,update,playIntro,setVisibility,surface,setQuality,framingPoints,
    bounds:{min:{x:bounds.min.x,y:0,z:bounds.min.z},max:{x:bounds.max.x,y:bounds.max.y,z:bounds.max.z}},
    stats:{cloudBanks:clouds.length,cloudTriangles:clouds.reduce((sum,c)=>sum+c.geometry.attributes.position.count/3,0),rainDrops:samples.length,rainBeads:beads.instanceMatrix.count,rippleInstances:splashSamples.length,puddleInstances:water.instanceMatrix.count,windStreams:STREAM_COUNT,windTriangles:windVertices.length/9,driftParticles:drifting.length/3,shadowMaps:1}};
}
