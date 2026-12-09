import { PlatformWindowClosedError } from './platform-window.js';

export const VERIFICATION_TIMEOUT = 2 * 60 * 60 * 1000;
const guards = new WeakMap();

// Match the actual interactive challenge, not the SMS code field on a login form.
const instructions = /^(?:点字验证|滑块验证|请依次点击[【「“\s].*|请拖动滑块.*(?:验证|拼图).*|拖动滑块完成拼图)$/;
function challenge(frame) {
  return frame.getByText(instructions).or(frame.locator('iframe[src*="captcha" i], iframe[title*="captcha" i], iframe[title*="验证码"]')).filter({ visible: true }).first();
}

export const verificationFor = page => guards.get(page);

export class ManualVerification {
  constructor(page, notify, { timeout = VERIFICATION_TIMEOUT, poll = 800 } = {}) {
    this.page = page;
    this.notify = notify;
    this.timeout = timeout;
    this.poll = poll;
    this.generation = 0;
    this.pausedMs = 0;
    this.stopped = false;
    guards.set(page, this);
  }

  async start() {
    // Actionability handlers stop a click even if a challenge opens between two steps.
    this.blocker = challenge(this.page);
    await this.page.addLocatorHandler(this.blocker, () => this.check());
    const observe = async () => {
      try { await this.check(); } catch { return; }
      if (!this.stopped) this.timer = setTimeout(observe, this.poll);
    };
    this.timer = setTimeout(observe, this.poll);
    return this;
  }

  async visible() {
    for (const frame of this.page.frames()) {
      if (await challenge(frame).isVisible().catch(() => false)) return true;
    }
    return false;
  }

  async check() {
    if (this.failure) throw this.failure;
    if (!this.pending) this.pending = this.wait().finally(() => { this.pending = null; });
    return this.pending;
  }

  async wait() {
    if (this.stopped || this.page.isClosed()) throw new PlatformWindowClosedError();
    if (!await this.visible()) return 0;
    const start = Date.now();
    this.generation++;
    this.notify('awaiting_verification', '请在当前 Chrome 窗口完成人工验证码，最多等待 2 小时');
    while (!this.stopped && !this.page.isClosed()) {
      const remaining = this.timeout - (Date.now() - start);
      if (remaining <= 0) {
        this.failure = Object.assign(new Error('人工验证码等待已满 2 小时，任务已结束'), { code: 'VERIFICATION_TIMEOUT' });
        void this.page.close().catch(() => {});
        throw this.failure;
      }
      await this.page.waitForTimeout(Math.min(this.poll, remaining));
      if (this.page.isClosed() || this.stopped) break;
      if (!await this.visible()) {
        this.notify('resuming', '验证窗口已关闭，正在继续原任务');
        const elapsed = Date.now() - start;
        this.pausedMs += elapsed;
        return elapsed;
      }
    }
    throw new PlatformWindowClosedError();
  }

  // Use only for repeatable, pre-submit operations. A UI action can exhaust its
  // ordinary timeout while its locator handler waits for the user.
  async prepare(operation, canRetry = () => true) {
    for (;;) {
      await this.check();
      const generation = this.generation;
      try {
        const result = await operation();
        await this.check();
        return result;
      } catch (error) {
        await this.check();
        if (generation === this.generation || !canRetry()) throw error;
      }
    }
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    guards.delete(this.page);
    if (this.blocker) void this.page.removeLocatorHandler(this.blocker).catch(() => {});
  }
}
