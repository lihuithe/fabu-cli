import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { chromePath } from '../src/account-binding.js';
import { submitAndVerify } from '../src/submission.js';
import { PLATFORMS } from '../src/platforms.js';
import { checkSohuUpload, prepareSohuVideo } from '../src/sohu-video.js';
import { ManualVerification } from '../src/manual-verification.js';

test('搜狐上传终止提示保留平台原因，第五个话题隐藏输入框后仍可完成填写', async t => {
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const message = '该视频已在发布中，本次上传终止';
  await page.setContent('<div class="up-history"><div class="video-info"><p class="p3">' + message + '</p></div></div>');
  await assert.rejects(checkSohuUpload(page), { code: 'SOHU_UPLOAD_STOPPED', message });
  await page.setContent(`<div class="tiptap" contenteditable="true"></div><textarea class="textarea-inner"></textarea>
    <div class="subjectComponents"><div class="input-inner-topic"><input class="input-topic"></div></div>
    <div class="radio_item"><span>个人观点，仅供参考</span><i class="radio_selected">✔</i></div><p>上传成功</p>`);
  await page.locator('.input-topic').evaluate(input => {
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      const tag = document.createElement('span');
      tag.textContent = input.value;
      input.before(tag);
      input.value = '';
      if (input.parentElement.querySelectorAll('span').length === 5) input.remove();
    });
  });
  const guard = await new ManualVerification(page, () => {}).start();
  t.after(() => guard.stop());
  const topics = ['日报', '周报', '复盘', '月报', '年报'];
  await prepareSohuVideo(page, PLATFORMS.sohu, { topics, title: '工作记录', content: '测试', declaration: '个人观点，仅供参考' }, () => {});
  assert.deepEqual(await page.locator('.input-inner-topic span').allTextContents(), topics);
});

test('三个视频平台只有点击后的明确回执才算接受提交，落盘回调发生在点击前', async () => {
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  try {
    const page = await browser.newPage();
    for (const [key, button, receipt] of [['douyin', '发布', '发布成功'], ['channels', '发表', '发表成功'], ['bilibili', '投稿', '投稿成功']]) {
      await page.setContent(`<button onclick="window.clickedAfterCheckpoint=window.checkpoint;document.querySelector('div').textContent='${receipt}'">${button}</button><div></div>`);
      const result = await submitAndVerify(page, PLATFORMS[key], async () => { await page.evaluate(() => { window.checkpoint = true; }); }, { timeoutMs: 1000 });
      assert.equal(result.outcome, 'submitted');
      assert.equal(result.evidence.source, 'platform_receipt');
      assert.equal(await page.evaluate(() => window.clickedAfterCheckpoint), true);
    }
  } finally { await browser.close(); }
});

test('只有按钮点击、页面跳转、已有回执都不能误判成一次新的成功提交', async () => {
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent('<button onclick="this.textContent=\'正在提交\'">发布</button>');
    let attempts = 0;
    await assert.rejects(submitAndVerify(page, PLATFORMS.douyin, () => { attempts++; }, { timeoutMs: 100 }), { code: 'SUBMISSION_UNKNOWN' });
    assert.equal(attempts, 1);
    await page.setContent('<div>发布成功</div><button>发布</button>');
    await assert.rejects(submitAndVerify(page, PLATFORMS.douyin, () => { attempts++; }, { timeoutMs: 100 }), { code: 'STALE_SUBMISSION_RECEIPT' });
    assert.equal(attempts, 1);
  } finally { await browser.close(); }
});

test('搜狐回执必须是同标题的新作品 ID，上传或已有记录不能确认提交', async () => {
  const { sohuReceipt, SOHU_LIST_URL } = await import('../src/sohu-video.js');
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  try {
    const page = await browser.newPage();
    await page.route('https://tv.sohu.com/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body:
      '<dl><dd class="col-info"><p class="info-vname"><a>周报</a></p><span class="videoId"><span class="txt">12345</span></span><span class="info-st">转码中</span></dd></dl>' }));
    await page.goto(SOHU_LIST_URL);
    const expected = { title: '周报' };
    const context = { submittedAt: new Date().toISOString(), previousIds: ['12345'] };
    assert.equal(await sohuReceipt(page, expected, context), null);
    context.previousIds = [];
    assert.equal(await sohuReceipt(page, { title: '另一条' }, context), null);
    assert.equal((await sohuReceipt(page, expected, context)).video_id, '12345');
    await page.locator('.info-st').evaluate(el => { el.textContent = '草稿'; });
    assert.equal(await sohuReceipt(page, expected, context), null);
    await page.setContent('<dl><dd class="col-info"></dd><dd class="col-info"><p class="info-vname"><a>周报</a></p><span class="videoId"><span class="txt">12345</span></span><span class="info-st">审核通过</span><div class="row3"><p class="l"><span class="txt">定时发布时间：2026-12-11 13:00</span></p></div></dd></dl>');
    context.previousIds = ['12345'];
    const scheduled = { ...expected, scheduledAt: '2026-12-11T13:00' };
    assert.equal(await sohuReceipt(page, scheduled, context), null);
    context.previousUploads = ['12345'];
    assert.equal((await sohuReceipt(page, scheduled, context)).verification, 'updated_upload_record');
    assert.equal(await sohuReceipt(page, { ...scheduled, scheduledAt: '2026-12-11T17:00' }, context), null);
  } finally { await browser.close(); }
});
