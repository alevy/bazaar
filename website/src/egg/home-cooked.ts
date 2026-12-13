// Easter egg on /build-with-ai: ask the prompt builder for a recipe and its
// "prompt.md" turns into "recipe.md". Clicking that dissolves the page into
// pixels and opens its home-cooked twin: an isometric village at night, the
// same sections in cozy terms, and a builder that copies the same prompt.
// Escape or the link at the bottom goes back. Loaded only when clicked.

import "@fontsource/silkscreen/latin-400.css";
import "@fontsource/silkscreen/latin-700.css";
import "@fontsource/dotgothic16/latin-400.css";
import "../styles/home-cooked-egg.css";
import { FIELDS, IDEAS, starterPrompt, type App } from "../starter-prompt";

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const NIGHT = "#0d1924";

/* ---------- pixel sprites ---------- */

const PAL: Record<string, string> = {
  k: "#120c1c",
  g: "#f2c66d",
  G: "#7fbf7a",
  b: "#db9a59",
  w: "#efe3c8",
  c: "#7fb0e0",
  t: "#5fb3a8",
  r: "#e48f8f",
  y: "#fff1b8",
  p: "#a993e0",
  s: "#4a3326",
};
const SPR: Record<string, string[]> = {
  key: [
    "...........",
    ".kkk.......",
    "kgggk......",
    "kg.gkkkkkkk",
    "kgggggggggk",
    ".kkkkkgkgk.",
    "......k.k..",
  ],
  jar: [
    "..kkkkkk..",
    "..kbbbbk..",
    ".kkkkkkkk.",
    ".kwwwwwwk.",
    ".kwbbbbwk.",
    ".kwbbbbwk.",
    ".kwbbbbwk.",
    ".kwwwwwwk.",
    "..kkkkkk..",
  ],
  lamp: [
    "....kk....",
    "...k..k...",
    "..kkkkkk..",
    "..kgyygk..",
    "..kyyyyk..",
    "..kgyygk..",
    "..kkkkkk..",
    "...kbbk...",
    "...kkkk...",
  ],
  crate: [
    "kkkkkkkkkk",
    "kcccccccck",
    "kckkkkkkck",
    "kcccccccck",
    "kckkkkkkck",
    "kcccccccck",
    "kkkkkkkkkk",
  ],
  letter: [
    "kkkkkkkkkk",
    "kwkwwwwkwk",
    "kwwkwwkwwk",
    "kwwwkkwwwk",
    "kwwwttwwwk",
    "kwwwwwwwwk",
    "kkkkkkkkkk",
  ],
  lock: [
    "...kkkk...",
    "..k....k..",
    "..k....k..",
    ".kkkkkkkk.",
    ".kppppppk.",
    ".kppkkppk.",
    ".kppkkppk.",
    ".kppppppk.",
    ".kkkkkkkk.",
  ],
  coin: [
    "..kkkkkk..",
    ".kggggggk.",
    "kggkkkkggk",
    "kggkggkggk",
    "kggkggkggk",
    "kggkkkkggk",
    ".kggggggk.",
    "..kkkkkk..",
  ],
  shield: [
    "kkkkkkkkkk",
    "kGGGGGGGGk",
    "kGGGGGGwGk",
    "kGGGGGwGGk",
    "kGwGGwGGGk",
    "kGGwwGGGGk",
    ".kGGGGGGk.",
    "..kGGGGk..",
    "...kkkk...",
  ],
  cook: [
    "........wwwwww..",
    ".......wwwwwwww.",
    ".......wwwwwwww.",
    "........kkkkkk..",
    ".......kbbbbbbk.",
    ".......kbkbbkbk.",
    ".......kbbbbbbk.",
    ".......kbbrrbbk.",
    "........kbbbbk..",
    "......kkwwwwwwkk",
    ".....kwwwwwwwwwwk",
    ".....kwwwwwwwwwwk..kk",
    ".....kwwkwwwwkwwk.kyyk",
    ".....kbbkwwwwkbbkkkyyk",
    ".....kbbkwwwwkbbk.kyyk",
    "........kwwwwk.....kk",
    "........kwwwwk..",
    "........kkkkkk..",
    "........ks..sk..",
    "........ks..sk..",
    ".......kkk..kkk.",
  ],
};

