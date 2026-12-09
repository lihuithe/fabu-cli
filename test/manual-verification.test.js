import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { chromePath } from '../src/account-binding.js';
import { ManualVerification, VERIFICATION_TIMEOUT } from '../src/manual-verification.js';
import { submitAndVerify } from '../src/submission.js';
import { PLATFORMS } from '../src/platforms.js';

async function setup(t, options) {
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const stages = [];
  const guard = await new ManualVerification(page, status => stages.push(status), { poll: 20, ...options }).start();
  t.after(() => guard.stop());
  return { page, guard, stages };
}

test('验证码等待保留原窗口，人工处理后继续，普通短信输入框不会触发', { timeout: 12_000 }, async t => {
  const { page, guard, stages } = await setup(t);
  await page.setContent('<iframe srcdoc="<h2>点字验证</h2>"></iframe><input placeholder="短信验证码">');
  await page.frameLocator('iframe').getByText('点字验证').waitFor({ state: 'visible' });
  let started = false;
  const pending = guard.prepare(() => { started = true; });
  while (!stages.length) await page.waitForTimeout(10);
  assert.equal(started, false);
  await page.locator('iframe').evaluate(el => el.remove());
  await pending;
  assert.equal(started, true);
  assert.deepEqual(stages, ['awaiting_verification', 'resuming']);
});

test('人工验证连续超时会结束任务并释放窗口', { timeout: 12_000 }, async t => {
  assert.equal(VERIFICATION_TIMEOUT, 7_200_000);
  const { page, guard } = await setup(t, { timeout: 120 });
  await page.setContent('<h2>点字验证</h2>');
  await assert.rejects(guard.prepare(() => assert.fail('不应上传')), { code: 'VERIFICATION_TIMEOUT' });
  await assert.rejects(guard.check(), { code: 'VERIFICATION_TIMEOUT' });
});

test('发布后出现验证码，经过普通回执时限也只提交一次', { timeout: 12_000 }, async t => {
  const { page, stages } = await setup(t);
  await page.setContent('<button onclick="window.clicks=(window.clicks||0)+1;document.querySelector(\'h2\').textContent=\'滑块验证\'">发布</button><h2></h2>');
  const result = submitAndVerify(page, PLATFORMS.douyin, () => {}, { timeoutMs: 150 });
  while (!stages.includes('awaiting_verification')) await page.waitForTimeout(10);
  await page.waitForTimeout(180);
  await page.evaluate(() => { document.querySelector('h2').textContent = '发布成功'; });
  assert.equal((await result).outcome, 'submitted');
  assert.equal(await page.evaluate(() => window.clicks), 1);
});
