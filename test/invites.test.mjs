import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

test('one installation, immutable seven-day deadline per invite, revocable', async()=>{
 const {authorize,canDownload,digest}=await import('../licensing/access.mjs');
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync('licensing/schema.sql','utf8'));
 const DB={prepare(sql){return {bind(...args){return {first:()=>db.prepare(sql).get(...args)}}}}};
 const code=randomUUID(),device=randomUUID(),other=randomUUID();
 for(const id of [code,other]) db.prepare('INSERT INTO invites(id) VALUES(?)').run(await digest(id));
 const check=(t,c=code,d=device)=>authorize(DB,c,d,t);
 assert.deepEqual(await check(0,randomUUID()),{status:'invalid'});
 assert.equal(await canDownload(DB, code, 1), true);
 assert.equal(db.prepare('SELECT started FROM invites WHERE id=?').get(await digest(code)).started, null);
 assert.deepEqual(await check(100),{expires:604800100});
 assert.deepEqual(await check(500,code,randomUUID()),{status:'used'});
 assert.deepEqual(await check(604800099),{expires:604800100});
 assert.deepEqual(await check(604800100),{status:'expired'});
 assert.equal(await canDownload(DB, code, 604800100), false);
 assert.deepEqual(await check(604800101,other),{expires:1209600101});
 db.exec('UPDATE invites SET revoked=1');
 assert.deepEqual(await check(604800102,other),{status:'revoked'});
 assert.equal(await canDownload(DB, other, 604800102), false);
 db.close();
});
