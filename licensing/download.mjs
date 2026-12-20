import { canDownload } from './access.mjs';

const packages = new Map([
  ['mac', 'Taalsamhit-Mac.zip'],
  ['windows', 'Taalsamhit-Windows-Setup.exe'],
]);
const noCache = { 'Cache-Control': 'no-store' };

function page(message = '', status = 200) {
  return new Response(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Download Taalsamhit</title>
<style>
  body{background:#101018;color:#fffaf4;font:16px/1.5 system-ui;margin:0;padding:24px}
  main{max-width:420px;margin:10vh auto} label,input{display:block}
  input,button{box-sizing:border-box;font:inherit;border:1px solid #5d5360;border-radius:8px;padding:10px 14px}
  input{width:100%;margin:6px 0 16px;background:#211b23;color:inherit}
  button{background:#ffb083;color:#231008;cursor:pointer;margin:0 6px 8px 0}
  p{color:#d4c6cd} strong{color:#ffbe99}
</style>
<main><h1>Download Taalsamhit</h1>
<p>Use your license code to download the private trial. Your seven days start when you activate the app.</p>
<form method="post" action="/download">
<label for="code">License code</label>
<input id="code" name="code" required maxlength="36" autocomplete="off" spellcheck="false">
<button name="platform" value="mac">Mac (Apple Silicon)</button>
<button name="platform" value="windows">Windows Setup (x64)</button>
</form>${message ? `<p role="alert"><strong>${message}</strong></p>` : ''}
<p>On Windows, open the Setup EXE. On Mac, extract the ZIP before you open the app.</p></main></html>`, {
    status,
    headers: {
      ...noCache,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      'Referrer-Policy': 'no-referrer',
    },
  });
}

export async function download(request, db, bucket) {
  if (request.method === 'GET') return page();
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } });
  const length = Number(request.headers.get('content-length'));
  if (!length || length > 512) return page('Enter your license code and select your system.', 400);

  const form = new URLSearchParams(await request.text());
  const name = packages.get(form.get('platform'));
  if (!name) return page('Select Mac or Windows.', 400);
  const code = (form.get('code') ?? '').trim().toLowerCase();
  if (!await canDownload(db, code, Date.now())) return page('This license code is invalid or inactive.', 403);

  const file = await bucket?.get(name);
  if (!file) return page('This download is temporarily unavailable. Try again later.', 503);
  return new Response(file.body, { headers: {
    ...noCache,
    'Content-Type': name.endsWith('.zip') ? 'application/zip' : 'application/octet-stream',
    'Content-Length': String(file.size),
    'Content-Disposition': `attachment; filename="${name}"`,
    'X-Content-Type-Options': 'nosniff',
  } });
}
