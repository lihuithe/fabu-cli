import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { DateTime } from 'luxon';
import { TaskService } from '../src/task-service.js';
import { uploadFile } from '../vendor/xiaohei-xhs-publisher/src/publish.js';

function fixture(t, { onNote, onUpload } = {}) {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fabu-xhs-'));
  const sources = [];
  const notes = [];
  const uploads = {};
  for (const [ref, name] of [['first', 'first.png'], ['second', 'second.png'], ['video', 'clip.mp4'], ['cover', 'cover.png']]) {
    const filename = path.join(dataRoot, name);
    fs.writeFileSync(filename, ref);
    uploads[ref] = { path: filename, originalname: name };
  }
  const accounts = {
    getAccount: (_key, id) => ({ id }),
    storageState(platform, id) {
      assert.equal(platform, 'xiaohongshu');
      return { cookies: [
        { domain: '.xiaohongshu.com', name: 'web_session', value: id },
        { domain: 'unrelated.example', name: 'unrelated', value: 'unused' },
      ] };
    },
  };
  const probe = async file => file.endsWith('.mp4')
    ? { width: 1920, height: 1080, codec: 'h264', format: 'mp4', duration: 15 }
    : { width: 400, height: 300, codec: 'png' };
  const service = new TaskService({ dataRoot, accounts, probe });
  t.after(async () => {
    await service.shutdown();
    fs.rmSync(dataRoot, { recursive: true, force: true });
  });

  let fileId = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { hostname, pathname } = new URL(url);
    if (hostname === 'uploads.example') {
      sources.push(options.body.toString());
      if (onUpload) return onUpload(options.signal);
      return new Response(null, { status: 200 });
    }
    if (pathname.endsWith('/permit')) {
      return Response.json({ data: { uploadTempPermits: [{ token: 'fixture', secretId: 'id', secretKey: 'test',
        fileIds: [String(++fileId)], uploadAddr: 'https://uploads.example' }] } });
    }
    const body = JSON.parse(options.body);
    if (pathname.endsWith('/search/topic')) return Response.json({ data: { topic_info_dtos: [{ id: 'topic', name: body.keyword }] } });
    if (pathname.endsWith('/registerCanvas')) return Response.json({});
    assert.equal(pathname, '/web_api/sns/v2/note');
    notes.push({ body, cookie: options.headers.cookie });
    return onNote ? onNote() : Response.json({ success: true, code: 0, data: { id: 'test-note' } });
  });
  async function finish(id) {
    for (let i = 0; i < 300; i++) {
      if (service.get(id).finished && !service.live.size) return service.get(id).items[0];
      await delay(50);
    }
    assert.fail('任务未完成');
  }
  return { service, uploads, notes, sources, finish };
}

test('小红书大视频凭令牌走单次流式上传', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fabu-xhs-upload-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const video = path.join(folder, 'video.mp4');
  const original = Buffer.alloc(5 * 1024 * 1024 + 1, 123);
  fs.writeFileSync(video, original);
  const client = {
    get: async () => ({ json: { data: { uploadTempPermits: [{
      token: 'fixture', fileIds: ['video-id'], uploadAddr: 'https://uploads.example',
    }] } } }),
  };
  const put = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://uploads.example/video-id');
    assert.equal(options.method, 'PUT');
    assert.equal(options.headers['x-cos-security-token'], 'fixture');
    assert.equal(options.headers['Content-Length'], String(original.length));
    assert.ok(options.body instanceof Blob);
    assert.deepEqual(Buffer.from(await options.body.arrayBuffer()), original);
    return new Response(null, { status: 200 });
  });
  assert.equal((await uploadFile(client, video, 'video')).fileId, 'video-id');
  assert.equal(put.mock.callCount(), 1);
});

for (const type of ['image_text', 'video']) {
  test(`小红书 ${type} 使用任务账号、素材及平台预约时间，复用幂等回执`, async t => {
    const { service, uploads, notes, sources, finish } = fixture(t);
    const scheduled = DateTime.now().setZone('Asia/Shanghai').plus({ days: 1 }).startOf('hour');
    const target = { platform: 'xiaohongshu', account_id: type, visibility: 'private', action: 'submit' };
    const image = type === 'image_text';
    const input = { idempotency_key: type, type, targets: [target], content: { title: '预约笔记', description: '正文', topics: ['生活'] },
      media: image ? { images: ['second', 'first'] } : { video: 'video', covers: { '4:3': 'cover' } } };
    // 同一时刻用 UTC 输入，经过任务的北京时间归一化再交给发布器。
    if (image) input.schedule = { at: scheduled.toUTC().toISO() };
    else target.scheduled_at = scheduled.toUTC().toISO();
    const files = image ? { second: uploads.second, first: uploads.first } : { video: uploads.video, cover: uploads.cover };
    await service.validate(input, files);
    assert.equal(notes.length, 0);
    const { task } = await service.create(input, files);
    const item = await finish(task.id);
    assert.equal(item.outcome, 'submitted', item.message);
    assert.equal(item.evidence.note_id, 'test-note');
    assert.equal(item.window_available, false);
    const [{ body, cookie }] = notes;
    assert.equal(cookie, `web_session=${type}`);
    assert.deepEqual(sources, image ? ['second', 'first'] : ['video', 'cover']);
    assert.equal(body.common.type, image ? 'normal' : 'video');
    assert.equal(body.common.title, '预约笔记');
    assert.equal(body.common.desc, '正文');
    assert.equal(body.common.privacy_info.type, 1);
    assert.equal(body.common.hash_tag[0].name, '生活');
    const timing = JSON.parse(body.common.business_binds);
    assert.equal(timing.bizType, 13);
    assert.equal(timing.notePostTiming.postTime, scheduled.toMillis());
    if (image) assert.deepEqual(body.image_info.images.map(i => i.file_id), ['1', '2']);
    else assert.equal(body.video_info.cover.file_id, '2');
    assert.equal((await service.create(input, files)).reused, true);
    assert.equal(notes.length, 1);
  });
}

test('小红书提交后回执丢失时保留待核实状态，禁止重新投递', async t => {
  const { service, uploads, notes, finish } = fixture(t, { onNote: () => new Response('非平台成功回执') });
  const input = { type: 'image_text', action: 'submit', media: { images: ['first'] }, content: { title: '即时笔记' },
    targets: [{ platform: 'xiaohongshu', account_id: 'account' }] };
  const { task } = await service.create(input, { first: uploads.first });
  const item = await finish(task.id);
  assert.equal(item.outcome, 'submission_unknown');
  assert.equal(item.retryable, false);
  assert.equal(JSON.parse(notes[0].body.common.business_binds).notePostTiming.postTime, null);
  await assert.rejects(service.retry(task.id), { code: 'SUBMISSION_UNKNOWN' });
  assert.equal(notes.length, 1);
});

test('小红书上传期间取消会中止请求，且不会提交笔记', async t => {
  const started = Promise.withResolvers();
  const { service, uploads, notes, finish } = fixture(t, {
    onUpload(signal) {
      started.resolve();
      return delay(3000, new Response(), { signal });
    },
  });
  const { task } = await service.create({ type: 'image_text', action: 'submit', media: { images: ['first'] },
    content: { title: '取消测试' }, targets: [{ platform: 'xiaohongshu', account_id: 'account' }] }, { first: uploads.first });
  await started.promise;
  await service.cancel(task.id);
  const item = await finish(task.id);
  assert.equal(item.outcome, 'cancelled');
  assert.equal(notes.length, 0);
});
