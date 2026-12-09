/**
 * 带 X-s / X-t 签名的 HTTP 客户端。
 * 对 edith / creator API 调用前通过 cssSign 取签名头。
 */

import {
  CREATOR_HOST,
  EDITH_HOST,
  UA,
  USER_INFO_PATH,
  PERSONAL_INFO_PATH,
} from './constants.js';
import { cssSign, buildXsCommon, closeSignBrowser } from './sign.js';
import { cookiesToHeader, cookiesToDict, getA1 } from './session.js';

export class XhsClient {
  /**
   * @param {{ cookies: Array|{[k:string]:string}|string, useCssSign?: boolean }} opts
   */
  constructor(opts) {
    this.sign = opts.sign ?? cssSign;
    this.signal = opts.signal;
    this.cookies = opts.cookies;
    this.cookieHeader = cookiesToHeader(opts.cookies);
    this.cookieDict = cookiesToDict(opts.cookies);
    this.a1 = getA1(opts.cookies);
    this.useCssSign = opts.useCssSign !== false;
    this.userAgent = opts.userAgent || UA;
  }

  async buildSignHeaders(pathAndQuery, bodyObj = null) {
    let xS;
    let xT;
    if (this.useCssSign) {
      const signed = await this.sign(pathAndQuery, bodyObj);
      xS = signed['X-s'] || signed['x-s'];
      xT = String(signed['X-t'] ?? signed['x-t']);
    } else {
      const { quickSign } = await import('./sign.js');
      const signed = quickSign(pathAndQuery, bodyObj, this.a1);
      xS = signed['x-s'];
      xT = signed['x-t'];
    }
    return {
      'x-s': xS,
      'x-t': xT,
      'x-s-common': buildXsCommon({ a1: this.a1, xS, xT }),
    };
  }

  /**
   * @param {'GET'|'POST'|'PUT'} method
   * @param {string} host
   * @param {string} pathWithQuery 以 / 开头
   * @param {{ body?: object|string|Buffer|null, headers?: object, rawBody?: boolean, sign?: boolean }} [opts]
   */
  async request(method, host, pathWithQuery, opts = {}) {
    const {
      body = null,
      headers = {},
      sign = true,
      referer = `${CREATOR_HOST}/`,
      origin = CREATOR_HOST,
      allowBusinessError = false,
    } = opts;

    this.signal?.throwIfAborted();
    let payload = null;
    let bodyBuf = null;
    if (body != null) {
      if (Buffer.isBuffer(body) || typeof body === 'string') {
        bodyBuf = typeof body === 'string' ? Buffer.from(body) : body;
        payload = null;
      } else {
        payload = body;
        bodyBuf = Buffer.from(JSON.stringify(body), 'utf8');
      }
    }

    const reqHeaders = {
      // 创作者平台常见请求头
      accept: 'application/json, text/plain, */*',
      'accept-language': 'zh,en;q=0.8,en-US;q=0.6',
      'accept-encoding': 'gzip',
      'user-agent': this.userAgent,
      origin,
      referer,
      cookie: this.cookieHeader,
      connection: 'keep-alive',
      ...headers,
    };

    if (sign) {
      const signPath = pathWithQuery.startsWith('http')
        ? new URL(pathWithQuery).pathname + new URL(pathWithQuery).search
        : pathWithQuery;
      // cssSign 对 POST 传入对象
      const signBody =
        payload != null
          ? payload
          : bodyBuf && headers['content-type']?.includes('json')
            ? JSON.parse(bodyBuf.toString('utf8'))
            : null;
      Object.assign(reqHeaders, await this.buildSignHeaders(signPath, signBody));
    }

    if (bodyBuf && !reqHeaders['content-type'] && !reqHeaders['Content-Type']) {
      reqHeaders['content-type'] = 'application/json;charset=UTF-8';
    }

    const url = pathWithQuery.startsWith('http')
      ? pathWithQuery
      : `${host}${pathWithQuery}`;

    this.signal?.throwIfAborted();
    opts.beforeSend?.();
    const res = await fetch(url, {
      signal: this.signal,
      method,
      headers: reqHeaders,
      body: method === 'GET' || method === 'HEAD' ? undefined : bodyBuf,
    });

    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }

    if (res.status === 461 || res.status === 471) {
      const err = new Error(
        `触发验证码 HTTP ${res.status} Verifytype=${res.headers.get('Verifytype') || ''}`,
      );
      err.response = res;
      err.body = text;
      throw err;
    }

    if (!allowBusinessError && (!res.ok || json?.success === false)) {
      const err = new Error(
        `接口失败 HTTP ${res.status} code=${json?.code ?? ''} msg=${json?.msg || json?.message || '请求被拒绝'}`,
      );
      err.data = json;
      if (res.status === 401 || (res.ok && json?.success === false)) err.code = 'PUBLISH_REJECTED';
      err.status = res.status;
      throw err;
    }

    return { status: res.status, headers: res.headers, json, text, raw: res };
  }

  get(host, path, opts) {
    return this.request('GET', host, path, opts);
  }

  post(host, path, body, opts = {}) {
    return this.request('POST', host, path, { ...opts, body });
  }

  /**
   * 把 Set-Cookie 写回本次会话（registerCanvas 成功后按首段 name=value 解析）。
   * @returns {number} 写入条数
   */
  applySetCookie(headers) {
    if (!headers) return 0;
    const list =
      typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
    const lines = list.length
      ? list
      : headers.get('set-cookie')
        ? [headers.get('set-cookie')]
        : [];
    if (!lines.length) return 0;
    const dict = { ...this.cookieDict };
    let n = 0;
    for (const line of lines) {
      const first = String(line).split(';')[0];
      const i = first.indexOf('=');
      if (i <= 0) continue;
      dict[first.slice(0, i).trim()] = first.slice(i + 1).trim();
      n += 1;
    }
    this.cookieDict = dict;
    this.cookieHeader = Object.entries(dict)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    if (dict.a1) this.a1 = dict.a1;
    return n;
  }

  /** 创作者用户信息 */
  async getUserInfo() {
    const { json } = await this.get(CREATOR_HOST, USER_INFO_PATH, {
      referer: `${CREATOR_HOST}/creator/home`,
    });
    return json?.data ?? json;
  }

  async getPersonalInfo() {
    const { json } = await this.get(CREATOR_HOST, PERSONAL_INFO_PATH, {
      referer: `${CREATOR_HOST}/creator/home`,
    });
    return json?.data ?? json;
  }
}

export { closeSignBrowser };
