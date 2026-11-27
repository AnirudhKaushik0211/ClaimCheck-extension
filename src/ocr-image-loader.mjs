// Downloads one product image. This is the only module in the extension that may make a network request.
// The URL is checked against the image allowlist here, at run time, before anything is requested.
import { isAllowedImageUrl } from './image-allow.mjs';
import { OCR_CONFIG } from './ocr-config.mjs';
/** Resolves to a Blob. Rejects with Error('<code>') where code is one of: url-not-allowed, http-error, not-image, too-large. */
export async function loadImage(url, signal) {
  if (!isAllowedImageUrl(url)) throw new Error('url-not-allowed');
  const res = await fetch(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal });
  if (!res.ok) throw new Error('http-error');
  const type = String(res.headers.get('content-type') || '');
  if (!/^image\//i.test(type)) throw new Error('not-image');
  const declared = Number(res.headers.get('content-length'));
  if (declared > OCR_CONFIG.maxImageBytes) throw new Error('too-large');
  const blob = await res.blob();
  if (blob.size > OCR_CONFIG.maxImageBytes) throw new Error('too-large');
  return blob;
}
