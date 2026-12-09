import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(__dirname, '../data');
/** @deprecated 旧单账号路径；多账号请用 accounts.js。保留供迁移读取。 */
export const DEFAULT_COOKIE_FILE = path.join(DATA_DIR, 'cookies.json');

export function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

/**
 * @typedef {{ name: string, value: string, domain?: string, path?: string, expires?: number }} CookieItem
 * @typedef {{ cookies: CookieItem[], savedAt: string, user?: object }} SessionFile
 */

/** @returns {SessionFile|null} */
export function loadSession(file = DEFAULT_COOKIE_FILE) {
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** @param {SessionFile} session */
export function saveSession(session, file = DEFAULT_COOKIE_FILE) {
  ensureDataDir();
  const payload = {
    ...session,
    savedAt: new Date().toISOString(),
  };
  fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf8');
  return file;
}

/** Playwright cookies / 普通对象 → Cookie 请求头字符串 */
export function cookiesToHeader(cookies) {
  if (typeof cookies === 'string') return cookies;
  if (!Array.isArray(cookies)) {
    return Object.entries(cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}

/** Cookie 数组或 header 字符串 → 字典 */
export function cookiesToDict(cookies) {
  if (!cookies) return {};
  if (typeof cookies === 'string') {
    return Object.fromEntries(
      cookies
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((pair) => {
          const i = pair.indexOf('=');
          return i < 0 ? [pair, ''] : [pair.slice(0, i), pair.slice(i + 1)];
        }),
    );
  }
  if (Array.isArray(cookies)) {
    return Object.fromEntries(cookies.map((c) => [c.name, c.value]));
  }
  return { ...cookies };
}

export function getA1(cookies) {
  return cookiesToDict(cookies).a1 || '';
}

export function getWebSession(cookies) {
  return cookiesToDict(cookies).web_session || '';
}
