const fs = require("fs");
const { test, expect } = require("@playwright/test");

const BASE_URL = (process.env.SITE_BASE_URL || "https://electronova-smart-strip.up.railway.app").replace(/\/+$/, "");
const SITE_URL = `${BASE_URL}/#home`;
// عدّل الرقم ده لآخر ?v= مرفوع في public/index.html (مثلاً 20261205g أو 20261209a)

const VERSION = process.env.SITE_VERSION || "20261209a";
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

test("التنقل عبر كل الصفحات على الموبايل 360x740 بدون أخطاء أو سكرول أفقي", async ({
  page,
}) => {
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  await page.setViewportSize({ width: 360, height: 740 });
  const baseUrl = `${BASE_URL}/`;

  for (const hash of ["#home", "#outlets", "#energy", "#settings"]) {
    await page.goto(`${baseUrl}${hash}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow, `Horizontal overflow on ${hash}`).toBeLessThanOrEqual(0);
  }

  expect(errors).toEqual([]);
});

test("ثبات الشريط الجانبي على الديسكتوب 1280x800", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(SITE_URL, { waitUntil: "networkidle" });

  const firstNavLink = page.locator("aside nav a").first();
  await expect(firstNavLink).toBeVisible();
  const box = await firstNavLink.boundingBox();
  expect(box).not.toBeNull();
  expect(box.y).toBeLessThan(260);
});

test("تسجيل الدخول الحقيقي وفتح نافذة الحساب بدون أخطاء", async ({ page }) => {
  const email = process.env.TEST_EMAIL;
  const password = process.env.TEST_PASSWORD;
  test.skip(!email || !password, "TEST_EMAIL / TEST_PASSWORD غير متوفرين");

  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(SITE_URL, { waitUntil: "networkidle" });
  await page.locator("#btnAuthTopbar").click();
  await expect(page.locator("#authModal")).toBeVisible();

  await page.locator("#authEmailInput").fill(email);
  await page.locator("#authPasswordInput").fill(password);
  await page.locator("#btnSubmitAuth").click();

  await expect(page.locator("#authModal")).toHaveClass(/hidden/, {
    timeout: 15000,
  });

  await page.locator("#btnAuthTopbar").click();
  await expect(page.locator("#accountModal")).toBeVisible();
  await expect(page.locator("#accountModal")).toContainText("المالك");

  expect(errors).toEqual([]);
});

test("تفعيل وضع المحاكاة المحلي وتبديل مخرج بدون أخطاء", async ({ page }) => {
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(
    `${BASE_URL}/#settings`,
    { waitUntil: "networkidle" },
  );

  await page.locator('button.settings-tab-btn[data-tab="advanced"]').click();

  const details = page.locator("#settingsTab-advanced details.schedule-details").first();
  if (!(await details.evaluate((el) => el.open))) {
    await details.locator("summary").click();
  }

  await page.locator("#cfgTransport").selectOption("mock");
  await page.locator("#btnSaveSettings").click();

  await expect(page.getByText(/بيانات تجريبية/).first()).toBeVisible({
    timeout: 10000,
  });

  await page.locator('aside nav a[href="#home"]').click();
  const firstSwitch = page
    .locator('#quickTiles button[role="switch"]')
    .first();
  await expect(firstSwitch).toBeVisible();
  await expect(firstSwitch).toBeEnabled();

  const before = await firstSwitch.getAttribute("aria-checked");
  await firstSwitch.click();
  await expect(firstSwitch).not.toHaveAttribute("aria-checked", before);

  expect(errors).toEqual([]);
});

test("شاشة الإعدادات تعرض كارت المنزل ومسار السحابة ومعالج الربط وسويتشات الأمان بدون overflow على 360px", async ({
  page,
}) => {
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(
    `${BASE_URL}/#settings`,
    { waitUntil: "networkidle" },
  );

  await expect(page.locator("#homeProfileCard")).toBeVisible();
  await expect(page.locator("#homeNameDisplay")).toHaveText("منزلي الذكي");
  await expect(page.locator("#cloudPathDiagram")).toBeVisible();
  await expect(page.locator("#swConfirmMasterOff")).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#swAutoReconnect")).toHaveAttribute("aria-checked", "true");

  const swSingle = page.locator("#swConfirmSingleOff");
  const beforeSingle = await swSingle.getAttribute("aria-checked");
  await swSingle.click();
  await expect(swSingle).not.toHaveAttribute("aria-checked", beforeSingle);

  await page.locator("#btnOpenProvisionWizard").click();
  const wizModal = page.locator("#provisioningWizardModal");
  await expect(wizModal).toBeVisible();
  await expect(page.locator("#wizStep1")).toHaveClass(/active/);

  await page.locator("#btnWizNext").click();
  await expect(page.locator("#wizStep2")).toHaveClass(/active/);

  await page.locator("#btnWizNext").click();
  await expect(page.locator("#wizStep3")).toHaveClass(/active/);
  await expect(page.locator("#btnOpenPortalLink")).toHaveAttribute("href", "http://192.168.4.1");

  await page.locator("#btnWizNext").click();
  await expect(page.locator("#wizStep4")).toHaveClass(/active/);
  await expect(page.locator("#btnVerifyCloudConn")).toBeVisible();

  await page.locator("#btnWizDone").click();
  await expect(wizModal).toHaveClass(/hidden/);

  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("ظهور أيقونات الأجهزة الـ 3D وتبديل الـ Accent بدون أخطاء Console أو Overflow على 360px", async ({
  page,
}) => {
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`${BASE_URL}/#outlets`, { waitUntil: "networkidle" });

  for (const id of [1, 2, 3, 4]) {
    const img = page.locator(`#imgOutlet${id}`);
    await expect(img).toBeVisible();
    const loaded = await img.evaluate(
      (el) => el.complete && el.naturalWidth > 0 && /\/assets\/svg\/devices-3d\/(router|cpu|lamp|fan|plug)-(on|off)\.svg$/.test(el.getAttribute("src") || ""),
    );
    expect(loaded, `3D icon #imgOutlet${id} failed to load`).toBe(true);
  }

  await page.goto(`${BASE_URL}/#settings`, { waitUntil: "networkidle" });
  await page.locator('#accentPickerGroup button[data-accent-option="amber"]').click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute("data-accent")))
    .toBe("amber");
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("electronova_accent")))
    .toBe("amber");

  await page.locator('#accentPickerGroup button[data-accent-option="emerald"]').click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute("data-accent")))
    .toBe("emerald");

  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});
