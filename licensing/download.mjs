import { canDownload } from './access.mjs';

const packages = new Map([
  ['mac', 'Svara-Mac.zip'],
  ['windows', 'Svara-Windows-Setup.exe'],
]);
const noCache = { 'Cache-Control': 'no-store' };

function page(release, message = '', status = 200) {
  const ready = /^v\d+\.\d+\.\d+-alpha\.\d+$/.test(release);
  return new Response(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Svara Pilot</title>
<style>
  body{background:#101012;color:#f5f3ee;font:16px/1.5 system-ui;margin:0;padding:24px}
  main{max-width:420px;margin:10vh auto} label,input{display:block}
  input,button{box-sizing:border-box;font:inherit;border:1px solid #555;border-radius:8px;padding:10px 14px}
  input{width:100%;margin:6px 0 16px;background:#18181b;color:inherit}
  button{background:#f5f3ee;color:#171719;cursor:pointer;margin:0 6px 8px 0}
  p{color:#cbc9c5} a{color:inherit}
</style>
<main><img src="/logo.svg" width="56" height="56" alt="">
<h1>Svara Pilot</h1>
${ready ? `<p>Version ${release.slice(1)}</p>
<p>Enter your access code and choose your system. Use the same code when you open Svara.</p>
<form method="post" action="/download">
<label for="code">Access code</label>
<input id="code" name="code" required maxlength="36" autocomplete="off" spellcheck="false">
<button name="platform" value="mac">Mac with Apple Silicon</button>
<button name="platform" value="windows">Windows x64</button>
</form>${message ? `<p role="alert"><strong>${message}</strong></p>` : ''}
<p>On Windows 11, open the installer. On macOS 14 or later, extract the ZIP and open Svara Pilot.</p>
<p>The pilot can show a publisher warning. If macOS blocks the app, see <a href="https://support.apple.com/en-us/102445">Apple’s guide to opening apps safely</a>.</p>`
    : '<p>Pilot downloads are temporarily unavailable.</p>'}</main></html>`, {
    status,
    headers: {
      ...noCache,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      'Referrer-Policy': 'no-referrer',
    },
  });
}

export async function download(request, db, bucket, release = '') {
  if (request.method === 'GET') return page(release);
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } });
  if (!/^v\d+\.\d+\.\d+-alpha\.\d+$/.test(release)) return page(release, '', 503);
  const length = Number(request.headers.get('content-length'));
  if (!length || length > 512) return page(release, 'Enter your access code and select your system.', 400);

  const form = new URLSearchParams(await request.text());
  const name = packages.get(form.get('platform'));
  if (!name) return page(release, 'Select Mac or Windows.', 400);
  const code = (form.get('code') ?? '').trim().toLowerCase();
  if (!await canDownload(db, code, Date.now())) return page(release, 'This access code is invalid or inactive.', 403);

  const file = await bucket?.get(`releases/${release}/${name}`);
  if (!file) return page(release, 'This download is temporarily unavailable. Try again later.', 503);
  return new Response(file.body, { headers: {
    ...noCache,
    'Content-Type': name.endsWith('.zip') ? 'application/zip' : 'application/octet-stream',
    'Content-Length': String(file.size),
    'Content-Disposition': `attachment; filename="${name}"`,
    'X-Content-Type-Options': 'nosniff',
  } });
}
