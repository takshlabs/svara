import {build} from 'esbuild';
import {join,isAbsolute,resolve} from 'node:path';
import {readFileSync,writeFileSync,cpSync,existsSync} from 'node:fs';
import {digest} from '../licensing/access.mjs';
const out=process.argv[2];
if(!out||!isAbsolute(out)||existsSync(join(out,'server/main.mjs')))throw Error('Provide a fresh absolute staging directory');
const endpoint=process.env.TRIAL_URL||'';
if(endpoint && !/^https:\/\/[a-z0-9.-]+$/.test(endpoint)&&!/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint))throw Error('Expected HTTPS origin');
if(!endpoint)console.warn('QA only: invite service not configured. Do not distribute.');
const version=await digest(readFileSync('dist/app.js','utf8'));
await build({entryPoints:['server/main.mjs','server/mix.mjs','server/analyze.mjs','server/parse-library.mjs','server/learn.mjs'],outdir:join(out,'server'),outExtension:{'.js':'.mjs'},bundle:true,format:'esm',platform:'node',packages:'external',minify:true,inject:[resolve('desktop/gate.mjs')],define:{TRIAL_URL:JSON.stringify(endpoint),TRIAL_VERSION:JSON.stringify(version)}});
for(const p of ['node_modules/@xmldom/xmldom','node_modules/fft.js','dist/app.js.LEGAL.txt','dist/logo.svg','dist/geist-mono-latin-wght-normal.woff2','dist/outfit-latin-wght-normal.woff2','dist/geist-mono-LICENSE.txt','dist/outfit-LICENSE.txt'])cpSync(p,join(out,p),{recursive:true});
for (const family of ['inter', 'jetbrains-mono', 'silkscreen']) {
  const weight = family === 'silkscreen' ? '400' : 'wght';
  for (const file of [family+'-latin-'+weight+'-normal.woff2', family+'-LICENSE.txt'])
    cpSync(join('dist', file), join(out, 'dist', file));
}
// Do not redistribute the owner's commercial typeface or optional model.
const dist=join(out,'dist');
writeFileSync(join(dist,'app.css'),readFileSync('dist/app.css','utf8').replace(/@font-face\{[^}]*aeonik-fono[^}]*\}/i,'').replaceAll('Aeonik Fono','Outfit'));
writeFileSync(join(dist,'index.html'),readFileSync('dist/index.html','utf8').replace(/<link\s+rel="preload"[^>]*>/,'').replace('<script src="/app.js"','<script src="/trial.js"></script><script src="/app.js"'));
