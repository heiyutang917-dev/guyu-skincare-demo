/** Pure geometry and timing for the camera interaction. Coordinates are image-normalized. */
export function faceBounds(landmarks) {
  const points = landmarks?.filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y));
  if (!points?.length) return null;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const left = Math.min(...xs), right = Math.max(...xs);
  const top = Math.min(...ys), bottom = Math.max(...ys);
  if (right - left < 0.08 || bottom - top < 0.08) return null;
  return { left, right, top, bottom, width: right - left, height: bottom - top };
}

export function faceZone(landmarks, fingertip, margin = 0) {
  const box = faceBounds(landmarks);
  if (!box || !fingertip || !Number.isFinite(fingertip.x) || !Number.isFinite(fingertip.y)) return null;
  const u = (fingertip.x - box.left) / box.width;
  const v = (fingertip.y - box.top) / box.height;
  // The ellipse rejects fingers passing outside the visible facial oval.
  const dx = (u - 0.5) / (0.48 + margin), dy = (v - 0.5) / (0.53 + margin);
  if (dx * dx + dy * dy > 1) return null;
  // Avoid suggesting application very close to the eyes.
  if (v > 0.31 && v < 0.51 && (u < 0.34 || u > 0.66)) return null;
  if (v < 0.37) return 'forehead';
  if (v > 0.74 && u > 0.34 && u < 0.66) return 'chin';
  if (u < 0.39 || u > 0.61) return 'cheek';
  return 'center';
}

export function cameraFrame(videoWidth, videoHeight, stageWidth, stageHeight) {
  const scale = Math.max(stageWidth / videoWidth, stageHeight / videoHeight);
  const width = videoWidth * scale, height = videoHeight * scale;
  return { width, height, left: (stageWidth - width) / 2, top: (stageHeight - height) / 2 };
}

export function toStagePoint(point, videoWidth, videoHeight, stageWidth, stageHeight, mirrored = true) {
  const frame = cameraFrame(videoWidth, videoHeight, stageWidth, stageHeight);
  return { x: frame.left + (mirrored ? 1 - point.x : point.x) * frame.width, y: frame.top + point.y * frame.height };
}

// Each row runs from the outside of the cheek toward the nose. The patch starts
// below the lower eyelid and ends inside the jawline, clear of the lip corner.
export const CHEEK_LANDMARKS = {
  right: [[116, 117, 118, 119], [123, 50, 101, 129], [213, 192, 214, 202], [172, 135, 169, 211]],
  left: [[345, 346, 347, 348], [352, 280, 330, 358], [433, 416, 434, 422], [397, 364, 394, 431]]
};
const diff3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a, b) => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]
];
const unit3 = v => {
  const length = Math.hypot(...v);
  return length > .001 ? v.map(n => n / length) : null;
};

export function cheekPoses(landmarks, videoWidth, videoHeight, stageWidth, stageHeight) {
  if (!(videoWidth > 0 && videoHeight > 0 && stageWidth > 0 && stageHeight > 0) || !landmarks) return {};
  const depthScale = cameraFrame(videoWidth, videoHeight, stageWidth, stageHeight).width;
  function point3(index) {
    const point = landmarks[index];
    if (!point || ![point.x, point.y, point.z].every(Number.isFinite)) return null;
    const { x, y } = toStagePoint(point, videoWidth, videoHeight, stageWidth, stageHeight);
    return [x, y, -point.z * depthScale];
  }
  const eyeA = point3(263), eyeB = point3(33), brow = point3(10), chin = point3(152);
  if (!(eyeA && eyeB && brow && chin)) return {};
  const eyeAxis = diff3(eyeB, eyeA);
  const u = unit3(eyeAxis);
  const normal = u && unit3(cross3(u, diff3(chin, brow)));
  if (!normal) return {};
  const poses = {};
  for (const [side, indices] of Object.entries(CHEEK_LANDMARKS)) {
    const mesh = indices.map(row => row.map(point3));
    if (mesh.some(row => row.some(point => !point))) continue;
    const points = [mesh[1][1], mesh[1][2], mesh[2][1], mesh[2][2]];
    const x = points.reduce((sum, point) => sum + point[0], 0) / points.length;
    const y = points.reduce((sum, point) => sum + point[1], 0) / points.length;
    const lateral = diff3(mesh[1][3], mesh[1][0]);
    const vertical = diff3(mesh[3][1], mesh[0][1]);
    const surfaceNormal = unit3(cross3(lateral, vertical));
    const facing = (surfaceNormal?.[2] ?? 0) * (side === 'right' ? -1 : 1);
    const width = Math.hypot(lateral[0], lateral[1]);
    if (normal[2] < .25 || facing < .17 || width < 9 || x < 8 || x > stageWidth - 8 || y < 8 || y > stageHeight - 8) continue;
    poses[side] = { x, y, width, facing, mesh };
  }
  return poses;
}