function drawSprite(canvas: HTMLCanvasElement, rows: string[]) {
  const w = Math.max(...rows.map((r) => r.length));
  const k = Math.floor(Math.min(canvas.width / w, canvas.height / rows.length));
  const x = canvas.getContext("2d")!;
  const ox = Math.floor((canvas.width - w * k) / 2);
  const oy = Math.floor((canvas.height - rows.length * k) / 2);
  rows.forEach((r, j) =>
    [...r].forEach((ch, i) => {
      if (!PAL[ch]) return;
      x.fillStyle = PAL[ch];
      x.fillRect(ox + i * k, oy + j * k, k, k);
    }),
  );
}

/* ---------- the isometric village ---------- */

const W = 192;
const H = 96;
const BAYER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

function village(canvas: HTMLCanvasElement) {
  const x = canvas.getContext("2d")!;
  let seed = 5;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const px = (a: number, b: number, w: number, h: number, c: string) => {
    x.fillStyle = c;
    x.fillRect(Math.round(a), Math.round(b), w, h);
  };
  const OX = 96;
  const OY = 15;
  const N = 9;
  const P = (i: number, j: number) => [OX + (i - j) * 8, OY + (i + j) * 4];
  const stars = Array.from({ length: 44 }, () => [
    Math.floor(rnd() * W),
    Math.floor(rnd() * 44),
  ]);
  /** tile i, tile j, wall height */
  const houses = [
    [1, 1, 12],
    [3, 0, 10],
    [6, 1, 14],
    [0, 3, 9],
    [7, 3, 11],
    [1, 6, 11],
    [3, 7, 13],
    [6, 6, 12],
  ];
  const trees = [
    [2, 2],
    [5, 2],
    [8, 0],
    [2, 6],
    [5, 7],
    [8, 6],
    [0, 8],
  ];
  const lamps = [
    [2, 4],
    [6, 4],
  ];
  // when each window lights up: left face, right face
  const wins = houses.map((_, n) => [n * 0.8 + rnd(), n * 0.8 + 0.4 + rnd()]);
  const lit = (t: number, w: number) =>
    still() || ((t * 0.5 + 6 - w) % 7 < 6 && t * 0.5 > w - 0.2);
  const diamond = (cx: number, cy: number, c: string) => {
    for (let r = 0; r < 8; r++) {
      const hw = (r < 4 ? r + 1 : 8 - r) * 2;
      px(cx - hw, cy + r, hw * 2, 1, c);
    }
  };
  // light on the ground in ordered dither, densest at the middle
  const pool = (
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    c: string,
    k: number,
  ) => {
    for (let dy = -ry; dy <= ry; dy++)
      for (let dx = -rx; dx <= rx; dx++) {
        const d = Math.hypot(dx / rx, dy / ry);
        const X = cx + dx;
        const Y = cy + dy;
        if (d < 1 && (1 - d) * 16 * k > BAYER[(Y + 64) % 4][(X + 64) % 4])
          px(X, Y, 1, 1, c);
      }
  };

  return (t: number) => {
    px(0, 0, W, H, NIGHT);
    for (let y = 30; y < 50; y++)
      for (let i = 0; i < W; i++)
        if ((i + y) % 4 === 0) px(i, y, 1, 1, "#12243a");
    for (const [a, b] of stars)
      px(a, b, 1, 1, Math.sin(t * 2 + a) > 0.5 ? "#fff1b8" : "#5d7a94");
    px(170, 6, 6, 6, "#f3e3b0");
    px(169, 8, 8, 2, "#f3e3b0");
    px(171, 5, 4, 8, "#f3e3b0");
    px(172, 7, 2, 2, "#d9c48f");
    // the ground's two cut sides
    for (let k = 0; k < N * 8; k++) {
      px(
        OX - N * 8 + k,
        OY + N * 4 + Math.floor(k / 2),
        1,
        6,
        k % 5 ? "#2a2018" : "#241b14",
      );
      px(
        OX + k,
        OY + N * 8 - Math.floor(k / 2),
        1,
        6,
        k % 5 ? "#1d1611" : "#18120e",
      );
    }
    for (let i = 0; i < N; i++)
      for (let j = 0; j < N; j++) {
        const [cx, cy] = P(i, j);
        if (j === 4) {
          diamond(cx, cy, "#3a3940");
          px(cx - 3, cy + 3, 2, 1, "#4a4950");
          px(cx + 2, cy + 5, 2, 1, "#4a4950");
        } else {
          diamond(cx, cy, (i + j) % 2 ? "#183428" : "#1b3a2c");
          if ((i * 7 + j * 3) % 5 === 0) px(cx - 2, cy + 4, 1, 1, "#2a5a3e");
        }
      }
    for (const [i, j] of lamps) {
      const [cx, cy] = P(i, j);
      pool(cx, cy + 4, 14, 7, "#6a6440", 0.75);
    }
    houses.forEach(([i, j], n) => {
      const [cx, cy] = P(i, j);
      if (lit(t, wins[n][0])) pool(cx - 6, cy + 10, 6, 3, "#3c5a3a", 0.6);
      if (lit(t, wins[n][1])) pool(cx + 6, cy + 10, 6, 3, "#3c5a3a", 0.6);
    });

    const house = ([i, j, h]: number[], n: number) => {
      const [cx, cy] = P(i, j);
      for (let k = 0; k < 8; k++) {
        px(cx - 8 + k, cy + 4 + Math.floor(k / 2) - h, 1, h, "#5a4030");
        px(cx + k, cy + 8 - Math.floor(k / 2) - h, 1, h, "#3e2b20");
      }
      px(cx - 8, cy + 4 - h, 1, h, "#2a1d15");
      diamond(cx, cy - h, "#7a3f2a");
      for (let r = 0; r < 7; r++) {
        px(cx - 8 + r, cy - h + 3 - r, 8 - r, 1, "#9a5236");
        px(cx, cy - h + 3 - r, 8 - r, 1, "#6a3424");
      }
      const L = lit(t, wins[n][0]) ? "#ffc867" : "#1a2630";
      const R = lit(t, wins[n][1]) ? "#ffc867" : "#1a2630";
      px(cx - 6, cy + 8 - h, 2, 3, L);
      px(cx - 3, cy + 9 - h, 2, 3, L);
      px(cx + 4, cy + 9 - h, 2, 3, R);
      px(cx + 1, cy + 4, 2, 4, "#22160f");
      if (!still())
        for (let s = 0; s < 3; s++) {
          const sy = (t * 5 + s * 4 + n) % 12;
          px(
            cx + 3 + Math.round(Math.sin(t + s + n)),
            cy - h - 6 - sy,
            1,
            1,
            "#4b6276",
          );
        }
    };
    const tree = ([i, j]: number[]) => {
      const [cx, cy] = P(i, j);
      px(cx, cy + 1, 1, 4, "#3a2a1f");
      for (let r = 0; r < 9; r++) {
        const hw = Math.floor(r / 2) + 1;
        px(cx - hw, cy - 8 + r, hw, 1, "#255c43");
        px(cx, cy - 8 + r, hw, 1, "#1a4532");
      }
    };
    const lamp = ([i, j]: number[]) => {
      const [cx, cy] = P(i, j);
      px(cx, cy - 6, 1, 10, "#56656f");
      px(cx - 1, cy - 8, 3, 2, "#ffc867");
      x.fillStyle = "rgba(255,200,103,.22)";
      x.fillRect(cx - 3, cy - 10, 7, 6);
    };
    // someone with a lantern walks the lane
    const wi = still() ? 4.5 : ((t * 0.55) % (N + 2)) - 1;
    const walker = () => {
      const cx = Math.round(OX + (wi - 4) * 8);
      const cy = Math.round(OY + (wi + 4) * 4 + 4);
      const st = Math.floor(t * 6) % 2;
      px(cx, cy - 6, 2, 2, "#e8f0ee");
      px(cx - 1, cy - 4, 4, 3, "#6fd0c4");
      px(cx - 1 + st, cy - 1, 1, 1, "#e8f0ee");
      px(cx + 2 - st, cy - 1, 1, 1, "#e8f0ee");
      px(cx + 3, cy - 4, 1, 2, "#ffc867");
    };
    const things: [number, () => void][] = [
      ...houses.map((h, n): [number, () => void] => [
        h[0] + h[1],
        () => house(h, n),
      ]),
      ...trees.map((tr): [number, () => void] => [
        tr[0] + tr[1],
        () => tree(tr),
      ]),
      ...lamps.map((l): [number, () => void] => [
        l[0] + l[1] + 0.1,
        () => lamp(l),
      ]),
      [wi + 4.2, walker],
    ];
    things.sort((a, b) => a[0] - b[0]).forEach(([, f]) => f());
  };
}

