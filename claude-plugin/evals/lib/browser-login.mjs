// Two-person login check in a real browser, for test-template.sh --browser.
//   node browser-login.mjs <devPort>
// Env: PW_DIR (a folder with playwright-core installed), CHROME (optional browser executable;
// without it, Playwright's own Chromium from PLAYWRIGHT_BROWSERS_PATH).
//
// Logs in as you@example.com at http://localhost:<devPort>/ and as dana@example.com at
// http://dana.localhost:<devPort>/, in two pages of ONE browser context (cookies and storage shared
// per origin, like one person's browser), then checks that each page is signed in as its own user,
// also after the other one logged in and after a reload. The mock must already know both users.
import { createRequire } from "node:module";
import { join } from "node:path";

const devPort = process.argv[2];
if (!devPort || !process.env.PW_DIR) {
  console.error("usage: PW_DIR=<dir with playwright-core> node browser-login.mjs <devPort>");
  process.exit(2);
}
const { chromium } = createRequire(join(process.env.PW_DIR, "package.json"))("playwright-core");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => {
  console.error(`FAIL: ${m}`);
  process.exitCode = 1;
};

let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
} catch (e) {
  const why = String(e.message ?? e).split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 4).join(" / ");
  console.error(`FAIL: could not start a browser (set CHROME to a Chrome or Chromium that runs here): ${why}`);
  process.exit(1);
}
const ctx = await browser.newContext();

/** Opens url, clicks the template's login button, and completes the test login popup as email. */
async function login(url, email) {
  const page = await ctx.newPage();
  await page.goto(url);
  const button = page.getByRole("button", { name: "Log in with Bazaar" });
  await button.waitFor({ timeout: 15000 });
  const popupP = ctx.waitForEvent("page", { timeout: 15000 });
  await button.click();
  const popup = await popupP;
  await popup.locator("#email").fill(email);
  await popup.getByRole("button", { name: /Log In or Sign Up/ }).click();
  // Then an Authorize screen the first time (skipped once authorized); the popup closes when done.
  for (let i = 0; i < 40 && !popup.isClosed(); i++) {
    const auth = popup.getByRole("button", { name: "Authorize" });
    if (await auth.isVisible().catch(() => false)) await auth.click().catch(() => {});
    await sleep(250);
  }
  if (!popup.isClosed()) throw new Error(`the login popup for ${email} did not finish (at ${popup.url()})`);
  await page.getByText("My notes").waitFor({ timeout: 15000 });
  return page;
}

/** The signed-in user's email, asked through the app's own bzr instance. */
const whoIs = (page) =>
  page.evaluate(async () => {
    const m = await import("/src/bazaar.ts");
    return (await m.bzr.social.getUser()).email;
  });

const expect = async (page, email, when) => {
  const got = await whoIs(page).catch((e) => `error: ${String(e.message ?? e).split("\n")[0]}`);
  if (got === email) console.log(`ok: ${new URL(page.url()).host} is ${email} ${when}`);
  else fail(`${new URL(page.url()).host} should be ${email} ${when}, got ${got}`);
};

try {
  const you = await login(`http://localhost:${devPort}/`, "you@example.com");
  await expect(you, "you@example.com", "after logging in");
  const dana = await login(`http://dana.localhost:${devPort}/`, "dana@example.com");
  await expect(dana, "dana@example.com", "after logging in");
  await expect(you, "you@example.com", "after Dana logged in");
  await you.reload();
  await dana.reload();
  await you.getByText("My notes").waitFor({ timeout: 15000 });
  await dana.getByText("My notes").waitFor({ timeout: 15000 });
  await expect(you, "you@example.com", "after a reload");
  await expect(dana, "dana@example.com", "after a reload");
} catch (e) {
  fail(String(e.message ?? e).split("\n")[0]);
} finally {
  await browser.close();
}
