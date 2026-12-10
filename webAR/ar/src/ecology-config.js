// Flower geometry is illustrative, not a species key.
export const FLOWER_SPECIES = Object.freeze([
  Object.freeze({id:'daisy',name:'Daisy',colour:0xf6edcf,height:.34}),
  Object.freeze({id:'buttercup',name:'Buttercup',colour:0xe8c259,height:.30}),
  Object.freeze({id:'lavender',name:'Lavender',colour:0xa493c5,height:.65}),
  Object.freeze({id:'foxglove',name:'Foxglove',colour:0xd2a1b7,height:.63}),
]);
// Centres and 12 points at radius .65 were checked against the STL; positions stay on the y=.6 ground plane.
const sites = [
  [6.4,-6.7,'Northeast daisies',0],[-5.6,6.5,'Riverside buttercups',1],[1.2,-6.3,'North lavender',2],
  [1.2,5.3,'South foxgloves',3],[-4.8,2.5,'Waterside buttercups',1],[4.8,6.1,'Southeast daisies',0],
  [-1.6,-1.5,'Lavender pocket',2],[4.8,-.7,'Stadium foxgloves',3],[-2.8,5.7,'Southwest daisies',0],[4,-5.5,'North buttercups',1],
];
export const ECO_PATCHES = Object.freeze(sites.map(([x,z,label,species],i)=>Object.freeze({
  id:`eco-${i}`,label,x,z,baseY:.6,landingY:species===2?1.18:1.08,
  active:true,type:'ambient',ambient:true,species,speciesName:FLOWER_SPECIES[species].name,radius:.62,
  description:`An illustrative ${FLOWER_SPECIES[species].name.toLowerCase()} patch growing on the printed ground. Its soft glow shows available nectar.`,
})));
export const ECO_BY_ID=Object.freeze(Object.fromEntries(ECO_PATCHES.map(p=>[p.id,p])));
