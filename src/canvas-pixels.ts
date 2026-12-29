// A protected canvas can return the same eight RGBA pixels over and over.
// Require varying alpha so solid colors and opaque pixel art still work.
export function maskedPixels(pixels: Uint8ClampedArray) {
  const stride = 8 * 4;
  if (pixels.length < stride * 4) return false;
  for (let i = stride; i < pixels.length; i++) {
    if (pixels[i] !== pixels[i - stride]) return false;
  }
  for (let i = 7; i < stride; i += 4) {
    if (pixels[i] !== pixels[3]) return true;
  }
  return false;
}
