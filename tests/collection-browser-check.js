/* Run separately against npm start with Playwright's Chromium and WebKit installed. */
const assert = require("node:assert/strict");
const { mkdir } = require("node:fs/promises");
const path = require("node:path");
const { chromium, webkit } = require(process.env.PLAYWRIGHT_CORE_PATH || "playwright-core");

const origin = process.env.TEST_ORIGIN || "http://localhost:3100";
const screenshots = path.resolve(__dirname, "../.cache/collection-browser");
const eventName = "返金確認の会";
const memberName = "きんじょー";

async function checkRefund(browserType) {
  const engine = browserType.name();
  const browser = await browserType.launch({ headless: true });

  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));

    const row = page.locator(".collection-row").filter({ hasText: memberName });
    async function screenshot(state) {
      const size = await page.evaluate(() => ({
        viewport: innerWidth,
        document: document.documentElement.scrollWidth,
      }));
      assert.equal(size.viewport, 390);
      assert.ok(size.document <= size.viewport, `${engine}: horizontal overflow (${state})`);
      await row.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(screenshots, `${engine}-390-${state}.png`),
      });
    }

    const response = await page.goto(origin);
    assert.equal(response.status(), 200);
    await page.getByRole("button", { name: "新しい会をつくる" }).click();
    await page.getByLabel("会の名前", { exact: true }).fill(eventName);
    await page.getByLabel("開催日", { exact: true }).fill("2025-01-01");
    await page.getByLabel("お店の会計（円）", { exact: true }).fill("2500");
    await page.getByRole("button", { name: "参加者を追加" }).click();
    await page.getByLabel("名前", { exact: true }).fill(memberName);
    const fixed = page.getByLabel("固定額（任意・円）", { exact: true });
    await fixed.fill("2500");

    async function saveEvent() {
      await page.getByRole("button", { name: "設定を保存する" }).click();
      await page.getByRole("status").filter({ hasText: "会の設定と参加者を保存しました" }).waitFor();
    }

    await saveEvent();
    const eventId = new URL(page.url()).pathname.split("/").at(-1);

    function storedMember() {
      return page.evaluate((id) => {
        const data = JSON.parse(localStorage.getItem("nsa:v1"));
        return data.events.find((event) => event.id === id).members[0];
      }, eventId);
    }

    const settingsTab = page.getByRole("link", { name: "01 設定・参加者" });
    const collectionTab = page.getByRole("link", { name: "03 集金チェック" });
    const amount = row.locator(".collection-amount");
    const paid = row.getByRole("checkbox", { name: "集金済み", exact: true });
    const exempt = row.getByRole("checkbox", { name: "集金不要", exact: true });
    const warning = row.getByText(/2,500円\s*の返金が必要/);

    await collectionTab.click();
    assert.equal(await amount.innerText(), "2,500円");
    await paid.check();
    const { payment } = await storedMember();
    assert.equal(payment?.amount, 2500);

    await settingsTab.click();
    await fixed.fill("0");
    await saveEvent();
    await collectionTab.click();
    await warning.waitFor();
    assert.equal(await amount.innerText(), "0円");
    assert.deepEqual((await storedMember()).payment, payment);
    await screenshot("refund-needed");
    assert.equal(await paid.count(), 1, `${engine}: the recorded payment must remain visible`);
    assert.ok(await paid.isChecked());
    assert.ok(await paid.isEnabled());
    assert.match(await warning.innerText(), /返金後に集金記録を取り消してください/);

    await paid.uncheck();
    await exempt.waitFor();
    assert.equal(await warning.count(), 0);
    assert.equal((await storedMember()).payment, null);

    await page.reload();
    await exempt.waitFor();
    assert.ok(await exempt.isDisabled());
    assert.equal(await exempt.isChecked(), false);
    assert.equal(await warning.count(), 0);
    assert.equal((await storedMember()).payment, null);
    await screenshot("refund-cleared");
    assert.deepEqual(errors, []);

    console.log(`${engine}: 390px zero-fee refund passed`);
  } finally {
    await browser.close();
  }
}

async function main() {
  await mkdir(screenshots, { recursive: true });
  const results = await Promise.allSettled([checkRefund(chromium), checkRefund(webkit)]);
  for (const result of results) {
    if (result.status === "rejected") {
      console.error(result.reason);
      process.exitCode = 1;
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
