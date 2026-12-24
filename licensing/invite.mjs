import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {digest} from './access.mjs';
// Windows cannot run npx.cmd without a shell, and a shell would split the SQL argument.
// Run npm's npx script with this Node instead.
const npxCli=join(dirname(process.execPath),'node_modules','npm','bin','npx-cli.js');
const npx=(args,options)=>process.platform==='win32'&&existsSync(npxCli)
 ? execFileSync(process.execPath,[npxCli,...args],options)
 : execFileSync('npx',args,options);
const [target,action,arg]=process.argv.slice(2);
if(!['--remote','--local'].includes(target))throw Error('Specify --local or --remote');
function sql(command){
 const args = ['-y','wrangler@4.176.0','d1','execute','DB','-c','licensing/wrangler.toml',target,'--json','--command',command];
 const run = () => npx(args, {encoding:'utf8'});
 let output;
 try {
  output = run();
 } catch (error) {
  if (!/fetch failed|ETIMEDOUT|ECONNRESET/.test(`${error.stdout}\n${error.stderr}`)) throw error;
  output = run();
 }
 const result=JSON.parse(output);
 if(!result[0]?.success)throw Error('Database command failed');
 return result[0].results;
}
if(action==='issue'){
 const count = arg === undefined ? 1 : Number(arg);
 if (!Number.isInteger(count) || count < 1 || count > 100) throw Error('Enter an invite count from 1 to 100');
 const codes = Array.from({ length: count }, () => randomUUID());
 const ids = await Promise.all(codes.map(digest));
 const issued = sql(`INSERT INTO invites(id) VALUES ${ids.map((id) => `('${id}')`).join(',')}
 ON CONFLICT(id) DO UPDATE SET id=excluded.id WHERE invites.started IS NULL AND invites.revoked=0 RETURNING id`);
 const confirmed = new Set(issued.map((invite) => invite.id));
 if (!ids.every((id) => confirmed.has(id))) throw Error('Invite verification failed');
 console.log(codes.join('\n'));
}else if(action==='list')console.table(sql("SELECT id,datetime(started/1000,'unixepoch','+7 days') AS expires_utc,revoked FROM invites"));
else if(action==='revoke'){
 const key = arg?.trim().toLowerCase() ?? '';
 const isId = /^[a-f0-9]{64}$/.test(key);
 if (!isId && !/^[a-f0-9-]{36}$/.test(key)) throw Error('Enter an invite code or ID');
 const id = isId ? key : await digest(key);
 sql(`UPDATE invites SET revoked=1 WHERE id='${id}'`);
 if(sql(`SELECT revoked FROM invites WHERE id='${id}'`)[0]?.revoked!==1)throw Error('Revocation not confirmed');
 console.log('Revoked');
}else throw Error('Use issue [count], list or revoke <id-or-code>');
