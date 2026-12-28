export async function download(env, mac) {
  const name = mac ? "Svara-Mac.dmg" : "Svara-Windows-Setup.exe";
  const file =
    env.RELEASE &&
    (await env.PACKAGES?.get("releases/" + env.RELEASE + "/" + name));
  return file
    ? new Response(file.body, {
        headers: {
          "Content-Type": mac
            ? "application/x-apple-diskimage"
            : "application/vnd.microsoft.portable-executable",
          "Content-Disposition": 'attachment; filename="' + name + '"',
          "Content-Length": String(file.size),
          "Cache-Control": "no-store",
        },
      })
    : new Response("Svara is not available to download yet.", { status: 404 });
}
