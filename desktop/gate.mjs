import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {digest} from '../licensing/access.mjs';

const notices = new Map([
 ['invalid', 'Check your access code and try again.'],
 ['used', 'This access code is active on another installation.'],
 ['revoked', 'This access code is inactive. Contact the pilot team.'],
]);

function licensePage(message, expired) {
 const removal = process.platform === 'win32'
  ? 'Close Svara. Open Settings, then Apps, then Installed apps. Select Uninstall for Svara Pilot.'
  : 'Quit Svara. Move Svara Pilot to the Trash.';
 const content = expired
  ? `<h1>Your trial has ended</h1><p>This version of Svara is no longer available. You can remove it and wait for the next version.</p><h2>Remove this version</h2><p>${removal}</p>`
  : `<h1>Activate Svara Pilot</h1><p>Enter the access code you used to download Svara. Your seven days start when you activate. Stay online while you use Svara.</p>
<form id="license-form"><label for="invite">Access code</label><input required id="invite" autocomplete="off" spellcheck="false" maxlength="36"><button>Activate</button><output role="status">${message}</output></form>`;
 return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Svara Pilot</title>
<style>body{background:#101012;color:#f5f3ee;display:grid;place-items:center;min-height:100vh;margin:0;font:16px/1.45 system-ui}main{box-sizing:border-box;width:min(100%,465px);padding:24px 32px}h1{font-size:28px;line-height:1.15;margin:10px 0}h2{font-size:18px;margin:20px 0 0}p{color:#cbc9c5;margin:10px 0}form{margin-top:16px}input,button{display:block;width:100%;box-sizing:border-box;font:inherit;padding:9px 12px;border-radius:8px;border:1px solid #555;background:#18181b;color:inherit;margin:6px 0 10px}input:focus-visible,button:focus-visible{outline:2px solid #f5f3ee;outline-offset:2px}button{background:#f5f3ee;color:#171719;cursor:pointer}output{color:#ffbfad}</style>
<main data-license-screen><img src="/logo.svg" width="42" height="42" alt="">${content}</main><script src="/trial.js"></script></html>`;
}
const script=`(()=>{
const form=document.querySelector('#license-form');
async function check(code){return fetch('/trial',{method:'POST',headers:{'x-taal':'1'},body:JSON.stringify({code}),signal:AbortSignal.timeout(9500)}).then(r=>r.json())}
if(form){form.onsubmit=async e=>{e.preventDefault();const button=form.querySelector('button');button.disabled=true;
try{const data=await check(document.querySelector('#invite').value.trim().toLowerCase());if(data.active)return location.reload();form.querySelector('output').textContent=data.message}catch{form.querySelector('output').textContent='Reconnect and try again.'}finally{button.disabled=false}};return}
let timer;
async function verify(){clearTimeout(timer);try{const {active,left}=await check();if(active){timer=setTimeout(verify,Math.min(left,10000));return}}catch{}document.querySelectorAll('audio,video').forEach(el=>el.pause());location.replace('/')}
if(document.querySelector('[data-license-screen]'))return;
window.addEventListener('pageshow',verify);document.addEventListener('visibilitychange',()=>{if(!document.hidden)verify()});
})();`;
let device,code,ui,until=0,wall=0,pending,renewAt=0;
const streams=new Set();
function remaining(){return Math.min(until-performance.now(),wall-Date.now())}
function lock(){ui=null;until=wall=0;for(const res of streams)res.destroy()}
setInterval(()=>{if(ui && remaining()<=0)lock()},250).unref();
async function validate(root,input){
 const file=join(root,'trial.json');
 if(!device){
 try{({device,code}=JSON.parse(readFileSync(file,'utf8')))}catch(e){if(e.code!=='ENOENT')throw e;device=randomUUID();writeFileSync(file,JSON.stringify({device}),{mode:0o600,flag:'wx'})}
 }
 if(ui && remaining()>0 && performance.now()<renewAt)return;
 if(!TRIAL_URL)return 'This build is not connected to the invite service.';
 if(!input&&!code)return '';
 const start=performance.now(),stamp=Date.now();
 const response=await fetch(TRIAL_URL+'/check',{method:'POST',redirect:'error',headers:{'content-type':'application/json'},body:JSON.stringify({device,code:input||code,load:!ui,version:TRIAL_VERSION}),signal:AbortSignal.timeout(8000)});
 if(response.status===403){
  const { status } = await response.json();
  if(status==='expired' && code && (!input || input===code)) return 'expired';
  if(status==='expired')return 'This license code has expired.';
  return notices.get(status) ?? notices.get('invalid');
 }
 if(response.status===409)return 'Ask for the updated trial build.';
 if(!response.ok)throw Error();
 const data=await response.json();
 const lease=Math.min(60000,data.expires-data.now);
 if(!Number.isSafeInteger(lease)||lease<=0)throw Error();
 if(!ui && (typeof data.ui!=='string'||await digest(data.ui)!==TRIAL_VERSION))throw Error();
 if(input){writeFileSync(file,JSON.stringify({device,code:input}),{mode:0o600});code=input}
 until=start+lease;wall=stamp+lease;renewAt=start+30000;ui??=data.ui;
 if(!ui||remaining()<=0)throw Error();
}
export async function trialGate(req,res,path,root,body){
 function send(type,text,status=200){res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'});res.end(text);return true}
 if(path==='/trial.js')return send('text/javascript',script);
 if(path==='/logo.svg' && req.method==='GET')return false;
 const check=path==='/trial' && req.method==='POST' && req.headers['x-taal']==='1';
 if(check||path==='/'){
 const input=check?(await body(req)).code:null;
 pending??=validate(root,input).catch(()=> 'Cannot verify your trial. Check your internet connection and reopen the app.').finally(()=>{pending=null});
 const message=await pending;
 if(message)lock();
 if(check)return send('application/json',JSON.stringify({active:!!ui,left:remaining(),message}));
  if(!ui)return send('text/html',licensePage(code ? message || '' : '',message==='expired'));
 }
 if(!ui||remaining()<=0)return send('application/json','{"error":"Trial inactive"}',403);
 if(path==='/app.js')return send('text/javascript',ui);
 streams.add(res);res.once('close',()=>streams.delete(res));
 return false;
}
