const fs = require("fs");
const { test, expect } = require("@playwright/test");

const SITE_URL = "https://electronova-smart-strip.up.railway.app/#home";
// عدّل الرقم ده لآخر ?v= مرفوع في public/index.html (مثلاً 20261205g أو 20261205h)

const VERSION = process.env.SITE_VERSION || "20261205i";
test("وسوم CSS/JS الرئيسية في الصفحة بالإصدار الصحيح وبدون أخطاء تحميل", async ({
  page,
}) => {
  const failedAssets = [];
  const host = new globalThis.URL(SITE_URL).host;

  page.on("response", (res) => {
    const u = new globalThis.URL(res.url());
    if (
      u.host === host &&
      /\.(css|js)$/.test(u.pathname) &&
      res.status() >= 400
    ) {
      failedAssets.push(`${res.status()} ${res.url()}`);
    }
  });

  await page.goto(SITE_URL, { waitUntil: "networkidle" });

  const entryTags = await page.evaluate(() => {
    const els = [
      ...document.querySelectorAll('link[rel="stylesheet"][href], script[src]'),
    ];
    return els
      .map((el) => el.getAttribute("href") || el.getAttribute("src") || "")
      .filter((src) => src && !src.startsWith("http"));
  });

  expect(entryTags.length).toBeGreaterThan(0);
  expect(entryTags.filter((src) => !src.includes(`v=${VERSION}`))).toEqual([]);
  expect(failedAssets).toEqual([]);
});

test("مفيش أخطاء Console ولا 401 للضيف", async ({ page }) => {
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  page.on(
    "response",
    (r) => r.status() === 401 && errors.push(`401 ${r.url()}`),
  );

  await page.goto(SITE_URL, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(6000);
  expect(errors).toEqual([]);
});

test("الضيف لا يستطيع التحكم (تعطيل وقت Offline أو نافذة الدخول وقت Online)", async ({
  page,
}) => {
  await page.goto(SITE_URL, { waitUntil: "networkidle" });

  const btn = page
    .getByRole("button", { name: /فصل كل المخارج|فصل الكل/ })
    .first();
  await expect(btn).toBeVisible();

  if (await btn.isDisabled()) {
    await expect(page.getByText(/غير متصل/).first()).toBeVisible();
    return;
  }

  await btn.click();
  await expect(page.getByText("سجّل الدخول للتحكم").first()).toBeVisible();
});

test("تبديل المظهر Dark / Light يعمل بدون أخطاء", async ({ page }) => {
  await page.goto(SITE_URL, { waitUntil: "networkidle" });
  const toggle = page.locator('button[aria-label*="المظهر"]').first();
  await expect(toggle).toBeVisible();

  const before = await page.evaluate(
    () => document.documentElement.getAttribute("data-theme") || "dark",
  );
  await toggle.click();
  const after = await page.evaluate(
    () => document.documentElement.getAttribute("data-theme") || "dark",
  );
  expect(after).not.toBe(before);
});

test("الموبايل 360px من غير سكرول أفقي", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(SITE_URL, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);

  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  fs.mkdirSync("test-results", { recursive: true });
  await page.screenshot({ path: "test-results/mobile.png", fullPage: true });
});
