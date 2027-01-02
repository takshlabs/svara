import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit } from "playwright";
import { Library } from "../server/library.mjs";
import { demo } from "../server/demo.mjs";

const home = mkdtempSync(join(tmpdir(), "srava-drawers-"));
const lib = new Library(home);
const base = demo().tracks[0];
lib.setting("setupPending", false);
lib.atomic(() => {
  for (let i = 0; i <= 6; i++)
    lib.save({
      ...base,
      demo: false,
      id: "qa" + i,
      title: "Fixture " + i,
      energy: 4,
      fav: true,
      bpm: 124,
    });
});
lib.db.close();
const server = spawn(process.execPath, ["server/main.mjs"], {
  cwd: process.env.SRAVA_TEST_RESOURCES || process.cwd(),
  env: {
    ...process.env,
    TAAL_HOME: home,
    PORT: "0",
    TAAL_REKORDBOX_DISCOVERY: "0",
  },
  stdio: ["ignore", "pipe", "inherit"],
});
let browser;
try {
  const url = String((await once(server.stdout, "data"))[0]).trim();
  browser = await (process.env.WEBKIT ? webkit : chromium).launch();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  const failures = [];
  page.on("pageerror", (e) => failures.push(e.message));
  page.setDefaultTimeout(4000);
  await page.goto(url);
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).first();
  const rows = page.locator(".table.list .trackrow");
  await rows.first().locator(".names").click();
  await button("Queue").click();
  const queue = page.locator(".queue-list li");
  await page.getByRole("complementary", { name: "Queue" }).waitFor();
  assert.equal(await page.locator("dialog[open]").count(), 0);
  const title = (row) => row.locator(".names strong").textContent();
  const next = await title(rows.nth(3));
  await rows.nth(3).dragTo(page.locator(".queue-current"));
  assert.equal(await title(queue.first()), next);
  await rows.nth(2).dragTo(page.locator(".queue-current"));
  await queue.first().locator("[draggable=true]").dragTo(queue.nth(1));
  assert.equal(await title(queue.first()), next);
  await button("Save queue as DJ set").click();
  await page
    .getByRole("heading", { name: "New DJ set", exact: true })
    .waitFor();
  await button("Cancel").click();
  await button("Next track").click();
  assert.equal(await title(page.locator(".queue-current")), next);
  await button("Import Music").click();
  await page.getByRole("complementary", { name: "Import music" }).waitFor();
  assert.equal(await page.locator("dialog[open]").count(), 0);
  await page.getByText("ALAC", { exact: true }).waitFor();
  const dataTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File(
        [
          '<DJ_PLAYLISTS><COLLECTION><TRACK TrackID="1" Location="file://localhost/missing.wav" Name="Drop test"/></COLLECTION></DJ_PLAYLISTS>',
        ],
        "Export.xml",
        { type: "application/xml" },
      ),
    );
    return transfer;
  });
  await rows.first().dispatchEvent("dragenter", { dataTransfer });
  await page.getByText(/Drop to ingest/).waitFor();
  await rows.first().dispatchEvent("drop", { dataTransfer });
  await page.getByRole("heading", { name: "Review import" }).waitFor();
  await page.getByText(/1 missing/).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".workspace-drawer").count(), 0);
  assert.deepEqual(failures, []);
  console.log("Queue, playback, drawer and XML drop checks passed");
} finally {
  await browser?.close();
  // Windows keeps the library files locked until the service exits.
  if (server.exitCode === null && server.signalCode === null) {
    server.kill();
    await once(server, "exit");
  }
  rmSync(home, { recursive: true, force: true });
}
