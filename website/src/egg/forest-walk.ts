// Easter egg on /forest: each click on the hero's pine strip walks deeper into
// the forest, inside the strip. A light appears, then a cabin. Clicking the
// cabin knocks: its door opens a crack and an email starts. Clicking anywhere
// else at the cabin, or Escape, walks back out.

type Tree = { x: number; z: number; h: number; w: number; kind?: Kind };
type Kind = "front" | "back" | "sap";
type RGB = [number, number, number];

const STEPS = 7;
const CAM_H = 1;
/** Depth of the strip's front and back rows; the strip's pines are rebuilt there */
const ZF = 10;
const ZB = 10.5;
/** Pixels per world unit at the front row */
const PX = 46;
const S = PX * ZF;
const CABIN = 66;
/** Where the walk stops, short of the cabin, so it stays small */
const END = CABIN - 11.5;

const NEAR: RGB = [5, 8, 6];
const FOG: RGB = [12, 19, 14];
const COL: Record<Kind, RGB> = {
  front: [6, 10, 7],
  back: [11, 20, 13],
  sap: [63, 85, 48],
};
const EMBER: RGB = [224, 164, 88];

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const mix = (a: RGB, b: RGB, k: number) =>
  a.map((v, i) => Math.round(v + (b[i] - v) * k)) as RGB;
