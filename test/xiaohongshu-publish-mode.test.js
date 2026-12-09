import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { ImageTextChromeRunner } from '../src/image-text-runner.js';
import { SharedChromeRunner } from '../src/runner.js';
import { legacyInput, parseTask } from '../src/task-schema.js';

const xhs = { platform: 'xiaohongshu', account_id: 'example' };
const unsupported = { code: 'UNSUPPORTED_CAPABILITY' };

for (const type of ['video', 'image_text']) {
  test('小红书 ' + type + ' 在校验入口拒绝网页准备，按目标的显式动作决定能否提交', () => {
    const media = type === 'video' ? { video: 'a.mp4' } : { images: ['a.jpg'] };
    const input = { type, media, targets: [xhs] };
    assert.throws(() => parseTask(input), unsupported);
    assert.throws(() => parseTask({ ...input, action: 'submit', targets: [{ ...xhs, action: 'prepare' }] }), unsupported);
    const other = { platform: 'douyin', account_id: 'other' };
    assert.throws(() => parseTask({ ...input, targets: [other, xhs] }), unsupported);
    assert.equal(parseTask({ ...input, action: 'submit' }).action, 'submit');
    const mixed = parseTask({ ...input, targets: [other, { ...xhs, action: 'submit' }] });
    assert.equal(mixed.action, 'prepare');
    assert.equal(mixed.targets[1].action, 'submit');

    const body = { targets: JSON.stringify([{ platform_key: xhs.platform, account_id: xhs.account_id }]) };
    const files = type === 'video' ? { video: [{}] } : { images: [{}] };
    assert.throws(() => parseTask(legacyInput(body, files, type)), unsupported);
    const selected = parseTask(legacyInput({ ...body, direct_publish_xiaohongshu: 'true' }, files, type));
    assert.equal(selected.targets[0].action, 'submit');
  });
}

for (const Runner of [SharedChromeRunner, ImageTextChromeRunner]) {
  test(Runner.name + ' 拒绝误投的小红书任务，启动 Chrome 的次数为零', async t => {
    const launch = t.mock.method(chromium, 'launch', () => { throw new Error('误启动 Chrome'); });
    const complete = t.mock.fn();
    const progress = t.mock.fn();
    const runner = new Runner(() => {}, complete, progress);
    for (const action of ['prepare', 'submit']) {
      const job = { platformKey: 'xiaohongshu', action, directPublish: action === 'submit' };
      await runner.run(job);
      runner.start([{ ...job }]);
    }
    assert.equal(launch.mock.callCount(), 0);
    assert.deepEqual(progress.mock.calls.map(c => c.arguments[1]), Array(4).fill('failed'));
    assert.equal(complete.mock.callCount(), 4);
    for (const call of complete.mock.calls) {
      const [, success, reason, code, result] = call.arguments;
      assert.equal(success, false);
      assert.match(reason, /已下线/);
      assert.equal(code, unsupported.code);
      assert.equal(result.outcome, 'failed');
    }
    assert.equal(runner.hasOpenWindows(), false);
  });
}
