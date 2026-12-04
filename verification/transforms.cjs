const assert=require('assert');
const T=require('../background-transform.js');
const error=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
let cases=0,maxError=0;
for(const horizontal of [true,false]) for(const angle of [0,.1,-.2]) {
 const p={x:300,y:600},q=horizontal?{x:1100,y:530}:{x:340,y:100};
 const f={x:2,y:-1},g=horizontal?{x:147,y:-5}:{x:0,y:-146};
 const m=T.registerWithoutRotation(p,q,f,g,angle,horizontal);assert(T.valid(m));
 for(const [src,dst] of [[p,f],[q,g]]) {const e=error(T.apply(m,src),dst);assert(e<1e-9);maxError=Math.max(maxError,e);cases++;}
 const inv=T.inverse(m);assert(error(T.apply(inv,T.apply(m,p)),p)<1e-9);
}
for(const theta of [0,.7,Math.PI,-1.5]) {
 const p={x:100,y:400},q={x:100+300*Math.cos(theta),y:400+300*Math.sin(theta)};
 const m=T.registerSimilarity(p,q,{x:7,y:600},{x:5,y:120});assert(T.valid(m));
 assert(error(T.apply(m,p),{x:7,y:600})<1e-9);assert(error(T.apply(m,q),{x:5,y:120})<1e-9);cases++;
}
assert.equal(T.registerWithoutRotation({x:0,y:0},{x:0,y:1},{x:0,y:0},{x:1,y:0},0,true),null);
assert.equal(T.inverse([0,0,0,0,0,0]),null);
console.log(JSON.stringify({cases,maxError,pass:true}));
