// 申请奖项时可附上的证书图片（只收 PNG）。前端和服务器共用同一套限制。
export const CERTIFICATE_MAX_BYTES = 2 * 1024 * 1024;
export const CERTIFICATE_TYPE_ERROR = 'Upload a PNG file.';
export const CERTIFICATE_SIZE_ERROR = 'The certificate must be 2 MB or smaller.';
