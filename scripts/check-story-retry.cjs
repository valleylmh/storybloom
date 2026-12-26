// Start an isolated Next service without a Turnstile key, then run
// NODE_PATH=<playwright node_modules> node scripts/check-story-retry.cjs http://127.0.0.1:3000
// The browser handles every API response locally. No provider or account is used.
const { chromium, webkit, devices } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const base = new URL(process.argv[2]);
assert.equal(base.protocol, "http:");
assert.equal(base.hostname, "127.0.0.1");
const output = process.argv[3];

async function check(browser, width, en, failure) {
  const id = [browser.browserType().name(), width, en ? "en" : "zh", failure].join("-");
  const context = await browser.newContext({
    ...(width < 700 ? devices["iPhone 13"] : {}),
    viewport: { width, height: width === 320 ? 568 : width === 390 ? 664 : 900 },
    locale: en ? "en-US" : "zh-CN", serviceWorkers: "block",
  });
  const idea = en ? "A hedgehog makes a lantern for a lost rabbit." : "一只小刺猬做了一盏小灯，送迷路的小兔子回家。";
  const cast = en ? ["Pip", "Moss"] : ["小刺猬", "小兔子"];
  const requests = [];
  const issues = [];
  let extractions = 0;
  await context.addInitScript(() => localStorage.setItem("a7s_ignore", "true"));
  await context.route("**/*", async route => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.origin !== base.origin) return route.abort();
    if (u.pathname === "/api/story-entities") {
      extractions += 1;
      return route.fulfill({ json: { entities: [{
        name: "Initial", relation: en ? "Child" : "孩子", kind: "person", isProtagonist: true,
      }] } });
    }
    if (u.pathname === "/api/generate") {
      if (req.method() === "POST") {
        const input = req.postDataJSON();
        requests.push(input);
        if (failure === "reject") {
          return route.fulfill({ status: 503, json: { error: "故事生成失败，请稍后再试。" } });
        }
        return route.fulfill({ status: 202, json: {
          taskId: input.generationTaskId, status: "generating_text",
        } });
      }
      return route.fulfill({ json: {
        taskId: requests.at(-1).generationTaskId, status: "failed",
        retryable: true, error: "故事生成失败，请稍后再试。",
      } });
    }
    if (u.pathname.startsWith("/api/")) return route.fulfill({ json: [] });
    return req.method() === "GET" ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  page.on("pageerror", error => issues.push(error.message));
  page.setDefaultTimeout(13000);
  async function snapshot(label) {
    if (output) await page.screenshot({
      path: path.join(output, id + "-" + label + ".jpg"), scale: "css", quality: 82,
    });
  }
  try {
    await page.goto(base.origin + (en ? "/en" : "/"), { waitUntil: "load", timeout: 90000 });
    await page.locator(".home-language-toggle[aria-disabled=false]").waitFor();
    const field = page.locator("#home-story-idea");
    await field.fill(idea);
    const next = page.locator(".story-search button[type=submit]").first();
    const dialog = page.getByRole("dialog").first();
    const names = dialog.locator('input[type="text"]');
    const toggle = dialog.getByRole("switch", { name: /同时生成绘本并保存为成长记录|Save as a Moment/ });
    const settings = dialog.locator("details select");
    await next.click();
    await page.waitForFunction(() => document.querySelector('[role=dialog] input[type=text]')?.value === "Initial");
    // Next dev can mount effects twice. Measure any new call after failure.
    const beforeRetry = extractions;
    assert.ok(beforeRetry >= 1);
    await names.first().fill(cast[0]);
    await dialog.getByRole("button", { name: /添加宠物|Add pet/ }).click();
    await names.nth(1).fill(cast[1]);
    if ((await toggle.getAttribute("aria-checked")) === "true") await toggle.click();
    await dialog.locator("details summary").click();
    for (const [i, value] of ["cartoon", "4", "6-8", "en-zh"].entries()) {
      await settings.nth(i).selectOption(value);
    }
    const confirm = dialog.getByRole("button", { name: /确认并开始生成|Confirm & create/ });
    const box = await confirm.boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= page.viewportSize().height, "Confirm must stay visible");
    await confirm.click();
    const alert = page.locator(".generation-unavailable[role=alert]");
    await alert.waitFor();
    if (en) assert.doesNotMatch(await alert.innerText(), /[\u4e00-\u9fff]/);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].customTheme, idea);
    assert.equal(requests[0].storyReferences[0].name, cast[1]);
    assert.doesNotMatch(JSON.stringify(requests), /retryCast|retryDraft|reselectImages/);
    await snapshot("failure");
    await alert.getByRole("button", { name: en ? "Back to draft" : "返回编辑草稿" }).click();
    await page.waitForFunction(v => document.querySelector("#home-story-idea")?.value === v, idea);
    assert.equal(new URL(page.url()).searchParams.has("task"), false);
    assert.ok(!decodeURIComponent(page.url()).includes(idea));
    assert.equal(await dialog.count(), 0);
    assert.equal(await page.locator(".analytics-consent-banner").count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    await snapshot("restored");
    await next.click();
    await dialog.waitFor();
    assert.deepEqual(await names.evaluateAll(es => es.map(e => e.value)), cast);
    assert.equal(await toggle.getAttribute("aria-checked"), "false");
    assert.deepEqual(await settings.evaluateAll(es => es.map(e => e.value)), ["cartoon", "4", "6-8", "en-zh"]);
    assert.equal(extractions, beforeRetry, "Restored roles should not be overwritten by a new extraction");
    assert.ok(await confirm.isVisible());
    await snapshot("cast");
    await dialog.getByRole("button", { name: en ? "Close" : "关闭", exact: true }).click();
    await field.fill(en ? "A bear builds a snowman." : "小熊堆雪人。");
    await next.click();
    await page.waitForFunction(() => document.querySelector('[role=dialog] input[type=text]')?.value === "Initial");
    assert.equal(await names.count(), 1, "Do not reuse a previous cast after changing the idea");
    assert.ok(extractions > beforeRetry, "Edited ideas must get fresh character suggestions");
    assert.equal(requests.length, 1, "Never retry a paid submission automatically");
    assert.deepEqual(issues, []);
    console.log(id, "passed");
  } catch (error) {
    await snapshot("issue").catch(() => {});
    console.error(id, "failed", error.message.slice(0, 310), issues.slice(0, 3));
    process.exitCode = 1;
  } finally {
    await context.close();
  }
}

(async () => {
  if (output) await fs.mkdir(output, { recursive: true });
  const engine = process.argv[4] === "webkit" ? webkit : chromium;
  const browser = await engine.launch(engine === chromium ? { channel: "chrome" } : {});
  try {
    for (const [width, en] of [[320, false], [390, true], [1440, false], [1440, true]]) {
      for (const failure of ["reject", "task"]) await check(browser, width, en, failure);
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
