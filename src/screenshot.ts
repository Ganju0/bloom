import { maskedPixels } from './canvas-pixels';

export type UploadedScreenshot = {
  name: string;
  bytes: number;
};

export function screenshotFilename(ext = 'png') {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp =
    d.getFullYear() +
    pad(d.getMonth() + 1) +
    pad(d.getDate()) +
    '-' +
    pad(d.getHours()) +
    pad(d.getMinutes()) +
    pad(d.getSeconds());
  return `screenshot-${stamp}.${ext}`;
}

export function canCaptureScreen() {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getDisplayMedia === 'function'
  );
}

export async function uploadScreenshotBlob(blob: Blob, name?: string): Promise<UploadedScreenshot> {
  const filename = name || screenshotFilename(blob.type === 'image/jpeg' ? 'jpg' : blob.type === 'image/webp' ? 'webp' : 'png');
  const res = await fetch('/api/file-upload?name=' + encodeURIComponent(filename), {
    method: 'POST',
    headers: { 'x-bloom': '1', 'Content-Type': blob.type || 'image/png' },
    body: blob,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Error(data.error || 'Could not save screenshot to Files.');
  return data as UploadedScreenshot;
}

export async function captureScreenToFiles(): Promise<UploadedScreenshot | null> {
  if (!canCaptureScreen()) return null;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: 'browser' } as MediaTrackConstraints,
      audio: false,
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
    } as DisplayMediaStreamOptions);
  } catch (err) {
    if (err instanceof DOMException && ['AbortError', 'NotAllowedError'].includes(err.name)) {
      return null;
    }
    if (err instanceof TypeError || (err instanceof DOMException && err.name === 'OverconstrainedError')) {
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      } catch (retryErr) {
        if (retryErr instanceof DOMException && ['AbortError', 'NotAllowedError'].includes(retryErr.name)) {
          return null;
        }
        throw retryErr;
      }
    } else {
      throw err;
    }
  }
  const video = document.createElement('video');
  try {
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(Error('Could not read captured screen frame.'));
    });
    await video.play();
    const withVfc = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
    };
    await new Promise<void>((resolve) => {
      if (typeof withVfc.requestVideoFrameCallback === 'function') {
        withVfc.requestVideoFrameCallback(() => resolve());
      } else {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }
    });
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) throw Error('Captured screen frame was empty.');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('Canvas 2D unavailable.');
    ctx.drawImage(video, 0, 0, width, height);
    if (width >= 32 && maskedPixels(ctx.getImageData(0, 0, 32, 1).data)) {
      throw Error('Browser blocked the screenshot. Use your device’s screenshot shortcut, then Files → Upload.');
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw Error('Could not encode screenshot PNG.');
    return await uploadScreenshotBlob(blob, screenshotFilename('png'));
  } finally {
    video.pause();
    video.srcObject = null;
    for (const track of stream.getTracks()) track.stop();
  }
}
