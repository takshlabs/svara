import {closeSync,fsyncSync,openSync,readFileSync,renameSync,unlinkSync,writeSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {digest} from '../licensing/access.mjs';

const notices = new Map([
 ['invalid', 'Check your access code and try again.'],
 ['used', 'This access code is active on another installation.'],
 ['revoked', 'This access code is inactive. Contact the pilot team.'],
]);
const backupButton = '<p>Save a library backup. Import it when you set up the next version of Srāva.</p><button id="save-library">Save library backup</button><output id="backup-status" role="status"></output>';

// Messages are fixed strings from this module. Nothing from the network is rendered into the page.
const codeForm = (message, label) => `<form id="license-form"><label for="invite">${label}</label><input required id="invite" autocomplete="off" spellcheck="false" maxlength="36"><button>Activate</button><output role="status">${message}</output></form>`;
function licensePage(message, expired, activated, retry) {
 const removal = process.platform === 'win32'
  ? 'Close Srāva. Open Settings, then Apps, then Installed apps. Select Uninstall for Srāva Pilot.'
  : 'Quit Srāva. Move Svara Pilot to the Trash.';
 // A tester can receive a new code for a later pilot round, so the expiry screen still accepts one.
 const content = expired
  ? `<h1>Your trial has ended</h1>${backupButton}<h2>Remove this version</h2><p>${removal}</p><h2>Have a new access code?</h2>${codeForm(message === 'expired' ? '' : message, 'New access code')}`
  : `<h1>Activate Srāva Pilot</h1><p>Enter the access code you used to download Srāva. Your seven days start when you activate. Stay online while you use Svara.</p>
${codeForm(message, 'Access code')}${activated ? backupButton : ''}`;
 return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Srāva Pilot</title>
<style>body{background:#090D21;color:#C2F2FA;display:grid;place-items:center;min-height:100vh;margin:0;font:16px/1.45 system-ui}main{box-sizing:border-box;width:min(100%,465px);padding:24px 32px}h1{font-size:28px;line-height:1.15;margin:10px 0}h2{font-size:18px;margin:20px 0 0}p{color:#AAB8D5;margin:10px 0}form{margin-top:16px}input,button{display:block;width:100%;box-sizing:border-box;font:inherit;padding:9px 12px;border-radius:8px;border:1px solid #7183A7;background:#131726;color:inherit;margin:6px 0 10px}input:focus-visible,button:focus-visible{outline:2px solid #C2F2FA;outline-offset:2px}button{background:#C2F2FA;color:#010554;cursor:pointer}output{color:#FFA083}</style>
<main data-license-screen${retry ? ' data-retry' : ''}><img src="/logo.svg" width="42" height="42" alt="">${content}</main><script src="/trial.js"></script></html>`;
}

const script=`(()=>{
const form=document.querySelector('#license-form');
const save=document.querySelector('#save-library');
async function check(code){return fetch('/trial',{method:'POST',headers:{'x-taal':'1'},body:JSON.stringify({code}),signal:AbortSignal.timeout(9500)}).then(r=>r.json())}
if(save)save.onclick=async()=>{
  const status=document.querySelector('#backup-status');
  save.disabled=true;status.textContent='Preparing backup…';
  try{
    const res=await fetch('/library-backup',{method:'POST',headers:{'x-taal':'1'}});
    const result=await res.json();
    if(!res.ok)throw Error(result.error);
    const link=document.createElement('a');
    link.href=result.url;link.download='Svara-Library.svara';link.click();
    status.textContent='';
  }catch{status.textContent='Could not prepare the backup. Try again.'}
  finally{save.disabled=false}
};
if(form)form.onsubmit=async e=>{
  e.preventDefault();
  const button=form.querySelector('button');button.disabled=true;
  try{
    const data=await check(document.querySelector('#invite').value.trim().toLowerCase());
    if(data.active||data.message==='expired')return location.reload();
    form.querySelector('output').textContent=data.message;
  }catch{form.querySelector('output').textContent='Reconnect and try again.'}
  finally{button.disabled=false}
};
const screen=document.querySelector('[data-license-screen]');
if(screen){
  // After a connection problem, reconnect on its own with the saved code.
  if(screen.hasAttribute('data-retry'))setInterval(async()=>{
    if(document.hidden||form?.querySelector('button')?.disabled)return;
    try{if((await check()).active)location.reload()}catch{}
  },10000);
  return;
}
let timer, deadline, checking=false, closed=false;
function closeStudio(){
  if(closed)return;
  closed=true;
  document.querySelectorAll('audio,video').forEach(el=>el.pause());
  location.replace('/');
}
async function verify(){
  if(checking||closed)return;
  checking=true;clearTimeout(timer);
  try{
    const {active,left,final,retry}=await check();
    if(active&&left>0){
      if(final){clearTimeout(deadline);deadline=setTimeout(closeStudio,left)}
      // A failed renewal keeps the current lease. Try again soon instead of closing the studio.
      timer=setTimeout(verify,Math.min(left,retry?3000:10000));return;
    }
  }catch{
    // The local service did not answer in time. Keep the studio and ask again.
    timer=setTimeout(verify,3000);return;
  }finally{checking=false}
  closeStudio();
}
window.addEventListener('pageshow',verify);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)verify()});
})();`;

// A failed check that says nothing about the code: offline, timed out, or a service error.
const TRANSIENT = 'Cannot verify your trial. Check your internet connection. Srāva reconnects on its own.';
let state,ui,until=0,wall=0,expires=0,renewAt=0,onExpired,ended=false;
const pending=new Map();
const streams=new Set();
function remaining(){return Math.min(until-performance.now(),wall-Date.now())}
// The saved deadline comes from the invite service. It decides on its own only when the service cannot answer.
function locallyExpired(){
 return !!state?.code && (state.deadline > 0 && Date.now() >= state.deadline ||
   expires > 0 && performance.now() >= expires);
}
// Stop serving the studio until the next successful check. The verified interface stays in memory.
function suspend(){
 until=wall=0;
 for(const res of streams)res.destroy();
}
function lock(){
 ui=null;
 suspend();
}
function endTrial(){
 lock();
 if(ended)return;
 ended=true;
 onExpired?.();
}
setInterval(()=>{
 if(ui && remaining()>0 && locallyExpired())suspend();
 else if(ui && remaining()<=0)suspend();
},250).unref();

function writeAtomic(file,value){
 const temp=file+'.'+randomUUID()+'.tmp';
 try{
  const fd=openSync(temp,'wx',0o600);
  try{writeSync(fd,JSON.stringify(value));fsyncSync(fd)}finally{closeSync(fd)}
  renameSync(temp,file);
 }catch(error){
  try{unlinkSync(temp)}catch{}
  throw error;
 }
}
const deviceId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function load(file){
 if(state)return;
 let text;
 try{text=readFileSync(file,'utf8')}
 catch(error){if(error.code!=='ENOENT')throw error}
 if(text!==undefined){
  try{
   const parsed=JSON.parse(text);
   if(parsed && typeof parsed==='object' && deviceId.test(parsed.device)){state=parsed;return}
  }catch{}
  // A torn or edited file must not block the studio or the backup. Keep the device so the code still matches.
  const device=text.match(/"device"\s*:\s*"([0-9a-f-]{36})"/i)?.[1];
  try{renameSync(file,file+'.corrupt-'+Date.now())}catch{}
  state={device:deviceId.test(device??'')?device:randomUUID()};
 }else state={device:randomUUID()};
 try{writeAtomic(file,state)}catch(error){console.error('Cannot save the trial state:',error.message)}
}
function saveState(file,values){
 state={...state,...values};
 // Keep the session working if the disk write fails. The next check saves again.
 try{writeAtomic(file,state)}catch(error){console.error('Cannot save the trial state:',error.message)}
}
async function validate(file,input){
 const switching=!!input && input!==state.code;
 if(!switching && ui && remaining()>0 && performance.now()<renewAt && !locallyExpired())return;
 if(!TRIAL_URL)return 'This build is not connected to the invite service.';
 if(!input&&!state.code)return '';
 const start=performance.now(),stamp=Date.now(),loadUi=!ui;
 let response;
 try{
  response=await fetch(TRIAL_URL+'/check',{method:'POST',redirect:'error',headers:{'content-type':'application/json'},
   body:JSON.stringify({device:state.device,code:input||state.code,load:loadUi,version:TRIAL_VERSION}),
   signal:AbortSignal.timeout(8000)});
 }catch{
  // Offline: only the saved, service-issued deadline can end the trial.
  return !switching && locallyExpired() ? 'expired' : TRANSIENT;
 }
 if(response.status===403){
  const {status}=await response.json().catch(()=>({}));
  if(status==='expired' && state.code && !switching){
   saveState(file,{deadline:Math.min(state.deadline||Infinity,Date.now())});
   return 'expired';
  }
  if(status==='expired')return 'This license code has expired.';
  if(!switching)lock();
  return notices.get(status) ?? notices.get('invalid');
 }
 if(response.status===409)return 'Ask for the updated trial build.';
 if(!response.ok)return !switching && locallyExpired() ? 'expired' : TRANSIENT;
 let data;
 try{data=await response.json()}catch{return TRANSIENT}
 const lifetime=data.expires-data.now;
 const lease=Math.min(60000,lifetime);
 if(!Number.isSafeInteger(lifetime)||lease<=0)return TRANSIENT;
 if(loadUi && (typeof data.ui!=='string'||await digest(data.ui)!==TRIAL_VERSION))return TRANSIENT;
 if(switching){
  // A new code starts its own seven days. Nothing from the previous code carries over.
  expires=0;ended=false;
 }
 // Save the service's deadline in local time. A clock that was wrong at an earlier check cannot shorten the trial.
 const deadline=stamp+lifetime;
 if(input || deadline!==state.deadline)saveState(file,{code:input||state.code,deadline});
 expires=Math.min(expires||Infinity,start+lifetime);
 until=start+lease;wall=stamp+lease;renewAt=start+lease/2;ui??=data.ui;
 ended=false;
}
function check(file,input){
 // Requests with different codes must not share one answer.
 const key=input??'';
 if(!pending.has(key))pending.set(key,validate(file,input)
  .catch((error)=>{console.error('Trial check failed:',error?.message);return TRANSIENT})
  .finally(()=>pending.delete(key)));
 return pending.get(key);
}
export async function trialGate(req,res,path,root,body,stopWork){
 function send(type,text,status=200){res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'});res.end(text);return true}
 if(path==='/trial.js')return send('text/javascript',script);
 if(path==='/logo.svg' && req.method==='GET')return false;
 const file=join(root,'trial.json');
 load(file);
 onExpired=stopWork;
 if(path==='/library-backup' && state.code)return false;
 const isCheck=path==='/trial' && req.method==='POST' && req.headers['x-taal']==='1';
 if(isCheck||path==='/'){
  const raw=isCheck?(await body(req))?.code:null;
  const input=typeof raw==='string' && raw ? raw : null;
  const message=await check(file,input);
  if(message==='expired')endTrial();
  const live=!!ui && remaining()>0;
  if(isCheck)return send('application/json',JSON.stringify({active:live,left:remaining(),final:expires-until<=1,retry:message===TRANSIENT,message:message||''}));
  if(!live)return send('text/html',licensePage(state.code ? message || '' : '',message==='expired',!!state.code,message===TRANSIENT));
 }
 if(!ui||remaining()<=0)return send('application/json','{"error":"Trial inactive"}',403);
 if(path==='/app.js')return send('text/javascript',ui);
 streams.add(res);res.once('close',()=>streams.delete(res));
 return false;
}
