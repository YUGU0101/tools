const vm=require('vm'),assert=require('node:assert/strict'),fs=require('fs');
const src=fs.readFileSync(__dirname+'/../renderer/app.js','utf8');
for (const width of [240,460,960]){
let frame,overflow=false,resize;
const button=()=>({get offsetWidth(){return overflow?24:0},addEventListener(k,f){this[k]=f}});
const prev=button(),next=button(),rail={classList:{toggle(k,v){overflow=v}}};
const strip={scrollLeft:0,scrollWidth:60*155,get clientWidth(){return width-(overflow?48:0)},getBoundingClientRect(){return {left:0,right:this.clientWidth}},querySelector(){return {getBoundingClientRect:()=>({left:this.scrollWidth-155-this.scrollLeft,right:this.scrollWidth-this.scrollLeft})}},addEventListener(k,f){this[k]=f},scrollBy({left}){this.scrollLeft+=left}};
const ctx={els:{tabsContainer:strip},state:{activeTabId:60},$:k=>({'tab-rail':rail,'rail-prev':prev,'rail-next':next})[k],requestAnimationFrame:f=>{frame=f;return 1},ResizeObserver:class{constructor(f){resize=f}observe(){}}};
vm.runInNewContext(src.slice(src.indexOf('function bindTabRail()'),src.indexOf('function renderTabs()'))+'bindTabRail()',ctx);
frame();assert.ok(overflow&&next.disabled&&!prev.disabled);const end=strip.scrollLeft;
strip.wheel({deltaX:0,deltaY:-100,preventDefault(){}});strip.refreshRail();frame();assert.equal(strip.scrollLeft,end-100);
prev.click();assert.ok(strip.scrollLeft<end-100);
strip.scrollLeft=0;strip.scrollWidth=155;resize();frame();assert.ok(!overflow);
}
console.log('Tab rail passed');
