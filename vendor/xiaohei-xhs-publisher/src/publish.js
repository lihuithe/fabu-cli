/**
 * 小红书图文/视频发布
 *
 * 流程：web/permit 取凭证 → COS/ROS 上传 → 可选 registerCanvas → POST /web_api/sns/v2/note
 * 上传凭证字段：uploadTempPermits[0].{fileIds,token,uploadAddr,secretId,secretKey,expireTime}
 * COS PUT 需 Authorization=q-sign-algorithm=sha1&q-ak=... 与 x-cos-security-token
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import mime from 'mime-types';
import { XMLParser } from 'fast-xml-parser';
import {
  CREATOR_HOST,
  EDITH_HOST,
  WEB_HOST,
  ROS_UPLOAD_HOST,
  UPLOAD_PERMIT_PATH,
  PUBLISH_NOTE_PATH,
  SEARCH_TOPIC_PATH,
} from './constants.js';
import { buildCosAuthorization, resolveUploadBase } from './cosAuth.js';

const xmlParser = new XMLParser({ ignoreAttributes: false });

/** 图文发布页 Referer */
const REFERER_IMG_NOTE = `${CREATOR_HOST}/publish/imgNote`;
/** 通用发布页 Referer */
const REFERER_PUBLISH =
  `${CREATOR_HOST}/publish/publish?source=%7B%22extraInfo%22%3A%7B%22subType%22%3A%22web%22,%22topic_id%22%3A%22%22%7D,%22type%22%3A%22web%22,%22ids%22%3A%22%22%7D`;

/** POST registerCanvas：固定 id + sign，成功后写入 Set-Cookie */
const REGISTER_CANVAS_PATH =
  '/fe_api/burdock/v2/shield/registerCanvas?p=cc&callFrom=creator-platform';
const REGISTER_CANVAS_ID = 'd8e6928c3b41be4ced234d9930e24a29';
const REGISTER_CANVAS_SIGN = fs
  .readFileSync(
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../assets/register-canvas-sign.txt',
    ),
    'utf8',
  )
  .trim();

/** 分片上传 Origin（create.xiaohongshu.com） */
const MULTIPART_ORIGIN = 'https://create.xiaohongshu.com';
/** 单文件 PUT 的 Accept 字面量（前有一个空格） */
const COS_ACCEPT = ' */*';

/**
 * 读取 JPEG/PNG 宽高（写入 width/height；失败则 0）
 */
function readImageSize(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(64);
    fs.readSync(fd, buf, 0, 64, 0);
    fs.closeSync(fd);
    // PNG: IHDR at offset 16
    if (buf[0] === 0x89 && buf[1] === 0x50) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    // JPEG: 扫描 SOF0/SOF2
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      const data = fs.readFileSync(filePath);
      let offset = 2;
      while (offset < data.length) {
        if (data[offset] !== 0xff) break;
        const marker = data[offset + 1];
        const len = data.readUInt16BE(offset + 2);
        if (marker === 0xc0 || marker === 0xc2) {
          return {
            height: data.readUInt16BE(offset + 5),
            width: data.readUInt16BE(offset + 7),
          };
        }
        offset += 2 + len;
      }
    }
  } catch {
    /* ignore */
  }
  return { width: 0, height: 0 };
}

function buildQuery(params) {
  return Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
}

/**
 * 获取上传凭证（spectrum + web/permit）
 * @param {import('./client.js').XhsClient} client
 * @param {'image'|'video'} scene
 * @param {number} fileCount
 */
