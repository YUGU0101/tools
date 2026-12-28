const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(__dirname+'/../webview-preload.js','utf8');
const events={},sent=[],doc={addEventListener(k,f){events[k]=f}};
const ctx={doc,document:{},window:{location:{href:'https://example.org'}},ipcRenderer:{sendToHost:(k,v)=>sent.push(v)},isVisible:e=>!e.hidden,isOtpOrCaptchaField:()=>false,findLoginFields:()=>({}),getRememberedOriginUsername:()=>'',isMaskedPlaceholderPassword:()=>false};
const start=src.indexOf("  doc.addEventListener('input', e =>");
vm.runInNewContext('const editedPasswords=new WeakSet();'+src.slice(src.indexOf('function emitCapturedCredentials'),src.indexOf('function attachListenersToDoc'))+src.slice(start,src.indexOf('  //',start)),ctx);
const form={tagName:'FORM',querySelectorAll:()=>[pw]},pw={form,type:'password',tagName:'INPUT',value:'test'};
const send=(k,target)=>events[k]({target,isTrusted:true});
send('submit',form);send('input',pw);send('submit',{tagName:'FORM',querySelectorAll:()=>[]});
const button={form,innerText:'save',closest(){return this}};
send('click',button);assert.equal(sent.length,0);
button.innerText='Login';send('click',button);send('submit',form);assert.equal(sent.length,1);
pw.hidden=true;send('input',pw);send('submit',form);assert.equal(sent.length,1);
pw.hidden=false;pw.value='changed';send('input',pw);send('submit',form);assert.equal(sent.length,2);
assert.ok(!src.includes('lastTypedPassword'));
const ui=fs.readFileSync(__dirname+'/../renderer/app.js','utf8');
const r={crypto:require('crypto').webcrypto,TextEncoder,URL,state:{settings:{autoSavePrompt:true},activeTabId:1},api:{checkCapturedCredential:async()=>({action:'save'})},extractDomainLabel:()=>'',els:{saveBannerPw:{},saveBanner:{classList:{add(){}}}}};
vm.runInNewContext(ui.slice(ui.indexOf('const quietSavePrompts'),ui.indexOf('  const bannerEyeOpenSvg'))+'}\n'+ui.slice(ui.indexOf('  const dismissSaveBanner ='),ui.indexOf('  els.btnBannerDismiss.addEventListener'))+'globalThis.dismiss=dismissSaveBanner;',r);
(async()=>{const check=p=>r.handleCredentialsCaptured({url:'https://example.org',username:'a',password:p},{id:1});await check('first');assert.ok(r.state.pendingCapture);r.dismiss();await check('first');assert.equal(r.state.pendingCapture,null);await check('second');assert.ok(r.state.pendingCapture);console.log('prompt checks passed')})()