/* ---------- the page ---------- */

const ITEMS = [
  ["key", "Sign-in", "accounts, sessions, resets"],
  ["jar", "Data", "a database and its API"],
  ["lamp", "Live updates", "every phone, at once"],
  ["crate", "Files", "photos and uploads"],
  ["letter", "Sharing", "one person or a group"],
  ["lock", "Access rules", "private by default"],
  ["coin", "No server", "nothing to keep awake"],
  ["shield", "Privacy", "users own their data"],
];
const TAIL: [string, number][] = [
  ["the street fair", 240],
  ["the choir rota", 31],
  ["the seed swap", 12],
  ["the flat's chore wheel", 4],
  ["grandma's recipes", 2],
  ["just you", 1],
];
const STEPS = [
  ["Pick an AI", "chat or coding agent"],
  ["Describe your app", "in plain words"],
  ["Paste the recipe", "it builds the app"],
  ["Register the app", "free account, app ID"],
  ["Put it online", "any static host"],
  ["Send the link", "your people sign in"],
];
// The ring's names. Only the last is a way in: it emails us.
const RINGS = [
  "home-cooked ring",
  "barefoot dev ring",
  "long tail ring",
  "situated software ring",
  "kitchen table ring",
  "party-of-one ring",
  "small web ring",
];
const MAIL = `mailto:sascha@bzr.dev?subject=${encodeURIComponent("What's cooking?")}`;
const LABELS = ["It's called", "It's for", "Each person keeps", "They share"];