export async function getUploadPermit(client, scene = 'image', fileCount = 1) {
  const qs = buildQuery({
    biz_name: 'spectrum',
    scene,
    file_count: fileCount,
    version: '1',
    source: 'web',
  });
  const pathWithQuery = `${UPLOAD_PERMIT_PATH}?${qs}`;
  const referer = scene === 'image' ? REFERER_IMG_NOTE : REFERER_PUBLISH;
  const { json } = await client.get(CREATOR_HOST, pathWithQuery, { referer });
  const data = json?.data ?? json;
  const permit = data?.uploadTempPermits?.[0];
  if (!permit?.fileIds?.[0] || !permit?.token) {
    throw new Error('获取上传凭证失败，平台未返回有效凭证');
  }
  const secretId = permit.secretId || permit.secret_id || '';
  const secretKey = permit.secretKey || permit.secret_key || '';
  return {
    fileId: permit.fileIds[0],
    token: permit.token,
    // 字段为空时占位写成 "null"；hasSecret 仍按原值判断，空则走 token 上传
    secretId: secretId || 'null',
    secretKey: secretKey || 'null',
    hasSecret: Boolean(secretId && secretKey),
    expireTime: permit.expireTime || permit.expire_time,
    cloudType: permit.cloudType,
    bucket: permit.bucket || '',
    region: permit.region || '',
    uploadAddr: resolveUploadBase(permit.uploadAddr, ROS_UPLOAD_HOST),
    raw: permit,
  };
}

/** expireTime 是毫秒；先 /1000，结果 < 1 时用当前时间 + 900 秒 */
function cosKeyTime(expireTime) {
  const now = Math.floor(Date.now() / 1000);
  let end = Number(expireTime);
  if (!Number.isFinite(end)) end = 0;
  else end = Math.floor(end / 1000);
  if (end < 1) end = now + 900;
  return { startTime: now, endTime: end };
}

function cosBaseHeaders(permit, host, extra = {}) {
  return {
    Host: host,
    // 把 Expect 置空，用来关掉 curl 的 100-continue。Node fetch 禁止设置 Expect，且默认不发该头。
    Connection: 'keep-alive',
    Accept: COS_ACCEPT,
    'Accept-Encoding': 'gzip',
    'Accept-Language': 'zh,en;q=0.8,en-US;q=0.6',
    Origin: CREATOR_HOST,
    Referer: `${CREATOR_HOST}/`,
    'x-cos-security-token': permit.token,
    ...extra,
  };
}

function cosHeadersForUpload(permit, host, contentType, contentLength) {
  const signHeaders = {
    host,
    'content-type': contentType,
    'content-length': String(contentLength),
    'x-cos-security-token': permit.token,
  };
  const { startTime, endTime } = cosKeyTime(permit.expireTime);
  const authorization = buildCosAuthorization({
    secretId: permit.secretId,
    secretKey: permit.secretKey,
    method: 'PUT',
    pathname: `/${permit.fileId}`,
    headers: signHeaders,
    startTime,
    endTime,
  });
  return cosBaseHeaders(permit, host, {
    'Content-Type': contentType,
    'Content-Length': String(contentLength),
    Authorization: authorization,
  });
}

/**
 * 上传本地文件到 COS（uploadAddr，缺省 ros-upload）
 * @param {import('./client.js').XhsClient} client
 * @param {string} filePath
 * @param {'image'|'video'} scene
 */
export async function uploadFile(client, filePath, scene = 'image') {
  if (!fs.existsSync(filePath)) {
    throw new Error(`文件不存在: ${filePath}`);
  }
  const permit = await getUploadPermit(client, scene, 1);
  const contentType =
    mime.lookup(filePath) ||
    (scene === 'video' ? 'video/mp4' : 'image/jpeg');
  const size = fs.statSync(filePath).size;
  const sliceThreshold = 5 * 1024 * 1024;
  const host = new URL(permit.uploadAddr).host;

  if (!permit.hasSecret) {
    console.warn(
      `permit 未返回 secretId/secretKey（cloudType=${permit.cloudType ?? ''} region=${permit.region} bucket=${permit.bucket}）。当前接口只给 token，改走 token 上传。`,
    );
  }

  if (scene === 'video' && size > sliceThreshold) {
    await uploadMultipart(permit, filePath, contentType, client.signal);
  } else {
    const buf = fs.readFileSync(filePath);
    const headers = permit.hasSecret
      ? cosHeadersForUpload(permit, host, contentType, buf.length)
      : cosBaseHeaders(permit, host, {
          'Content-Type': contentType,
          'Content-Length': String(buf.length),
        });
    const res = await fetch(`${permit.uploadAddr}/${permit.fileId}`, {
      signal: client.signal,
      method: 'PUT',
      headers,
      body: buf,
    });
    if (!res.ok) {
      const t = await res.text();
      throw new Error(`上传失败 HTTP ${res.status}: ${t.slice(0, 300)}`);
    }
  }

  return {
    fileId: permit.fileId,
    contentType,
    size,
    fileName: path.basename(filePath),
  };
}

