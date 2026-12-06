(() => {
  'use strict';

  const WIDTH = 222;
  const HEIGHT = 246;
  const CROWN_X = 111;
  const CROWN_Y = 180;

  const stems = [
    { day: 1, width: 2.3, path: 'M111 180 Q109 162 114 145' },
    { day: 8, width: 1.85, path: 'M114 145 Q117 129 118 116' },
    { day: 14, width: 1.45, path: 'M118 116 Q121 92 117 71 Q116.5 68 118 67' },
    { day: 2, width: 1.7, path: 'M111 178 Q104 154 92 138' },
    { day: 6, width: 1.35, path: 'M92 138 Q86 128 78 121' },
    { day: 12, width: 1, path: 'M78 121 Q63 108 55 96' },
    { day: 4, width: 1.65, path: 'M112 176 Q126 151 137 143' },
    { day: 10, width: 1.3, path: 'M137 143 Q150 129 155 117' },
    { day: 19, width: 1, path: 'M155 117 Q165 98 168 88' }
  ];
  // Each leaf grows from its petiole and keeps its paired leaflets and single terminal leaflet.
  const leaves = [
    { day: 1, x: 114, y: 145, angle: -0.66, length: 69, pairs: 4 },
    { day: 2, x: 92, y: 138, angle: 3.45, length: 70, pairs: 4 },
    { day: 4, x: 137, y: 143, angle: -0.1, length: 65, pairs: 5 },
    { day: 6, x: 78, y: 121, angle: 3.53, length: 63, pairs: 5 },
    { day: 8, x: 118, y: 116, angle: 3.81, length: 61, pairs: 5 },
    { day: 10, x: 155, y: 117, angle: -0.26, length: 57, pairs: 4 },
    { day: 12, x: 55, y: 96, angle: 3.79, length: 37, pairs: 4 },
    { day: 16, x: 119, y: 90, angle: -0.55, length: 50, pairs: 4 },
    { day: 19, x: 168, y: 88, angle: -0.49, length: 44, pairs: 4 },
    { day: 23, x: 118, y: 67, angle: 3.61, length: 48, pairs: 4 }
  ];
  const spikes = [
    { day: 14, opens: 21, x: 117, y: 71, angle: 0.10, size: 1.00 },
    { day: 17, opens: 24, x: 63, y: 107, angle: -0.31, size: 0.78 },
    { day: 20, opens: 26, x: 164, y: 97, angle: 0.29, size: 0.91 }
  ];
  const roots = [
    { day: 1, width: 6, path: 'M111 181 C106 192 114 197 109 209 S109 228 103 240' },
    { day: 3, width: 3.5, path: 'M109 185 C103 196 91 196 83 205 S66 210 56 224' },
    { day: 4, width: 3.4, path: 'M112 188 C122 197 133 200 136 212 S152 220 154 236' },
    { day: 7, width: 2, path: 'M91 201 C85 202 70 198 62 205 S43 207 36 216 M82 206 C77 212 80 219 68 229' },
    { day: 9, width: 1.9, path: 'M135 210 C144 207 158 206 171 217 M141 218 C143 226 138 233 143 241' },
    { day: 13, width: 1.7, path: 'M109 208 C97 210 92 216 91 226 S83 233 79 241 M107 224 C114 223 119 228 120 239' },
    { day: 17, width: 1, path: 'M52 209 C44 206 39 207 27 208 M63 221 Q54 224 50 232 M80 215 Q87 217 84 225 M95 218 Q88 217 84 222 M110 205 Q118 208 121 216' },
    { day: 21, width: 1, path: 'M158 210 Q169 205 182 214 M152 224 Q164 225 169 234 M142 229 Q133 231 132 237 M106 232 Q99 232 96 241 M119 229 Q126 229 127 236' },
    { day: 26, width: 0.8, path: 'M29 208 Q23 214 19 213 M54 229 Q49 235 42 235 M69 227 Q65 234 59 237 M168 216 Q177 220 182 223 M121 214 Q127 215 128 220 M151 228 Q155 233 164 237' }
  ];

  const clamp = value => Math.max(0, Math.min(1, value));
  const unlock = (count, day) => clamp(count - day + 1);

  function stageFor(count) {
    if (count === 0) return { id: 'seed', name: '待萌芽' };
    if (count < 7) return { id: 'leaf', name: '羽叶初展' };
    if (count < 14) return { id: 'root', name: '根系舒展' };
    if (count < 21) return { id: 'bud', name: '淡紫花蕾' };
    if (count < 28) return { id: 'flower', name: '花簇初开' };
    return { id: 'bloom', name: '花簇盛开' };
  }

  function create(canvas) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return { render() {} };
    const stemPaths = stems.map(stem => ({ ...stem, shape: new Path2D(stem.path) }));
    const rootPaths = roots.map(root => ({ ...root, shape: new Path2D(root.path) }));
    const blade = new Path2D('M0 0 C2.7 -4 8 -5.4 12 -3.1 Q14.6 -1.7 16 0 Q13.5 2.4 10.1 3.4 C6 4.6 3 3.2 0 0Z');
    const standard = new Path2D('M0 2 C-3.2 1 -4.8 -3 -3 -5.5 C-1.5 -7 1 -6.6 2.5 -5.7 C5 -4.5 3.5 -0.6 0 2Z');
    const wings = new Path2D('M0 0 C-2.4 -1 -4 2 -2.2 3.5 Q1 4.7 3.4 1.2 Q3.4 -0.2 0 0Z');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    ctx.scale(canvas.width / WIDTH, canvas.height / HEIGHT);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    function stroke(shape, color, width) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke(shape);
    }

    function leaflet(x, y, angle, size, shade) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.scale(size, size);
      const color = ctx.createLinearGradient(0, -4, 3, 4);
      color.addColorStop(0, shade ? '#adbc72' : '#95ad63');
      color.addColorStop(.5, shade ? '#799759' : '#688856');
      color.addColorStop(.57, shade ? '#6a8950' : '#52784a');
      color.addColorStop(1, shade ? '#3c6544' : '#305842');
      ctx.fillStyle = color;
      ctx.fill(blade);
      stroke(blade, '#34523880', .43);
      ctx.beginPath();
      ctx.moveTo(1, 0);
      ctx.quadraticCurveTo(7, -.65, 14, -.07);
      for (const x of [5, 8, 11]) {
        ctx.moveTo(x, -.2);
        ctx.lineTo(x + 2, -2.1);
        ctx.moveTo(x, 0);
        ctx.lineTo(x + 2, 2.1);
      }
      ctx.strokeStyle = '#e6e9b47a';
      ctx.lineWidth = .4;
      ctx.stroke();
      ctx.restore();
    }

    function drawLeaf(leaf, count) {
      const amount = unlock(count, leaf.day);
      if (!amount) return;
      ctx.save();
      ctx.globalAlpha = amount;
      ctx.translate(leaf.x, leaf.y);
      ctx.scale(amount, amount);
      ctx.rotate(leaf.angle);
      const bend = x => -x * x / (leaf.length * 7);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(leaf.length * .64, 0, leaf.length, bend(leaf.length));
      ctx.strokeStyle = '#69864f';
      ctx.lineWidth = 1.15;
      ctx.stroke();
      for (let pair = 0; pair < leaf.pairs; pair++) {
        const position = pair / (leaf.pairs - 1);
        const x = leaf.length * (.28 + position * .61);
        const size = (1 - position * .37) * Math.min(1.2, leaf.length / 52);
        leaflet(x - 1.2, bend(x - 1.2), -.72 + position * .12, size, true);
        leaflet(x + 1.5, bend(x + 1.5), .82 - position * .14, size * .97, false);
      }
      leaflet(leaf.length - 1.4, bend(leaf.length), -.27, Math.min(.95, leaf.length / 52), true);
      ctx.restore();
    }

    function drawSpike(spike, count) {
      const amount = unlock(count, spike.day);
      if (!amount) return;
      ctx.save();
      ctx.globalAlpha = amount;
      ctx.translate(spike.x, spike.y);
      ctx.rotate(spike.angle);
      ctx.scale(spike.size * amount, spike.size * amount);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(3, -20, 0, -48);
      ctx.strokeStyle = '#758453';
      ctx.lineWidth = 1.15;
      ctx.stroke();
      for (let i = 0; i < 12; i++) {
        const height = i / 11;
        const side = i % 2 ? 1 : -1;
        const openness = unlock(count, spike.opens + height * 1.2);
        const size = (1.24 - height * .64) * (.58 + openness * .42);
        ctx.save();
        ctx.translate(side * (7 - height * 4.8), -11 - i * 3.25);
        ctx.rotate(side * (.76 - height * .36));
        ctx.scale(size, size);
        ctx.fillStyle = i % 3 ? '#a995bf' : '#c0acd7';
        ctx.fill(standard);
        ctx.fillStyle = i % 2 ? '#776291' : '#9277ad';
        ctx.fill(wings);
        stroke(standard, '#65558281', .45);
        ctx.restore();
      }
      ctx.restore();
    }

    function draw(count) {
      ctx.clearRect(0, 0, WIDTH, HEIGHT);
      const atmosphere = ctx.createRadialGradient(108, 146, 6, 108, 146, 98);
      atmosphere.addColorStop(0, '#c4d29c4f');
      atmosphere.addColorStop(1, '#e9edcf00');
      ctx.fillStyle = atmosphere;
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
      ctx.save();
      ctx.translate(CROWN_X, CROWN_Y);
      const rootScale = .42 + .58 * count / 28;
      ctx.scale(rootScale, rootScale);
      ctx.translate(-CROWN_X, -CROWN_Y);
      for (const root of rootPaths) {
        const amount = unlock(count, root.day);
        ctx.globalAlpha = amount;
        stroke(root.shape, '#9f7043', root.width);
        stroke(root.shape, '#c59657', root.width * .65);
        if (root.width >= 2) stroke(root.shape, '#e6be81', root.width * .21);
      }
      ctx.restore();
      ctx.save();
      ctx.translate(CROWN_X, CROWN_Y);
      const crownScale = .48 + .52 * Math.sqrt(count / 28);
      ctx.scale(crownScale, crownScale);
      ctx.translate(-CROWN_X, -CROWN_Y);
      for (const stem of stemPaths) {
        ctx.globalAlpha = unlock(count, stem.day);
        stroke(stem.shape, '#496744', stem.width);
        stroke(stem.shape, '#8da466', stem.width * .46);
      }
      ctx.globalAlpha = 1;
      leaves.forEach(leaf => drawLeaf(leaf, count));
      spikes.forEach(spike => drawSpike(spike, count));
      ctx.restore();
      if (count < 1) {
        ctx.fillStyle = '#a68952';
        ctx.beginPath();
        ctx.ellipse(CROWN_X, CROWN_Y, 4, 2.5, -.35, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    let displayed = 0;
    let target;
    let frame = 0;
    function render(count) {
      if (target === count) return;
      cancelAnimationFrame(frame);
      const previous = displayed;
      const firstDraw = target === undefined;
      target = count;
      if (firstDraw || reducedMotion.matches) {
        displayed = count;
        draw(count);
        return;
      }
      const start = performance.now();
      function step(time) {
        const progress = clamp((time - start) / 480);
        displayed = previous + (count - previous) * (1 - (1 - progress) ** 3);
        draw(displayed);
        if (progress < 1) frame = requestAnimationFrame(step);
      }
      frame = requestAnimationFrame(step);
    }
    return { render };
  }

  window.GUYU_CARE_PLANT = { create, stageFor };
})();
