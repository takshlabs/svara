import {mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
const root=mkdtempSync(join(tmpdir(),'trial-'));
let child,browser;
try {
 execFileSync(process.execPath,['desktop/stage.mjs',root]);
 assert(!existsSync(join(root,'dist/app.js')));
 child=spawn(process.execPath,[join(root,'server/main.mjs')],{env:{...process.env,PORT:'0',TAAL_HOME:join(root,'home')},stdio:['pipe','pipe','inherit']});
 const url=String((await once(child.stdout,'data'))[0]).trim();
 const headers={'x-taal':'1'};
 for(const path of ['/app.js','/library','/audio','/export'])assert.equal((await fetch(url+path,{method:'POST',headers})).status,403);
 browser=await (process.env.WEBKIT?webkit:chromium).launch();
 const page=await browser.newPage();page.setDefaultTimeout(10000);
 await page.goto(url);await page.locator('#invite').waitFor();
 assert.match(await page.locator('main').innerText(), /seven days start when you activate/);
 assert.equal(await page.getByRole('button').count(), 1);
 if(process.env.TRIAL_TEST_CODE){
 await page.fill('#invite','00000000-0000-0000-0000-000000000000');
 await page.click('button');
 await page.getByRole('status').getByText('Check your access code and try again.').waitFor();
 await page.fill('#invite',process.env.TRIAL_TEST_CODE);await page.click('button');
 await page.getByRole('heading',{name:'Set up your library'}).waitFor();
 await page.getByRole('button',{name:'Skip for now'}).click();
 await page.getByText('Import music to start your library.').waitFor();
 assert.equal(await page.locator('.table.list .trackrow').count(),0);
 await page.reload();await page.getByText('Import music to start your library.').waitFor();
 if(process.env.TRIAL_TEST_EXPIRY){
  await page.getByRole('heading',{name:'Your trial has ended'}).waitFor({timeout:35000});
  await page.getByRole('heading',{name:'Remove this version'}).waitFor();
  assert.equal((await fetch(url+'/library',{method:'POST',headers})).status,403);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save library backup' }).click(),
  ]);
  assert.equal(download.suggestedFilename(), 'Svara-Library.svara');
  assert.equal(await download.failure(), null);
  await page.reload();
  await page.getByRole('heading',{name:'Your trial has ended'}).waitFor();
 }
 }
 console.log('Trial checks passed:',browser.browserType().name());
}finally{await browser?.close();if(child&&child.exitCode===null&&child.signalCode===null){child.kill();await once(child,'exit');}rmSync(root,{recursive:true,force:true});}
