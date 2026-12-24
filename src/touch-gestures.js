export const MIN_ZOOM = 0.15, MAX_ZOOM = 1.8;
export const RAIL_KEY = 'udon.rail.v1';

// Camera after a two-finger pinch that started at a/b with startCamera and now sits at nextA/nextB: the scale follows the
// finger distance (clamped like wheel zoom) and the canvas point under the starting midpoint stays under the current midpoint.
export function pinchCamera(startCamera, a, b, nextA, nextB, min = MIN_ZOOM, max = MAX_ZOOM) {
  const distance = (p, q) => Math.hypot(q.x - p.x, q.y - p.y);
  const start = distance(a, b), now = distance(nextA, nextB);
  const zoom = Math.max(min, Math.min(max, start > 0 ? startCamera.zoom * now / start : startCamera.zoom));
  const ratio = zoom / startCamera.zoom;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, nextMid = { x: (nextA.x + nextB.x) / 2, y: (nextA.y + nextB.y) / 2 };
  return { x: nextMid.x - (mid.x - startCamera.x) * ratio, y: nextMid.y - (mid.y - startCamera.y) * ratio, zoom };
}

// The saved rail choice wins; without one the rail starts collapsed on narrow screens and expanded elsewhere.
export function railCollapsed(saved, narrow) {
  try {
    const value = saved ? JSON.parse(saved) : null;
    if (value && typeof value.collapsed === 'boolean') return value.collapsed;
  } catch {}
  return !!narrow;
}
