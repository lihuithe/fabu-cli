/**
 * 腾讯云 COS 临时密钥签名
 * （q-sign-algorithm=sha1 / q-ak / q-signature）
 */

import crypto from 'node:crypto';

function sha1Hex(data) {
  return crypto.createHash('sha1').update(data).digest('hex');
}

function hmacSha1Hex(key, data) {
  return crypto.createHmac('sha1', key).update(data).digest('hex');
}

/**
 * @param {object} opts
 * @param {string} opts.secretId
 * @param {string} opts.secretKey
 * @param {string} [opts.token]
 * @param {string} opts.method  PUT / GET / POST
 * @param {string} opts.pathname  如 /fileId 或 /fileId?uploads → pathname 不含 query
 * @param {Record<string,string|number>} [opts.params] query 参数
 * @param {Record<string,string|number>} [opts.headers] 参与签名的请求头（会转小写）
 * @param {number} [opts.startTime]
 * @param {number} [opts.endTime]
 */
export function buildCosAuthorization(opts) {
  const {
    secretId,
    secretKey,
    method,
    pathname,
    params = {},
    headers = {},
    startTime = Math.floor(Date.now() / 1000) - 60,
    endTime = Math.floor(Date.now() / 1000) + 3600,
  } = opts;

  if (!secretId || !secretKey) {
    throw new Error('COS 签名缺少 secretId/secretKey');
  }

  const keyTime = `${startTime};${endTime}`;
  const signKey = hmacSha1Hex(secretKey, keyTime);

  const headerMap = {};
  for (const [k, v] of Object.entries(headers)) {
    if (v == null || v === '') continue;
    headerMap[k.toLowerCase()] = String(v);
  }
  const headerList = Object.keys(headerMap).sort();
  const headerString = headerList
    .map((k) => `${k}=${encodeURIComponent(headerMap[k])}`)
    .join('&');

  const paramMap = {};
  for (const [k, v] of Object.entries(params)) {
    if (v == null) continue;
    paramMap[k.toLowerCase()] = String(v);
  }
  const paramList = Object.keys(paramMap).sort();
  const paramString = paramList
    .map((k) => `${k}=${encodeURIComponent(paramMap[k])}`)
    .join('&');

  const httpString = [
    method.toLowerCase(),
    pathname.startsWith('/') ? pathname : `/${pathname}`,
    paramString,
    headerString,
    '',
  ].join('\n');

  const stringToSign = ['sha1', keyTime, sha1Hex(httpString), ''].join('\n');
  const signature = hmacSha1Hex(signKey, stringToSign);

  return [
    'q-sign-algorithm=sha1',
    `q-ak=${secretId}`,
    `q-sign-time=${keyTime}`,
    `q-key-time=${keyTime}`,
    `q-header-list=${headerList.join(';')}`,
    `q-url-param-list=${paramList.join(';')}`,
    `q-signature=${signature}`,
  ].join('&');
}

/** 规范化 uploadAddr：可能是 host 或完整 URL */
export function resolveUploadBase(uploadAddr, fallbackHost) {
  if (!uploadAddr) return fallbackHost;
  if (uploadAddr.startsWith('http://') || uploadAddr.startsWith('https://')) {
    return uploadAddr.replace(/\/$/, '');
  }
  return `https://${uploadAddr.replace(/\/$/, '')}`;
}