const esc = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );

function page(app: App) {
  return `
  <div class="hc-wrap">
    <div class="hc-hero">
      <div class="hc-col">
        <span class="hc-tag">build with ai · after dark</span>
        <h2 id="hc-title">Cook for your people. <em>Leave a light on.</em></h2>
        <p class="hc-sub">An app can be a meal you make for a few people you love. Your AI does the cooking. Bazaar keeps every house warm.</p>
      </div>
      <canvas class="hc-scene" width="${W}" height="${H}" role="img" aria-label="An isometric pixel village at night. Windows light up one by one, lamp posts pool light on the lane and someone with a lantern walks between the houses."></canvas>
    </div>
    <section class="hc-col">
      <span class="hc-tag">What your AI doesn't have to cook</span>
      <h2>Already in your pack.</h2>
      <p class="hc-sub">Every line it doesn't write is a line that can't break. Bazaar already does these, for every app.</p>
      <div class="hc-inv">${ITEMS.map(
        ([s, t, d]) =>
          `<div class="hc-slot"><canvas width="60" height="60" data-spr="${s}" aria-hidden="true"></canvas><strong>${t}</strong><span>${d}</span></div>`,
      ).join("")}</div>
    </section>
    <section class="hc-tail">
      <div class="hc-col">
        <span class="hc-tag">the long tail</span>
        <h2>Most apps light one window.</h2>
        <canvas class="hc-curve" width="192" height="80" role="img" aria-label="A long-tail curve: a few apps serve millions on the left; many small apps for a handful of people stretch out to the right, lit."></canvas>
      </div>
      <ul>${TAIL.map(([t, n]) => `<li><span>${t}</span><b>${n}</b></li>`).join("")}</ul>
    </section>
    <section class="hc-col">
      <span class="hc-tag">never built an app?</span>
      <h2>Quest log.</h2>
      <ol class="hc-quest">${STEPS.map(([a, b]) => `<li><i></i><span>${a}<small>${b}</small></span></li>`).join("")}</ol>
    </section>
    <section class="hc-panel"><div class="hc-in">
      <canvas class="hc-npc" width="96" height="96" data-spr="cook" role="img" aria-label="A pixel cook holding a lantern."></canvas>
      <form class="hc-form" autocomplete="off">
        <p class="hc-say">“What are we making tonight, and who's it for?”</p>
        <div class="hc-ideas">${IDEAS.map((i, n) => `<button type="button" data-idea="${n}">${i[0]}</button>`).join("")}</div>
        <div class="hc-grid">${FIELDS.map(
          (k, n) =>
            `<label for="hc-${k}">${LABELS[n]}<input type="text" id="hc-${k}" name="${k}" value="${esc(app[k])}"></label>`,
        ).join("")}</div>
        <div class="hc-head">recipe.md</div>
        <pre class="hc-out"></pre>
        <button type="button" class="hc-copy">Copy the recipe</button>
      </form>
    </div></section>
    <section class="hc-col">
      <span class="hc-tag">safe by default</span>
      <h2>Every house its own key.</h2>
      <div class="hc-three">
        <div><h3>Lights stay inside</h3><p>What someone saves lands in their own database. No shared table to leave open.</p></div>
        <div><h3>No master key</h3><p>The app holds no admin secret. Its ID is public on purpose.</p></div>
        <div><h3>One house, not the street</h3><p>A bug your AI writes reaches one person's data. Check every share it adds.</p></div>
      </div>
    </section>
    <section class="hc-end">
      <h2>Build something for your people <em>tonight.</em></h2>
      <p class="hc-ring"><button type="button" data-ring="-1">← prev</button><span class="hc-ring-name" aria-live="polite">${RINGS[0]}</span><button type="button" data-ring="1">next →</button></p>
      <p class="hc-back"><button type="button" class="hc-close">back to the plain page</button> · esc</p>
    </section>
  </div>`;
}

