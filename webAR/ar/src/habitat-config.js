// Distances are maquette units, not mapped metres in the real park.
// Interactive planting is limited to the two ground-level garden sites.
export const PATCHES = Object.freeze([
  Object.freeze({id:'west',label:'Daisy meadow',speciesName:'Daisy',x:-3.8,z:-4.5,baseY:.6,landingY:1.45,active:true,type:'meadow',description:'Open daisy faces make a bright feeding stop beside the printed stadium.'}),
  Object.freeze({id:'east',label:'Lavender corner',speciesName:'Lavender',x:4.5,z:2.2,baseY:.6,landingY:1.45,active:true,type:'wild',description:'Purple lavender spikes rise through an informal corner of grass and leaves.'}),
]);

export const PATCH_BY_ID = Object.freeze(Object.fromEntries(PATCHES.map(p=>[p.id,p])));