async function uploadMultipart(permit, filePath, contentType, signal) {
  if (!permit.hasSecret) {
    throw new Error('视频分片需要 permit 的 secretId/secretKey，当前接口未返回，当前也不会发这路 PUT');
  }
  const host = new URL(permit.uploadAddr).host;
  const keyTime = cosKeyTime(permit.expireTime);
  const initHeaders = {
    host,
    'content-type': contentType,
    'x-cos-security-token': permit.token,
  };
  const initAuth = buildCosAuthorization({
    secretId: permit.secretId,
    secretKey: permit.secretKey,
    method: 'POST',
    pathname: `/${permit.fileId}`,
    params: { uploads: '' },
    headers: initHeaders,
    ...keyTime,
  });
  const initRes = await fetch(`${permit.uploadAddr}/${permit.fileId}?uploads`, {
    signal,
    method: 'POST',
    headers: cosBaseHeaders(permit, host, {
      'Content-Type': contentType,
      Authorization: initAuth,
      Origin: MULTIPART_ORIGIN,
      Referer: `${MULTIPART_ORIGIN}/`,
    }),
  });
  const initText = await initRes.text();
  if (!initRes.ok) {
    throw new Error(`初始化分片失败: ${initText.slice(0, 300)}`);
  }
  const initXml = xmlParser.parse(initText);
  const uploadId = initXml?.InitiateMultipartUploadResult?.UploadId;
  if (!uploadId) {
    throw new Error(`未解析到 UploadId: ${initText.slice(0, 300)}`);
  }

  const chunkSize = 5 * 1024 * 1024;
  const fd = fs.openSync(filePath, 'r');
  const total = fs.fstatSync(fd).size;
  const parts = [];
  let partNumber = 1;
  let offset = 0;
  try {
    while (offset < total) {
      const len = Math.min(chunkSize, total - offset);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, offset);
      const partHeaders = {
        host,
        'content-length': String(len),
        'x-cos-security-token': permit.token,
      };
      const partAuth = buildCosAuthorization({
        secretId: permit.secretId,
        secretKey: permit.secretKey,
        method: 'PUT',
        pathname: `/${permit.fileId}`,
        params: { partnumber: String(partNumber), uploadid: uploadId },
        headers: partHeaders,
        ...keyTime,
      });
      const url = `${permit.uploadAddr}/${permit.fileId}?partNumber=${partNumber}&uploadId=${encodeURIComponent(uploadId)}`;
      const res = await fetch(url, {
        signal,
        method: 'PUT',
        headers: cosBaseHeaders(permit, host, {
          'Content-Length': String(len),
          Authorization: partAuth,
          Origin: MULTIPART_ORIGIN,
          Referer: `${MULTIPART_ORIGIN}/`,
        }),
        body: buf,
      });
      if (!res.ok) {
        throw new Error(`分片 ${partNumber} 失败: ${await res.text()}`);
      }
      const etag = res.headers.get('etag') || res.headers.get('ETag');
      parts.push({ PartNumber: partNumber, ETag: etag });
      offset += len;
      partNumber += 1;
      process.stdout.write(
        `\r上传进度 ${((offset / total) * 100).toFixed(1)}% (${offset}/${total})`,
      );
    }
  } finally {
    fs.closeSync(fd);
  }
  process.stdout.write('\n');

  // CompleteMultipartUpload XML（ETag 用 &quot; 包裹）
  const xml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<CompleteMultipartUpload>` +
    parts
      .map(
        (p) =>
          `<Part><PartNumber>${p.PartNumber}</PartNumber><ETag>&quot;${String(p.ETag).replaceAll('"', '')}&quot;</ETag></Part>`,
      )
      .join('') +
    `</CompleteMultipartUpload>`;

  const completeHeaders = {
    host,
    'content-type': 'application/xml',
    'content-length': String(Buffer.byteLength(xml)),
    'x-cos-security-token': permit.token,
  };
  const completeAuth = buildCosAuthorization({
    secretId: permit.secretId,
    secretKey: permit.secretKey,
    method: 'POST',
    pathname: `/${permit.fileId}`,
    params: { uploadid: uploadId },
    headers: completeHeaders,
    ...keyTime,
  });
  const completeRes = await fetch(
    `${permit.uploadAddr}/${permit.fileId}?uploadId=${encodeURIComponent(uploadId)}`,
    {
      signal,
      method: 'POST',
      headers: cosBaseHeaders(permit, host, {
        'Content-Type': 'application/xml',
        'Content-Length': String(Buffer.byteLength(xml)),
        Authorization: completeAuth,
        Origin: MULTIPART_ORIGIN,
        Referer: `${MULTIPART_ORIGIN}/`,
      }),
      body: xml,
    },
  );
  if (!completeRes.ok) {
    throw new Error(`合并分片失败: ${await completeRes.text()}`);
  }
}

/**
 * 话题搜索（/web_api/sns/v1/search/topic）
 */
export async function searchTopics(client, keyword, note = {}) {
  // suggestTopicRequest.title/desc 取自笔记标题和正文
  const body = {
    keyword,
    userId: '',
    suggestTopicRequest: {
      title: note.title || '',
      desc: note.desc || '',
    },
    page: { pageSize: 20, page: 1 },
  };
  const { json } = await client.post(EDITH_HOST, SEARCH_TOPIC_PATH, body, {
    referer: `${CREATOR_HOST}/`,
    headers: { 'accept-language': 'zh-CN,zh;q=0.9' },
  });
  return json?.data?.topic_info_dtos || json?.topic_info_dtos || [];
}

/**
 * 发布图文笔记
 * @param {import('./client.js').XhsClient} client
 * @param {{ title: string, desc: string, images: string[], topics?: string[], postTime?: string, isPrivate?: boolean }} note
 */
export async function publishImageNote(client, note) {
  const {
    title,
    desc,
    images,
    topics = [],
    postTime = null,
    isPrivate = false,
  } = note;
  if (!images?.length) throw new Error('至少需要一张图片');

  const uploaded = [];
  for (const img of images) {
    console.log(`上传图片: ${img}`);
    const info = await uploadFile(client, img, 'image');
    const { width, height } = readImageSize(img);
    uploaded.push({
      file_id: info.fileId,
      width,
      height,
      metadata: { source: -1 },
      stickers: { version: 2, floating: [] },
      extra_info_json: JSON.stringify({
        mimeType: info.contentType || 'image/jpeg',
      }),
    });
  }

  let hashTag = [];
  for (const t of topics) {
    if (typeof t === 'object') {
      hashTag.push(t);
      continue;
    }
    const list = await searchTopics(client, t, { title, desc });
    const hit = list.find((x) => x.name === t) || list[0];
    if (hit) {
      hashTag.push({
        id: hit.id,
        name: hit.name,
        link: hit.link,
        type: 'topic',
      });
    } else {
      hashTag.push({ id: '', name: t, link: '', type: 'topic' });
    }
  }

  return createNote(client, {
    beforeSubmit: note.beforeSubmit,
    type: 'normal',
    title,
    desc,
    imageInfo: { images: uploaded },
    hashTag,
    postTime,
    isPrivate,
  });
}

/**
 * 发布视频笔记（封面可选；不传则由平台处理）
 */
export async function publishVideoNote(client, note) {
  const {
    title,
    desc,
    video,
    cover = null,
    topics = [],
    postTime = null,
    isPrivate = false,
  } = note;
  if (!video) throw new Error('需要视频文件');

  console.log(`上传视频: ${video}`);
  const videoInfo = await uploadFile(client, video, 'video');

  let coverFileId = null;
  if (cover) {
    console.log(`上传封面: ${cover}`);
    coverFileId = (await uploadFile(client, cover, 'image')).fileId;
  }

  let hashTag = [];
  for (const t of topics) {
    if (typeof t === 'object') {
      hashTag.push(t);
      continue;
    }
    const list = await searchTopics(client, t, { title, desc });
    const hit = list.find((x) => x.name === t) || list[0];
    if (hit) {
      hashTag.push({
        id: hit.id,
        name: hit.name,
        link: hit.link,
        type: 'topic',
      });
    }
  }

  const videoPayload = {
    file_id: videoInfo.fileId,
  };
  if (coverFileId) {
    videoPayload.cover = {
      file_id: coverFileId,
      metadata: { source: -1 },
      stickers: { version: 2, floating: [] },
      extra_info_json: '{"mimeType":"image/jpeg"}',
    };
  }

  return createNote(client, {
    beforeSubmit: note.beforeSubmit,
    type: 'video',
    title,
    desc,
    videoInfo: videoPayload,
    hashTag,
    postTime,
    isPrivate,
  });
}

/**
 * 发布前尽力调用 registerCanvas。
 * 登录阶段若已由浏览器种下相关 Cookie，此调用多为幂等；失败不阻断发布。
 */
async function ensureRegisterCanvas(client) {
  try {
    const { status, headers } = await client.post(
      WEB_HOST,
      REGISTER_CANVAS_PATH,
      { id: REGISTER_CANVAS_ID, sign: REGISTER_CANVAS_SIGN },
      {
        referer: `${CREATOR_HOST}/`,
        origin: CREATOR_HOST,
        sign: false,
        allowBusinessError: true,
        headers: { accept: 'application/json, text/plain, */*' },
      },
    );
    const merged = client.applySetCookie(headers);
    if (status !== 200) {
      console.warn(`registerCanvas HTTP ${status}，未中断发布`);
    } else if (merged) {
      console.log(`registerCanvas 已写回 ${merged} 个 Cookie`);
    }
  } catch (err) {
    console.warn(`registerCanvas 跳过: ${err.message}`);
  }
}

async function createNote(client, {
  beforeSubmit,
  type,
  title,
  desc,
  imageInfo = null,
  videoInfo = null,
  hashTag = [],
  postTime = null,
  isPrivate = false,
}) {
  let postTs = null;
  if (postTime) {
    postTs = typeof postTime === 'number' ? postTime : new Date(postTime.replace(/-/g, '/')).getTime();
    if (!Number.isFinite(postTs)) throw new Error('定时发布时间无效');
  }

  const businessBinds = {
    version: 1,
    noteId: 0,
    // 无商单时 0；有定时时 13
    bizType: postTs ? 13 : 0,
    noteOrderBind: {},
    notePostTiming: { postTime: postTs },
    noteCollectionBind: { id: '' },
  };

  const data = {
    common: {
      type,
      title,
      note_id: '',
      desc,
      source: JSON.stringify({
        type: 'web',
        ids: '',
        extraInfo: JSON.stringify({
          subType: 'web',
          systemId: 'web',
          topic_id: '',
        }),
      }),
      business_binds: JSON.stringify(businessBinds),
      ats: [],
      hash_tag: hashTag,
      post_loc: {},
      privacy_info: { op_type: 1, type: isPrivate ? 1 : 0 },
    },
    image_info: imageInfo,
    video_info: videoInfo,
  };

  await ensureRegisterCanvas(client);

  console.log('提交发布…');
  // Content-Type 由 client 默认 application/json;charset=UTF-8
  const { status, json } = await client.post(EDITH_HOST, PUBLISH_NOTE_PATH, data, {
    beforeSend: beforeSubmit,
    referer: type === 'normal' ? REFERER_IMG_NOTE : REFERER_PUBLISH,
    origin: CREATOR_HOST,
  });
  const result = json?.data ?? json;
  if (status < 200 || status >= 300 || json?.success === false ||
      (json?.code != null && Number(json.code) !== 0) ||
      !(json?.success === true || result?.note_id || result?.id)) {
    throw new Error(`小红书未返回明确的发布回执（HTTP ${status}）`);
  }
  return result;
}

/** 生成简单 trace id（部分场景需要） */
export function randomTraceId() {
  return crypto.randomBytes(16).toString('hex');
}
