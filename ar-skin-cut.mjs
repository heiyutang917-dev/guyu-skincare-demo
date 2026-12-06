// Stylized skin only. Geometry follows live cheek vertices; layer depth and
// motion are illustrative and never derived from the camera.
const DURATION = 5200;
const FADE = 190;
const clamp = value => Math.max(0, Math.min(1, value));
const ease = value => { const t = clamp(value); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const crest = u => .25 - .063 * Math.sin(u * Math.PI) + .019 * Math.sin(u * Math.PI * 3);
const seam = (u, depth) => crest(u) + depth + depth * .074 * Math.sin(u * 23 + depth * 8);

function surface(mesh, u, v) {
  u = clamp(u); v = clamp(v);
  const col = Math.min(2, Math.floor(u * 3)), row = Math.min(2, Math.floor(v * 3));
  const fu = u * 3 - col, fv = v * 3 - row;
  const top = mesh[row], bottom = mesh[row + 1];
  return [0, 1, 2].map(i => mix(mix(top[col][i], top[col + 1][i], fu),
    mix(bottom[col][i], bottom[col + 1][i], fu), fv));
}

function line(ctx, mesh, samples, start = true) {
  samples.forEach(([u, v], index) => {
    const [x, y] = surface(mesh, u, v);
    if (start && index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
}

function curve(depth, from = .025, to = .975) {
  return Array.from({ length: 21 }, (_, i) => {
    const u = mix(from, to, i / 20);
    return [u, seam(u, depth)];
  });
}

function band(ctx, mesh, a, b, color) {
  ctx.beginPath();
  line(ctx, mesh, curve(a));
  line(ctx, mesh, curve(b).reverse(), false);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function outline(ctx, mesh, inset) {
  ctx.beginPath();
  // A softly tapered shape spanning upper cheek to jaw, within the patch.
  const samples = Array.from({ length: 40 }, (_, i) => {
    const t = i / 40 * Math.PI * 2;
    const cos = Math.cos(t), sin = Math.sin(t);
    const u = .5 + (.50 - inset) * Math.sign(cos) * Math.abs(cos) ** .68;
    const v = .50 + (.50 - inset) * Math.sign(sin) * Math.abs(sin) ** .78;
    return [u, v];
  });
  line(ctx, mesh, samples);
  ctx.closePath();
}

function skinLayers(ctx, mesh) {
  band(ctx, mesh, -.24, .015, '#cad5d598');
  band(ctx, mesh, .015, .066, '#ffdbb9c2');
  band(ctx, mesh, .066, .245, '#ad6e60df');
  band(ctx, mesh, .245, .41, '#95586dd1');
  band(ctx, mesh, .41, .72, '#473d66ba');
  // Translucent ridges and staggered cells give the cut depth across the cheek.
  for (let row = 0; row < 5; row++) {
    const depth = .074 + row * .072;
    for (let col = 0; col < 9; col++) {
      const u = .04 + col * .096 + (row % 2) * .043;
      const w = .087 + .007 * Math.sin(col * 8 + row * 3);
      const uv = [
        [u, seam(u, depth + .015)], [u + w * .19, seam(u, depth)],
        [u + w * .83, seam(u + w, depth + .002)], [u + w, seam(u + w, depth + .023)],
        [u + w * .79, seam(u + w, depth + .051)], [u + w * .17, seam(u, depth + .049)]
      ];
      const z = surface(mesh, u, seam(u, depth))[2];
      ctx.beginPath();
      line(ctx, mesh, uv);
      ctx.closePath();
      const light = 66 + 6 * Math.sin(col * 4 + row) - 4 * row + Math.max(-9, Math.min(8, z * .15));
      ctx.fillStyle = 'hsla(' + (23 - row * 9) + ', 67%, ' + light + '%, .66)';
      ctx.fill();
      ctx.lineWidth = .55;
      ctx.strokeStyle = '#fff3d867';
      ctx.stroke();
    }
  }
  for (const [depth, color, width] of [[0, '#fff4dcd9', 1.3], [.064, '#ffb398a8', .85], [.247, '#ffd5c5aa', .8], [.413, '#eee0ff91', .75], [.524, '#e5d4ff64', .6]]) {
    ctx.beginPath();
    line(ctx, mesh, curve(depth));
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function formula(ctx, mesh, theme, elapsed, reduced) {
  const progress = reduced ? .65 : ease((elapsed - 500) / 2650);
  const opacity = reduced ? .85 : ease((elapsed - 450) / 570) * (1 - ease((elapsed - 3750) / 800));
  if (!opacity) return;
  const color = { bright: '#ffe595', hydration: '#d1fbff', barrier: '#e2ffcf', oil: '#ffe0af',
    firm: '#fee7ae', signal: '#dbffed', eye: '#ffeccd', pending: '#fff7e5' }[theme] ?? '#fff7e5';
  const reach = mix(.17, .86, progress);
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  line(ctx, mesh, curve(-.026, .14, reach));
  ctx.stroke();
  if (theme === 'barrier' || theme === 'oil') {
    ctx.beginPath();
    line(ctx, mesh, curve(-.058, .14, reach));
    ctx.lineWidth = .9;
    ctx.stroke();
  }
  if (theme === 'signal' || theme === 'firm') ctx.setLineDash([2, 2]);
  if (theme !== 'pending') {
    for (let i = 0; i < 6; i++) {
      const u = .19 + i * .12;
      if (u > reach + .03) break;
      const pulse = reduced ? .6 : .5 + .5 * Math.sin(elapsed / 210 - i * 1.2);
      const v = crest(u) - (theme === 'hydration' ? .10 * (1 - pulse) : .036);
      const [x, y] = surface(mesh, u, v);
      const radius = 1.3 + pulse * 1.3;
      ctx.globalAlpha = opacity * (.20 + pulse * .17);
      ctx.beginPath(); ctx.arc(x, y, radius * 2.7, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = opacity;
      ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill();
      if (theme === 'bright' || theme === 'signal' || theme === 'firm') {
        ctx.globalAlpha = opacity * .47;
        ctx.beginPath(); line(ctx, mesh, [[u - .024, v], [u + .022, v - .027]]);
        ctx.lineWidth = .8; ctx.stroke();
      }
    }
  }
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
}

export class SkinCutPainter {
  constructor() {
    this.art = document.createElement('canvas');
    this.mask = document.createElement('canvas');
    this.artContext = this.art.getContext('2d');
    this.maskContext = this.mask.getContext('2d');
  }

  draw(ctx, poses, cut, now, dpr, reduced, grid) {
    if (!cut) { this.played = null; this.pose = null; return; }
    const pose = poses[cut.side];
    if (this.played !== cut.playId) {
      this.played = cut.playId;
      this.elapsed = 0; this.last = now; this.seenAt = now; this.pose = pose;
    }
    if (pose) {
      if (this.visible) this.elapsed += Math.max(0, now - this.last);
      this.seenAt = now; this.pose = pose;
    }
    this.last = now; this.visible = !!pose;
    if (!this.pose) return;
    const loss = reduced ? Number(!!pose) : 1 - ease((now - this.seenAt) / FADE);
    const playOpacity = reduced ? Number(this.elapsed < DURATION) :
      ease(this.elapsed / 480) * (1 - ease((this.elapsed - 4600) / 600));
    const opacity = loss * (grid ? 1 : playOpacity);
    if (opacity <= 0) return;
    const { mesh } = this.pose;
    if (grid) {
      ctx.save();
      ctx.strokeStyle = '#d7ffea'; ctx.globalAlpha = opacity; ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i <= 3; i++) {
        line(ctx, mesh, Array.from({ length: 4 }, (_, j) => [i / 3, j / 3]));
        line(ctx, mesh, Array.from({ length: 4 }, (_, j) => [j / 3, i / 3]));
      }
      ctx.stroke(); ctx.restore();
      return;
    }
    const points = mesh.flat(), xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    const left = Math.floor(Math.min(...xs)) - 3, top = Math.floor(Math.min(...ys)) - 3;
    const width = Math.ceil(Math.max(...xs) - left + 3), height = Math.ceil(Math.max(...ys) - top + 3);
    const pixelWidth = Math.ceil(width * dpr), pixelHeight = Math.ceil(height * dpr);
    const a = this.artContext, m = this.maskContext;
    for (const layer of [a, m]) {
      if (layer.canvas.width !== pixelWidth || layer.canvas.height !== pixelHeight) {
        layer.canvas.width = pixelWidth; layer.canvas.height = pixelHeight;
      }
      layer.setTransform(1, 0, 0, 1, 0, 0);
      layer.clearRect(0, 0, pixelWidth, pixelHeight);
      layer.setTransform(dpr, 0, 0, dpr, -left * dpr, -top * dpr);
    }
    skinLayers(a, mesh);
    formula(a, mesh, cut.theme, this.elapsed, reduced);
    for (let i = 0; i < 6; i++) {
      outline(m, mesh, i * .018 + .008);
      m.fillStyle = i === 5 ? '#fff' : '#fff4';
      m.fill();
    }
    a.save();
    a.setTransform(1, 0, 0, 1, 0, 0);
    a.globalCompositeOperation = 'destination-in';
    a.drawImage(this.mask, 0, 0);
    a.restore();
    ctx.save();
    ctx.globalAlpha = opacity * .84;
    ctx.drawImage(this.art, left, top, pixelWidth / dpr, pixelHeight / dpr);
    ctx.restore();
  }
}