const rgb = (c: RGB, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

/** The forest behind the strip, the same every visit */
function wildTrees(): Tree[] {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const trees: Tree[] = [];
  for (let z = 11.2; z < 76; z += 0.95 + rnd() * 0.3) {
    const range = z * 1.6 + 3;
    // a clearing around the cabin, and a gap to glimpse its light through
    const clear =
      z > CABIN - 13 && z < CABIN + 2
        ? Math.min(3.6, 0.5 + (z - (CABIN - 13)) * 0.45)
        : z > 42 && z < CABIN
          ? 0.45
          : 0;
    for (let x = -range; x < range; x += 0.62 + rnd() * 0.5) {
      const xx = x + (rnd() - 0.5) * 0.3;
      if (Math.abs(xx) < clear) continue;
      const h = 1.05 + rnd();
      trees.push({
        x: xx,
        z: z + (rnd() - 0.5) * 0.5,
        h,
        w: h * (0.29 + rnd() * 0.07),
      });
    }
  }
  return trees;
}

type Tri = { kind: Kind; x0: number; xc: number; yt: number; x1: number };

/** The strip's own triangles, so the first frame matches it */
function stripTris(svg: SVGSVGElement): Tri[] {
  const tris: Tri[] = [];
  for (const p of svg.querySelectorAll("path")) {
    const off = p
      .closest("g")
      ?.getAttribute("transform")
      ?.match(/translate\(([\d.]+)/);
    const dx = off ? Number(off[1]) : 0;
    const kind: Kind = p.classList.contains("sapling")
      ? "sap"
      : p.classList.contains("front")
        ? "front"
        : "back";
    const d = p.getAttribute("d") ?? "";
    for (const m of d.matchAll(
      /M(-?[\d.]+),90 L(-?[\d.]+),(-?[\d.]+) L(-?[\d.]+),90 Z/g,
    ))
      tris.push({
        kind,
        x0: Number(m[1]) + dx,
        xc: Number(m[2]) + dx,
        yt: Number(m[3]),
        x1: Number(m[4]) + dx,
      });
  }
  return tris;
}

export function walkIn(btn: HTMLButtonElement, email: string) {
  const svg = btn.querySelector("svg");
  const cv = btn.querySelector("canvas");
  const ctx = cv?.getContext("2d");
  if (!svg || !cv || !ctx) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const mail = `mailto:${email}?subject=${encodeURIComponent("Knock knock")}`;
  const wild = wildTrees();
  const tris = stripTris(svg);

  let all: Tree[] = [];
  let W = 0;
  let H = 0;
  let HZ = 0;
  let dpr = 1;
  function layout() {
    dpr = Math.min(2, devicePixelRatio || 1);
    const r = cv!.getBoundingClientRect();
    W = r.width;
    H = r.height;
    cv!.width = Math.round(W * dpr);
    cv!.height = Math.round(H * dpr);
    HZ = H - PX * CAM_H; // the front row stands on the strip's bottom edge
    const band = svg!.getBoundingClientRect().height || 96;
    const k = Math.max(W / 1120, band / 90); // the svg's "xMidYMax slice"
    const near = tris.map((t): Tree => {
      const z = t.kind === "back" ? ZB : ZF;
      const u = S / z;
      return {
        kind: t.kind,
        z,
        x: ((t.xc - 560) * k) / u,
        h: ((90 - t.yt) * k) / u,
        w: (((t.x1 - t.x0) / 2) * k) / u,
      };
    });
    all = wild.concat(near).sort((a, b) => b.z - a.z);
  }
  new ResizeObserver(() => {
    if (btn.classList.contains("walking")) layout();
  }).observe(btn);

  let t = 0;
  let target = 0;
  let step = 0;
  let knocked = false;
  let knockA = 0;
  let cabin: { l: number; r: number; t: number; b: number } | null = null;

  function draw(now: number) {
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx!.clearRect(0, 0, W, H);
    const cz = t * END;
    const cx = W / 2;
    const camX = Math.sin(t * 6.3) * 0.4 * (1 - t); // wander, no trail
    const wildA = clamp(t * 10);
    const P = (x: number, z: number, y = 0): [number, number, number] => {
      const k = S / (z - cz);
      return [cx + (x - camX) * k, HZ + (CAM_H - y) * k, k];
    };
    const lightA = clamp((t - 0.64) / 0.06);
    const houseA = clamp((t - 0.79) / 0.12);
    knockA += ((knocked ? 1 : 0) - knockA) * (reduce ? 1 : 0.06);
    const flick = reduce
      ? 1
      : 0.9 + Math.sin(now / 170) * 0.05 + Math.sin(now / 61) * 0.04;
    const poly = (pts: [number, number][], col: string) => {
      ctx!.fillStyle = col;
      ctx!.beginPath();
      pts.forEach(([x, y], i) => {
        const [a, b] = P(x, CABIN, y);
        if (i) ctx!.lineTo(a, b);
        else ctx!.moveTo(a, b);
      });
      ctx!.fill();
    };
    const drawCabin = () => {
      if (!lightA) return;
      // one dark silhouette: walls, roof, chimney
      if (houseA)
        poly(
          [
            [-0.75, 0],
            [0.75, 0],
            [0.75, 0.75],
            [0.95, 0.75],
            [0.5, 1.15],
            [0.5, 1.5],
            [0.36, 1.5],
            [0.36, 1.27],
            [0, 1.5],
            [-0.95, 0.75],
            [-0.75, 0.75],
          ],
          rgb([4, 6, 5], houseA),
        );
      poly(
        [
          [-0.42, 0.3],
          [-0.14, 0.3],
          [-0.14, 0.52],
          [-0.42, 0.52],
        ],
        rgb(EMBER, lightA * flick * (0.75 + 0.25 * knockA)),
      );
      if (knockA > 0.01) {
        const o = 0.18 + 0.1 * knockA;
        poly(
          [
            [0.18, 0],
            [o, 0],
            [o, 0.6],
            [0.18, 0.6],
          ],
          rgb(EMBER, knockA * flick),
        );
      }
    };

    let cabinDrawn = false;
    for (const tr of all) {
      if (!cabinDrawn && tr.z < CABIN) {
        drawCabin();
        cabinDrawn = true;
      }
      const d = tr.z - cz;
      if (d < 0.45 || (!tr.kind && !wildA)) continue;
      const k = S / d;
      const bx = cx + (tr.x - camX) * k;
      const by = HZ + CAM_H * k;
      const hw = tr.w * k;
      if (bx + hw < 0 || bx - hw > W || by - tr.h * k > H) continue;
      let a = clamp((d - 0.45) / 1.1);
      let h = tr.h * k;
      let c: RGB;
      if (tr.kind) {
        c = COL[tr.kind];
        if (tr.kind === "sap" && !reduce)
          h *= 0.86 + 0.14 * Math.sin(now / 900 + tr.x * 3);
      } else {
        c = mix(NEAR, FOG, clamp((d - 1.5) / 40) * (1 - 0.5 * t));
        a *= wildA;
      }
      ctx!.fillStyle = rgb(c, a);
      ctx!.beginPath();
      ctx!.moveTo(bx - hw, by);
      ctx!.lineTo(bx, by - h);
      ctx!.lineTo(bx + hw, by);
      ctx!.fill();
    }
    if (!cabinDrawn) drawCabin();

    // the window glows through the branches
    if (lightA) {
      const [gx, gy, k] = P(-0.28, CABIN, 0.41);
      const r = Math.max(9, k * 1.6);
      const g = ctx!.createRadialGradient(gx, gy, 0, gx, gy, r);
      g.addColorStop(0, rgb(EMBER, (0.2 + 0.1 * knockA) * lightA * flick));
      g.addColorStop(1, rgb(EMBER, 0));
      ctx!.fillStyle = g;
      ctx!.fillRect(gx - r, gy - r, r * 2, r * 2);
    }
  }

  let running = false;
  let leaving = false;
  function loop(now: number) {
    t = reduce ? target : t + (target - t) * 0.07;
    if (Math.abs(target - t) < 0.0004) t = target;
    draw(now);
    if (t > 0.985) {
      const k = S / (CABIN - t * END);
      cabin = {
        l: W / 2 - k,
        r: W / 2 + k,
        t: HZ + (CAM_H - 1.55) * k,
        b: HZ + CAM_H * k,
      };
    } else cabin = null;
    if (leaving && t === 0 && (reduce || knockA < 0.01)) {
      btn.classList.remove("walking");
      running = leaving = false;
      return;
    }
    requestAnimationFrame(loop);
  }
  function go(n: number) {
    if (!btn.classList.contains("walking")) {
      layout();
      t = target = step = 0;
      draw(performance.now());
      btn.classList.add("walking");
    }
    step = Math.min(STEPS, Math.max(0, step + n));
    target = step / STEPS;
    leaving = step === 0;
    if (!running) {
      running = true;
      requestAnimationFrame(loop);
    }
  }
  function out() {
    knocked = false;
    step = 0;
    go(0);
  }
  const onCabin = (e: MouseEvent) => {
    if (!cabin) return false;
    const r = cv.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    return (
      x > cabin.l - 6 && x < cabin.r + 6 && y > cabin.t - 6 && y < cabin.b + 6
    );
  };

  btn.addEventListener("click", (e) => {
    if (step < STEPS) return go(1);
    // a keyboard click (detail 0) at the cabin knocks too
    if (!e.detail || onCabin(e)) {
      knocked = true;
      setTimeout(() => (location.href = mail), reduce ? 0 : 700);
      return;
    }
    out();
  });
  btn.addEventListener("keydown", (e) => {
    if (!btn.classList.contains("walking")) return;
    if (e.key === "Escape") {
      e.preventDefault();
      out();
    } else if (e.key === "ArrowDown" || e.key === "Backspace") {
      e.preventDefault();
      knocked = false;
      go(-1);
    }
  });
}
