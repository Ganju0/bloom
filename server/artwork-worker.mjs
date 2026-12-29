// One bounded image decode outside the event loop. Only the accent and brightness cross back.
import { parentPort, workerData } from 'node:worker_threads';
import { execFile } from 'node:child_process';
import { analyzeArtwork } from './artwork-colors.mjs';
import { pngSample, readImageDimensions } from './thumbnails.mjs';

const side = 32;
function sample(bytes) {
  const dims = readImageDimensions(bytes);
  if (!dims || !dims.width || !dims.height || dims.width * dims.height > 32 * 1024 * 1024) return null;
  if (dims.format === 'png') {
    const pixels = pngSample(bytes, side);
    if (pixels) return pixels;
  }
  // Use the same optional decoder as Gallery for JPEG, WebP and other PNG layouts.
  const codec = { png: 'png', jpeg: 'mjpeg', webp: 'webp', gif: 'gif' }[dims.format];
  if (!codec) return null;
  const args = [
    '-v', 'error', '-nostdin', '-protocol_whitelist', 'pipe', '-threads', '1',
    '-f', 'image2pipe', '-c:v', codec, '-i', 'pipe:0', '-frames:v', '1',
    '-vf', 'scale=32:32:flags=area', '-threads', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1',
  ];
  return new Promise(resolve => {
    const child = execFile('ffmpeg', args, { encoding: 'buffer', maxBuffer: 65536, timeout: 5000, killSignal: 'SIGKILL' },
      (err, stdout) => resolve(!err && stdout.length === side * side * 4 ? stdout : null));
    child.stdin.on('error', () => resolve(null));
    child.stdin.end(bytes);
  });
}

const pixels = await sample(Buffer.from(workerData.buffer, workerData.byteOffset, workerData.byteLength));
parentPort.postMessage(pixels && analyzeArtwork(pixels));
