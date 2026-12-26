// Run against an isolated Next dev service with the Studio Worker flags.
// NODE_PATH can point at a local Playwright installation. No accounts or generation needed.
const { chromium, devices } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const origin = new URL(process.argv[2] || "http://127.0.0.1:8426");
assert.ok(["127.0.0.1", "localhost"].includes(origin.hostname), "Use a local test server");
const output = process.argv[3] || "output/ux-regression";
const story = "/library/xiyouji/shi-hou-chu-shi";
const english = "/en/library/journey-to-the-west/the-stone-monkey-is-born";

async function exercise(browser, width) {
  const mobile = width < 700;
  const context = await browser.newContext({
    ...(mobile ? devices["iPhone 13"] : {}),
    locale: "zh-CN",
    viewport: { width, height: mobile ? width === 320 ? 568 : 664 : 900 },
  });
  // Never write synthetic visits to the real A7s dashboard.
  await context.route("https://a7s.ai/**", route => route.fulfill({
    status: 200, contentType: "application/javascript", body: "",
  }));
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(100000);
  const errors = [];
  const visits = [];
  page.on("pageerror", error => errors.push(error.message.slice(0, 160)));
  page.on("request", request => {
    const u = new URL(request.url());
    if ((u.hostname === "a7s.ai" && u.pathname !== "/js/a7s-quality-privacy.js") || u.pathname.startsWith("/_vercel/insights/")) {
      visits.push(u.hostname + u.pathname);
    }
  });
  const go = async route => {
    await page.goto(new URL(route, origin).href, { waitUntil: "load" });
    // Next serves HTML before the client attaches its input handlers.
    await page.waitForFunction(() => Object.keys(document.body).some(key => key.startsWith("__reactFiber")) ||
      [...document.querySelectorAll("a,button")].some(el => Object.keys(el).some(key => key.startsWith("__reactProps"))));
    await page.waitForTimeout(600);
  };
  const ready = async (route, lang) => {
    await page.waitForURL(u => u.pathname === route, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(value => document.documentElement.lang === value, lang);
  };
  const shot = async name => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, name);
    await page.waitForTimeout(450);
    console.log(width, name, await page.title());
    await page.screenshot({ path: path.join(output, width + "-" + name + ".jpg"), scale: "css" });
  };
  try {
    await go("/");
    await page.locator(".home-language-toggle[aria-disabled=false]").waitFor();
    const field = page.locator("#home-story-idea");
    const draft = "小鹿第一次自己撑伞走过桥。";
    await field.fill(draft);
    for (const [route, lang] of [["/en", "en"], ["/", "zh-CN"]]) {
      await page.locator(".home-language-toggle").click();
      await ready(route, lang);
      await page.waitForFunction(value => document.querySelector("#home-story-idea")?.value === value, draft);
      assert.equal(await field.inputValue(), draft);
      assert.equal(await page.locator(".family-platform-nav").getAttribute("lang"), lang);
      await shot("draft-" + lang);
    }
    await go("/library");
    assert.equal(await page.locator(".analytics-consent-banner").count(), 0);
    assert.equal(await page.locator('script[src="https://a7s.ai/js/a7s-quality-privacy.js"]').count(), 1);
    if (mobile) {
      const sizes = await page.locator("header nav :is(button,a):visible")
        .evaluateAll(links => links.map(el => Math.min(el.offsetHeight, el.offsetWidth)));
      assert.ok(sizes.length >= 4 && sizes.every(n => n >= 44), JSON.stringify(sizes));
    }
    for (const [route, lang] of [["/en/library", "en"], ["/library", "zh-CN"]]) {
      await page.locator("button[data-locale]:visible").first().click();
      await ready(route, lang);
      await shot("shelf-" + lang);
    }
    await page.getByRole("button", { name: "搜索绘本", exact: true }).click();
    await page.locator("dialog input:visible").first().fill("石猴");
    await page.locator("dialog").getByText(/石猴出世/).first().waitFor();
    await shot("search");
    await go(story);
    await page.getByRole("button", { name: /收藏这本绘本|加入收藏/ }).first().click();
    await page.getByRole("button", { name: "取消收藏这本绘本", exact: true }).first().waitFor();
    await page.keyboard.press("ArrowRight");
    await page.locator(".book-page-number").filter({hasText:/2\s*\/\s*8/}).first().waitFor();
    if (mobile) {
      const box = await page.locator(".library-reader-play-btn:visible").first().boundingBox();
      assert.ok(box && box.y >= 0 && box.y + box.height <= page.viewportSize().height);
    }
    await shot("reader");
    await go("/library/reading");
    await page.getByText(/石猴出世/).first().waitFor();
    await page.getByRole("tab", { name: /我的收藏.*1/ }).first().waitFor();
    await shot("history");
    await go(english);
    await page.getByText("Listen in English", { exact: true }).click();
    await ready(story, "en");
    await page.waitForFunction(() => {
      const state = document.querySelector(".library-reader-control-bar")?.dataset.playbackStatus;
      return state && state !== "idle" && state !== "loading";
    });
    const playback = await page.locator(".library-reader-control-bar").first().getAttribute("data-playback-status");
    await shot("listen");
    console.log(width, "English playback", playback);
    assert.ok(["playing","ended"].includes(playback), "Playback failed or requires another tap");
    await go("/me/settings");
    await page.getByText("My Picture Books", {exact:true}).first().waitFor({state:"attached"});
    assert.equal(await page.locator('a[href="/me/inspiration"]').count(), 0);
    await shot("settings");
    await go("/me/read");
    await ready("/me/books", "en");
    await go("/me/characters");
    await page.locator("input[type=email]").first().waitFor();
    await shot("characters");
    await go("/login");
    await page.getByText("Create account", { exact: true }).first().click();
    await shot("register");
    await go("/privacy#analytics-controls");
    await page.getByRole("button", {name:"Turn off analytics"}).waitFor();
    await page.locator("#analytics-controls").scrollIntoViewIfNeeded();
    await shot("privacy");
    assert.deepEqual(visits, []);
    assert.deepEqual(errors, []);
    console.log(width, "passed");
  } finally {
    await context.close();
  }
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [320, 390, 1440]) await exercise(browser, width);
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
