import { chromePath, LOGIN_INVALID_MESSAGE } from './account-binding.js';
import { AppError } from './errors.js';
import { XhsClient } from '../vendor/xiaohei-xhs-publisher/src/client.js';
import { publishImageNote, publishVideoNote } from '../vendor/xiaohei-xhs-publisher/src/publish.js';
import { createSigner } from '../vendor/xiaohei-xhs-publisher/src/sign.js';

export class XiaohongshuRunner {
  constructor(accounts, complete, stage) {
    this.accounts = accounts;
    this.complete = complete;
    this.stage = stage;
    this.controller = new AbortController();
  }

  async run(job) {
    if (job.action !== 'submit') throw new AppError('UNSUPPORTED_CAPABILITY', '小红书任务仅支持 submit');
    const { signal } = this.controller;
    signal.throwIfAborted();
    const state = this.accounts.storageState('xiaohongshu', job.accountId);
    const cookies = (state.cookies ?? []).filter(c => /(?:^|\.)xiaohongshu\.com$/i.test(c.domain)
      && (c.expires == null || c.expires === -1 || c.expires > Date.now() / 1000));
    if (!cookies.length) {
      this.accounts.markLoginInvalid('xiaohongshu', job.accountId);
      throw new AppError('LOGIN_EXPIRED', LOGIN_INVALID_MESSAGE);
    }

    this.signer = createSigner(chromePath());
    const client = new XhsClient({ cookies, signal, sign: this.signer.sign });
    let submitting = false;
    const note = {
      title: job.title, desc: job.content, topics: job.topics, isPrivate: job.visibility === 'private',
      postTime: job.scheduledAt ? Date.parse(`${job.scheduledAt}:00+08:00`) : null,
      beforeSubmit: () => {
        this.stage(job, 'submitting', '正在向小红书提交笔记');
        submitting = true;
      },
    };
    try {
      this.stage(job, 'uploading', '正在上传小红书笔记素材');
      const receipt = job.video
        ? await publishVideoNote(client, { ...note, video: job.video, cover: job.covers?.[job.coverRatio] })
        : await publishImageNote(client, { ...note, images: job.images });
      const evidence = { source: 'platform_receipt', verification: 'platform_api_receipt',
        note_id: receipt?.note_id || receipt?.id || null, observed_at: new Date().toISOString() };
      this.complete(job, true, '小红书已接受笔记提交', '', { outcome: 'submitted', evidence });
    } catch (error) {
      if (error.status === 401) this.accounts.markLoginInvalid('xiaohongshu', job.accountId);
      if (submitting && error.code === 'PUBLISH_REJECTED') {
        const code = error.status === 401 ? 'LOGIN_EXPIRED' : error.code;
        this.complete(job, false, error.message, code, { outcome: 'not_submitted' });
      } else if (error.status === 401) {
        throw new AppError('LOGIN_EXPIRED', LOGIN_INVALID_MESSAGE);
      } else {
        throw error;
      }
    } finally {
      await this.closeWindows();
    }
  }

  async closeWindows() { await this.signer?.close(); }
  async cancel() {
    this.controller.abort();
    await this.closeWindows();
  }
}
