export class HttpError extends Error {
  constructor(status, message, code = "error") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function json(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

export async function readJson(request, limit = 65536) {
  const tooLarge = () =>
    new HttpError(413, "This request is too large.", "size");
  const length = Number(request.headers.get("Content-Length"));
  if (length > limit) throw tooLarge();
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > limit) throw tooLarge();
  let body;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    body = null;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body))
    throw new HttpError(400, "Svara sent an unreadable request.", "body");
  return body;
}

export function cookie(request, name) {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name)
      return part.slice(eq + 1).trim();
  }
  return null;
}

function sessionCookieWith(value, maxAge, secure) {
  return `svara_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

export function sessionCookie(token, secure) {
  return sessionCookieWith(token, 15552000, secure);
}

export function clearCookie(secure) {
  return sessionCookieWith("", 0, secure);
}

export function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  return !origin || origin === new URL(request.url).origin;
}
