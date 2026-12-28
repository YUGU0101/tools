const vm=require('vm'),assert=require('node:assert/strict'),fs=require('fs');
const code=fs.readFileSync(__dirname+'/../webview-preload.js','utf8').split('// ORBIT workload assistant')[1];
for(const [hours,old,want,manual] of [['8','0','8'],['7.5','','7.5'],['8','3','3'],['25','0','0'],['abc','0','0'],['8','0','0',true],['0','0','0']]){
let tick,events=[];
class Input{set value(v){this.v=v}get value(){return this.v}}
const w={HTMLInputElement:Input,Event,addEventListener(){},getComputedStyle(){return {visibility:'visible'}}};w.top=w;
function doc(){return {body:{},defaultView:w,addEventListener(t,f){this[t]=f}}}
const d=doc(),child=doc(),visible={getClientRects:()=>[1]};
const input=Object.assign(new Input(),visible,{ownerDocument:child,tagName:'INPUT',type:'text',value:old,validity:{valid:true},dispatchEvent:e=>events.push(e.type),parentElement:{innerText:'工作量(小时) '+hours+' 核算工作量（默认合计）',querySelectorAll:()=>[input]}});
child.querySelectorAll=s=>s==='input,textarea'?[input]:[];
d.querySelectorAll=s=>s==='iframe,frame'?[{...visible,ownerDocument:d,contentDocument:child}]:[];
vm.runInNewContext(code,{window:w,document:d,location:{origin:'http://192.0.0.48:8018'},setInterval:f=>tick=f,clearInterval:()=>tick=null});
d.click({isTrusted:true,target:{closest:()=>null,textContent:'设置核算工作量'}});
if(manual)child.input({isTrusted:true});
for(let j=0;j<6;j++)tick?.();
assert.equal(input.value,want);assert.deepEqual(events,want===old?[]:['input','change']);
}
console.log('7 passed')

