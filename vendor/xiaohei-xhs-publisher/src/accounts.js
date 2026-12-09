/**
 * 多账号管理
 *
 * data/accounts.json          — 索引 + 当前账号
 * data/accounts/<name>.json   — 各账号会话（cookies）
 * data/cookies.json           — 旧单账号文件，首次加载时自动迁到 default
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  DATA_DIR,
  DEFAULT_COOKIE_FILE,
  ensureDataDir,
  loadSession,
  saveSession,
} from './session.js';

export const ACCOUNTS_DIR = path.join(DATA_DIR, 'accounts');
export const ACCOUNTS_INDEX_FILE = path.join(DATA_DIR, 'accounts.json');

const ACCOUNT_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

/**
 * @typedef {{
 *   name: string,
 *   file: string,
 *   userId?: string,
 *   nickname?: string,
 *   updatedAt?: string,
 * }} AccountMeta
 *
 * @typedef {{
 *   version: number,
 *   current: string|null,
 *   accounts: Record<string, AccountMeta>,
 * }} AccountsIndex
 */

/** @returns {AccountsIndex} */
function emptyIndex() {
  return { version: 1, current: null, accounts: {} };
}

export function validateAccountName(name) {
  if (!name || typeof name !== 'string') {
    throw new Error('账号名不能为空');
  }
  if (!ACCOUNT_NAME_RE.test(name)) {
    throw new Error(
      `无效账号名 "${name}"：需以字母或数字开头，仅含字母/数字/-/_，最长 64`,
    );
  }
  return name;
}

export function accountSessionPath(name) {
  validateAccountName(name);
  return path.join(ACCOUNTS_DIR, `${name}.json`);
}

function relativeAccountFile(name) {
  return path.join('accounts', `${name}.json`).replace(/\\/g, '/');
}

function ensureAccountsDir() {
  ensureDataDir();
  fs.mkdirSync(ACCOUNTS_DIR, { recursive: true });
}

/** @returns {AccountsIndex} */
export function loadAccountsIndex() {
  ensureAccountsDir();
  migrateLegacySessionIfNeeded();
  if (!fs.existsSync(ACCOUNTS_INDEX_FILE)) {
    return emptyIndex();
  }
  try {
    const raw = JSON.parse(fs.readFileSync(ACCOUNTS_INDEX_FILE, 'utf8'));
    return {
      version: Number(raw.version) || 1,
      current: raw.current || null,
      accounts: raw.accounts && typeof raw.accounts === 'object' ? raw.accounts : {},
    };
  } catch (err) {
    throw new Error(`读取账号索引失败: ${err.message}`);
  }
}

/** @param {AccountsIndex} index */
export function saveAccountsIndex(index) {
  ensureAccountsDir();
  const payload = {
    version: 1,
    current: index.current || null,
    accounts: index.accounts || {},
  };
  fs.writeFileSync(ACCOUNTS_INDEX_FILE, JSON.stringify(payload, null, 2), 'utf8');
  return ACCOUNTS_INDEX_FILE;
}

/**
 * 旧版 data/cookies.json → accounts/default.json
 * @returns {boolean} 是否发生了迁移
 */
export function migrateLegacySessionIfNeeded() {
  ensureAccountsDir();

  if (fs.existsSync(ACCOUNTS_INDEX_FILE)) {
    try {
      const existing = JSON.parse(fs.readFileSync(ACCOUNTS_INDEX_FILE, 'utf8'));
      if (existing?.accounts && Object.keys(existing.accounts).length > 0) {
        return false;
      }
    } catch {
      // 索引损坏时若仍有旧 cookies，继续尝试迁移
    }
  }

  if (!fs.existsSync(DEFAULT_COOKIE_FILE)) return false;

  let legacy;
  try {
    legacy = loadSession(DEFAULT_COOKIE_FILE);
  } catch {
    return false;
  }
  if (!legacy?.cookies?.length) return false;

  const name = 'default';
  const sessionFile = accountSessionPath(name);
  saveSession(
    {
      account: name,
      cookies: legacy.cookies,
      user: legacy.user,
      migratedFrom: 'cookies.json',
    },
    sessionFile,
  );

  const index = emptyIndex();
  index.current = name;
  index.accounts[name] = {
    name,
    file: relativeAccountFile(name),
    userId: legacy.user?.userId || legacy.user?.user_id || undefined,
    nickname:
      legacy.user?.name ||
      legacy.user?.userName ||
      legacy.user?.nickname ||
      undefined,
    updatedAt: new Date().toISOString(),
  };
  saveAccountsIndex(index);
  console.log(`已将旧登录态 data/cookies.json 迁移为账号 "${name}"`);
  return true;
}

/** @returns {AccountMeta[]} */
export function listAccounts() {
  const index = loadAccountsIndex();
  return Object.values(index.accounts).sort((a, b) => a.name.localeCompare(b.name));
}

export function getCurrentAccountName() {
  const index = loadAccountsIndex();
  return index.current || null;
}

/**
 * 解析实际使用的账号名。
 * - 显式传入则校验存在（ensure 时可创建）
 * - 否则用 current；若无 current 且无账号，login 场景可落到 default
 */