export class CheekPoseTracker {
  constructor() {
    this.poses = {};
    this.now = null;
  }
  update(next, now) {
    const dt = this.now === null ? 0 : Math.max(0, now - this.now);
    this.now = now;
    const amount = 1 - Math.exp(-dt / 38);
    const mix = (a, b) => a + (b - a) * amount;
    const poses = {};
    for (const [side, pose] of Object.entries(next)) {
      const previous = this.poses[side];
      if (!previous) { poses[side] = pose; continue; }
      const filtered = {
        ...pose,
        x: mix(previous.x, pose.x), y: mix(previous.y, pose.y),
        width: mix(previous.width, pose.width)
      };
      if (pose.mesh && previous.mesh) filtered.mesh = pose.mesh.map((row, r) => row.map((point, c) =>
        point.map((n, i) => mix(previous.mesh[r][c][i], n))));
      poses[side] = filtered;
    }
    this.poses = poses;
    return poses;
  }
}

export class ApproachGate {
  constructor({ holdMs = 70, minFrames = 2, cooldownMs = 420, moveDistance = .14, releaseMs = 120 } = {}) {
    this.holdMs = holdMs; this.minFrames = minFrames; this.cooldownMs = cooldownMs;
    this.moveDistance = moveDistance; this.releaseMs = releaseMs;
    this.candidate = null; this.since = 0; this.frames = 0;
    this.lastTrigger = -Infinity; this.latched = null; this.lastPoint = null; this.outsideSince = null;
  }
  update(zone, now, point = null) {
    if (!zone) {
      if (this.outsideSince === null) this.outsideSince = now;
      this.candidate = null; this.frames = 0;
      if (now - this.outsideSince >= this.releaseMs) this.latched = null;
      return null;
    }
    if (this.outsideSince !== null && now - this.outsideSince >= this.releaseMs) this.latched = null;
    this.outsideSince = null;
    if (zone !== this.candidate) { this.candidate = zone; this.since = now; this.frames = 1; }
    else this.frames += 1;
    const moved = point && this.lastPoint && Math.hypot(point.x - this.lastPoint.x, point.y - this.lastPoint.y) >= this.moveDistance;
    if ((zone === this.latched && !moved) || this.frames < this.minFrames || now - this.since < this.holdMs || now - this.lastTrigger < this.cooldownMs) return null;
    this.lastTrigger = now; this.latched = zone; this.lastPoint = point ? { ...point } : null; return zone;
  }
  reset() { this.candidate = null; this.frames = 0; this.latched = null; this.lastPoint = null; this.lastTrigger = -Infinity; this.outsideSince = null; }
  progress(now) {
    if (!this.candidate) return 0;
    return Math.max(0, Math.min(1, this.frames / Math.max(1, this.minFrames), (now - this.since) / Math.max(1, this.holdMs)));
  }
}

/** Smooth the visible fingertip independently of mechanism confirmation. */
export class FingertipTracker {
  constructor({ smoothingMs = 28, lostMs = 160, snapDistance = 100 } = {}) {
    this.smoothingMs = smoothingMs; this.lostMs = lostMs; this.snapDistance = snapDistance;
    this.target = null; this.current = null; this.lastSeen = -Infinity; this.lastDraw = null;
  }
  update(point, now) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    if (now - this.lastSeen > this.lostMs || !this.current || Math.hypot(point.x - this.current.x, point.y - this.current.y) > this.snapDistance) this.current = { x: point.x, y: point.y };
    this.target = { x: point.x, y: point.y }; this.lastSeen = now;
  }
  sample(now) {
    if (!this.target || now - this.lastSeen > this.lostMs) { this.current = null; return null; }
    const elapsed = this.lastDraw === null ? 16 : Math.max(0, now - this.lastDraw); this.lastDraw = now;
    const alpha = 1 - Math.exp(-elapsed / this.smoothingMs);
    this.current.x += (this.target.x - this.current.x) * alpha; this.current.y += (this.target.y - this.current.y) * alpha;
    return { ...this.current };
  }
  reset() { this.target = null; this.current = null; this.lastSeen = -Infinity; this.lastDraw = null; }
}
