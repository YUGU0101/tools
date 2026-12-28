const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const src=fs.readFileSync(__dirname+'/../renderer/app.js','utf8');
const ctx=vm.createContext({card:{},escapeHtml:String,displayPrimary:'Example',displaySub:'Example',displayTitle:'Example',displayUser:'User',initial:'E',inBatch:false,isMatched:true,eyeOpenSvg:''});
vm.runInContext(src.slice(src.indexOf('function isTotpOnlyAccount'),src.indexOf('function createTotpRowElement')),ctx);
for(const [acc,only] of [[{hasTotp:true},true],[{totpSecret:'dummy',username:' '},true],[{hasTotp:true,hasPassword:true},false],[{hasTotp:true,username:'user',domain:'example.org'},false],[{hasTotp:true,username:'user',category:'2FA',password:''},true],[{hasTotp:true,username:'user',category:'2FA',hasPassword:true},false],[{hasTotp:true,username:'user',category:'other',url:'',domain:''},true],[{hasTotp:true,password:'password'},false],[{},false]]){
 ctx.acc=acc;ctx.codeOnly=ctx.isTotpOnlyAccount(acc);assert.equal(ctx.codeOnly,only);
 for(const m of src.matchAll(/const codeOnly = isTotpOnlyAccount\(acc\);/g)){
 const start=src.indexOf('card.innerHTML =',m.index);
 const end=src.indexOf('\n    if (!codeOnly)',start);
 const alt=src.indexOf('\n      if (inBatch) {',start);
 const code=src.slice(start,[end,alt].filter(v=>v>0).sort((a,b)=>a-b)[0]).trim();
 vm.runInContext(code,ctx);
 assert.equal(ctx.card.innerHTML.includes('data-act="copy-pass"'),!only);
 assert.equal(ctx.card.innerHTML.includes('data-act="fill-submit"'),!only);
 assert.ok(ctx.card.innerHTML.includes('Example'));
 }
}

const imported={title:'Example',username:'work@example.org',category:'2FA',hasTotp:true,hasPassword:false,url:'',domain:''};
assert.equal(ctx.totpCardTitle(imported,'fallback'),'Example · work@example.org');
assert.equal(ctx.totpCardTitle({...imported,title:imported.username},'fallback'),imported.username);
assert.equal(ctx.totpCardTitle({...imported,hasPassword:true},'normal'),'normal');
