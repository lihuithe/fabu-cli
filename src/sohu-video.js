import { ManualVerification, verificationFor } from './manual-verification.js';
export const SOHU_LIST_URL = 'https://tv.sohu.com/s/center/index.html#/video/list';

function stoppedUpload(page) {
  return page.locator('.up-history .video-info .p3').filter({ hasText: '本次上传终止' });
}

export async function checkSohuUpload(page) {
  const rejection = stoppedUpload(page);
  if (await rejection.isVisible()) {
    throw Object.assign(new Error((await rejection.innerText()).trim()), { code: 'SOHU_UPLOAD_STOPPED' });
  }
}

async function selectRadio(page, label) {
  const row = page.locator('.radio_item').filter({ has: page.getByText(label, { exact: true }) });
  await row.click();
  await row.locator('.radio_selected').waitFor({ state: 'visible' });
}

async function setCover(page, file, step) {
  const card = page.locator('dt.video-pic');
  const before = await card.locator('img').evaluateAll(images => images[0]?.src || '');
  const preview = page.locator('.modify-cover img.photo');
  await step(async () => {
    if (!await preview.isVisible()) await card.getByText('修改封面').click();
  });
  const initial = await preview.getAttribute('src');
  await step(() => page.locator('.modify-cover input[type=file]').setInputFiles(file));
  await step(() => page.waitForFunction(old => {
    const image = document.querySelector('.modify-cover img.photo');
    return image?.complete && image.naturalWidth > 0 && image.getAttribute('src') !== old;
  }, initial, { timeout: 60_000 }));
  await step(async () => {
    if (await preview.isVisible()) await page.getByRole('link', { name: '确认', exact: true }).click();
    await preview.waitFor({ state: 'hidden' });
  });
  await step(() => page.waitForFunction(old => {
    const image = document.querySelector('dt.video-pic img');
    return image?.complete && image.naturalWidth > 0 && image.src !== old;
  }, before, { timeout: 60_000 }));
}

async function verifySchedule(page, scheduledAt) {
  const [date, time] = scheduledAt.split('T');
  const displayTime = await page.locator('.select-time-wrapper input').inputValue();
  const normalized = displayTime.split(':').map(part => part.padStart(2, '0')).join(':');
  if (await page.locator('.select-issue input').inputValue() !== '指定时间发布' ||
      await page.locator('.select-date input').inputValue() !== date || normalized !== time) {
    throw new Error('搜狐预约时间与任务不符');
  }
}

export async function checkSohuSubmitTime(page, scheduledAt) {
  if (!scheduledAt) return;
  const lead = Date.parse(scheduledAt + ':00+08:00') - Date.now();
  if (lead < 3600_000 || lead > 7 * 86400_000) throw new Error('搜狐预约时间已超出当前可选范围，请重新设置');
  await verifySchedule(page, scheduledAt);
}

async function setSchedule(page, scheduledAt) {
  const [date, time] = scheduledAt.split('T');
  const [hour, minute] = time.split(':').map(Number);
  const select = async (selector, text) => {
    const control = page.locator(selector);
    const input = control.locator('input');
    if (await input.inputValue() === text) return;
    const option = control.locator('li').filter({ hasText: text });
    if (!await option.isVisible()) await input.click();
    await option.click();
  };
  await select('.select-issue', '指定时间发布');
  await select('.select-date', date);
  const picker = page.locator('.select-time-wrapper');
  if (!await picker.locator('.time-pan').isVisible()) await picker.locator('input').click();
  for (const [index, target] of [hour, minute].entries()) {
    const column = picker.locator('.time-item-wrap').nth(index);
    for (let steps = 0; steps < 60; steps++) {
      const current = Number(await column.locator('.item.on').innerText());
      if (current === target) break;
      const arrow = column.locator(current < target ? '.arrow-down' : '.arrow-up');
      if ((await arrow.getAttribute('class')).split(' ').includes('disable')) throw new Error('搜狐当前不可选择该预约时间');
      await arrow.click();
    }
  }
  await picker.getByText('确定', { exact: true }).click();
  await verifySchedule(page, scheduledAt);
}

