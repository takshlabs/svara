// Browser check for Flow sets. Run with `npm run test:flow-ui` (Chromium) or WEBKIT=1.
import { chromium, webkit } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { Library } from "../server/library.mjs";
import { seedSampleFixture } from "./sample-fixture.mjs";

const temp = mkdtempSync(join(tmpdir(), "svara-flow-ui-"));
seedSampleFixture(temp);
const lib = new Library(temp);
lib.setting("setupPending", false);
const tracks = lib.library().tracks.slice(0, 7);
lib.mutate({ action: "basket", value: "add", ids: tracks.map((t) => t.id) });
lib.db.close();
const name = new Map(tracks.map((t, i) => [t.id, "abcdefg"[i]]));

const server = spawn(process.execPath, ["server/main.mjs"], {
  env: {
    ...process.env,
    TAAL_HOME: temp,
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
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(8000);
  await page.goto(url);

  // What the server has saved, as letters: links, then the main path.
  const read = () =>
    page.evaluate(async () => {
      const res = await fetch("/library", {
        method: "POST",
        headers: { "X-Taal": "1" },
        body: "{}",
      });
      return (await res.json()).lists.find((l) => l.name === "Test flow");
    });
  async function expect(links, main, what) {
    let got;
    for (let i = 0; i < 40; i++) {
      const list = await read();
      const at = new Map(list.flow.nodes.map((n) => [n.key, name.get(n.id)]));
      got = [
        list.flow.links.map((l) => at.get(l[0]) + at.get(l[1])).join(" "),
        list.chapters[0].ids.map((id) => name.get(id)).join(""),
      ];
      if (got[0] === links && got[1] === main) return list;
      await page.waitForTimeout(50);
    }
    assert.deepEqual(got, [links, main], what);
  }
  const stage = page.locator(".set-stage");
  const item = (l) => page.locator(".basket li").nth("abcdefg".indexOf(l));
  const card = (l) =>
    page.locator(".flow-card", {
      has: page.locator("strong", {
        hasText: new RegExp(`^${tracks["abcdefg".indexOf(l)].title}$`),
      }),
    });
  const centre = async (locator) => {
    const b = await locator.boundingBox();
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  const wireAt = async (l) => {
    const [a, b] = await Promise.all([...l].map((k) => card(k).boundingBox()));
    return [(a.x + a.width + b.x) / 2, (a.y + b.y + a.height) / 2];
  };
  const dragMouse = async (from, to) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
    await page.mouse.move(...to, { steps: 4 });
    await page.mouse.up();
  };

  // Make a Flow set with the basket open.
  await page.locator(".trackrow").first().waitFor();
  await page.locator(".basket-toggle").click();
  await page.getByRole("button", { name: "New DJ set" }).click();
  await page.getByRole("button", { name: "Flow", exact: true }).click();
  await page.locator("dialog input").fill("Test flow");
  await page.locator("dialog").getByRole("button", { name: "Create" }).click();
  await page.getByText("Drag tracks here from the basket").waitFor();
  await page.getByRole("button", { name: "Close tracks" }).click();

  // Drop on empty space, then onto cards to branch.
  await item("a").dragTo(stage, { targetPosition: { x: 200, y: 200 } });
  await card("a").waitFor();
  await item("b").dragTo(card("a"));
  await card("b").waitFor();
  await item("c").dragTo(card("b"));
  await card("c").waitFor();
  await page.getByRole("button", { name: "Fit flow" }).click();
  await item("d").dragTo(card("a"));
  await expect("ab bc ad", "abc", "branches from drops");
  await page.getByText("3 on the main path").waitFor();

  // Drag from a handle to join a branch back up.
  await dragMouse(
    await centre(card("d").locator(".flow-handle")),
    await centre(card("c")),
  );
  await expect("ab bc ad dc", "abc", "handle drag");
  // A loop is refused with a reason.
  await card("c").locator(".flow-handle").click();
  await card("a").locator(".flow-text").click();
  await page.getByText("That link would make a loop").waitFor();

  // Drop onto a link to insert, and drag a card from one link into another.
  await page.mouse.move(...(await centre(item("e"))));
  await page.mouse.down();
  await page.mouse.move(...(await wireAt("bc")), { steps: 6 });
  await page.mouse.move(...(await wireAt("bc")));
  await page.mouse.up();
  await expect("ab be ec ad dc", "abec", "insert by drop");
  await page.getByRole("button", { name: "Fit flow" }).click();
  await dragMouse(await centre(card("e")), await wireAt("ad"));
  await expect("ab bc ae ed dc", "abc", "move into a link");
  await page.keyboard.press("ControlOrMeta+z");
  await expect("ab be ec ad dc", "abec", "undo");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect("ab bc ae ed dc", "abc", "redo");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect("ab be ec ad dc", "abec", "undo button");

  // Arrange, then delete a link and a track.
  await page.getByRole("button", { name: "Arrange tracks" }).click();
  await page.mouse.click(...(await wireAt("ad")));
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page
    .locator(".flow-link-tools")
    .getByRole("button", { name: "Delete this link" })
    .click();
  await expect("ab be ec dc", "abec", "delete link");
  await card("b").locator(".flow-text").click();
  await page.keyboard.press("Delete");
  await expect("ae ec dc", "aec", "delete track");

  // The picker continues from the selected card; the new card is then selected.
  await card("c").locator(".flow-text").click();
  await page.getByRole("button", { name: "Add track", exact: true }).click();
  const field = page.getByRole("searchbox", { name: "Find a track to add" });
  for (const l of ["f", "g"]) {
    await field.fill(tracks["abcdefg".indexOf(l)].title);
    await page.locator(".pick-add").first().click();
    await card(l).waitFor();
  }
  await expect("ae ec dc cf fg", "aecfg", "picker");
  await page.getByRole("button", { name: "Close tracks" }).click();

  // Keyboard: link with the handle and Enter, and nudge with the arrows.
  await page.getByRole("button", { name: "Fit flow" }).click();
  await card("a").locator(".flow-handle").focus();
  await page.keyboard.press("Enter");
  await card("d").focus();
  await page.keyboard.press("Enter");
  let list = await expect("ae ec dc cf fg ad", "aecfg", "keyboard link");
  const spot = (l) => list.flow.nodes.find((n) => name.get(n.id) === l);
  const was = spot("d");
  await card("d").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(300);
  list = await read();
  assert.equal(spot("d").y, was.y + 16);

  // Moving two cards together keeps them apart by the same amount.
  await page.keyboard.press("Escape");
  await card("f").locator(".flow-text").click();
  await card("g")
    .locator(".flow-text")
    .click({ modifiers: ["ControlOrMeta"] });
  const [f, g] = [spot("f"), spot("g")];
  const at = await centre(card("g").locator(".flow-text"));
  await dragMouse(at, [at[0] - 20, at[1] + 60]);
  await page.waitForTimeout(300);
  list = await read();
  assert.ok(spot("f").y > f.y);
  assert.equal(spot("g").y - spot("f").y, g.y - f.y);

  // Everything is there after a reload, and the main path exports.
  await page.reload();
  await page.getByRole("button", { name: "Test flow" }).click();
  await card("g").waitFor();
  assert.equal(await page.locator(".flow-card").count(), 6);
  assert.deepEqual((await read()).flow, list.flow);

  // Adding from the sidebar places a loose track and leaves the links alone.
  await page.locator(".basket-toggle").click();
  await item("b").dragTo(page.getByRole("button", { name: "Test flow" }));
  await card("b").waitFor();
  await expect("ae ec dc cf fg ad", "aecfg", "sidebar drop");
  assert.deepEqual(errors, []);
  console.log(
    `Flow UI passed in ${process.env.WEBKIT ? "WebKit" : "Chromium"}.`,
  );
} finally {
  await browser?.close();
  server.kill();
}
