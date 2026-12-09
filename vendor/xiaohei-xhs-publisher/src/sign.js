/**
 * 小红书 X-s / X-t 签名
 *
 * 通过 Playwright 加载 assets/sign2 签名页，调用 window.cssSign(url, postData)
 * 得到 X-s / X-t。
 */

import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SIGN_HTML = path.resolve(__dirname, '../assets/sign2/sign.html');

/** 每个并发任务独立持有浏览器，也可由独立 CLI 使用默认实例。 */
export function createSigner(executablePath) {
  let browserPromise;
  let pagePromise;

  async function openPage() {
    browserPromise = chromium.launch({
      executablePath,
      headless: true,
      args: ['--disable-blink-features=AutomationControlled'],
    });
    const browser = await browserPromise;
    const page = await browser.newPage();
    await page.goto(pathToFileURL(SIGN_HTML).href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof window.cssSign === 'function', null, { timeout: 15000 });
    return page;
  }

  async function sign(url, postData = null) {
    pagePromise ??= openPage();
    const page = await pagePromise;
    const result = await page.evaluate(({ url, postData }) => window.cssSign(url, postData), { url, postData });
    if (!result || !result['X-s'] || result['X-t'] == null) throw new Error('cssSign 未返回签名');
    return result;
  }

  async function close() {
    const pending = browserPromise;
    pagePromise = browserPromise = null;
    if (pending) await (await pending).close();
  }

  return { sign, close };
}

const defaultSigner = createSigner();
export const cssSign = defaultSigner.sign;
export const closeSignBrowser = defaultSigner.close;

/**
 * 生成 x-s-common（请求头 X-s-common / X-S-Common）
 * 结构参考创作者平台常见字段。
 */
export function buildXsCommon({ a1 = '', xS = '', xT = '', b1 = '' } = {}) {
  const common = {
    s0: 5,
    s1: '',
    x0: '1',
    x1: '3.7.8-1',
    x2: 'Windows',
    x3: 'xhs-pc-web',
    x4: '4.27.2',
    x5: a1,
    x6: String(xT),
    x7: xS,
    x8: b1,
    x9: mrc(String(xT) + String(xS)),
    x10: 1,
  };
  return b64Encode(encodeUtf8(JSON.stringify(common)));
}

function mrc(input) {
  // 与开源 xhs.help.mrc 一致的 CRC32 变体
  const table = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < input.length; i++) {
    crc = table[(crc ^ input.charCodeAt(i)) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function encodeUtf8(str) {
  return unescape(encodeURIComponent(str));
}

function b64Encode(str) {
  return Buffer.from(str, 'binary').toString('base64');
}

/**
 * 纯 Node 快速签名兜底（旧版 "test" 算法）。
 * 创作者平台新接口优先用 cssSign；本函数仅作离线兜底。
 */
export function quickSign(uri, data = null, a1 = '') {
  const xT = String(Date.now());
  const body =
    data == null
      ? ''
      : typeof data === 'string'
        ? data
        : JSON.stringify(data);
  const raw = `${xT}test${uri}${body}`;
  const md5 = createHash('md5').update(raw, 'utf8').digest('hex');
  const xS = encodeXs(md5);
  return {
    'x-s': xS,
    'x-t': xT,
    'x-s-common': buildXsCommon({ a1, xS, xT }),
  };
}

function encodeXs(n) {
  const d = 'A4NjFqYu5wPHsO0XTdDgMa2r1ZQocVte9UJBvk6/7=yRnhISGKblCWi+LpfE8xzm3';
  let m = '';
  for (let i = 0; i < 32; i += 3) {
    const o = n.charCodeAt(i);
    const g = i + 1 < 32 ? n.charCodeAt(i + 1) : 0;
    const h = i + 2 < 32 ? n.charCodeAt(i + 2) : 0;
    const v = o >> 2;
    const x = ((o & 3) << 4) | (g >> 4);
    let p = ((15 & g) << 2) | (h >> 6);
    let b = h ? h & 63 : 64;
    if (!g) p = b = 64;
    m += d[v] + d[x] + d[p] + d[b];
  }
  return m;
}

