const EYES_AND_MOUTH = [
  [33, 160, 158, 133, 153, 144],
  [362, 385, 387, 263, 373, 380],
  [61, 40, 37, 0, 267, 270, 291, 321, 314, 17, 84, 91]
];

function traceFaceRing(path, points, indices) {
  const first = points[indices[0]];
  if (!first || indices.some(index => !points[index])) return;
  path.moveTo(first[0], first[1]);
  for (const index of indices.slice(1)) path.lineTo(points[index][0], points[index][1]);
  path.closePath();
}

function inRing(point, points, indices) {
  let inside = false;
  for (let i = 0, j = indices.length - 1; i < indices.length; j = i++) {
    const a = points[indices[i]], b = points[indices[j]];
    if (!a || !b) return false;
    if ((a[1] > point.y) !== (b[1] > point.y) &&
        point.x < a[0] + (b[0] - a[0]) * (point.y - a[1]) / (b[1] - a[1])) inside = !inside;
  }
  return inside;
}

function expandFeature(point, points, indices, scale) {
  const feature = indices.map(index => points[index]);
  if (feature.some(vertex => !vertex)) return false;
  const cx = feature.reduce((sum, vertex) => sum + vertex[0], 0) / feature.length;
  const cy = feature.reduce((sum, vertex) => sum + vertex[1], 0) / feature.length;
  // Test the equivalent inverse transform of an expanded polygon.
  return inRing({ x: cx + (point.x - cx) / scale, y: cy + (point.y - cy) / scale }, points, indices);
}

export function facePaths(points, oval) {
  const outline = new Path2D();
  traceFaceRing(outline, points, oval);
  const skin = new Path2D(outline);
  for (const ring of EYES_AND_MOUTH) traceFaceRing(skin, points, ring);
  return { outline, skin };
}

export function isSkinPoint(point, points, oval) {
  return inRing(point, points, oval) &&
    !EYES_AND_MOUTH.some((ring, index) => expandFeature(point, points, ring, index < 2 ? 1.45 : 1.16));
}

export function faceTriangles(edges) {
  const triangles = [];
  for (let i = 0; i + 2 < edges.length; i += 3) {
    const [a, b, c] = [edges[i], edges[i + 1], edges[i + 2]];
    if (a.end === b.start && b.end === c.start && c.end === a.start) triangles.push([a.start, b.start, c.start]);
  }
  return triangles;
}

export function bindPoint(point, points, triangles) {
  let nearest = null, depth = -Infinity;
  for (const ids of triangles) {
    const a = points[ids[0]], b = points[ids[1]], c = points[ids[2]];
    if (!a || !b || !c) continue;
    const abX = b[0] - a[0], abY = b[1] - a[1];
    const acX = c[0] - a[0], acY = c[1] - a[1];
    const x = point.x - a[0], y = point.y - a[1];
    const area = abX * acY - abY * acX;
    if (Math.abs(area) < .01) continue;
    const w2 = (x * acY - y * acX) / area;
    const w3 = (abX * y - abY * x) / area;
    const w1 = 1 - w2 - w3;
    if (Math.min(w1, w2, w3) < -.001) continue;
    const z = a[2] * w1 + b[2] * w2 + c[2] * w3;
    if (z > depth) { nearest = { ids, weights: [w1, w2, w3] }; depth = z; }
  }
  return nearest;
}

export function bindTouchPatch(point, points, triangles, faceWidth, faceHeight) {
  const anchor = bindPoint(point, points, triangles);
  if (!anchor) return null;
  const a = points[263], b = points[33];
  const eyeW = a && b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : 0;
  const ux = eyeW > 0 ? (b[0] - a[0]) / eyeW : 1;
  const uy = eyeW > 0 ? (b[1] - a[1]) / eyeW : 0;
  const mesh = Array.from({ length: 4 }, (_, row) => Array.from({ length: 4 }, (_, col) => {
    const u = (col / 3 - .5) * faceWidth * .38;
    const v = (row / 3 - .5) * faceHeight * .34;
    // Near the jaw and forehead, pull only the outlying vertices back onto skin.
    for (const scale of [1, .68, .38, .14]) {
      const sample = { x: point.x + scale * (ux * u - uy * v), y: point.y + scale * (uy * u + ux * v) };
      const attached = bindPoint(sample, points, triangles);
      if (attached) return attached;
    }
    return anchor;
  }));
  return { anchor, mesh };
}

export function touchPose(binding, points) {
  if (!binding || !points) return null;
  const resolve = ({ ids, weights }) => {
    if (ids.some(index => !points[index])) return null;
    return [0, 1, 2].map(axis => ids.reduce((value, index, i) => value + points[index][axis] * weights[i], 0));
  };
  const center = resolve(binding.anchor);
  const mesh = binding.mesh.map(row => row.map(resolve));
  if (!center || mesh.some(row => row.some(point => !point))) return null;
  const width = Math.hypot(mesh[1][3][0] - mesh[1][0][0], mesh[1][3][1] - mesh[1][0][1]);
  return width >= 9 ? { x: center[0], y: center[1], width, facing: 1, mesh } : null;
}