export function resolveAccountName(name, opts = {}) {
  const { ensure = false, fallbackToDefault = false } = opts;
  const index = loadAccountsIndex();

  if (name) {
    validateAccountName(name);
    if (!index.accounts[name] && !ensure) {
      throw new Error(`账号不存在: ${name}。可用 accounts list 查看，或 login -a ${name}`);
    }
    return name;
  }

  if (index.current && index.accounts[index.current]) {
    return index.current;
  }

  const names = Object.keys(index.accounts);
  if (names.length === 1) {
    return names[0];
  }
  if (names.length > 1) {
    throw new Error('未设置当前账号，请使用 accounts use <name> 或加 -a <name>');
  }

  if (fallbackToDefault || ensure) {
    return 'default';
  }
  throw new Error('还没有账号，请先执行: node src/cli.js login');
}

export function useAccount(name) {
  validateAccountName(name);
  const index = loadAccountsIndex();
  if (!index.accounts[name]) {
    throw new Error(`账号不存在: ${name}`);
  }
  index.current = name;
  saveAccountsIndex(index);
  return name;
}

export function removeAccount(name) {
  validateAccountName(name);
  const index = loadAccountsIndex();
  if (!index.accounts[name]) {
    throw new Error(`账号不存在: ${name}`);
  }

  const sessionFile = accountSessionPath(name);
  if (fs.existsSync(sessionFile)) {
    fs.unlinkSync(sessionFile);
  }
  delete index.accounts[name];

  if (index.current === name) {
    const rest = Object.keys(index.accounts).sort();
    index.current = rest[0] || null;
  }
  saveAccountsIndex(index);
  return { removed: name, current: index.current };
}

export function renameAccount(oldName, newName) {
  validateAccountName(oldName);
  validateAccountName(newName);
  if (oldName === newName) return newName;

  const index = loadAccountsIndex();
  if (!index.accounts[oldName]) {
    throw new Error(`账号不存在: ${oldName}`);
  }
  if (index.accounts[newName]) {
    throw new Error(`目标账号已存在: ${newName}`);
  }

  const oldPath = accountSessionPath(oldName);
  const newPath = accountSessionPath(newName);
  if (!fs.existsSync(oldPath)) {
    throw new Error(`会话文件不存在: ${oldPath}`);
  }

  const session = loadSession(oldPath) || { cookies: [] };
  session.account = newName;
  saveSession(session, newPath);
  fs.unlinkSync(oldPath);

  const meta = { ...index.accounts[oldName], name: newName, file: relativeAccountFile(newName) };
  delete index.accounts[oldName];
  index.accounts[newName] = meta;
  if (index.current === oldName) index.current = newName;
  saveAccountsIndex(index);
  return newName;
}

/**
 * 写入/更新账号会话，并维护索引。
 * @param {string} name
 * @param {{ cookies: any[], user?: object }} session
 * @param {{ setCurrent?: boolean }} opts
 */
export function saveAccountSession(name, session, opts = {}) {
  const { setCurrent = true } = opts;
  validateAccountName(name);
  ensureAccountsDir();

  const sessionFile = accountSessionPath(name);
  saveSession(
    {
      ...session,
      account: name,
    },
    sessionFile,
  );

  const index = loadAccountsIndex();
  const prev = index.accounts[name] || {};
  index.accounts[name] = {
    name,
    file: relativeAccountFile(name),
    userId:
      session.user?.userId ||
      session.user?.user_id ||
      session.user?.red_id ||
      prev.userId,
    nickname:
      session.user?.name ||
      session.user?.userName ||
      session.user?.nickname ||
      prev.nickname,
    updatedAt: new Date().toISOString(),
  };
  if (setCurrent || !index.current) {
    index.current = name;
  }
  saveAccountsIndex(index);
  return { name, file: sessionFile, index: index.accounts[name] };
}

/** 更新索引里的用户展示信息（whoami 后调用） */
export function updateAccountProfile(name, user = {}) {
  validateAccountName(name);
  const index = loadAccountsIndex();
  if (!index.accounts[name]) {
    throw new Error(`账号不存在: ${name}`);
  }
  const meta = index.accounts[name];
  meta.userId = user.userId || user.user_id || user.red_id || meta.userId;
  meta.nickname = user.name || user.userName || user.nickname || meta.nickname;
  meta.updatedAt = new Date().toISOString();
  index.accounts[name] = meta;
  saveAccountsIndex(index);

  const sessionFile = accountSessionPath(name);
  const session = loadSession(sessionFile);
  if (session) {
    session.user = { ...(session.user || {}), ...user };
    session.account = name;
    saveSession(session, sessionFile);
  }
  return meta;
}

export function loadAccountSession(name) {
  const resolved = resolveAccountName(name);
  const sessionFile = accountSessionPath(resolved);
  const session = loadSession(sessionFile);
  if (!session?.cookies?.length) {
    throw new Error(`账号 "${resolved}" 无有效登录态，请先: node src/cli.js login -a ${resolved}`);
  }
  return { name: resolved, file: sessionFile, session };
}

export function requireAccountSession(name) {
  return loadAccountSession(name);
}