export async function prepareSohuVideo(page, platform, job, stage) {
  const title = page.locator(platform.titles[0]);
  const description = page.locator(platform.contents[0]);
  const step = operation => verificationFor(page).prepare(operation);
  await step(() => title.fill(job.title));
  await step(() => description.fill(job.content));
  const box = page.locator('.subjectComponents .input-inner-topic');
  for (const topic of job.topics) {
    await step(async () => {
      const added = box.getByText(topic, { exact: true });
      if (await added.isVisible()) return;
      const input = box.locator('input.input-topic');
      await input.fill(topic);
      await input.press('Enter');
      await added.waitFor({ state: 'visible', timeout: 5000 });
    });
  }
  await step(() => selectRadio(page, job.declaration));
  if (job.allowDownload !== undefined) await step(() => selectRadio(page, job.allowDownload ? '允许他人保存到相册' : '不允许他人保存到相册'));
  if (job.visibility) {
    const privacy = page.locator('.form-item').filter({ has: page.getByText('隐私设置', { exact: true }) }).locator('.select-privacy');
    const value = job.visibility === 'private' ? '私有' : '公开';
    await step(async () => {
      const input = privacy.locator('.input-inner');
      if ((await input.innerText()).trim() === value) return;
      const option = privacy.locator('li').filter({ hasText: value });
      if (!await option.isVisible()) await input.click();
      await option.click();
      if ((await input.innerText()).trim() !== value) throw new Error('搜狐隐私设置未生效');
    });
  }
  stage('uploading', '等待搜狐确认视频上传成功');
  const result = page.getByText(/^(上传成功|上传失败)$/).first();
  await step(() => result.or(stoppedUpload(page)).filter({ visible: true }).first().waitFor({ state: 'visible', timeout: 900_000 }));
  await checkSohuUpload(page);
  if (await result.innerText() !== '上传成功') throw new Error('搜狐视频上传失败');
  if (job.useCustomCover) {
    stage('cover', '正在上传并验证搜狐 16:9 封面');
    await setCover(page, job.covers['16:9'], step);
  }
  if (job.scheduledAt) {
    stage('scheduling', '正在选择并核对搜狐预约时间');
    await step(() => setSchedule(page, job.scheduledAt));
  }
  if ((await title.innerText()).trim() !== job.title || await description.inputValue() !== job.content) throw new Error('搜狐标题或简介与任务不符');
}

export async function captureSohuBaseline(page) {
  const list = await page.context().newPage();
  const parentGuard = verificationFor(page);
  let guard;
  try {
    if (parentGuard) guard = await new ManualVerification(list, parentGuard.notify).start();
    await list.goto(SOHU_LIST_URL, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    const ids = list.locator('dd.col-info .videoId > .txt');
    const loaded = ids.first().or(list.getByText('您还没有符合条件的视频，快来上传视频吧~', { exact: true })).first();
    const waitForList = () => loaded.waitFor({ state: 'visible', timeout: 12_000 });
    if (guard) await guard.prepare(waitForList);
    else await waitForList();
    // The empty state also appears briefly before the first list request completes.
    if (await ids.count() === 0) await list.waitForLoadState('networkidle', { timeout: 12_000 });
    const previousIds = await ids.allTextContents();
    const previousUploads = await list.locator('dd.col-info').evaluateAll(rows => rows
      .filter(row => row.querySelector('.info-vname a')?.textContent.trim() === '000_video' &&
        row.querySelector('.info-st')?.textContent.trim() === '转码中')
      .map(row => row.querySelector('.videoId > .txt')?.textContent.trim()).filter(Boolean));
    return { previousIds, previousUploads };
  } finally {
    guard?.stop();
    await list.close();
    await page.bringToFront();
  }
}

export async function sohuReceipt(page, expected, context) {
  if (page.isClosed() || page.url() !== SOHU_LIST_URL || !expected?.title || !Array.isArray(context.previousIds) || !context.submittedAt) return null;
  const records = await page.locator('dd.col-info').evaluateAll(rows => rows.map(el => ({
    title: el.querySelector('.info-vname a')?.textContent.trim(),
    id: el.querySelector('.videoId > .txt')?.textContent.trim(),
    status: el.querySelector('.info-st')?.textContent.trim(),
    schedule: el.querySelector('.row3 .l .txt')?.textContent.trim()
  }))).catch(() => []);
  const expectedTime = expected.scheduledAt && '定时发布时间：' + expected.scheduledAt.replace('T', ' ');
  const updatedUpload = id => expected.title !== '000_video' && context.previousUploads?.includes(id);
  const record = records.find((row, index) => row.title === expected.title && /^\d+$/.test(row.id || '') &&
    (!context.previousIds.includes(row.id) || updatedUpload(row.id)) && /^(转码中|审核中|审核通过|已发布|待发布|定时发布)$/.test(row.status) &&
    (row.schedule?.startsWith('定时发布时间') ? row.schedule === expectedTime : index === 0));
  if (!record) return null;
  return { title: record.title, video_id: record.id, platform_status: record.status, verification: updatedUpload(record.id) ? 'updated_upload_record' : 'new_post_record', url: page.url(), text: record.title + ' · ' + record.status };
}