function longTail(canvas: HTMLCanvasElement) {
  const x = canvas.getContext("2d")!;
  x.fillStyle = NIGHT;
  x.fillRect(0, 0, 192, 80);
  for (let i = 0; i < 64; i++) {
    const h = Math.max(1, Math.round(70 / Math.pow(i + 1, 0.9)));
    x.fillStyle = i < 6 ? "#2f566e" : "#ffc867";
    x.fillRect(4 + i * 3, 76 - h, 2, h);
  }
  x.fillStyle = "#24435a";
  x.fillRect(0, 76, 192, 1);
}

/** The page dissolves into night, a block at a time, top first */
function dissolve(done: () => void) {
  if (still()) return done();
  const B = 16;
  const cols = Math.ceil(innerWidth / B);
  const rows = Math.ceil(innerHeight / B);
  const cv = document.createElement("canvas");
  cv.className = "hc-fx";
  cv.width = cols;
  cv.height = rows;
  document.body.append(cv);
  const x = cv.getContext("2d")!;
  x.fillStyle = NIGHT;
  const cells: number[][] = [];
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++)
      cells.push([i, j, j / rows + Math.random() * 0.35]);
  cells.sort((a, b) => a[2] - b[2]);
  let k = 0;
  const per = Math.ceil(cells.length / 20);
  const step = () => {
    for (let n = 0; n < per && k < cells.length; n++, k++)
      x.fillRect(cells[k][0], cells[k][1], 1, 1);
    if (k < cells.length) return setTimeout(step, 24);
    done();
    cv.remove();
  };
  step();
}

