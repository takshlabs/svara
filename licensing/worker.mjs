import {authorize,digest} from './access.mjs';
import {download} from './download.mjs';
import ui from './ui.txt';
let version;
export default {
 async fetch(request,{DB,PACKAGES}){
 const path = new URL(request.url).pathname;
 if (path === '/download') return download(request, DB, PACKAGES);
 if(request.method!=='POST'||path!=='/check')return new Response(null,{status:404});
 if(Number(request.headers.get('content-length')||Infinity)>1024)return new Response(null,{status:413});
 const data=await request.json().catch(()=>null);
 version??=await digest(ui);
 if(data?.version!==version)return new Response(null,{status:409});
 const { expires, status } = await authorize(DB,data.code,data.device,Date.now());
 if(!expires)return Response.json({ status },{status:403,headers:{'Cache-Control':'no-store'}});
 return Response.json({expires,now:Date.now(),ui:data.load?ui:undefined},{headers:{'Cache-Control':'no-store'}});
 }
};
