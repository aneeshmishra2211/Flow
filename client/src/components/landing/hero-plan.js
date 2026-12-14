// Interactive Canvas2D Hero Animation: Rough Plans -> Pure Clarity
// Usage:
//   import { mountHeroPlanAnimation } from './hero-plan.js';
//   const ctrl = mountHeroPlanAnimation(element, { onSelectNode, onDoodleChange, onModeChange });
//   ctrl.setMode('clarity'); // 'auto' | 'sketch' | 'clarity'
//   ctrl.replay();
//   ctrl.popConfetti();
//   ctrl.clearDoodles();
//   ctrl(); // cleanup

export function mountHeroPlanAnimation(target, options = {}) {
  let canvas = target;
  let created = false;
  if (!(target instanceof HTMLCanvasElement)) {
    canvas = document.createElement('canvas');
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.cursor = 'crosshair';
    canvas.style.touchAction = 'none';
    target.appendChild(canvas);
    created = true;
  }

  const ctx = canvas.getContext('2d');
  let rafId = null;

  const getSize = () => {
    const rect = canvas.parentElement
      ? canvas.parentElement.getBoundingClientRect()
      : { width: window.innerWidth, height: window.innerHeight };
    return {
      w: Math.max(300, rect.width || window.innerWidth),
      h: Math.max(300, rect.height || window.innerHeight)
    };
  };

  const LOGICAL_W = 1280;
  const LOGICAL_H = 720;
  let viewScale = 1;
  let offsetX = 0;
  let offsetY = 0;
  let dpr = 1;
  let mouseX = 0;
  let mouseY = 0;
  let targetMouseX = 0;
  let targetMouseY = 0;
  let pointerLogical = { x: -999, y: -999 };
  let hoveredCardIdx = -1;

  const bursts = [];
  const doodles = [];
  let activeStroke = null;
  let pointerDownPos = null;
  let didDrag = false;
  const DOODLE_COLORS = ['#E85D4A', '#9B6EE8', '#1E6BB8', '#52A868', '#24221F'];
  let doodleColorIdx = 0;

  // Interactive checklist state inside card 2 ("ACTION STEPS")
  const checkedRows = [true, true, true];
  let nextToggleRow = 0;

  const PALETTE = {
    bg: '#F7F4EC',
    dots: 'rgba(36, 34, 31, 0.055)',
    ink: '#24221F',
    sketch: '#3A3630',
    coral: '#E85D4A',
    coralFill: '#FCDAD4',
    coralShadow: 'rgba(232, 93, 74, 0.22)',
    sun: '#F5C838',
    sunFill: '#FDF0B5',
    sunShadow: 'rgba(217, 155, 0, 0.22)',
    sky: '#4AA8E8',
    skyDeep: '#1E6BB8',
    skyFill: '#D4ECFC',
    skyShadow: 'rgba(30, 107, 184, 0.20)',
    lime: '#52A868',
    limeFill: '#D7F2DF',
    limeShadow: 'rgba(45, 122, 77, 0.20)',
    lilac: '#9B6EE8',
    lilacFill: '#EDE2FC',
    lilacFold: '#D7C2F8',
    lilacShadow: 'rgba(155, 110, 232, 0.22)',
    peach: '#F49780'
  };

  const DURATION_MS = 9200;
  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let mode = prefersReduced ? 'clarity' : 'auto';
  let progress = prefersReduced ? 0.85 : 0;
  let globalClock = 0;
  let lastTs = null;
  let snapBurstFired = false;

  function mulberry32(a) {
    return function () {
      let t = (a += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }
  function clamp01(t) {
    return Math.max(0, Math.min(1, t));
  }
  function easeOutBack(t) {
    const c1 = 1.45;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }
  function easeHumanStroke(t) {
    const c = clamp01(t);
    const smooth = c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
    const cadence = Math.sin(c * Math.PI * 3) * 0.022 * (1 - Math.abs(2 * c - 1));
    return clamp01(smooth + cadence);
  }

  function resamplePoints(pts, count) {
    if (pts.length === 0) return [];
    if (pts.length === 1) return Array.from({ length: count }, () => ({ ...pts[0] }));
    const dists = [0];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      dists.push(total);
    }
    if (total < 1e-4) return Array.from({ length: count }, () => ({ ...pts[0] }));
    const out = [];
    for (let k = 0; k < count; k++) {
      const targetDist = (k / (count - 1)) * total;
      let idx = 0;
      while (idx < dists.length - 2 && dists[idx + 1] < targetDist) idx++;
      const segLen = dists[idx + 1] - dists[idx] || 1;
      const localT = (targetDist - dists[idx]) / segLen;
      out.push({
        x: lerp(pts[idx].x, pts[idx + 1].x, localT),
        y: lerp(pts[idx].y, pts[idx + 1].y, localT)
      });
    }
    return out;
  }

  function makeExcalidrawPass(perfectPts, seedNum, bowAmp = 4.0) {
    const rand = mulberry32(seedNum);
    const p1 = rand() * Math.PI * 2;
    const p2 = rand() * Math.PI * 2;
    const tilt = (rand() - 0.5) * 0.028;
    const cx = perfectPts.reduce((s, p) => s + p.x, 0) / perfectPts.length;
    const cy = perfectPts.reduce((s, p) => s + p.y, 0) / perfectPts.length;
    const cos = Math.cos(tilt);
    const sin = Math.sin(tilt);
    const ox = (rand() - 0.5) * 6;
    const oy = (rand() - 0.5) * 6;

    return perfectPts.map((p, i) => {
      const t = i / (perfectPts.length - 1);
      const dx = p.x - cx;
      const dy = p.y - cy;
      const rx = cx + dx * cos - dy * sin + ox;
      const ry = cy + dx * sin + dy * cos + oy;
      const wx = Math.sin(t * Math.PI * 2 + p1) * bowAmp + Math.sin(t * Math.PI * 7 + p2) * 0.9;
      const wy = Math.cos(t * Math.PI * 2 + p2) * bowAmp + Math.cos(t * Math.PI * 6 + p1) * 0.9;
      return { x: rx + wx, y: ry + wy };
    });
  }

  // Geometry Builders
  function cloudPoints(cx, cy, w, h, n = 88) {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * Math.PI * 2;
      const bump = 1 + 0.11 * Math.cos(t * 5) + 0.04 * Math.sin(t * 3);
      pts.push({
        x: cx + Math.cos(t) * (w * 0.46) * bump,
        y: cy + Math.sin(t) * (h * 0.42) * bump * (Math.sin(t) > 0 ? 0.86 : 1.06)
      });
    }
    return resamplePoints(pts, n);
  }

  function roundedRectPoints(x, y, w, h, r = 20, n = 64) {
    r = Math.min(r, w / 2, h / 2);
    const pts = [];
    const addArc = (cx, cy, sa, ea) => {
      for (let i = 0; i <= 6; i++) {
        const a = lerp(sa, ea, i / 6);
        pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
    };
    addArc(x + w - r, y + r, -Math.PI / 2, 0);
    addArc(x + w - r, y + h - r, 0, Math.PI / 2);
    addArc(x + r, y + h - r, Math.PI / 2, Math.PI);
    addArc(x + r, y + r, Math.PI, Math.PI * 1.5);
    pts.push({ ...pts[0] });
    return resamplePoints(pts, n);
  }

  function stickyNotePoints(x, y, w, h, fold = 24, n = 64) {
    return resamplePoints(
      [
        { x, y },
        { x: x + w - fold, y },
        { x: x + w, y: y + fold },
        { x: x + w, y: y + h },
        { x, y: y + h },
        { x, y }
      ],
      n
    );
  }

  function speechBubblePoints(x, y, w, h, r = 24, n = 72) {
    r = Math.min(r, w / 2, h / 2);
    const pts = [];
    const addArc = (cx, cy, sa, ea) => {
      for (let i = 0; i <= 6; i++) {
        const a = lerp(sa, ea, i / 6);
        pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
    };
    addArc(x + w - r, y + r, -Math.PI / 2, 0);
    addArc(x + w - r, y + h - r, 0, Math.PI / 2);
    pts.push({ x: x + w * 0.36, y: y + h });
    pts.push({ x: x + w * 0.21, y: y + h + 20 });
    pts.push({ x: x + w * 0.25, y: y + h });
    addArc(x + r, y + h - r, Math.PI / 2, Math.PI);
    addArc(x + r, y + r, Math.PI, Math.PI * 1.5);
    pts.push({ ...pts[0] });
    return resamplePoints(pts, n);
  }

  function burstPoints(cx, cy, outerR, innerR, lobes = 12, n = 80) {
    const raw = [];
    for (let i = 0; i <= lobes * 2; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = (i * Math.PI) / lobes - Math.PI / 2;
      raw.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
    }
    return resamplePoints(raw, n);
  }

  function starPoints(cx, cy, outerR, innerR, spikes = 4, n = 44) {
    const raw = [];
    for (let i = 0; i <= spikes * 2; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = (i * Math.PI) / spikes - Math.PI / 2;
      raw.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
    }
    return resamplePoints(raw, n);
  }

  function curlyArrowPoints(x1, y1, cx1, cy1, cx2, cy2, x2, y2, head = 12, n = 58) {
    const curve = [];
    const steps = 36;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      curve.push({
        x: u * u * u * x1 + 3 * u * u * t * cx1 + 3 * u * t * t * cx2 + t * t * t * x2,
        y: u * u * u * y1 + 3 * u * u * t * cy1 + 3 * u * t * t * cy2 + t * t * t * y2
      });
    }
    const prev = curve[curve.length - 2];
    const ang = Math.atan2(y2 - prev.y, x2 - prev.x);
    const left = { x: x2 - head * Math.cos(ang - 0.52), y: y2 - head * Math.sin(ang - 0.52) };
    const right = { x: x2 - head * Math.cos(ang + 0.52), y: y2 - head * Math.sin(ang + 0.52) };
    const shaft = resamplePoints(curve, Math.floor(n * 0.74));
    const headPts = resamplePoints([left, { x: x2, y: y2 }, right], n - shaft.length);
    return [...shaft, ...headPts];
  }

  function loopCurlyArrowPoints(x1, y1, x2, y2, loopLift = -64, head = 12, n = 72) {
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2 + loopLift;
    const pts = [
      { x: x1, y: y1 },
      { x: lerp(x1, mx, 0.5), y: y1 + loopLift * 0.45 },
      { x: mx + 24, y: my - 16 },
      { x: mx, y: my - 30 },
      { x: mx - 24, y: my - 15 },
      { x: mx, y: my + 8 },
      { x: lerp(mx, x2, 0.55), y: y2 + loopLift * 0.35 },
      { x: x2, y: y2 }
    ];
    const curve = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      for (let s = 0; s < 8; s++) {
        const t = s / 8;
        const t2 = t * t;
        const t3 = t2 * t;
        curve.push({
          x:
            0.5 *
            (2 * p1.x +
              (-p0.x + p2.x) * t +
              (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
              (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
          y:
            0.5 *
            (2 * p1.y +
              (-p0.y + p2.y) * t +
              (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
              (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3)
        });
      }
    }
    curve.push({ x: x2, y: y2 });
    const prev = curve[curve.length - 2];
    const ang = Math.atan2(y2 - prev.y, x2 - prev.x);
    const left = { x: x2 - head * Math.cos(ang - 0.52), y: y2 - head * Math.sin(ang - 0.52) };
    const right = { x: x2 - head * Math.cos(ang + 0.52), y: y2 - head * Math.sin(ang + 0.52) };
    const shaft = resamplePoints(curve, Math.floor(n * 0.78));
    const headPts = resamplePoints([left, { x: x2, y: y2 }, right], n - shaft.length);
    return [...shaft, ...headPts];
  }

  const sceneItems = [];
  let seed = 101;
  function addItem(perfectPts, opts = {}) {
    sceneItems.push({
      perfectPts,
      pass1: makeExcalidrawPass(perfectPts, seed++, opts.bow ?? 3.2),
      pass2: makeExcalidrawPass(perfectPts, seed++, (opts.bow ?? 3.2) * 0.85),
      fill: opts.fill ?? null,
      hachure: opts.hachure ?? null,
      shadowColor: opts.shadowColor ?? 'rgba(36, 34, 31, 0.14)',
      stroke: opts.stroke ?? PALETTE.ink,
      width: opts.width ?? 2.3,
      closed: opts.closed ?? false,
      dashed: opts.dashed ?? false,
      dogEar: opts.dogEar ?? null,
      checklist: opts.checklist ?? null,
      timeline: opts.timeline ?? null,
      floatAmp: opts.floatAmp ?? 0,
      parallax: opts.parallax ?? 8,
      isArrow: opts.isArrow ?? false,
      label: opts.label ?? null,
      note: opts.note ?? null,
      cardMeta: opts.cardMeta ?? null
    });
  }

  // 1. Goal Cloud
  addItem(cloudPoints(608, 178, 248, 152, 88), {
    fill: PALETTE.sunFill,
    hachure: 'rgba(217, 155, 0, 0.36)',
    shadowColor: PALETTE.sunShadow,
    closed: true,
    floatAmp: 4,
    parallax: 14,
    label: { text: '1. Big Goal', x: 608, y: 174, sub: 'Define the vision', font: 'editorial' },
    cardMeta: {
      idx: 0,
      title: '1. Big Goal',
      badge: 'Vision',
      color: PALETTE.sunFill,
      tip: 'Start with a wild dream cloud. Flow captures the raw spark before judging it.',
      hit: { type: 'ellipse', cx: 608, cy: 178, rx: 124, ry: 76 }
    }
  });

  // 2. Action Checklist Sticky Note
  addItem(stickyNotePoints(915, 86, 255, 150, 26, 68), {
    fill: PALETTE.lilacFill,
    hachure: 'rgba(155, 110, 232, 0.34)',
    shadowColor: PALETTE.lilacShadow,
    closed: true,
    parallax: 10,
    dogEar: { x: 915 + 255, y: 86, fold: 26, color: PALETTE.lilacFold },
    checklist: {
      x: 944,
      y: 150,
      items: ['Research & Scope', 'Sketch Wireframes', 'Build & Polish']
    },
    label: { text: '2. ACTION STEPS', x: 1032, y: 116, font: 'display' },
    cardMeta: {
      idx: 1,
      title: '2. ACTION STEPS',
      badge: 'Interactive!',
      color: PALETTE.lilacFill,
      tip: 'Click this sticky note to toggle tasks on the fly — rough bullets turn into real checklists.',
      hit: { type: 'rect', x: 915, y: 86, w: 255, h: 150 }
    }
  });

  // 3. Timeline / Sprint Card
  addItem(roundedRectPoints(932, 298, 268, 122, 24, 64), {
    fill: PALETTE.skyFill,
    hachure: 'rgba(30, 107, 184, 0.34)',
    shadowColor: PALETTE.skyShadow,
    closed: true,
    parallax: 12,
    timeline: { x: 960, y: 368, w: 212 },
    label: { text: '3. Sprint Timeline', x: 1066, y: 332, font: 'editorial' },
    cardMeta: {
      idx: 2,
      title: '3. Sprint Timeline',
      badge: 'Roadmap',
      color: PALETTE.skyFill,
      tip: 'Wk 1 -> Wk 2 -> Ship! Auto-paced milestones without spreadsheet misery.',
      hit: { type: 'rect', x: 932, y: 298, w: 268, h: 122 }
    }
  });

  // 4. Review & Feedback Speech Bubble
  addItem(speechBubblePoints(542, 402, 264, 106, 26, 72), {
    fill: PALETTE.limeFill,
    hachure: 'rgba(82, 168, 104, 0.36)',
    shadowColor: PALETTE.limeShadow,
    closed: true,
    parallax: 10,
    label: { text: '4. Team Review', x: 674, y: 448, sub: 'Refine & align', font: 'editorial' },
    cardMeta: {
      idx: 3,
      title: '4. Team Review',
      badge: 'Collab',
      color: PALETTE.limeFill,
      tip: 'Invite your crew to comment directly on steps and loop back cleanly.',
      hit: { type: 'rect', x: 542, y: 402, w: 264, h: 106 }
    }
  });

  // 5. Milestone Hit Starburst
  addItem(burstPoints(1022, 540, 82, 68, 12, 80), {
    fill: PALETTE.coralFill,
    hachure: 'rgba(232, 93, 74, 0.36)',
    shadowColor: PALETTE.coralShadow,
    closed: true,
    floatAmp: 3.5,
    parallax: 16,
    label: { text: 'LAUNCH!', x: 1022, y: 535, sub: 'Plan complete', font: 'display' },
    cardMeta: {
      idx: 4,
      title: 'LAUNCH!',
      badge: 'Shipped',
      color: PALETTE.coralFill,
      tip: 'Every clean flow ends in a celebration. Click anywhere for confetti!',
      hit: { type: 'ellipse', cx: 1022, cy: 540, rx: 84, ry: 84 }
    }
  });

  // Curly Arrows connecting the Plan
  addItem(curlyArrowPoints(728, 140, 792, 82, 855, 102, 908, 140, 13, 58), {
    stroke: PALETTE.coral,
    width: 3.0,
    isArrow: true,
    parallax: 11,
    note: { text: 'break it down ~', x: 818, y: 84, color: PALETTE.coral }
  });
  addItem(loopCurlyArrowPoints(1072, 240, 1082, 294, -16, 13, 72), {
    stroke: PALETTE.lilac,
    width: 3.0,
    isArrow: true,
    parallax: 11,
    note: { text: 'schedule!', x: 1148, y: 266, color: PALETTE.lilac }
  });
  addItem(curlyArrowPoints(926, 378, 875, 428, 845, 415, 810, 448, 13, 58), {
    stroke: PALETTE.skyDeep,
    width: 3.0,
    isArrow: true,
    parallax: 11
  });
  addItem(curlyArrowPoints(536, 442, 456, 395, 456, 272, 505, 212, 13, 58), {
    stroke: PALETTE.coral,
    width: 2.6,
    dashed: true,
    isArrow: true,
    parallax: 11,
    note: { text: 'iterate', x: 515, y: 328, color: PALETTE.coral }
  });
  addItem(curlyArrowPoints(810, 482, 868, 528, 900, 492, 938, 530, 13, 58), {
    stroke: PALETTE.coral,
    width: 3.2,
    isArrow: true,
    parallax: 12
  });

  sceneItems.forEach((item, idx) => {
    const slot = 0.44 / sceneItems.length;
    const liftGap = slot * 0.18;
    item.drawStart = 0.03 + idx * slot + liftGap;
    item.drawEnd = 0.03 + (idx + 1) * slot;
  });

  const handState = { x: 0, y: 0, tilt: 0, lift: 0, initialized: false };

  function resizeCanvas() {
    const { w, h } = getSize();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    viewScale = Math.min(w / LOGICAL_W, h / LOGICAL_H);
    offsetX = (w - LOGICAL_W * viewScale) / 2;
    offsetY = (h - LOGICAL_H * viewScale) / 2;
  }

  function toScreen(pt, parallaxFactor = 0) {
    return {
      x: offsetX + (pt.x + mouseX * parallaxFactor) * viewScale,
      y: offsetY + (pt.y + mouseY * parallaxFactor) * viewScale
    };
  }

  function screenToLogical(sx, sy) {
    return {
      x: (sx - offsetX) / viewScale,
      y: (sy - offsetY) / viewScale
    };
  }

  function hitTestCard(lx, ly) {
    for (let i = 0; i < 5; i++) {
      const meta = sceneItems[i].cardMeta;
      if (!meta) continue;
      const h = meta.hit;
      if (h.type === 'rect') {
        if (lx >= h.x && lx <= h.x + h.w && ly >= h.y && ly <= h.y + h.h) return i;
      } else if (h.type === 'ellipse') {
        const dx = (lx - h.cx) / h.rx;
        const dy = (ly - h.cy) / h.ry;
        if (dx * dx + dy * dy <= 1) return i;
      }
    }
    return -1;
  }

  function drawHachureFill(pts, color, alpha, drawFrac) {
    if (alpha <= 0.02 || pts.length < 4) return;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    ctx.clip();

    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }

    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.9 * viewScale;
    ctx.lineCap = 'round';
    const spacing = 11 * viewScale;
    const h = maxY - minY;
    const totalSpan = maxX - minX + h;
    const maxD = totalSpan * Math.min(1, drawFrac * 1.15);

    ctx.beginPath();
    for (let d = 0; d < maxD; d += spacing) {
      ctx.moveTo(minX + d, minY);
      ctx.lineTo(minX + d - h, maxY);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawRichBackdrop(w, h, bloom) {
    const glow = ctx.createRadialGradient(w * 0.65, h * 0.45, 20, w * 0.65, h * 0.45, w * 0.55);
    glow.addColorStop(0, 'rgba(253, 240, 181, 0.25)');
    glow.addColorStop(1, 'rgba(247, 244, 236, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    const drift = Math.sin(globalClock * 0.0005) * 18 * viewScale;
    ctx.save();
    ctx.globalAlpha = 0.48;
    ctx.fillStyle = '#FFFFFF';
    const drawSoftCloud = (cx, cy, s) => {
      ctx.beginPath();
      ctx.arc(cx, cy, 24 * s, 0, Math.PI * 2);
      ctx.arc(cx + 22 * s, cy - 8 * s, 28 * s, 0, Math.PI * 2);
      ctx.arc(cx + 46 * s, cy, 22 * s, 0, Math.PI * 2);
      ctx.fill();
    };
    drawSoftCloud(w * 0.34 + drift, h * 0.13, viewScale);
    drawSoftCloud(w * 0.80 - drift * 0.7, h * 0.10, viewScale * 0.85);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = 0.32 + 0.68 * bloom;

    ctx.fillStyle = 'rgba(74, 168, 232, 0.20)';
    ctx.beginPath();
    ctx.moveTo(0, h - 76 * viewScale);
    ctx.bezierCurveTo(w * 0.26, h - 122 * viewScale, w * 0.68, h - 46 * viewScale, w, h - 92 * viewScale);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(82, 168, 104, 0.26)';
    ctx.beginPath();
    ctx.moveTo(0, h - 42 * viewScale);
    ctx.quadraticCurveTo(w * 0.28, h - 92 * viewScale, w * 0.58, h - 38 * viewScale);
    ctx.quadraticCurveTo(w * 0.84, h - 8 * viewScale, w, h - 60 * viewScale);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(45, 122, 77, 0.38)';
    ctx.beginPath();
    ctx.moveTo(0, h - 20 * viewScale);
    ctx.quadraticCurveTo(w * 0.44, h - 56 * viewScale, w, h - 22 * viewScale);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    const sway = Math.sin(globalClock * 0.002) * 4 * viewScale;
    const drawLeafStem = (bx, stemH, lean) => {
      ctx.save();
      ctx.strokeStyle = 'rgba(45, 122, 77, 0.55)';
      ctx.lineWidth = 2.2 * viewScale;
      ctx.beginPath();
      ctx.moveTo(bx, h);
      ctx.quadraticCurveTo(bx + lean * 0.5, h - stemH * 0.5, bx + lean + sway, h - stemH);
      ctx.stroke();
      for (let k = 1; k <= 3; k++) {
        const t = k / 3.5;
        const lx = bx + (lean + sway) * t;
        const ly = h - stemH * t;
        const side = k % 2 === 0 ? 1 : -1;
        ctx.fillStyle = k % 2 === 0 ? 'rgba(82, 168, 104, 0.55)' : 'rgba(45, 122, 77, 0.55)';
        ctx.beginPath();
        ctx.ellipse(
          lx + side * 12 * viewScale,
          ly,
          13 * viewScale,
          5.5 * viewScale,
          side * -0.45,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      ctx.restore();
    };
    drawLeafStem(w * 0.06, 120 * viewScale, 12 * viewScale);
    drawLeafStem(w * 0.94, 135 * viewScale, -14 * viewScale);
    drawLeafStem(w * 0.89, 90 * viewScale, 8 * viewScale);

    const flowers = [
      { x: 0.13, y: 32, c: '#FFFFFF', center: PALETTE.sun },
      { x: 0.25, y: 40, c: PALETTE.peach, center: PALETTE.coral },
      { x: 0.42, y: 26, c: '#FFFFFF', center: PALETTE.sun },
      { x: 0.61, y: 28, c: PALETTE.lilacFill, center: PALETTE.lilac },
      { x: 0.77, y: 36, c: '#FFFFFF', center: PALETTE.sun },
      { x: 0.86, y: 24, c: PALETTE.peach, center: PALETTE.coral }
    ];
    flowers.forEach((f, i) => {
      const fx = w * f.x + (i % 2 === 0 ? sway * 0.6 : -sway * 0.6);
      const fy = h - f.y * viewScale;
      ctx.fillStyle = f.c;
      for (let p = 0; p < 5; p++) {
        const a = (p * Math.PI * 2) / 5;
        ctx.beginPath();
        ctx.arc(fx + Math.cos(a) * 4.5 * viewScale, fy + Math.sin(a) * 4.5 * viewScale, 3.6 * viewScale, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = f.center;
      ctx.beginPath();
      ctx.arc(fx, fy, 3 * viewScale, 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.restore();
  }

  function drawSunAndStickers(morphT) {
    const sunBob = Math.sin(globalClock * 0.0022) * 4.5;
    const sunPos = toScreen({ x: 1205, y: 74 + sunBob }, 18);
    const blink = globalClock % 3400 > 3250;

    ctx.save();
    const rayPts = burstPoints(0, 0, 30 * viewScale, 24 * viewScale, 10, 40);
    ctx.save();
    ctx.translate(sunPos.x, sunPos.y);
    ctx.rotate(globalClock * 0.00035);
    ctx.fillStyle = PALETTE.sun;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.0 * viewScale;
    ctx.beginPath();
    rayPts.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.fill();
    if (morphT > 0.4) ctx.stroke();
    ctx.restore();

    ctx.fillStyle = PALETTE.ink;
    if (blink) {
      ctx.lineWidth = 2.0 * viewScale;
      ctx.beginPath();
      ctx.moveTo(sunPos.x - 10 * viewScale, sunPos.y - 2 * viewScale);
      ctx.lineTo(sunPos.x - 4 * viewScale, sunPos.y - 2 * viewScale);
      ctx.moveTo(sunPos.x + 4 * viewScale, sunPos.y - 2 * viewScale);
      ctx.lineTo(sunPos.x + 10 * viewScale, sunPos.y - 2 * viewScale);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.ellipse(sunPos.x - 6.5 * viewScale, sunPos.y - 2 * viewScale, 2.3 * viewScale, 4.2 * viewScale, 0, 0, Math.PI * 2);
      ctx.ellipse(sunPos.x + 6.5 * viewScale, sunPos.y - 2 * viewScale, 2.3 * viewScale, 4.2 * viewScale, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    const sparkles = [
      { x: 1142, y: 48 - sunBob * 0.7, r: 10, c: PALETTE.lilac },
      { x: 495, y: 120 + sunBob * 0.6, r: 9.5, c: PALETTE.coral },
      { x: 1215, y: 475 + sunBob * 0.5, r: 10, c: PALETTE.sky }
    ];
    sparkles.forEach((sp, idx) => {
      const pos = toScreen({ x: sp.x, y: sp.y }, 14);
      const pulse = 0.85 + 0.22 * Math.sin(globalClock * 0.0045 + idx);
      const pts = starPoints(0, 0, sp.r * viewScale * pulse, sp.r * 0.35 * viewScale * pulse, 4, 20);
      ctx.fillStyle = sp.c;
      ctx.beginPath();
      pts.forEach((p, i) => {
        if (i === 0) ctx.moveTo(pos.x + p.x, pos.y + p.y);
        else ctx.lineTo(pos.x + p.x, pos.y + p.y);
      });
      ctx.closePath();
      ctx.fill();
    });

    ctx.restore();
  }

  function drawFlyingBird(morphT) {
    if (morphT < 0.2) return;
    const t = (globalClock * 0.00014) % 1;
    const bx = lerp(420, 1240, t);
    const by = 68 + Math.sin(globalClock * 0.0042) * 12;
    const pos = toScreen({ x: bx, y: by }, 18);
    const flap = Math.sin(globalClock * 0.015) * 8 * viewScale;

    ctx.save();
    ctx.globalAlpha = Math.min(1, (morphT - 0.2) * 1.5);

    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1.6 * viewScale;
    ctx.beginPath();
    ctx.moveTo(pos.x - 18 * viewScale, pos.y + 4 * viewScale);
    ctx.bezierCurveTo(
      pos.x - 38 * viewScale,
      pos.y - 12 * viewScale,
      pos.x - 52 * viewScale,
      pos.y + 18 * viewScale,
      pos.x - 74 * viewScale,
      pos.y + 2 * viewScale
    );
    ctx.stroke();

    ctx.fillStyle = PALETTE.sky;
    ctx.beginPath();
    ctx.ellipse(pos.x, pos.y, 14 * viewScale, 9 * viewScale, -0.15, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = PALETTE.skyDeep;
    ctx.beginPath();
    ctx.moveTo(pos.x - 4 * viewScale, pos.y);
    ctx.quadraticCurveTo(pos.x - 10 * viewScale, pos.y - 18 * viewScale + flap, pos.x + 6 * viewScale, pos.y - 4 * viewScale);
    ctx.fill();

    ctx.fillStyle = PALETTE.coral;
    ctx.beginPath();
    ctx.moveTo(pos.x + 12 * viewScale, pos.y - 2 * viewScale);
    ctx.lineTo(pos.x + 21 * viewScale, pos.y + 1 * viewScale);
    ctx.lineTo(pos.x + 12 * viewScale, pos.y + 4 * viewScale);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  function drawAnimatedHeroText(morphT) {
    const typeReveal = mode === 'auto' ? clamp01(progress / 0.22) : 1;
    const l3Reveal = mode === 'auto' ? clamp01((progress - 0.14) / 0.16) : 1;
    const subReveal = mode === 'auto' ? (progress > 0.26 ? clamp01((progress - 0.26) * 3) : 0) : 1;
    const isPerfect = morphT > 0.5;
    const bounce = morphT > 0 ? lerp(0.95, 1, Math.min(1.06, morphT)) : 1;

    const base = toScreen({ x: 46, y: 196 }, 5);

    ctx.save();
    ctx.translate(base.x, base.y);
    ctx.scale(bounce, bounce);

    if (typeReveal > 0.12) {
      const tagAlpha = clamp01((typeReveal - 0.12) * 3);
      ctx.save();
      ctx.globalAlpha = tagAlpha;
      const pillW = 216 * viewScale;
      const pillH = 30 * viewScale;
      if (isPerfect) {
        ctx.fillStyle = PALETTE.sunShadow;
        ctx.beginPath();
        ctx.roundRect(3 * viewScale, -68 * viewScale, pillW, pillH, 999);
        ctx.fill();
      }
      ctx.fillStyle = isPerfect ? PALETTE.sunFill : 'transparent';
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 2.0 * viewScale;
      ctx.beginPath();
      ctx.roundRect(0, -72 * viewScale, pillW, pillH, 999);
      if (isPerfect) ctx.fill();
      ctx.stroke();

      ctx.fillStyle = PALETTE.ink;
      ctx.font = isPerfect
        ? `800 ${Math.round(11 * viewScale)}px "Plus Jakarta Sans", sans-serif`
        : `600 ${Math.round(12.5 * viewScale)}px "Shantell Sans", cursive`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('SKETCH -> ACTIONABLE PLAN', pillW / 2, -57 * viewScale);
      ctx.restore();
    }

    const line1Full = 'ROUGH PLANS';
    const line2Full = 'TURNED INTO';
    const totalChars = line1Full.length + line2Full.length;
    const shownChars = Math.floor(typeReveal * totalChars);

    const l1 = line1Full.slice(0, Math.min(line1Full.length, shownChars));
    const l2 = line2Full.slice(0, Math.max(0, shownChars - line1Full.length));

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = PALETTE.ink;

    if (!isPerfect) {
      ctx.save();
      ctx.rotate(-0.022);
      ctx.font = `600 ${Math.round(48 * viewScale)}px "Shantell Sans", cursive`;
      ctx.fillText(l1, 0, 12 * viewScale);
      ctx.fillText(l2, 4 * viewScale, 72 * viewScale);
      ctx.restore();
    } else {
      ctx.font = `800 ${Math.round(52 * viewScale)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(l1, 0, 12 * viewScale);
      ctx.fillText(l2, 0, 72 * viewScale);
    }

    if (l3Reveal > 0.02) {
      const l3Full = 'pure clarity ✦';
      const l3 = l3Full.slice(0, Math.floor(l3Reveal * l3Full.length));

      if (morphT > 0.25) {
        ctx.save();
        const swipeW = clamp01((morphT - 0.25) * 1.6) * 305 * viewScale;
        ctx.fillStyle = PALETTE.lilacFill;
        ctx.beginPath();
        ctx.roundRect(-6 * viewScale, 94 * viewScale, swipeW, 48 * viewScale, 12 * viewScale);
        ctx.fill();
        ctx.restore();
      }

      ctx.fillStyle = PALETTE.ink;
      if (!isPerfect) {
        ctx.save();
        ctx.rotate(0.018);
        ctx.font = `italic 600 ${Math.round(48 * viewScale)}px "Shantell Sans", cursive`;
        ctx.fillText(l3, 0, 132 * viewScale);
        ctx.restore();
      } else {
        ctx.font = `italic 800 ${Math.round(54 * viewScale)}px Fraunces, Georgia, serif`;
        ctx.fillText(l3, 0, 132 * viewScale);
      }

      if (l3Reveal > 0.6) {
        const uFrac = isPerfect ? 1 : clamp01((l3Reveal - 0.6) * 2.5);
        ctx.save();
        ctx.strokeStyle = PALETTE.coral;
        ctx.lineWidth = (isPerfect ? 5.0 : 3.2) * viewScale;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(0, 152 * viewScale);
        ctx.quadraticCurveTo(
          140 * viewScale,
          (isPerfect ? 143 : 162) * viewScale,
          280 * uFrac * viewScale,
          150 * viewScale
        );
        ctx.stroke();
        ctx.restore();
      }
    }

    if (subReveal > 0.02) {
      ctx.save();
      ctx.globalAlpha = subReveal * 0.82;
      ctx.fillStyle = PALETTE.ink;
      ctx.font = isPerfect
        ? `600 ${Math.round(16 * viewScale)}px "Plus Jakarta Sans", sans-serif`
        : `500 ${Math.round(17 * viewScale)}px "Shantell Sans", cursive`;
      ctx.fillText('Draw your goals, steps, and timelines', 0, 194 * viewScale);
      ctx.fillText('loosely — click nodes or doodle right on the board.', 0, 218 * viewScale);
      ctx.restore();
    }

    ctx.restore();
  }

  function drawIllustratedHand(x, y, tilt = 0, lift = 0) {
    ctx.save();
    ctx.translate(x, y - lift * 22 * viewScale);
    ctx.rotate(tilt);
    const liftScale = 1 + lift * 0.07;
    ctx.scale(viewScale * 0.78 * liftScale, viewScale * 0.78 * liftScale);

    ctx.save();
    ctx.translate(8 + lift * 14, 12 + lift * 26);
    ctx.fillStyle = `rgba(30, 28, 25, ${0.14 * (1 - lift * 0.45)})`;
    ctx.beginPath();
    ctx.ellipse(68, -42, 42, 26, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = '#24221F';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(10, -14);
    ctx.lineTo(16, -6);
    ctx.closePath();
    ctx.fill();

    ctx.save();
    ctx.rotate(-0.68);
    ctx.fillStyle = PALETTE.sun;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(14, -6, 130, 12, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = PALETTE.coral;
    ctx.beginPath();
    ctx.roundRect(126, -6, 22, 12, 4);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#F3C3A3';
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';

    ctx.beginPath();
    ctx.moveTo(34, -18);
    ctx.quadraticCurveTo(65, -52, 108, -44);
    ctx.quadraticCurveTo(148, -36, 190, -10);
    ctx.lineTo(175, 42);
    ctx.quadraticCurveTo(118, 22, 78, 12);
    ctx.quadraticCurveTo(44, 6, 34, -18);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(46, -24);
    ctx.quadraticCurveTo(22, -32, 18, -14);
    ctx.quadraticCurveTo(18, -2, 38, -6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(52, -4);
    ctx.quadraticCurveTo(32, 8, 24, -4);
    ctx.quadraticCurveTo(22, -14, 42, -16);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#C5B0EC';
    ctx.beginPath();
    ctx.moveTo(156, -34);
    ctx.lineTo(250, 8);
    ctx.lineTo(228, 68);
    ctx.lineTo(140, 28);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  function spawnBurst(x, y, count = 16) {
    const colors = [PALETTE.coral, PALETTE.sun, PALETTE.sky, PALETTE.lime, PALETTE.lilac];
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 2.2 + Math.random() * 5.2;
      bursts.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 1.8,
        life: 1,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.25,
        kind: i % 3 === 0 ? 'rect' : 'dot',
        color: colors[i % colors.length],
        size: 3.5 + Math.random() * 4.5
      });
    }
  }

  function drawDoodles() {
    const now = performance.now();
    let changed = false;
    for (let i = doodles.length - 1; i >= 0; i--) {
      const s = doodles[i];
      const age = now - s.createdAt;
      if (age > 9500) {
        doodles.splice(i, 1);
        changed = true;
        continue;
      }
      if (s.points.length < 2) continue;
      const alpha = age > 7200 ? clamp01(1 - (age - 7200) / 2300) : 0.85;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 3.2 * viewScale;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      const p0 = toScreen(s.points[0], 0);
      ctx.moveTo(p0.x, p0.y);
      for (let k = 1; k < s.points.length; k++) {
        const pk = toScreen(s.points[k], 0);
        ctx.lineTo(pk.x, pk.y);
      }
      ctx.stroke();
      ctx.restore();
    }
    if (changed && options.onDoodleChange) {
      options.onDoodleChange(doodles.length > 0);
    }
  }

  function render() {
    const { w, h } = getSize();

    mouseX = lerp(mouseX, targetMouseX, 0.08);
    mouseY = lerp(mouseY, targetMouseY, 0.08);

    let morphT = 0;
    if (mode === 'sketch') {
      morphT = 0;
    } else if (mode === 'clarity') {
      morphT = 1;
    } else if (progress >= 0.49) {
      const raw = clamp01((progress - 0.49) / 0.18);
      morphT = easeOutBack(raw);
      if (raw > 0.5 && !snapBurstFired) {
        snapBurstFired = true;
        const p1 = toScreen({ x: 630, y: 178 }, 14);
        const p2 = toScreen({ x: 985, y: 518 }, 16);
        spawnBurst(p1.x, p1.y, 16);
        spawnBurst(p2.x, p2.y, 16);
      }
    } else {
      snapBurstFired = false;
    }
    const clampedMorph = Math.max(0, Math.min(1.05, morphT));

    ctx.fillStyle = PALETTE.bg;
    ctx.fillRect(0, 0, w, h);

    const step = 26 * viewScale;
    ctx.fillStyle = PALETTE.dots;
    for (let x = offsetX % step; x < w; x += step) {
      for (let y = offsetY % step; y < h; y += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.2 * viewScale, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    drawRichBackdrop(w, h, Math.min(1, morphT));
    drawSunAndStickers(morphT);
    drawFlyingBird(morphT);
    drawAnimatedHeroText(morphT);

    let activePenPt = null;
    let penDown = false;
    let targetHandLift = 0;
    let targetHandTilt = 0;

    sceneItems.forEach((item, idx) => {
      const effectiveProgress = mode === 'auto' ? progress : 1;

      // Pen-lift glide between previous shape end and this shape start
      if (mode === 'auto' && effectiveProgress < item.drawStart) {
        const prevEnd = idx === 0 ? 0.015 : sceneItems[idx - 1].drawEnd;
        if (effectiveProgress >= prevEnd) {
          const liftT = clamp01((effectiveProgress - prevEnd) / (item.drawStart - prevEnd));
          const easeLift = liftT * liftT * (3 - 2 * liftT);
          const fromLogical =
            idx === 0
              ? { x: item.pass1[0].x - 70, y: item.pass1[0].y + 50 }
              : sceneItems[idx - 1].pass1[sceneItems[idx - 1].pass1.length - 1];
          const toLogical = item.pass1[0];
          const midPt = toScreen(
            {
              x: lerp(fromLogical.x, toLogical.x, easeLift),
              y: lerp(fromLogical.y, toLogical.y, easeLift)
            },
            item.parallax
          );
          activePenPt = midPt;
          penDown = false;
          targetHandLift = Math.sin(liftT * Math.PI);
          targetHandTilt = Math.sin(liftT * Math.PI) * -0.08;
        }
        return;
      }

      const rawFrac = clamp01((effectiveProgress - item.drawStart) / (item.drawEnd - item.drawStart));
      const drawFrac = mode === 'auto' ? easeHumanStroke(rawFrac) : 1;
      const maxIdx = Math.max(2, Math.floor(drawFrac * item.pass1.length));
      const maxIdx2 =
        mode === 'auto' && drawFrac < 1
          ? Math.max(2, Math.floor(clamp01(drawFrac * 1.16 - 0.12) * item.pass2.length))
          : maxIdx;

      const isHovered = hoveredCardIdx === idx;
      const hoverLift = isHovered ? -6 : 0;
      const floatY =
        (item.floatAmp && morphT > 0.6
          ? Math.sin(globalClock * 0.0026 + idx) * item.floatAmp * clamp01((morphT - 0.6) * 2.5)
          : 0) + hoverLift;

      const pts1 = [];
      const pts2 = [];
      for (let i = 0; i < maxIdx; i++) {
        const r1 = item.pass1[i];
        const p = item.perfectPts[i];
        pts1.push(
          toScreen(
            { x: lerp(r1.x, p.x, clampedMorph), y: lerp(r1.y, p.y, clampedMorph) + floatY },
            item.parallax
          )
        );
      }
      for (let i = 0; i < maxIdx2; i++) {
        const r2 = item.pass2[i];
        const p = item.perfectPts[i];
        pts2.push(
          toScreen(
            { x: lerp(r2.x, p.x, clampedMorph), y: lerp(r2.y, p.y, clampedMorph) + floatY },
            item.parallax
          )
        );
      }

      if (mode === 'auto' && rawFrac < 1 && progress < 0.49) {
        const tip = pts1[pts1.length - 1];
        const prev = pts1[Math.max(0, pts1.length - 3)];
        const tremorX = Math.sin(globalClock * 0.032) * 1.1 * viewScale;
        const tremorY = Math.cos(globalClock * 0.027) * 0.9 * viewScale;
        activePenPt = { x: tip.x + tremorX, y: tip.y + tremorY };
        penDown = true;
        targetHandLift = 0;
        targetHandTilt = Math.max(-0.14, Math.min(0.14, (tip.y - prev.y) * 0.008));
      }

      if (item.closed && morphT > 0.3) {
        ctx.save();
        ctx.globalAlpha = clamp01((morphT - 0.3) * 1.4);
        ctx.beginPath();
        const offX = (isHovered ? 9 : 6) * viewScale;
        const offY = (isHovered ? 11 : 7) * viewScale;
        ctx.moveTo(pts1[0].x + offX, pts1[0].y + offY);
        for (let i = 1; i < pts1.length; i++) ctx.lineTo(pts1[i].x + offX, pts1[i].y + offY);
        ctx.closePath();
        ctx.fillStyle = isHovered ? 'rgba(36, 34, 31, 0.28)' : item.shadowColor;
        ctx.fill();
        ctx.restore();
      }

      if (item.closed && item.fill && drawFrac > 0.72) {
        if (morphT > 0.05) {
          ctx.save();
          ctx.globalAlpha = clamp01(morphT);
          ctx.beginPath();
          ctx.moveTo(pts1[0].x, pts1[0].y);
          for (let i = 1; i < pts1.length; i++) ctx.lineTo(pts1[i].x, pts1[i].y);
          ctx.closePath();
          ctx.fillStyle = item.fill;
          ctx.fill();

          ctx.strokeStyle = isHovered ? '#FFFFFF' : 'rgba(255, 255, 255, 0.55)';
          ctx.lineWidth = (isHovered ? 4 : 2.5) * viewScale;
          ctx.stroke();
          ctx.restore();
        }

        const hachureAlpha = Math.max(0, 1 - morphT * 1.25);
        if (hachureAlpha > 0.02 && item.hachure) {
          drawHachureFill(pts1, item.hachure, hachureAlpha, drawFrac);
        }
      }

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts1[0].x, pts1[0].y);
      for (let i = 1; i < pts1.length; i++) ctx.lineTo(pts1[i].x, pts1[i].y);
      if (item.dashed) ctx.setLineDash([8 * viewScale, 7 * viewScale]);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = (isHovered ? item.width + 1 : item.width) * viewScale;
      ctx.strokeStyle = morphT > 0.5 ? item.stroke : PALETTE.sketch;
      ctx.stroke();
      ctx.restore();

      if (item.dogEar && morphT > 0.45) {
        const de = item.dogEar;
        const pA = toScreen({ x: de.x - de.fold, y: de.y + floatY }, item.parallax);
        const pB = toScreen({ x: de.x, y: de.y + de.fold + floatY }, item.parallax);
        const pC = toScreen({ x: de.x - de.fold, y: de.y + de.fold + floatY }, item.parallax);
        ctx.save();
        ctx.globalAlpha = clamp01((morphT - 0.45) * 2);
        ctx.fillStyle = de.color;
        ctx.strokeStyle = PALETTE.ink;
        ctx.lineWidth = 2 * viewScale;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(pA.x, pA.y);
        ctx.lineTo(pB.x, pB.y);
        ctx.lineTo(pC.x, pC.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // Action Checklist inside Sticky Note
      if (item.checklist && drawFrac > 0.85) {
        ctx.save();
        const isPerfect = morphT > 0.55;
        item.checklist.items.forEach((txt, row) => {
          const p = toScreen({ x: item.checklist.x, y: item.checklist.y + row * 22 + floatY }, item.parallax);
          const isChecked = isPerfect && checkedRows[row];
          ctx.strokeStyle = PALETTE.lilac;
          ctx.fillStyle = isChecked ? PALETTE.lilac : 'transparent';
          ctx.lineWidth = 1.8 * viewScale;
          ctx.beginPath();
          ctx.roundRect(p.x, p.y - 6 * viewScale, 12 * viewScale, 12 * viewScale, 3 * viewScale);
          if (isChecked) ctx.fill();
          ctx.stroke();

          if (isChecked) {
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = 1.8 * viewScale;
            ctx.beginPath();
            ctx.moveTo(p.x + 2.5 * viewScale, p.y);
            ctx.lineTo(p.x + 5 * viewScale, p.y + 3 * viewScale);
            ctx.lineTo(p.x + 9.5 * viewScale, p.y - 3 * viewScale);
            ctx.stroke();
          }

          ctx.fillStyle = isChecked ? PALETTE.ink : '#78716C';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.font = isPerfect
            ? `600 ${Math.round(12 * viewScale)}px "Plus Jakarta Sans", sans-serif`
            : `500 ${Math.round(12.5 * viewScale)}px "Shantell Sans", cursive`;
          ctx.fillText(txt, p.x + 19 * viewScale, p.y);
        });
        ctx.restore();
      }

      // Sprint Timeline Bar inside Card 3
      if (item.timeline && drawFrac > 0.85) {
        const tp = toScreen({ x: item.timeline.x, y: item.timeline.y + floatY }, item.parallax);
        const tw = item.timeline.w * viewScale;
        const isPerfect = morphT > 0.55;
        ctx.save();
        ctx.strokeStyle = isPerfect ? PALETTE.skyDeep : PALETTE.sketch;
        ctx.lineWidth = 3 * viewScale;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(tp.x, tp.y);
        ctx.lineTo(tp.x + tw, tp.y);
        ctx.stroke();

        const stops = [
          { f: 0.1, lbl: 'Wk 1', c: PALETTE.coral },
          { f: 0.5, lbl: 'Wk 2', c: PALETTE.sun },
          { f: 0.9, lbl: 'Ship', c: PALETTE.lime }
        ];
        stops.forEach((st) => {
          const sx = tp.x + tw * st.f;
          ctx.fillStyle = isPerfect ? st.c : PALETTE.bg;
          ctx.strokeStyle = PALETTE.ink;
          ctx.lineWidth = 2 * viewScale;
          ctx.beginPath();
          ctx.arc(sx, tp.y, 7 * viewScale, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = PALETTE.ink;
          ctx.textAlign = 'center';
          ctx.font = isPerfect
            ? `700 ${Math.round(10.5 * viewScale)}px "Plus Jakarta Sans", sans-serif`
            : `500 ${Math.round(11 * viewScale)}px "Shantell Sans", cursive`;
          ctx.fillText(st.lbl, sx, tp.y + 18 * viewScale);
        });
        ctx.restore();
      }

      if (item.isArrow && morphT > 0.75 && pts1.length > 10) {
        const shaftCount = Math.floor(pts1.length * 0.74);
        const pulseT = (globalClock * 0.0006 + idx * 0.21) % 1;
        const pIdx = Math.min(shaftCount - 1, Math.floor(pulseT * shaftCount));
        const dot = pts1[pIdx];
        ctx.save();
        ctx.fillStyle = item.stroke;
        ctx.beginPath();
        ctx.arc(dot.x, dot.y, 4.5 * viewScale, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(dot.x, dot.y, 1.8 * viewScale, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      if (morphT < 0.85) {
        ctx.save();
        ctx.globalAlpha = 0.52 * (1 - morphT / 0.85);
        ctx.beginPath();
        ctx.moveTo(pts2[0].x, pts2[0].y);
        for (let i = 1; i < pts2.length; i++) ctx.lineTo(pts2[i].x, pts2[i].y);
        if (item.dashed) ctx.setLineDash([8 * viewScale, 7 * viewScale]);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = item.width * 0.85 * viewScale;
        ctx.strokeStyle = PALETTE.sketch;
        ctx.stroke();
        ctx.restore();
      }

      if (item.label && drawFrac > 0.82) {
        const pos = toScreen({ x: item.label.x, y: item.label.y + floatY }, item.parallax);
        ctx.save();
        const isPerfect = morphT > 0.55;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = PALETTE.ink;

        if (!isPerfect) {
          ctx.font = `600 ${Math.round(16.5 * viewScale)}px "Shantell Sans", cursive`;
        } else if (item.label.font === 'editorial') {
          ctx.font = `italic 700 ${Math.round(18 * viewScale)}px Fraunces, Georgia, serif`;
        } else {
          ctx.font = `800 ${Math.round(14 * viewScale)}px "Plus Jakarta Sans", sans-serif`;
        }

        ctx.fillText(item.label.text, pos.x, pos.y - (item.label.sub ? 9 * viewScale : 0));
        if (item.label.sub) {
          ctx.fillStyle = '#524E47';
          ctx.font = isPerfect
            ? `600 ${Math.round(11.5 * viewScale)}px "Plus Jakarta Sans", sans-serif`
            : `500 ${Math.round(12 * viewScale)}px "Shantell Sans", cursive`;
          ctx.fillText(item.label.sub, pos.x, pos.y + 13 * viewScale);
        }
        ctx.restore();
      }

      if (item.note && drawFrac > 0.7) {
        const pos = toScreen({ x: item.note.x, y: item.note.y }, item.parallax);
        ctx.save();
        ctx.textAlign = 'center';
        ctx.fillStyle = morphT > 0.5 ? item.note.color : '#57534E';
        ctx.font = `600 ${Math.round(14 * viewScale)}px "Shantell Sans", cursive`;
        ctx.fillText(item.note.text, pos.x, pos.y);
        ctx.restore();
      }
    });

    if (mode === 'auto' && progress >= 0.47 && progress <= 0.65) {
      const waveT = (progress - 0.47) / 0.18;
      const wx = waveT * w;
      const grad = ctx.createLinearGradient(wx - 80, 0, wx + 80, 0);
      grad.addColorStop(0, 'transparent');
      grad.addColorStop(0.5, 'rgba(245, 200, 56, 0.25)');
      grad.addColorStop(1, 'transparent');
      ctx.fillStyle = grad;
      ctx.fillRect(wx - 80, 0, 160, h);
    }

    drawDoodles();

    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.x += b.vx;
      b.y += b.vy;
      b.vy += 0.14;
      b.rot += b.vRot;
      b.life -= 0.024;
      if (b.life <= 0) {
        bursts.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = b.life;
      ctx.fillStyle = b.color;
      if (b.kind === 'rect') {
        ctx.translate(b.x, b.y);
        ctx.rotate(b.rot);
        ctx.fillRect(-b.size * 0.6 * viewScale, -b.size * 0.35 * viewScale, b.size * 1.2 * viewScale, b.size * 0.7 * viewScale);
      } else {
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.size * viewScale, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    if (activePenPt) {
      if (!handState.initialized) {
        handState.x = activePenPt.x;
        handState.y = activePenPt.y;
        handState.tilt = targetHandTilt;
        handState.lift = targetHandLift;
        handState.initialized = true;
      } else {
        const follow = penDown ? 0.45 : 0.28;
        handState.x = lerp(handState.x, activePenPt.x, follow);
        handState.y = lerp(handState.y, activePenPt.y, follow);
        handState.tilt = lerp(handState.tilt, targetHandTilt, 0.16);
        handState.lift = lerp(handState.lift, targetHandLift, 0.22);
      }

      if (penDown) {
        ctx.save();
        ctx.fillStyle = 'rgba(232, 93, 74, 0.22)';
        ctx.beginPath();
        ctx.arc(handState.x, handState.y, 9 * viewScale, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = PALETTE.coral;
        ctx.beginPath();
        ctx.arc(handState.x, handState.y, 3.5 * viewScale, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      drawIllustratedHand(handState.x, handState.y, handState.tilt, handState.lift);
    } else {
      handState.initialized = false;
    }
  }

  function tick(ts) {
    if (lastTs === null) lastTs = ts;
    const dt = Math.min(ts - lastTs, 50);
    lastTs = ts;
    globalClock += dt;
    if (mode === 'auto') {
      progress += dt / DURATION_MS;
      if (progress >= 1) progress = 0;
    }
    render();
    rafId = requestAnimationFrame(tick);
  }

  const getLocalXY = (e) => {
    const rect = canvas.getBoundingClientRect();
    return { sx: e.clientX - rect.left, sy: e.clientY - rect.top, rect };
  };

  const onPointerDown = (e) => {
    const { sx, sy } = getLocalXY(e);
    pointerDownPos = { sx, sy };
    didDrag = false;
    const lp = screenToLogical(sx, sy);
    activeStroke = {
      color: DOODLE_COLORS[doodleColorIdx % DOODLE_COLORS.length],
      points: [lp],
      createdAt: performance.now()
    };
  };

  const onPointerMove = (e) => {
    const { sx, sy, rect } = getLocalXY(e);
    targetMouseX = (sx / (rect.width || 1) - 0.5) * 2;
    targetMouseY = (sy / (rect.height || 1) - 0.5) * 2;
    pointerLogical = screenToLogical(sx, sy);

    hoveredCardIdx = hitTestCard(pointerLogical.x, pointerLogical.y);
    canvas.style.cursor = hoveredCardIdx >= 0 ? 'pointer' : 'crosshair';

    if (activeStroke && pointerDownPos) {
      const dist = Math.hypot(sx - pointerDownPos.sx, sy - pointerDownPos.sy);
      if (dist > 6) {
        if (!didDrag) {
          didDrag = true;
          doodles.push(activeStroke);
          doodleColorIdx++;
          if (options.onDoodleChange) options.onDoodleChange(true);
        }
        activeStroke.points.push(pointerLogical);
        activeStroke.createdAt = performance.now();
      }
    }
  };

  const onPointerUp = (e) => {
    const { sx, sy } = getLocalXY(e);
    if (!didDrag) {
      spawnBurst(sx, sy, 18);
      const lp = screenToLogical(sx, sy);
      const hitIdx = hitTestCard(lp.x, lp.y);
      if (hitIdx >= 0) {
        if (hitIdx === 1) {
          checkedRows[nextToggleRow] = !checkedRows[nextToggleRow];
          nextToggleRow = (nextToggleRow + 1) % checkedRows.length;
        }
        if (options.onSelectNode) {
          options.onSelectNode(sceneItems[hitIdx].cardMeta);
        }
      } else if (mode === 'auto' && progress > 0.65) {
        progress = 0;
      }
    }
    activeStroke = null;
    pointerDownPos = null;
    didDrag = false;
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('resize', resizeCanvas);

  let ro = null;
  if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
    ro = new ResizeObserver(resizeCanvas);
    ro.observe(canvas.parentElement);
  }

  resizeCanvas();
  rafId = requestAnimationFrame(tick);

  const cleanup = () => {
    if (rafId) cancelAnimationFrame(rafId);
    canvas.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('resize', resizeCanvas);
    if (ro) ro.disconnect();
    if (created && canvas.parentElement) canvas.parentElement.removeChild(canvas);
  };

  cleanup.setMode = (nextMode) => {
    mode = nextMode;
    if (nextMode === 'auto') {
      progress = 0;
      snapBurstFired = false;
    } else if (nextMode === 'clarity') {
      const p1 = toScreen({ x: 630, y: 178 }, 14);
      const p2 = toScreen({ x: 985, y: 518 }, 16);
      spawnBurst(p1.x, p1.y, 18);
      spawnBurst(p2.x, p2.y, 18);
    }
    if (options.onModeChange) options.onModeChange(mode);
  };

  cleanup.replay = () => {
    mode = 'auto';
    progress = 0;
    snapBurstFired = false;
    if (options.onModeChange) options.onModeChange(mode);
  };

  cleanup.popConfetti = () => {
    const { w, h } = getSize();
    spawnBurst(w * 0.55, h * 0.42, 26);
    spawnBurst(w * 0.78, h * 0.35, 22);
  };

  cleanup.clearDoodles = () => {
    doodles.length = 0;
    if (options.onDoodleChange) options.onDoodleChange(false);
  };

  return cleanup;
}
