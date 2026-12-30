const reads = new Set(
  "/ /app.js /app.css /logo.svg /favicon.svg /aeonik-fono-regular.otf /outfit-latin-wght-normal.woff2 /geist-mono-latin-wght-normal.woff2 /inter-latin-standard-normal.woff2 /bricolage-latin.woff2 /bricolage-latin-ext.woff2 /azeret-latin.woff2 /azeret-latin-ext.woff2 /JetBrainsMono.woff2 /art /library-backup".split(
    " ",
  ),
);
const commands = new Set(
  "/library /wave /sound-vectors /status /rekordbox-status /rekordbox-exports /export /backup /library-backup".split(
    " ",
  ),
);
export function access(method, path) {
  if (method === "POST") {
    if (path === "/change") return "change";
    if (
      commands.has(path) ||
      path === "/account" ||
      path.startsWith("/account/")
    )
      return "open";
  }
  return method === "GET" && reads.has(path) ? "open" : "blocked";
}
export const changeAllowed = (action) =>
  ["appearance", "layout"].includes(action);
