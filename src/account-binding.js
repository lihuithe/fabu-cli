import { ManualVerification } from "./manual-verification.js";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { PLATFORMS } from "./platforms.js";
import { findVideoInput } from "./browser-utils.js";
import { applicationDataRoot } from "./runtime-paths.js";
import { AppError } from './errors.js';

const ROOT = applicationDataRoot(import.meta.url, 1);
const ACCOUNT_ROOT = path.join(ROOT, "account_data");
const STATE_ROOT = path.join(ACCOUNT_ROOT, "states");
export const ACCOUNT_ASSET_ROOT = path.join(ACCOUNT_ROOT, "avatars");
export const DEFAULT_ACCOUNT_AVATAR = "/static/default-account-avatar.svg";
export const LOGIN_INVALID_MESSAGE = "该账号登录失效，请到平台账号页面重新登录";
const METADATA_FILE = path.join(ACCOUNT_ROOT, "bindings.json");
const activeBindingBrowsers = new Set();
const closingBindingBrowsers = new WeakSet();
fs.mkdirSync(STATE_ROOT, { recursive: true });
fs.mkdirSync(ACCOUNT_ASSET_ROOT, { recursive: true });

const SOHU_PROFILE_IMAGE = 'a[href*="authorHome.html?uid="]:not([href$="uid=-1"]) img.up-header-user-photo[title]';
const LOGIN_SELECTORS = {
  xiaohongshu: [".user-info .name-box", ".user-info .account-name", '[class*="nickname"]'],
  douyin: ["div.name-_lSSDc", 'div[class*="userName"]', 'div[class*="nickname"]', "div.unique_id-EuH8eA"],
  kuaishou: [".user-info-name", ".user-name", '[class*="user-name"]', '[class*="nickname"]', '[class*="userName"]'],
  channels: ["div.finder-info-container h2.finder-nickname", "h2.finder-nickname", ".weui-desktop-account__nickname", '[class*="finder-nickname"]', '[class*="nickname"]'],
  bilibili: [
    ".header-avatar-wrap .user-name",
    ".bcc-header .user-name",
    '[class*="header"] [class*="nav-user-name"]',
    '[class*="header"] [class*="header-user-name"]'
  ]
};
const AVATAR_SELECTORS = {
  xiaohongshu: [".user-info img.user_avatar", '.user-info img[class*="avatar"]'],
  sohu: [SOHU_PROFILE_IMAGE],
  douyin: ['img[class*="avatar"]', '[class*="avatar"] img', '[class*="avatar"]', 'header img[src*="avatar"]'],
  kuaishou: [".user-avatar img", 'img[class*="avatar"]', '[class*="avatar"] img', '[class*="avatar"]'],
  channels: ["div.finder-info-container img.avatar", 'img[class*="avatar"]', '[class*="avatar"] img', '[class*="avatar"]', ".weui-desktop-account img"],
  bilibili: [
    ".header-avatar-wrap img",
    "header .bcc-avatar img",
    'header img[src*="/face/"]',
    '[class*="header"] img[src*="/face/"]'
  ]
};
const LOGIN_COOKIES = {
  douyin: new Set(["sessionid", "sessionid_ss", "sid_guard"]),
  kuaishou: new Set(["passToken", "kuaishou.server.web_st", "kuaishou.server.webat", "kuaishou.web.cp.api_st"]),
  channels: new Set(["sessionid", "session_id", "finder_biz_login"]),
  bilibili: new Set(["SESSDATA"])
};
const KUAISHOU_QR_READY_SELECTORS = [
  'text="快手APP，扫码登录"',
  'text="打开快手APP 扫一扫登录"',
  'text="打开快手APP扫一扫登录"',
  'text="请使用快手APP扫码"'
];
const KUAISHOU_QR_SWITCH_SELECTORS = [
  'text="扫码登录"',
  'text=扫码登录',
  'text="二维码登录"',
  '[class*="qrcode"]:has-text("扫码登录")',
  '[class*="qr-code"]:has-text("扫码登录")',
  '[class*="qrCode"]:has-text("扫码登录")',
  '[class*="qrcode"]',
  '[class*="qr-code"]',
  '[class*="qrCode"]'
];
const LOGIN_FOCUS_SELECTORS = {
  xiaohongshu: ['input[placeholder*="手机号"]', ".login-box-container", '[class*="qrcode"]'],
  sohu: ['text="扫码登录"', 'text="短信登录"'],
  douyin: ['article:has-text("扫码登录")', 'input[placeholder="请输入手机号"]', 'text="扫码登录"', '[class*="qrcode"]', '[class*="qr-code"]', '[class*="login"] canvas'],
  kuaishou: [...KUAISHOU_QR_READY_SELECTORS, '[class*="qrcode"] img', '[class*="qr-code"] img', 'img[src*="qr"]', '[class*="login"] canvas'],
  channels: ['text="扫码登录"', 'text="微信扫码登录"', '[class*="qrcode"]', '[class*="qr_code"]', ".login-container", "canvas"],
  bilibili: ['img[alt="Scan me!"]', ".login-scan__qrcode", '[class*="qrcode"]', '[class*="qr-code"]', '[class*="login"] canvas']
};
const LOGIN_EXPIRED_SELECTORS = {
  sohu: ['text="未登录，请前去"', 'text="登录解锁更多功能"'],
  douyin: ['article:has-text("扫码登录")', 'text="扫码登录"', 'input[placeholder="请输入手机号"]', 'input[placeholder*="手机号"]', '[class*="login"] [class*="qrcode"]', '[class*="login"] canvas'],
  kuaishou: ['text="快手APP，扫码登录"', 'text="打开快手APP 扫一扫登录"', 'text="扫码登录"', 'input[placeholder*="手机号"]', '[class*="qrcode"]', '[class*="login"] canvas'],
  channels: ['text="微信扫码登录"', 'text="扫码登录"', ".login-container", '[class*="login"] [class*="qrcode"]', '[class*="login"] canvas'],
  bilibili: ['img[alt="Scan me!"]', ".login-scan__qrcode", 'input[placeholder*="账号"]', 'input[placeholder*="密码"]', '[class*="login"] [class*="qrcode"]']
};
const LOGIN_EXPIRED_URLS = {
  douyin: [/\/login(?:[/?#]|$)/i, /passport\.(?:douyin|bytedance)\.com/i],
  kuaishou: [/passport\.kuaishou\.com/i, /id\.kuaishou\.com/i, /\/login(?:[/?#]|$)/i],
  channels: [/\/login(?:[./?#]|$)/i],
  bilibili: [/passport\.bilibili\.com/i, /\/login(?:[/?#]|$)/i]
};
const LOGIN_INSTRUCTIONS = Object.freeze({
  xiaohongshu: "扫码或短信登录",
  sohu: "扫码、短信或账号登录",
  douyin: "扫码登录",
  kuaishou: "快手APP扫码登录",
  channels: "微信扫码登录",
  bilibili: "扫码或账号登录"
});
export const BINDING_URLS = Object.freeze({
  xiaohongshu: "https://creator.xiaohongshu.com/login",
  kuaishou: "https://passport.kuaishou.com/pc/account/login/",
  channels: "https://channels.weixin.qq.com"
});
const PROFILE_URLS = Object.freeze({
  xiaohongshu: PLATFORMS.xiaohongshu.url,
  kuaishou: "https://cp.kuaishou.com/profile",
  bilibili: "https://member.bilibili.com/platform/home"
});
export const BINDING_WINDOW = Object.freeze({
  width: 1200,
  height: 820,
  viewport: Object.freeze({ width: 1180, height: 740 })
});

async function closeBindingBrowser(browser) {
  if (!browser || closingBindingBrowsers.has(browser)) return;
  closingBindingBrowsers.add(browser);
  activeBindingBrowsers.delete(browser);
  await browser.close().catch(() => {});
}

export function trackBindingBrowser(browser) {
  activeBindingBrowsers.add(browser);
  browser.on("disconnected", () => activeBindingBrowsers.delete(browser));
}

export async function closeActiveBindingBrowsers() {
  await Promise.allSettled([...activeBindingBrowsers].map(browser => closeBindingBrowser(browser)));
}

export function chromeCandidates(platform = process.platform, home = os.homedir()) {
  if (platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      path.posix.join(home.replaceAll("\\", "/"), "Applications", "Google Chrome.app", "Contents", "MacOS", "Google Chrome")
    ];
  }
  if (platform === "linux") {
    return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome"];
  }
  return [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    path.join(home, "AppData", "Local", "Google", "Chrome", "Application", "chrome.exe")
  ];
}

export function chromePath() {
  const candidates = chromeCandidates();
  const found = candidates.find(candidate => fs.existsSync(candidate));
  if (!found) throw new Error("未找到 Google Chrome，请先安装 Chrome");
  return found;
}

function readJson(filename, fallback = {}) {
  try { return JSON.parse(fs.readFileSync(filename, "utf8")); } catch { return fallback; }
}

function atomicWrite(filename, value) {
  const temporary = `${filename}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(temporary, filename);
}

function nowText(includeSeconds = false) {
  return new Date().toLocaleString("sv-SE", { hour12: false }).slice(0, includeSeconds ? 19 : 16);
}

export function storedNickname(record, platformName) {
  const nickname = String(record?.nickname ?? "").trim();
  const remark = String(record?.remark ?? "").trim();
  if (!record?.nickname_captured && remark && nickname === remark) return `${platformName}账号`;
  return nickname || `${platformName}账号`;
}

export function storedAvatar(record) {
  const avatar = String(record?.avatar ?? "").trim();
  if (!avatar) return DEFAULT_ACCOUNT_AVATAR;
  if (!avatar.startsWith("/account-assets/")) return avatar;
  const avatarPath = path.join(ACCOUNT_ASSET_ROOT, path.basename(avatar));
  return fs.existsSync(avatarPath) ? avatar : DEFAULT_ACCOUNT_AVATAR;
}

function emptyRegistry() {
  return { version: 2, accounts: Object.fromEntries(Object.keys(PLATFORMS).map(key => [key, []])) };
}

function normalizedRegistry() {
  const raw = readJson(METADATA_FILE, {});
  if (raw.version === 2 && raw.accounts && typeof raw.accounts === "object") {
    const registry = emptyRegistry();
    for (const key of Object.keys(PLATFORMS)) {
      registry.accounts[key] = Array.isArray(raw.accounts[key]) ? raw.accounts[key].filter(item => item && item.id) : [];
    }
    return registry;
  }
  const registry = emptyRegistry();
  for (const key of Object.keys(PLATFORMS)) {
    const legacy = raw[key];
    const oldState = path.join(STATE_ROOT, `${key}.json`);
    if (!legacy?.bound || !fs.existsSync(oldState)) continue;
    registry.accounts[key].push({
      id: `legacy-${key}`,
      platform_key: key,
      nickname: legacy.account || "默认账号",
      remark: legacy.account || "默认账号",
      avatar: "",
      bound_at: legacy.bound_at || nowText(),
      runtime_saved_at: legacy.runtime_saved_at || "",
      state_file: `${key}.json`
    });
  }
  if (Object.values(registry.accounts).some(items => items.length)) atomicWrite(METADATA_FILE, registry);
  return registry;
}

function hostMatches(platformKey, value) {
  const platformHost = new URL(PLATFORMS[platformKey].url).hostname.toLowerCase();
  const host = String(value ?? "").toLowerCase().replace(/^\./, "");
  return Boolean(host) && (host === platformHost || platformHost.endsWith(`.${host}`));
}

async function visibleText(page, selectors) {
  for (const selector of selectors) {
    try {
      const candidates = page.locator(selector);
      for (let index = 0; index < Math.min(await candidates.count(), 12); index += 1) {
        const candidate = candidates.nth(index);
        if (!(await candidate.isVisible({ timeout: 100 }))) continue;
        const text = (await candidate.innerText({ timeout: 200 })).trim().replace(/\s+/g, " ");
        if (text && text.length <= 80 && !/登录|扫码|发布视频|创作中心/.test(text)) return text;
      }
    } catch {}
  }
  return "";
}

export function bilibiliProfileFromPayload(payload) {
  const data = payload?.data;
  if (payload?.code !== 0 || !data?.isLogin) return { nickname: "", avatar_source: "" };
  const nickname = String(data.uname ?? "").trim().replace(/\s+/g, " ");
  const avatarSource = String(data.face ?? "").trim();
  return {
    nickname: nickname.length <= 80 ? nickname : "",
    avatar_source: /^https?:\/\//i.test(avatarSource) && !/\/noface\./i.test(avatarSource) ? avatarSource : ""
  };
}

async function platformApiProfile(context, key) {
  if (key !== "bilibili") return { nickname: "", avatar_source: "" };
  try {
    const response = await context.request.get("https://api.bilibili.com/x/web-interface/nav", { timeout: 10_000 });
    if (!response.ok()) return { nickname: "", avatar_source: "" };
    return bilibiliProfileFromPayload(await response.json());
  } catch {
    return { nickname: "", avatar_source: "" };
  }
}

async function avatarUrl(page, key) {
  for (const selector of AVATAR_SELECTORS[key] ?? []) {
    try {
      const candidates = page.locator(selector);
      for (let index = 0; index < Math.min(await candidates.count(), 16); index += 1) {
        const candidate = candidates.nth(index);
        if (!(await candidate.isVisible({ timeout: 100 }))) continue;
        const box = await candidate.boundingBox();
        if (!box || box.width < 20 || box.height < 20 || box.width > 240 || box.height > 240) continue;
        let source = await candidate.getAttribute("src");
        if (!source) {
          const background = await candidate.evaluate(element => getComputedStyle(element).backgroundImage);
          const match = String(background).match(/^url\(["']?(.*?)["']?\)$/);
          source = match?.[1] || "";
        }
        if (!source || /qrcode|qr-code/i.test(source)) continue;
        try { return new URL(source, page.url()).href; } catch { return source; }
      }
    } catch {}
  }
  return "";
}

function avatarExtension(contentType, source) {
  if (/png/i.test(contentType)) return ".png";
  if (/webp/i.test(contentType)) return ".webp";
  if (/gif/i.test(contentType)) return ".gif";
  if (/jpe?g/i.test(contentType)) return ".jpg";
  const extension = path.extname(String(source).split(/[?#]/)[0]).toLowerCase();
  return [".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(extension) ? extension : ".jpg";
}

async function saveAvatar(context, source, platformKey, accountId) {
  if (!source) return "";
  try {
    let body;
    let contentType = "";
    if (source.startsWith("data:image/")) {
      const match = source.match(/^data:([^;,]+)(?:;base64)?,(.*)$/s);
      if (!match) return "";
      contentType = match[1];
      body = source.includes(";base64,") ? Buffer.from(match[2], "base64") : Buffer.from(decodeURIComponent(match[2]));
    } else if (/^https?:/i.test(source)) {
      const response = await context.request.get(source, { timeout: 8_000 });
      if (!response.ok()) return "";
      contentType = response.headers()["content-type"] || "";
      body = await response.body();
    } else return "";
    if (!body?.length || body.length > 5 * 1024 * 1024 || (contentType && !contentType.startsWith("image/"))) return "";
    const filename = `${platformKey}-${accountId}${avatarExtension(contentType, source)}`;
    fs.writeFileSync(path.join(ACCOUNT_ASSET_ROOT, filename), body);
    return `/account-assets/${filename}`;
  } catch { return ""; }
}

async function collectProfile(page, context, key, remark, accountId) {
  const apiProfile = await platformApiProfile(context, key);
  const deadline = Date.now() + 10_000;
  let nickname = apiProfile.nickname;
  let source = apiProfile.avatar_source;
  const apiIdentifiedAccount = Boolean(apiProfile.nickname);
  while (Date.now() < deadline && (!nickname || (!source && !apiIdentifiedAccount))) {
    nickname ||= key === "sohu" ? await sohuNickname(page) : await visibleText(page, LOGIN_SELECTORS[key]);
    source ||= await avatarUrl(page, key);
    if (nickname && source) break;
    await page.waitForTimeout(400);
  }
  const nicknameCaptured = Boolean(nickname);
  nickname ||= `${PLATFORMS[key].name}账号`;
  const avatar = await saveAvatar(context, source, key, accountId);
  return { nickname, nickname_captured: nicknameCaptured, avatar, avatar_source: source };
}

export async function sohuNickname(page) {
  const image = page.locator(SOHU_PROFILE_IMAGE);
  if (!await image.isVisible().catch(() => false)) return "";
  return image.evaluate(img => {
    const uid = new URL(img.parentElement.href).searchParams.get("uid");
    return /^[1-9]\d*$/.test(uid || "") ? img.title.trim() : "";
  });
}

async function hasLoginMarker(page, key) {
  return Boolean(await visibleText(page, LOGIN_SELECTORS[key]));
}

async function kuaishouRedirectBlocked(page) {
  try {
    return await page.getByText("跳转地址不合法").first().isVisible({ timeout: 250 });
  } catch {
    return false;
  }
}

async function openKuaishouCreatorHome(page) {
  if (page.isClosed()) return false;
  if (!(await kuaishouRedirectBlocked(page)) && /cp\.kuaishou\.com/i.test(page.url())) return true;
  try {
    await page.goto("https://cp.kuaishou.com/", { waitUntil: "domcontentloaded", timeout: 45_000 });
    return !(await kuaishouRedirectBlocked(page));
  } catch {
    return false;
  }
}

async function hasPlatformLogin(page, context, key) {
  if (key === "xiaohongshu") {
    const url = new URL(page.url());
    if (url.hostname !== "creator.xiaohongshu.com" || !/^\/(?:creator\/home|new\/home|publish|statistics)(?:\/|$)/.test(url.pathname)) return false;
    const cookies = await context.cookies(PLATFORMS.xiaohongshu.url);
    return cookies.some(c => ["web_session", "access-token-creator.xiaohongshu.com", "customer-sso-sid", "galaxy_creator_session_id", "access-token", "customer_sso_sid"].includes(c.name) && c.value);
  }
  if (key === "sohu") return Boolean(await sohuNickname(page));
  if (key === "kuaishou" && await kuaishouRedirectBlocked(page)) return false;
  if (await hasLoginMarker(page, key)) return true;
  try {
    if ((await context.cookies()).some(cookie => LOGIN_COOKIES[key].has(cookie.name))) return true;
  } catch {}
  if (key === "douyin") return false;
  return Boolean(await findVideoInput(page, PLATFORMS[key], 800));
}

export async function hasVisibleLoginPrompt(page, key) {
  if (page.isClosed()) return false;
  let frames;
  try { frames = page.frames(); } catch { return false; }
  for (const frame of frames) {
    const url = frame.url();
    if ((LOGIN_EXPIRED_URLS[key] ?? []).some(pattern => pattern.test(url))) return true;
    for (const selector of LOGIN_EXPIRED_SELECTORS[key] ?? []) {
      try {
        const candidates = frame.locator(selector);
        for (let index = 0; index < Math.min(await candidates.count(), 8); index += 1) {
          if (await candidates.nth(index).isVisible({ timeout: 100 })) return true;
        }
      } catch {}
    }
  }
  return false;
}

async function firstVisibleLocator(page, selectors, timeout = 150) {
  for (const selector of selectors) {
    try {
      const candidates = page.locator(selector);
      for (let index = 0; index < Math.min(await candidates.count(), 8); index += 1) {
        const candidate = candidates.nth(index);
        if (await candidate.isVisible({ timeout })) return candidate;
      }
    } catch {}
  }
  return null;
}

async function kuaishouQrLoginVisible(page) {
  return Boolean(await firstVisibleLocator(page, KUAISHOU_QR_READY_SELECTORS));
}

async function switchKuaishouToQrLogin(page) {
  if (await kuaishouQrLoginVisible(page)) return true;
  for (const selector of KUAISHOU_QR_SWITCH_SELECTORS) {
    const target = await firstVisibleLocator(page, [selector]);
    if (!target) continue;
    try {
      await target.click({ timeout: 1_200, force: true });
      const deadline = Date.now() + 4_000;
      while (Date.now() < deadline) {
        if (await kuaishouQrLoginVisible(page)) return true;
        await page.waitForTimeout(200);
      }
    } catch {}
  }
  return kuaishouQrLoginVisible(page);
}

async function centerKuaishouLoginCard(locator) {
  try {
    await locator.evaluate(element => {
      const card = (() => {
        let node = element;
        for (let depth = 0; depth < 12 && node && node !== document.body; depth += 1) {
          const rect = node.getBoundingClientRect();
          const text = (node.innerText || "").replace(/\s+/g, "");
          if (rect.width >= 220 && rect.width <= 560 && rect.height >= 240 && rect.height <= 780 && /快手APP.*扫码登录|打开快手APP/.test(text)) return node;
          node = node.parentElement;
        }
        return element;
      })();
      card.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      const box = card.getBoundingClientRect();
      window.scrollBy({
        left: box.left + box.width / 2 - window.innerWidth / 2,
        top: box.top + box.height / 2 - window.innerHeight / 2,
        behavior: "instant"
      });
      const after = card.getBoundingClientRect();
      if (Math.abs(after.left + after.width / 2 - window.innerWidth / 2) > 36 || Math.abs(after.top + after.height / 2 - window.innerHeight / 2) > 36) {
        card.style.position = "fixed";
        card.style.left = "50%";
        card.style.top = "50%";
        card.style.right = "auto";
        card.style.bottom = "auto";
        card.style.transform = "translate(-50%, -50%)";
        card.style.zIndex = "2147483646";
        card.style.margin = "0";
      }
    });
  } catch {
    await locator.scrollIntoViewIfNeeded({ timeout: 1_500 }).catch(() => {});
  }
}

export async function focusLoginArea(page, key, timeoutMs = 12_000) {
  const deadline = Date.now() + timeoutMs;
  do {
    if (key === "sohu") {
      const login = page.getByRole("link", { name: "登录", exact: true });
      if (await login.isVisible() && !await page.getByText("登录解锁更多功能", { exact: true }).isVisible()) {
        await login.click({ timeout: 1000 }).catch(() => {});
      }
    }
    if (key === "kuaishou") await switchKuaishouToQrLogin(page);
    for (const selector of LOGIN_FOCUS_SELECTORS[key] ?? []) {
      try {
        const candidates = page.locator(selector);
        for (let index = 0; index < Math.min(await candidates.count(), 8); index += 1) {
          const candidate = candidates.nth(index);
          if (await candidate.isVisible({ timeout: 150 })) {
            if (key === "kuaishou") await centerKuaishouLoginCard(candidate);
            else await candidate.scrollIntoViewIfNeeded({ timeout: 1_500 });
            return true;
          }
        }
      } catch {}
    }
    if (Date.now() < deadline) await page.waitForTimeout(250);
  } while (Date.now() < deadline);
  return false;
}

export class AccountBindingManager {
  constructor() {
    this.tasks = new Map();
    this.latestTask = new Map();
    normalizedRegistry();
  }

  accountStatus() {
    const registry = normalizedRegistry();
    return Object.fromEntries(Object.entries(PLATFORMS).map(([key, platform]) => [key, (registry.accounts[key] ?? []).map(record => {
      const stateExists = fs.existsSync(this.statePathForRecord(record));
      const loginInvalid = record.login_status === "invalid";
      return {
        id: record.id,
        platform_key: key,
        platform: platform.name,
        bound: stateExists && !loginInvalid,
        login_status: !stateExists ? "missing" : (loginInvalid ? "invalid" : "valid"),
        status_message: !stateExists ? "登录状态文件已丢失" : (loginInvalid ? LOGIN_INVALID_MESSAGE : ""),
        nickname: storedNickname(record, platform.name),
        remark: record.remark || "",
        avatar: storedAvatar(record),
        bound_at: record.bound_at || "",
        profile_needs_refresh: key === "bilibili" && !record.profile_checked_at
      };
    })]));
  }

  statePathForRecord(record) {
    return path.join(STATE_ROOT, path.basename(record.state_file || `${record.platform_key}-${record.id}.json`));
  }

  getAccount(key, accountId) {
    if (!PLATFORMS[key]) return null;
    const record = (normalizedRegistry().accounts[key] ?? []).find(item => item.id === accountId);
    if (!record || record.login_status === "invalid" || !fs.existsSync(this.statePathForRecord(record))) return null;
    return { ...record, nickname: storedNickname(record, PLATFORMS[key].name), avatar: storedAvatar(record), platform_key: key, platform: PLATFORMS[key].name, bound: true };
  }

  async refreshAccountProfile(key, accountId) {
    if (!PLATFORMS[key]) throw new Error("平台不存在");
    const registry = normalizedRegistry();
    const record = (registry.accounts[key] ?? []).find(item => item.id === accountId);
    if (!record || !fs.existsSync(this.statePathForRecord(record))) throw new Error("账号不存在或登录状态已丢失");
    const release = this.accountLocks?.acquire(`${key}:${accountId}`, 'refresh-profile');
    let browser;
    try {
      browser = await chromium.launch({
        executablePath: chromePath(),
        headless: true,
        chromiumSandbox: false,
        args: ["--disable-blink-features=AutomationControlled"]
      });
      trackBindingBrowser(browser);
      const context = await browser.newContext({ storageState: this.statePathForRecord(record), viewport: BINDING_WINDOW.viewport });
      const page = await context.newPage();
      await page.goto(PROFILE_URLS[key] || BINDING_URLS[key] || PLATFORMS[key].url, { waitUntil: "domcontentloaded", timeout: 90_000 });
      await page.waitForTimeout(1_200);
      const profile = await collectProfile(page, context, key, record.remark || "", accountId);
      const previousAvatar = record.avatar;
      record.nickname = profile.nickname;
      record.nickname_captured = profile.nickname_captured;
      record.avatar = profile.avatar || "";
      record.avatar_source = profile.avatar_source || "";
      record.profile_checked_at = nowText(true);
      atomicWrite(METADATA_FILE, registry);
      if (previousAvatar?.startsWith("/account-assets/") && previousAvatar !== record.avatar) {
        const previousPath = path.join(ACCOUNT_ASSET_ROOT, path.basename(previousAvatar));
        if (fs.existsSync(previousPath)) fs.unlinkSync(previousPath);
      }
      return {
        ...record,
        nickname: storedNickname(record, PLATFORMS[key].name),
        avatar: storedAvatar(record),
        platform_key: key,
        platform: PLATFORMS[key].name,
        bound: true
      };
    } finally {
      await closeBindingBrowser(browser);
      release?.();
    }
  }

  bindingStatus(bindingIdOrKey) {
    const bindingId = this.tasks.has(bindingIdOrKey) ? bindingIdOrKey : this.latestTask.get(bindingIdOrKey);
    if (!bindingId || !this.tasks.has(bindingId)) return { is_running: false, status: "idle", message: "", progress: 0 };
    return { ...this.tasks.get(bindingId) };
  }

  startBinding(key, remark = "", replaceAccountId = "") {
    if (!PLATFORMS[key]) throw new Error("平台不存在");
    if ([...this.tasks.values()].some(task => task.is_running)) throw new AppError('ACCOUNT_BUSY', "已有账号正在绑定，请完成后再绑定下一个账号", { status: 409, retryable: true });
    if (replaceAccountId && !(normalizedRegistry().accounts[key] ?? []).some(record => record.id === replaceAccountId)) throw new Error("需要重新绑定的账号不存在");
    const bindingId = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
    const release = replaceAccountId ? this.accountLocks?.acquire(`${key}:${replaceAccountId}`, `binding:${bindingId}`) : null;
    const task = { binding_id: bindingId, platform_key: key, is_running: true, status: "running", message: `正在打开 ${PLATFORMS[key].name} 登录页面`, progress: 20 };
    this.tasks.set(bindingId, task);
    this.latestTask.set(key, bindingId);
    void this.#runBinding(bindingId, key, String(remark).trim(), replaceAccountId).finally(() => release?.());
    return bindingId;
  }

  async #runBinding(bindingId, key, remark, replaceAccountId) {
    const platform = PLATFORMS[key];
    const task = this.tasks.get(bindingId);
    let browser;
    let guard;
    try {
      browser = await chromium.launch({
        executablePath: chromePath(),
        headless: false,
        chromiumSandbox: false,
        args: ["--disable-blink-features=AutomationControlled", `--window-size=${BINDING_WINDOW.width},${BINDING_WINDOW.height}`, "--window-position=80,80"]
      });
      trackBindingBrowser(browser);
      const context = await browser.newContext({ viewport: BINDING_WINDOW.viewport });
      const page = await context.newPage();
      guard = await new ManualVerification(page, (status, message) => Object.assign(task, { message, status })).start();
      await page.goto(BINDING_URLS[key] || platform.url, { waitUntil: "domcontentloaded", timeout: 90_000 });
      await page.bringToFront();
      await page.waitForTimeout(600);
      Object.assign(task, { message: `正在定位 ${platform.name} 的扫码登录区域`, progress: 45 });
      const focused = await focusLoginArea(page, key, 15_000);
      Object.assign(task, {
        message: focused
          ? `已定位登录区域，请完成 ${platform.name}${LOGIN_INSTRUCTIONS[key]}，系统会自动检测昵称和头像`
          : `${platform.name} 登录区域加载较慢，请在页面中找到登录入口后完成登录`,
        progress: 55
      });
      const deadline = Date.now() + 300_000;
      const initialPause = guard.pausedMs;
      while (true) {
        await guard.check();
        if (Date.now() >= deadline + guard.pausedMs - initialPause) break;
        if (key === "kuaishou" && await kuaishouRedirectBlocked(page)) {
          Object.assign(task, { message: "登录成功，正在进入快手创作者平台", progress: 80 });
          await openKuaishouCreatorHome(page);
        }
        const loggedIn = await hasPlatformLogin(page, context, key);
        if (loggedIn) {
          Object.assign(task, { message: "已检测到登录成功，正在采集账号昵称和头像", progress: 88 });
          await page.waitForTimeout(900);
          if (key === "kuaishou") {
            const opened = await openKuaishouCreatorHome(page);
            if (!opened || await kuaishouRedirectBlocked(page)) {
              await page.waitForTimeout(750);
              continue;
            }
          }
          await guard.check();
          if (await hasPlatformLogin(page, context, key)) {
            const accountId = replaceAccountId || crypto.randomUUID().replaceAll("-", "").slice(0, 16);
            const stateFile = `${key}-${accountId}.json`;
            await context.storageState({ path: path.join(STATE_ROOT, stateFile) });
            const profile = await collectProfile(page, context, key, remark, accountId);
            const registry = normalizedRegistry();
            const previous = replaceAccountId ? registry.accounts[key].find(item => item.id === replaceAccountId) : null;
            const record = {
              id: accountId,
              platform_key: key,
              nickname: profile.nickname,
              nickname_captured: profile.nickname_captured,
              remark: remark || previous?.remark || "",
              avatar: profile.avatar || previous?.avatar || "",
              avatar_source: profile.avatar_source || previous?.avatar_source || "",
              profile_checked_at: nowText(true),
              login_status: "valid",
              login_checked_at: nowText(true),
              bound_at: nowText(),
              state_file: stateFile
            };
            if (previous) registry.accounts[key] = registry.accounts[key].map(item => item.id === accountId ? record : item);
            else registry.accounts[key].push(record);
            atomicWrite(METADATA_FILE, registry);
            Object.assign(task, { is_running: false, status: "completed", message: `${platform.name}账号“${profile.nickname}”绑定成功`, progress: 100, account_id: accountId, account: record });
            return;
          }
        } else await focusLoginArea(page, key, 1_000);
        await page.waitForTimeout(750);
      }
      Object.assign(task, { is_running: false, status: "failed", message: "登录等待超时，请重新绑定", progress: 0 });
    } catch (error) {
      Object.assign(task, { is_running: false, status: "failed", message: `绑定失败：${guard?.failure?.message || error.message}`, progress: 0 });
    } finally {
      guard?.stop();
      await closeBindingBrowser(browser);
    }
  }

  removeAccount(key, accountId) {
    const release = this.accountLocks?.acquire(`${key}:${accountId}`, 'remove-account');
    try {
    const registry = normalizedRegistry();
    const record = (registry.accounts[key] ?? []).find(item => item.id === accountId);
    if (!record) throw new Error("账号不存在");
    registry.accounts[key] = registry.accounts[key].filter(item => item.id !== accountId);
    atomicWrite(METADATA_FILE, registry);
    const statePath = this.statePathForRecord(record);
    if (fs.existsSync(statePath)) fs.unlinkSync(statePath);
    if (record.avatar?.startsWith("/account-assets/")) {
      const avatarPath = path.join(ACCOUNT_ASSET_ROOT, path.basename(record.avatar));
      if (fs.existsSync(avatarPath)) fs.unlinkSync(avatarPath);
    }
    } finally { release?.(); }
  }

  ensureTargets(targets) {
    return targets.filter(target => !this.getAccount(target.platform_key, target.account_id));
  }

  markLoginInvalid(key, accountId, reason = LOGIN_INVALID_MESSAGE) {
    const registry = normalizedRegistry();
    const record = (registry.accounts[key] ?? []).find(item => item.id === accountId);
    if (!record) return false;
    record.login_status = "invalid";
    record.login_invalid_reason = String(reason || LOGIN_INVALID_MESSAGE);
    record.login_checked_at = nowText(true);
    atomicWrite(METADATA_FILE, registry);
    return true;
  }

  storageState(key, accountId) {
    const account = this.getAccount(key, accountId);
    if (!account) throw new Error(`${PLATFORMS[key]?.name || key}账号不存在或登录状态已丢失`);
    return readJson(this.statePathForRecord(account));
  }

  async saveRuntimeState(context, key, accountId) {
    const registry = normalizedRegistry();
    const record = (registry.accounts[key] ?? []).find(item => item.id === accountId);
    if (!record) throw new Error("账号不存在");
    const state = await context.storageState();
    const filtered = {
      cookies: (state.cookies ?? []).filter(cookie => hostMatches(key, cookie.domain)),
      origins: (state.origins ?? []).filter(origin => { try { return hostMatches(key, new URL(origin.origin).hostname); } catch { return false; } })
    };
    if (!filtered.cookies.length && !filtered.origins.length) throw new Error(`没有检测到 ${PLATFORMS[key].name} 登录数据`);
    atomicWrite(this.statePathForRecord(record), filtered);
    record.runtime_saved_at = nowText(true);
    record.login_status = "valid";
    record.login_checked_at = nowText(true);
    delete record.login_invalid_reason;
    atomicWrite(METADATA_FILE, registry);
    return this.statePathForRecord(record);
  }
}

export const bindingManager = new AccountBindingManager();
