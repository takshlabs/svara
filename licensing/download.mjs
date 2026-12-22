import { canDownload } from './access.mjs';

const macDiskImage = 'Svara-Mac.dmg';
const packages = new Map([
  ['mac', [
    [macDiskImage, 'application/x-apple-diskimage'],
    ['Svara-Mac.zip', 'application/zip'],
  ]],
  ['windows', [['Svara-Windows-Setup.exe', 'application/octet-stream']]],
]);
const releasePattern = /^v\d+\.\d+\.\d+-alpha\.\d+$/;
const noCache = { 'Cache-Control': 'no-store' };

function page(release, hasDiskImage, message, status) {
  const ready = releasePattern.test(release);
  return new Response(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Svara Pilot</title>
<style>
  :root{color-scheme:dark;--ink:#f5f2fa;--muted:#bdb6c9;--line:#373142;--accent:#dfd2ff}
  *{box-sizing:border-box}
  body{min-height:100vh;margin:0;padding:clamp(16px,5vw,56px);color:var(--ink);font:16px/1.55 system-ui;
    background:radial-gradient(ellipse at 24% 0%,#30243d 0%,#18151e 38%,#100f14 80%)}
  main{width:min(100%,960px);margin:0 auto}
  header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 2px 22px}
  .brand{display:flex;align-items:center;gap:10px;font-weight:650}
  .brand img{border:1px solid var(--line);border-radius:9px}
  .version{color:var(--muted);font-size:.8125rem}
  .layout{display:grid;grid-template-columns:minmax(0,1.03fr) minmax(0,1fr);align-items:start;gap:16px}
  .card{background:#1a1721;border:1px solid var(--line);border-radius:18px;padding:clamp(18px,3.4vw,32px)}
  .download{background:linear-gradient(150deg,#2c2337,#1b1823 63%);border-color:#4c3d5d}
  h1,h2,p,ol{margin:0}
  h1{font-size:clamp(2.25rem,5vw,3.5rem);line-height:1.03;font-weight:650;letter-spacing:-.06em}
  h2{font-size:1.15rem;line-height:1.25;letter-spacing:-.02em}
  p{color:var(--muted)}
  .intro{margin:14px 0 24px;max-width:31ch}
  label{display:block;font-size:.875rem;font-weight:650}
  input,button{font:inherit;border-radius:10px;padding:11px 12px}
  input{width:100%;margin:6px 0 12px;background:#16131d;border:1px solid #5d4d6c;color:inherit}
  input::placeholder{color:#a99fb7}
  .actions{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  button{border:1px solid transparent;background:var(--accent);color:#241831;cursor:pointer;
    font-size:.9rem;font-weight:650}
  button:hover{background:#eee5ff}
  :focus-visible{outline:2px solid var(--accent);outline-offset:3px}
  [role=alert]{margin-top:12px;color:#ffd0c1}
  .guides{display:grid;gap:12px}
  .requirements{margin:3px 0 12px;font-size:.8125rem}
  .steps{padding-left:20px;font-size:.9375rem}
  .steps li+li{margin-top:3px}
  .steps li::marker{color:#bda3e5}
  .drag-guide{display:flex;align-items:center;gap:10px;margin:12px 0;color:#d8c3fb;font-size:.8125rem}
  .drag-guide span{background:#282232;border:1px solid #42364f;border-radius:8px;padding:5px 9px;color:var(--ink)}
  details{margin-top:12px;padding-top:10px;border-top:1px solid var(--line);font-size:.8125rem}
  summary{cursor:pointer;color:#dfd2ff}
  details p{margin-top:7px}
  a{color:var(--accent);text-underline-offset:3px}
  @media(max-width:700px){.layout{grid-template-columns:1fr}header{padding-bottom:14px}}
  @media(max-width:335px){.actions{grid-template-columns:1fr}}
</style>
<main>
<header>
  <div class="brand"><img src="/logo.svg" width="36" height="36" alt="">Svara Pilot</div>
  ${ready ? `<p class="version">Version ${release.slice(1)}</p>` : ''}
</header>
${ready ? `<div class="layout">
<section class="card download" aria-labelledby="download-title">
<h1 id="download-title">Download Svara.</h1>
<p class="intro">Use your access code to download and activate Svara.</p>
<form method="post" action="/download?release=${release}">
<label for="code">Access code</label>
<input id="code" name="code" placeholder="Paste your code" required maxlength="36" autocomplete="off" spellcheck="false">
<div class="actions">
  <button name="platform" value="mac">Download for Mac</button>
  <button name="platform" value="windows">Download for Windows</button>
</div>
</form>${message ? `<p role="alert"><strong>${message}</strong></p>` : ''}
</section>
<div class="guides">
<section class="card" aria-labelledby="mac-install">
<h2 id="mac-install">Install on Mac</h2>
<p class="requirements">Apple Silicon · macOS 14 or later</p>
${hasDiskImage ? `<div class="drag-guide" aria-hidden="true">
  <span>Svara Pilot</span> → <span>Applications</span>
</div>` : ''}
<ol class="steps">
${hasDiskImage ? `<li>Open <strong>Svara-Mac.dmg</strong>.</li>
<li>Drag <strong>Svara Pilot</strong> to <strong>Applications</strong>.</li>` :
  `<li>Open <strong>Svara-Mac.zip</strong>.</li>
<li>Move <strong>Svara Pilot</strong> to <strong>Applications</strong>.</li>`}
<li>Open Svara Pilot from Applications.</li>
</ol>
<details>
<summary>If macOS blocks the first launch</summary>
<p>After you try to open Svara, go to <strong>System Settings → Privacy &amp; Security</strong>. Select <strong>Open Anyway</strong> for Svara Pilot if it is available.</p>
<p><a href="https://support.apple.com/en-us/102445">Apple’s guide to opening apps safely</a></p>
</details>
</section>
<section class="card" aria-labelledby="windows-install">
<h2 id="windows-install">Install on Windows</h2>
<p class="requirements">Windows 11 · x64</p>
<ol class="steps">
<li>Open <strong>Svara-Windows-Setup.exe</strong> and follow the installer.</li>
<li>Open <strong>Svara Pilot</strong> from the Start menu.</li>
</ol>
</section>
</div>
</div>`
    : '<section class="card"><h1>Download Svara</h1><p>Pilot downloads are temporarily unavailable.</p></section>'}</main></html>`, {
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
  const ready = releasePattern.test(release);
  const key = (name) => `releases/${release}/${name}`;
  async function showPage(message = '', status = 200) {
    const hasDiskImage = ready && Boolean(await bucket?.head(key(macDiskImage)));
    return page(release, hasDiskImage, message, status);
  }
  if (request.method === 'GET') return showPage();
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } });
  if (!ready) return showPage('', 503);
  const requestedRelease = new URL(request.url).searchParams.get('release');
  if (requestedRelease !== null && requestedRelease !== release)
    return showPage('A different version is available. Select your system again.', 409);
  const length = Number(request.headers.get('content-length'));
  if (!length || length > 512) return showPage('Enter your access code and select your system.', 400);

  const form = new URLSearchParams(await request.text());
  const choices = packages.get(form.get('platform'));
  if (!choices) return showPage('Select Mac or Windows.', 400);
  const code = (form.get('code') ?? '').trim().toLowerCase();
  if (!await canDownload(db, code, Date.now())) return showPage('This access code is invalid or inactive.', 403);

  for (const [name, type] of choices) {
    const file = await bucket?.get(key(name));
    if (file) return new Response(file.body, { headers: {
      ...noCache,
      'Content-Type': type,
      'Content-Length': String(file.size),
      'Content-Disposition': `attachment; filename="${name}"`,
      'X-Content-Type-Options': 'nosniff',
    } });
  }
  return showPage('This download is temporarily unavailable. Try again later.', 503);
}
