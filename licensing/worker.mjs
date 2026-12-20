import { authorize } from './access.mjs';
import { download } from './download.mjs';
import logo from '../public/logo.svg';

const noCache = { 'Cache-Control': 'no-store' };

export default {
  async fetch(request, { DB, PACKAGES, PILOT_RELEASE, DOWNLOAD_ORIGIN }) {
    const path = new URL(request.url).pathname;
    if (path === '/logo.svg')
      return new Response(logo, { headers: { 'Content-Type': 'image/svg+xml' } });
    if (path === '/' || path === '/download') {
      if (DOWNLOAD_ORIGIN) return Response.redirect(DOWNLOAD_ORIGIN + '/download', 307);
      if (path === '/') return Response.redirect(new URL('/download', request.url), 302);
      return download(request, DB, PACKAGES, PILOT_RELEASE);
    }
    if (request.method !== 'POST' || path !== '/check') return new Response(null, { status: 404 });
    const size = Number(request.headers.get('content-length'));
    if (!size || size > 1024) return new Response(null, { status: 413 });
    const data = await request.json().catch(() => null);
    if (typeof data?.version !== 'string' || !/^[a-f0-9]{64}$/.test(data.version))
      return new Response(null, { status: 409, headers: noCache });

    const key = 'ui/' + data.version + '.js';
    if (!await PACKAGES.head(key)) return new Response(null, { status: 409, headers: noCache });
    const { expires, status } = await authorize(DB, data.code, data.device, Date.now());
    if (!expires) return Response.json({ status }, { status: 403, headers: noCache });
    const ui = data.load ? await (await PACKAGES.get(key))?.text() : undefined;
    if (data.load && !ui) return new Response(null, { status: 503, headers: noCache });
    return Response.json({ expires, now: Date.now(), ui }, { headers: noCache });
  },
};
