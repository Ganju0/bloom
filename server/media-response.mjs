import { pipeline } from 'node:stream/promises';

export const SAFE_MEDIA_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

export function safeMediaHeaders(mime) {
  const norm = String(mime || '').split(';')[0].trim().toLowerCase();
  const safe = SAFE_MEDIA_MIME.has(norm);
  const headers = {
    'Content-Type': safe ? norm : 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  };
  if (!safe) headers['Content-Disposition'] = 'attachment';
  return headers;
}

// Ignore malformed or multiple ranges. A valid single range outside the
// representation gets 416 instead of an unexpectedly large full response.
function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || !(match[1] || match[2])) return null;
  const [, first, last] = match;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  if (first && last && Number(last) < start) return null;
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  return { start, end };
}

export async function sendMedia(req, res, { file, mime }, { cache = true } = {}) {
  return sendFile(req, res, {
    file,
    headers: safeMediaHeaders(mime),
    cacheControl: cache ? 'private,max-age=86400' : 'no-store',
  });
}

// Takes ownership of the open descriptor, including on HEAD and aborted reads.
export async function sendFile(req, res, { file, headers: responseHeaders, cacheControl }) {
  try {
    // Stat the same descriptor we stream from, even if the path changes.
    const stat = await file.stat();
    if (!stat.isFile()) return res.writeHead(404).end();
    const size = stat.size;
    const headers = { 'Accept-Ranges': 'bytes', ...responseHeaders };
    // No validators are issued, so an If-Range condition cannot be verified.
    const range = req.method === 'GET' && !req.headers?.['if-range']
      ? byteRange(req.headers?.range, size) : null;
    if (range && range.start > range.end) {
      res.writeHead(416, { ...headers, 'Content-Range': 'bytes */' + size, 'Content-Length': '0' });
      return res.end();
    }
    if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${size}`;
    res.writeHead(range ? 206 : 200, {
      ...headers,
      'Content-Length': String(range ? range.end - range.start + 1 : size),
      'Cache-Control': cacheControl,
    });
    if (req.method === 'HEAD' || !size) return res.end();
    await pipeline(file.createReadStream(range || { end: size - 1 }), res);
  } catch (error) {
    // A cancelled seek can close the response before the disk read finishes.
    if (!res.headersSent && !res.destroyed) throw error;
    res.destroy();
  } finally {
    await file.close();
  }
}