let open = false;

export function cookIn(trigger: HTMLElement, app: App) {
  if (open) return;
  open = true;
  const root = document.createElement("div");
  root.className = "hc";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-labelledby", "hc-title");
  root.tabIndex = -1;
  root.innerHTML = page(app);
  root.hidden = true;

  for (const c of root.querySelectorAll<HTMLCanvasElement>("[data-spr]"))
    drawSprite(c, SPR[c.dataset.spr!]);
  longTail(root.querySelector<HTMLCanvasElement>(".hc-curve")!);
  const scene = root.querySelector<HTMLCanvasElement>(".hc-scene")!;
  const draw = village(scene);
  draw(0);

  // The builder, as on the plain page
  const form = root.querySelector<HTMLFormElement>(".hc-form")!;
  const out = root.querySelector<HTMLElement>(".hc-out")!;
  const copy = root.querySelector<HTMLButtonElement>(".hc-copy")!;
  const input = (k: string) => form.elements.namedItem(k) as HTMLInputElement;
  let plain = "";
  const render = () => {
    const now = { ...app };
    for (const k of FIELDS) now[k] = input(k).value;
    const p = starterPrompt(now);
    plain = `${p.base}\n${p.mine}`;
    out.textContent = p.base;
    const mine = document.createElement("span");
    mine.textContent = `\n${p.mine}`;
    out.append(mine);
  };
  for (const b of form.querySelectorAll<HTMLButtonElement>("[data-idea]"))
    b.addEventListener("click", () => {
      IDEAS[Number(b.dataset.idea)].forEach(
        (v, i) => (input(FIELDS[i]).value = v),
      );
      render();
    });
  form.addEventListener("input", render);
  form.addEventListener("submit", (e) => e.preventDefault());
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(plain);
      copy.textContent = "Copied";
    } catch {
      getSelection()?.selectAllChildren(out);
      copy.textContent = "Selected: press Ctrl+C";
    }
    setTimeout(() => (copy.textContent = "Copy the recipe"), 2000);
  });
  render();

  // The ring: prev and next walk its names, plus one window still free
  const ring = root.querySelector<HTMLElement>(".hc-ring-name")!;
  let at = 0;
  for (const b of root.querySelectorAll<HTMLButtonElement>("[data-ring]"))
    b.addEventListener("click", () => {
      const step = Number(b.dataset.ring);
      at = (at + step + RINGS.length + 1) % (RINGS.length + 1);
      ring.innerHTML =
        at === RINGS.length
          ? `<button type="button" class="hc-mail">your window here</button>`
          : RINGS[at];
      ring.style.setProperty("--d", String(step));
      ring.classList.remove("hc-swap");
      void ring.offsetWidth;
      ring.classList.add("hc-swap");
    });
  ring.addEventListener("click", (e) => {
    if ((e.target as Element).closest(".hc-mail")) location.href = MAIL;
  });

  // Everything behind the egg goes quiet until it closes
  const behind = [...document.body.children].filter((el) => el !== root);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t0 = performance.now();
  const loop = () => {
    draw((performance.now() - t0) / 1000);
    timer = setTimeout(() => requestAnimationFrame(loop), 90);
  };

  const close = () => {
    clearTimeout(timer);
    removeEventListener("keydown", onKey);
    root.remove();
    for (const el of behind) el.removeAttribute("inert");
    document.documentElement.classList.remove("hc-open");
    open = false;
    trigger.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  root.querySelector(".hc-close")!.addEventListener("click", close);

  document.body.append(root);
  dissolve(() => {
    for (const el of behind) el.setAttribute("inert", "");
    document.documentElement.classList.add("hc-open");
    root.hidden = false;
    root.scrollTop = 0;
    root.focus();
    addEventListener("keydown", onKey);
    if (!still()) loop();
  });
}
