// Run with a local Next service (A7S_SECRET_KEY unset) and Playwright.
// node scripts/check-a7s-browser.cjs http://127.0.0.1:8432 /tmp/a7s-quality-privacy.js
// The second argument is the published script, not a mock. All analytics POSTs
// are fulfilled inside Chrome, so this test never contributes to the dashboard.
const { chromium, devices } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const local = new URL(process.argv[2]);
assert.equal(local.hostname, "127.0.0.1");
assert.equal(local.protocol, "http:");
const sdk = fs.readFileSync(process.argv[3]);
const evidence = process.argv[4];
if (evidence) fs.mkdirSync(evidence, { recursive: true });
const scriptURL = "https://a7s.ai/js/a7s-quality-privacy.js";
const origin = local.origin;
const choice = "storybloom.analytics-consent.v1";
const previousDeny = JSON.stringify({ version: "2026-08", status: "denied", updatedAt: "2026-08-01T00:00:00Z" });

async function check(browser, mobile) {
  const context = await browser.newContext({
    ...(mobile ? devices["iPhone 13"] : { viewport: { width: 1440, height: 900 } }),
    locale: mobile ? "zh-CN" : "en-US", serviceWorkers: "block",
  });
  const events = [], unexpected = [], errors = [];
  let scripts = 0, mockedGenerations = 0;
  let taskId;
  await context.route("**/*", async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname.startsWith("/_vercel/insights/") || url.hostname.endsWith("vercel-insights.com")) {
      unexpected.push(url.pathname);
      return route.abort();
    }
    if (req.url() === scriptURL) {
      scripts++;
      if (req.headers().referer) unexpected.push("SDK referrer");
      // A7s suppresses localhost by default. Enable its documented debug flag
      // in the intercepted test response only, with all POSTs handled below.
      return route.fulfill({
        contentType: "application/javascript",
        body: 'document.currentScript.setAttribute("data-debug", "");\n' + sdk.toString(),
      });
    }
    if (req.url() === "https://a7s.ai/api/event" && req.method() === "POST") {
      if (req.headers().referer) unexpected.push("event referrer");
      events.push(req.postDataJSON());
      return route.fulfill({ status: 202, headers: { "Access-Control-Allow-Origin": "*" }, body: "" });
    }
    if (url.origin !== origin) {
      if (url.hostname.endsWith("a7s.ai")) unexpected.push(url.pathname);
      return route.abort();
    }
    // Only the server response is synthetic. The site's form, preview,
    // matching, deduplication and A7s transport run unmodified.
    if (url.pathname === "/api/story-entities") return route.fulfill({ json: { entities: [] } });
    if (url.pathname === "/api/generate" && req.method() === "POST") {
      const input = req.postDataJSON();
      taskId = input.generationTaskId;
      mockedGenerations++;
      const pages = Array.from({length: 8}, (_, i) => ({
        page: i + 1, zhText: "PRIVATE_TEXT", enText: "PRIVATE_TEXT", illustrationPrompt: "PRIVATE_PROMPT",
        imageStatus: "complete", imageUrl: "/library/xiyouji/shi-hou-chu-shi/" + (i + 1) + ".webp",
      }));
      return route.fulfill({ json: {
        taskId, status: "ready",
        result: {
          storyId: "PRIVATE_BOOK", input, coverTitle: "PRIVATE_TITLE", pages, totalPages: pages.length,
          imagesPending: false, generationMode: "live", freeChanceLabel: "test",
        },
      } });
    }
    if (req.method() === "HEAD") return route.abort();
    if (req.method() !== "GET") return route.fulfill({status: 403, body: ""});
    return route.continue();
  });

  const page = await context.newPage();
  async function snapshot(name) {
    if (!evidence) return;
    await page.screenshot({
      path: require("node:path").join(evidence, (mobile ? "mobile-" : "desktop-") + name + ".jpg"),
      quality: 82, scale: "css",
    });
  }
  context.on("weberror", e => errors.push(e.error().message));
  page.setDefaultTimeout(25000);
  const path = mobile ? "/library" : "/en/library";
  const wait = ms => page.waitForTimeout(ms);
  const pageviews = () => events.filter(e => e.n === "pageview");
  async function go(route, enabled) {
    const response = await page.goto(origin + route, { waitUntil: "load", timeout: 90000 });
    assert.equal(response.status(), 200, route);
    if (enabled) await page.waitForFunction(() => window.a7s?.ready === 1);
    await wait(650);
    assert.equal(await page.locator(".analytics-consent-banner").count(), 0);
    assert.equal(await page.locator('script[src*="a7s.ai"]').count(), Number(enabled), route);
  }

  try {
    await go(path + "?utm_source=local-check&idea=PRIVATE_TEXT#PRIVATE_ANCHOR", true);
    await snapshot("library");
    assert.equal(pageviews().length, 1);
    assert.equal(pageviews()[0].u, origin + path + "?utm_source=local-check");
    assert.equal(pageviews()[0].s, "s_8n1jdg5d");
    assert.equal(await page.evaluate(key => localStorage.getItem(key), choice), null);
    assert.equal(await page.evaluate(() => localStorage.getItem("a7s_vid")), null);
    const attrs = await page.locator("#storybloom-a7s").evaluate(el => ({ ...el.dataset }));
    for (const name of ["cookieless", "outboundLinks", "scrollDepth"]) assert.ok(name in attrs);
    assert.equal(attrs.urlPrivacy, "standard");
    assert.equal(attrs.beforeSend, "storyBloomBeforeSend");

    await page.locator("button[data-locale]:visible").first().click();
    const second = mobile ? "/en/library" : "/library";
    await page.waitForURL(u => u.pathname === second);
    await wait(800);
    assert.deepEqual(pageviews().map(e => new URL(e.u).pathname), [path, second]);
    await snapshot("switched");
    assert.equal(scripts, 1, "duplicate A7s SDK");
    assert.ok(events.some(e => e.n === "engagement"));
    const count = events.length;
    await page.evaluate(() => {
      for (const path of ["/me/settings", "/family", "/login", "/library/my-books/PRIVATE_ID", "/s/PRIVATE_LINK", "/library/reading"]) {
        history.pushState(null, "", path);
        window.a7s("private_probe");
      }
    });
    await wait(400);
    assert.equal(events.length, count, "private route emitted events");
    await go("/login", false);
    await go("/me/settings", false);
    assert.equal(events.length, count);

    await go(mobile ? "/skill" : "/en/skill", true);
    await page.getByRole("button", { name: mobile ? "复制安装指令" : "Copy install prompt", exact: true }).click();
    await page.getByRole("button", { name: mobile ? "复制示例" : "Copy", exact: true }).first().click();
    const archive = page.locator("a[download]").first();
    await archive.evaluate(a => a.addEventListener("click", e => e.preventDefault(), { once: true }));
    await archive.click();
    await wait(400);
    for (const name of ["skill_install_copy_clicked", "skill_example_copy_clicked", "skill_download_clicked"]) {
      const matched = events.filter(e => e.n === name);
      assert.equal(matched.length, 1, name);
      assert.equal(matched[0].p.locale, mobile ? "zh" : "en");
    }
    await go(mobile ? "/" : "/en", true);
    await page.locator(".home-language-toggle[aria-disabled=false]").waitFor();
    await page.locator("#home-story-idea").fill("PRIVATE_DRAFT");
    await page.locator(".story-search button").first().click();
    await wait(450);
    const attempt = events.find(e => e.n === "story_generate_click");
    assert.match(attempt?.p?.generation_id || "", /^[0-9a-f]{32}$/);
    await page.locator('[role="dialog"] input[type="text"][maxlength="20"]').first().fill("PRIVATE_NAME");
    const saveMoment = page.getByRole("switch", { name: /同时生成绘本并保存为成长记录|Save as a Moment/, checked: true });
    if (await saveMoment.count()) await saveMoment.click();
    const creation = page.waitForRequest(req => req.url() === "https://a7s.ai/api/event" &&
      req.postDataJSON()?.n === "story_generated", { timeout: 25000 });
    const confirm = page.getByRole("button", { name: /确认并开始生成|Confirm & create/ });
    try {
      await Promise.all([creation, confirm.click()]);
    } catch (error) {
      await snapshot("generation-error");
      console.error({mockedGenerations, errors, eventNames: events.map(e => e.n),
        alerts: await page.getByRole("alert").allTextContents()});
      throw error;
    }
    await wait(600);
    assert.equal(mockedGenerations, 1);
    assert.ok(taskId);
    assert.ok(!JSON.stringify(events).includes(taskId));
    assert.equal(events.filter(e => e.n === "story_generate_click").length, 1);
    assert.equal(events.filter(e => e.n === "story_generated").length, 1);
    const complete = events.find(e => e.n === "story_generated");
    assert.deepEqual(complete?.p, attempt.p);
    assert.equal(complete.u, origin + (mobile ? "/" : "/en"));

    await go("/privacy#analytics-controls", true);
    const controls = page.locator(".analytics-privacy-controls button");
    await controls.scrollIntoViewIfNeeded();
    await snapshot("analytics-on");
    await controls.click();
    await page.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.status === "denied", choice);
    await snapshot("analytics-off");
    const stopped = events.length, loaded = scripts;
    await page.evaluate(() => window.a7s("optout_probe"));
    await go(path, false);
    await go("/privacy#analytics-controls", false);
    assert.equal(scripts, loaded);
    assert.equal(events.length, stopped, "analytics after opt-out");

    await controls.click();
    await page.waitForFunction(() => window.a7s?.ready === 1);
    await wait(350);
    assert.equal(pageviews().at(-1).u, origin + "/privacy");
    assert.equal(events.length, stopped + 1, "one pageview after re-enable");
    // A preference changed in another tab must affect loaded SPA listeners.
    const other = await context.newPage();
    await other.goto(origin + "/login", { waitUntil: "load" });
    await other.evaluate(([key, value]) => localStorage.setItem(key, value), [choice, previousDeny]);
    const beforeLegacy = events.length;
    await page.evaluate(() => window.a7s("cross_tab_probe"));
    await go(path, false);
    await page.evaluate(key => {
      localStorage.removeItem(key);
      localStorage.setItem("a7s_ignore", "true");
    }, choice);
    await go(path, false);
    assert.equal(events.length, beforeLegacy);
    assert.equal(await page.evaluate(() => localStorage.getItem("a7s_ignore")), "true");
    assert.equal(await page.evaluate(() => localStorage.getItem("a7s_vid")), null);
    assert.ok(events.every(e => !e.v && e.s === "s_8n1jdg5d"));
    assert.doesNotMatch(JSON.stringify(events), /PRIVATE_|private_probe|optout_probe|cross_tab_probe/);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ device: mobile ? "mobile" : "desktop", pageviews: pageviews().length,
      events: [...new Set(events.map(e => e.n))], vercel: 0, privateVisits: 0, afterOptOut: 0, popup: false }));
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    await check(browser, true);
    await check(browser, false);
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
