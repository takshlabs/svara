import {readFileSync,renameSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {digest} from '../licensing/access.mjs';

const notices = new Map([
 ['invalid', 'Check your access code and try again.'],
 ['used', 'This access code is active on another installation.'],
 ['revoked', 'This access code is inactive. Contact the pilot team.'],
]);
const backupButton = '<p>Save a library backup. Import it when you set up the next version of Svara.</p><button id="save-library">Save library backup</button><output id="backup-status" role="status"></output>';

function licensePage(message, expired, activated) {
 const removal = process.platform === 'win32'
  ? 'Close Svara. Open Settings, then Apps, then Installed apps. Select Uninstall for Svara Pilot.'
  : 'Quit Svara. Move Svara Pilot to the Trash.';
 const content = expired
  ? `<h1>Your trial has ended</h1>${backupButton}<h2>Remove this version</h2><p>${removal}</p>`
  : `<h1>Activate Svara Pilot</h1><p>Enter the access code you used to download Svara. Your seven days start when you activate. Stay online while you use Svara.</p>
<form id="license-form"><label for="invite">Access code</label><input required id="invite" autocomplete="off" spellcheck="false" maxlength="36"><button>Activate</button><output role="status">${message}</output></form>${activated ? backupButton : ''}`;
 return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Svara Pilot</title>
<style>body{background:#101012;color:#f5f3ee;display:grid;place-items:center;min-height:100vh;margin:0;font:16px/1.45 system-ui}main{box-sizing:border-box;width:min(100%,465px);padding:24px 32px}h1{font-size:28px;line-height:1.15;margin:10px 0}h2{font-size:18px;margin:20px 0 0}p{color:#cbc9c5;margin:10px 0}form{margin-top:16px}input,button{display:block;width:100%;box-sizing:border-box;font:inherit;padding:9px 12px;border-radius:8px;border:1px solid #555;background:#18181b;color:inherit;margin:6px 0 10px}input:focus-visible,button:focus-visible{outline:2px solid #f5f3ee;outline-offset:2px}button{background:#f5f3ee;color:#171719;cursor:pointer}output{color:#ffbfad}</style>
<main data-license-screen><img src="/logo.svg" width="42" height="42" alt="">${content}</main><script src="/trial.js"></script></html>`;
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
if(document.querySelector('[data-license-screen]'))return;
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
    const {active,left,final}=await check();
    if(active&&left>0){
      if(final){clearTimeout(deadline);deadline=setTimeout(closeStudio,left)}
      timer=setTimeout(verify,Math.min(left,10000));return;
    }
  }catch{}finally{checking=false}
  closeStudio();
}
window.addEventListener('pageshow',verify);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)verify()});
})();`;

let state,ui,until=0,wall=0,expires=0,renewAt=0,pending,onExpired,ended=false;
const streams=new Set();
function remaining(){return Math.min(until-performance.now(),wall-Date.now())}
function expired(){
 return !!state?.code && (state.deadline > 0 && Date.now() >= state.deadline ||
   expires > 0 && performance.now() >= expires);
}
function lock(){
 ui=null;until=wall=0;
 for(const res of streams)res.destroy();
}
function endTrial(){
 if(ended)return;
 ended=true;
 lock();
 onExpired?.();
}
setInterval(()=>{
 if(expired())endTrial();
 else if(ui && remaining()<=0)lock();
},250).unref();

function load(file){
 if(state)return;
 try{state=JSON.parse(readFileSync(file,'utf8'))}
 catch(error){
  if(error.code!=='ENOENT')throw error;
  const fresh={device:randomUUID()};
  writeFileSync(file,JSON.stringify(fresh),{mode:0o600,flag:'wx'});
  state=fresh;
 }
}
function saveState(file,values){
 const temp=file+'.'+randomUUID()+'.tmp';
 const next={...state,...values};
 writeFileSync(temp,JSON.stringify(next),{mode:0o600,flag:'wx'});
 renameSync(temp,file);
 state=next;
}
async function validate(file,input){
 if(expired())return 'expired';
 if(ui && remaining()>0 && performance.now()<renewAt)return;
 if(!TRIAL_URL)return 'This build is not connected to the invite service.';
 if(!input&&!state.code)return '';
 const start=performance.now(),stamp=Date.now(),loadUi=!ui;
 const response=await fetch(TRIAL_URL+'/check',{method:'POST',redirect:'error',headers:{'content-type':'application/json'},
  body:JSON.stringify({device:state.device,code:input||state.code,load:loadUi,version:TRIAL_VERSION}),
  signal:AbortSignal.timeout(8000)});
 if(response.status===403){
  const {status}=await response.json();
  if(status==='expired' && state.code && (!input || input===state.code)){
   saveState(file,{deadline:Date.now()});
   return 'expired';
  }
  if(status==='expired')return 'This license code has expired.';
  return notices.get(status) ?? notices.get('invalid');
 }
 if(response.status===409)return 'Ask for the updated trial build.';
 if(!response.ok)throw Error();
 const data=await response.json();
 const lifetime=data.expires-data.now;
 const lease=Math.min(60000,lifetime);
 if(!Number.isSafeInteger(lifetime)||lease<=0)throw Error();
 if(loadUi && (typeof data.ui!=='string'||await digest(data.ui)!==TRIAL_VERSION))throw Error();
 if(expired())return 'expired';
 // Keep the first verified deadline across launches. The current server lease can only shorten it.
 const deadline=Math.min(state.deadline || Infinity,stamp+lifetime);
 if(input || deadline!==state.deadline)saveState(file,{code:input||state.code,deadline});
 expires=Math.min(expires||Infinity,start+lifetime);
 until=start+lease;wall=stamp+lease;renewAt=start+30000;ui??=data.ui;
 if(!ui||remaining()<=0)throw Error();
}
export async function trialGate(req,res,path,root,body,stopWork){
 function send(type,text,status=200){res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'});res.end(text);return true}
 if(path==='/trial.js')return send('text/javascript',script);
 if(path==='/logo.svg' && req.method==='GET')return false;
 const file=join(root,'trial.json');
 load(file);
 onExpired=stopWork;
 if(expired())endTrial();
 if(path==='/library-backup' && state.code)return false;
 const check=path==='/trial' && req.method==='POST' && req.headers['x-taal']==='1';
 if(check||path==='/'){
  const input=check?(await body(req)).code:null;
  pending??=validate(file,input).catch(()=> 'Cannot verify your trial. Check your internet connection and reopen the app.').finally(()=>{pending=null});
  const message=await pending;
  if(message==='expired')endTrial();
  else if(message)lock();
  if(check)return send('application/json',JSON.stringify({active:!!ui,left:remaining(),final:expires-until<=1,message:message||''}));
  if(!ui)return send('text/html',licensePage(state.code ? message || '' : '',message==='expired',!!state.code));
 }
 if(!ui||remaining()<=0)return send('application/json','{"error":"Trial inactive"}',403);
 if(path==='/app.js')return send('text/javascript',ui);
 streams.add(res);res.once('close',()=>streams.delete(res));
 return false;
}
