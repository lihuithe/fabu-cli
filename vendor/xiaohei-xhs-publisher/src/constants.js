/** 小红书创作者平台相关域名与路径 */

export const CREATOR_HOST = 'https://creator.xiaohongshu.com';
export const EDITH_HOST = 'https://edith.xiaohongshu.com';
export const WEB_HOST = 'https://www.xiaohongshu.com';
export const CUSTOMER_HOST = 'https://customer.xiaohongshu.com';
export const ROS_UPLOAD_HOST = 'https://ros-upload.xiaohongshu.com';

export const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

/** 上传凭证：spectrum + web/permit */
export const UPLOAD_PERMIT_PATH = '/api/media/v1/upload/web/permit';
export const PUBLISH_NOTE_PATH = '/web_api/sns/v2/note';
export const SEARCH_TOPIC_PATH = '/web_api/sns/v1/search/topic';
export const USER_INFO_PATH = '/api/galaxy/user/info';
export const PERSONAL_INFO_PATH = '/api/galaxy/creator/home/personal_info';

export const CREATOR_HOME = `${CREATOR_HOST}/creator/home`;
export const CREATOR_LOGIN = `${CREATOR_HOST}/login`;
export const CREATOR_PUBLISH = `${CREATOR_HOST}/publish/publish`;
