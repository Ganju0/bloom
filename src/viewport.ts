export function isPhoneViewport(w = window.innerWidth, h = window.innerHeight) {
  return w <= 640 || (h <= 500 && w <= 960);
}
