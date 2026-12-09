/**
 * 登录
 *
 * Playwright 打开 creator.xiaohongshu.com/login，
 * 等待进入 creator/home 后导出 Cookie，写入多账号会话。
 */

import { chromium } from 'playwright';
import {
  CREATOR_HOME,
  CREATOR_LOGIN,
  CUSTOMER_HOST,
  CREATOR_HOST,
  UA,
} from './constants.js';
import { cookiesToDict } from './session.js';
import {
  resolveAccountName,
  saveAccountSession,
  requireAccountSession,
} from './accounts.js';

const LOGIN_OK_PATTERNS = [
  /creator\.xiaohongshu\.com\/creator\/home/i,
  /creator\.xiaohongshu\.com\/publish/i,
  /creator\.xiaohongshu\.com\/new\//i,
  /creator\.xiaohongshu\.com\/statistics/i,
];

function isLoggedInUrl(url) {
  return LOGIN_OK_PATTERNS.some((re) => re.test(url));
}

/**
 * 打开浏览器完成登录，保存到指定/当前账号。
 * @param {{ headless?: boolean, timeoutMs?: number, account?: string, setCurrent?: boolean }} opts
 */
export async function loginWithBrowser(opts = {}) {
  const {
    headless = false,
    timeoutMs = 5 * 60 * 1000,
    account,
    setCurrent = true,
  } = opts;

  const accountName = resolveAccountName(account, {
    ensure: true,
    fallbackToDefault: true,
  });

  const browser = await chromium.launch({
    headless,
    channel: undefined,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const context = await browser.newContext({
    userAgent: UA,
    viewport: { width: 1280, height: 800 },
    locale: 'zh-CN',
  });
  const page = await context.newPage();

  console.log(`正在打开小红书创作者登录页（账号: ${accountName}）…`);
  console.log('请在浏览器中扫码或短信登录，成功后会自动保存 Cookie。');
  await page.goto(CREATOR_LOGIN, { waitUntil: 'domcontentloaded' });

  const deadline = Date.now() + timeoutMs;
  let ok = false;
  while (Date.now() < deadline) {
    const url = page.url();
    if (isLoggedInUrl(url)) {
      ok = true;
      break;
    }
    // 有些版本登录后停在 /，再点进 home
    const cookies = await context.cookies();
    const dict = cookiesToDict(cookies);
    if (dict.web_session || dict['access-token'] || dict.customer_sso_sid) {
      // 尝试跳转创作者首页确认
      try {
        await page.goto(CREATOR_HOME, { waitUntil: 'domcontentloaded', timeout: 15000 });
        if (isLoggedInUrl(page.url()) || (await page.content()).includes('创作')) {
          ok = true;
          break;
        }
      } catch {
        // 继续等待
      }
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  if (!ok) {
    await browser.close();
    throw new Error(`登录超时（${timeoutMs / 1000}s），请重试`);
  }

  const cookies = await context.cookies([
    CREATOR_HOST,
    'https://www.xiaohongshu.com',
    'https://edith.xiaohongshu.com',
    CUSTOMER_HOST,
    'https://.xiaohongshu.com',
  ]);
  // 再拉一遍全量，避免 domain 过滤丢 cookie
  const all = await context.cookies();
  const merged = mergeCookies(cookies, all);

  const session = {
    cookies: merged.map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path,
      expires: c.expires,
    })),
  };

  const saved = saveAccountSession(accountName, session, { setCurrent });
  await browser.close();
  console.log(`登录成功，账号 "${accountName}" Cookie 已保存: ${saved.file}`);
  console.log(
    `关键字段: a1=${cookiesToDict(merged).a1 ? '有' : '无'}, web_session=${
      cookiesToDict(merged).web_session ? '有' : '无'
    }`,
  );
  return { account: accountName, session, file: saved.file };
}

function mergeCookies(...lists) {
  const map = new Map();
  for (const list of lists) {
    for (const c of list) {
      map.set(`${c.domain}|${c.name}`, c);
    }
  }
  return [...map.values()];
}

/**
 * 读取指定/当前账号会话；不存在则抛错
 * @param {string} [account]
 */
export function requireSession(account) {
  const { name, session, file } = requireAccountSession(account);
  return { ...session, account: name, file };
}
