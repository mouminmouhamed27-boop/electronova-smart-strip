const fs = require("fs");
const { test, expect } = require("@playwright/test");

const BASE_URL = (process.env.SITE_BASE_URL || "https://electronova-smart-strip.up.railway.app").replace(/\/+$/, "");
const SITE_URL = `${BASE_URL}/#outlets`;
const VERSION = process.env.SITE_VERSION || "20261209c";

test("وسوم CSS/JS والأصول في الصفحة بالإصدار الصحيح وبدون أخطاء تحميل أو 404", async ({
  page,
}) => {
  const failedAssets = [];
  const host = new globalThis.URL(SITE_URL).host;

  page.on("response", (res) => {
    const u = new globalThis.URL(res.url());
    if (u.host === host && res.status() >= 400) {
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

test("مفيش أخطاء Console ولا 401/404 للضيف", async ({ page }) => {
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  page.on(
    "response",
    (r) => (r.status() === 401 || r.status() === 404) && errors.push(`${r.status()} ${r.url()}`),
  );

  await page.goto(SITE_URL, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(4500);
  expect(errors).toEqual([]);
});

test("الضيف لا يستطيع التحكم (تعطيل وقت Offline أو نافذة الدخول وقت Online)", async ({
  page,
}) => {
  await page.goto(SITE_URL, { waitUntil: "networkidle" });

  const btn = page.locator("#btnMasterToggle");
  await expect(btn).toBeVisible();

  if (await btn.isDisabled()) {
    await expect(page.locator("#stripStatusText")).toContainText(/غير متصل|Offline/);
    return;
  }

  await btn.click();
  await expect(page.locator("#authModal")).toBeVisible();
});

test("تبديل المظهر Dark / Light وتبديل الـ Accent يعملان بدون أخطاء", async ({ page }) => {
  await page.goto(SITE_URL, { waitUntil: "networkidle" });
  const toggle = page.locator("#btnThemeToggle");
  await expect(toggle).toBeVisible();

  const before = await page.evaluate(
    () => document.documentElement.getAttribute("data-theme") || "dark",
  );
  await toggle.click();
  const after = await page.evaluate(
    () => document.documentElement.getAttribute("data-theme") || "dark",
  );
  expect(after).not.toBe(before);

  await page.goto(`${BASE_URL}/#appearance`, { waitUntil: "networkidle" });
  await page.locator('#accentSwatches [data-accent-pick="cobalt"]').click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute("data-accent")))
    .toBe("cobalt");

  await page.locator('#accentSwatches [data-accent-pick="emerald"]').click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute("data-accent")))
    .toBe("emerald");
});

test("التنقل عبر كل الصفحات على الموبايل 360x740 بدون أخطاء أو سكرول أفقي", async ({
  page,
}) => {
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  await page.setViewportSize({ width: 360, height: 740 });

  for (const hash of ["#outlets", "#routines", "#activity", "#appearance", "#settings", "#about"]) {
    await page.goto(`${BASE_URL}/${hash}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow, `Horizontal overflow on ${hash}`).toBeLessThanOrEqual(0);
  }

  fs.mkdirSync("test-results", { recursive: true });
  await page.screenshot({ path: "test-results/mobile.png", fullPage: true });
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
  await page.locator("#btnHeaderAuth").click();
  await expect(page.locator("#authModal")).toBeVisible();

  await page.locator("#authEmailInput").fill(email);
  await page.locator("#authPasswordInput").fill(password);
  await page.locator("#btnSubmitAuth").click();

  await expect(page.locator("#authModal")).toHaveClass(/hidden/, {
    timeout: 15000,
  });

  await page.goto(`${BASE_URL}/#settings`, { waitUntil: "networkidle" });
  await expect(page.locator("#settingsUserEmail")).toContainText(email);
  expect(errors).toEqual([]);
});

test("تفعيل وضع المحاكاة المحلي وتبديل مخرج بدون أخطاء", async ({ page }) => {
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(`${BASE_URL}/#settings`, { waitUntil: "networkidle" });
  await page.locator("#btnToggleMockMode").click();

  await page.locator('aside nav a[href="#outlets"]').click();
  const firstSwitch = page.locator("#outletSwitch1");
  await expect(firstSwitch).toBeVisible();
  await expect(firstSwitch).toBeEnabled({ timeout: 10000 });

  const before = await firstSwitch.getAttribute("aria-checked");
  await firstSwitch.click();
  await expect(firstSwitch).not.toHaveAttribute("aria-checked", String(before));

  expect(errors).toEqual([]);
});

test("ظهور أيقونات 3D ومعالج ربط ESP32 ذو الـ 4 خطوات بدون أخطاء Console أو Overflow على 360px", async ({
  page,
}) => {
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(SITE_URL, { waitUntil: "networkidle" });

  for (const id of [1, 2, 3, 4]) {
    const img = page.locator(`#outletDeviceImg${id}`);
    await expect(img).toBeVisible();
    const loaded = await img.evaluate(
      (el) => el.complete && el.naturalWidth > 0 && /\/assets\/svg\/devices-3d\/.+-(on|off)\.svg$/.test(el.getAttribute("src") || ""),
    );
    expect(loaded, `3D icon #outletDeviceImg${id} failed to load`).toBe(true);
  }

  await page.goto(`${BASE_URL}/#settings`, { waitUntil: "networkidle" });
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

test("بطاقة حساب جوجل والمزامنة السحابية في أعلى الإعدادات (وضع الضيف + تفعيل Google)", async ({
  page,
}) => {
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  // 1) Guest mode when GOOGLE_WEB_CLIENT_ID is not set (googleEnabled: false)
  await page.route("**/api/auth/config", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        googleEnabled: false,
        googleWebClientId: null,
        allowRegistration: false,
      }),
    }),
  );

  await page.goto(`${BASE_URL}/#settings`, { waitUntil: "networkidle" });
  const card = page.locator("#googleCloudSyncCard");
  await expect(card).toBeVisible();
  await expect(page.locator("#googleSyncCardTitle")).toHaveText(
    "حساب جوجل والمزامنة السحابية",
  );
  await expect(page.locator("#googleSyncStatusBadge")).toHaveText(
    "وضع الضيف • محفوظ محلياً فقط",
  );
  await expect(page.locator("#btnSettingsGoogleSignIn")).toBeHidden();
  await expect(page.locator("#settingsGoogleNotice")).toContainText(
    "GOOGLE_WEB_CLIENT_ID",
  );

  // Verify card is the first child at the top of .settings-bento-grid
  const firstCardId = await page.evaluate(
    () =>
      document.querySelector("#screen-settings .settings-bento-grid")
        ?.firstElementChild?.id || "",
  );
  expect(firstCardId).toBe("googleCloudSyncCard");

  // 2) Guest mode when googleEnabled: true -> prominent Google Sign-In button is shown
  await page.unroute("**/api/auth/config");
  await page.route("**/api/auth/config", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        googleEnabled: true,
        googleWebClientId: "1234567890-test.apps.googleusercontent.com",
        allowRegistration: false,
      }),
    }),
  );
  await page.reload({ waitUntil: "networkidle" });
  const googleBtn = page.locator("#btnSettingsGoogleSignIn");
  await expect(googleBtn).toBeVisible();
  await expect(googleBtn).toContainText("تسجيل الدخول بحساب جوجل");
  await expect(page.locator("#settingsGoogleNotice")).toBeHidden();

  expect(errors).toEqual([]);
});
