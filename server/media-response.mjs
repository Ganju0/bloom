import { pipeline } from 'node:stream/promises';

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

export async function sendMedia(req, res, { file, mime }) {
  try {
    // Stat the same descriptor we stream from, even if Gallery changes.
    const stat = await file.stat();
    if (!stat.isFile()) return res.writeHead(404).end();
    const size = stat.size;
    const headers = { 'Accept-Ranges': 'bytes', 'Content-Type': mime };
    // No validators are issued, so an If-Range condition cannot be verified.
    const range = req.method === 'GET' && !req.headers['if-range']
      ? byteRange(req.headers.range, size) : null;
    if (range && range.start > range.end) {
      res.writeHead(416, { ...headers, 'Content-Range': 'bytes */' + size, 'Content-Length': '0' });
      return res.end();
    }
    if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${size}`;
    res.writeHead(range ? 206 : 200, {
      ...headers,
      'Content-Length': String(range ? range.end - range.start + 1 : size),
      'Cache-Control': 'private,max-age=86400',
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
