// The starter prompt on /build-with-ai, built from what the reader typed.
// Also used by the page's easter egg (./egg/home-cooked.ts).

export type Framework = "html" | "React" | "Vue";

export type App = {
  name: string;
  who: string;
  saves: string;
  shares: string;
  fw: Framework;
  pwa: boolean;
};

export const FIELDS = ["name", "who", "saves", "shares"] as const;

/** Name, who it's for, what each person saves, what they share */
export const IDEAS: [string, string, string, string][] = [
  [
    "Chore wheel",
    "our flat of four",
    "their chores and when they did them",
    "the wheel, with everyone in the flat",
  ],
  [
    "Packing list",
    "our family trip",
    "what they're bringing",
    "the list, with the family",
  ],
  [
    "Choir rota",
    "our choir of 31",
    "the dates they can sing",
    "the rota, with the choir",
  ],
  [
    "Seed swap",
    "the allotment",
    "the seeds they have spare",
    "their spares, with the allotment",
  ],
  [
    "Recipe box",
    "grandma and the grandkids",
    "recipes and photos",
    "each recipe, with the family",
  ],
  [
    "Book club",
    "our book club",
    "notes on what they read",
    "picks and notes, with the club",
  ],
];

/** The fixed part, then the part that describes the reader's app */
export function starterPrompt(app: App): { base: string; mine: string } {
  const html = app.fw === "html";
  const base = [
    ...(html
      ? [
          "Build this in vanilla HTML, CSS and JavaScript, with no build step. Load Bazaar from https://unpkg.com/@bzr/bazaar@1.12.0 (it defines BazaarApp).",
          "Login needs a web address: tell me how to open the app on a local address, not as a double-clicked file.",
          "Use Bazaar for login, data, files and sharing.",
        ]
      : [
          `Build this as a static site (Vite + ${app.fw}).`,
          "Use Bazaar (npm: @bzr/bazaar) for login, data, files and sharing.",
        ]),
    "- Do not add a server, an API route or another database.",
    "- Store each kind of thing in its own collection. It lands in the signed-in user's own database.",
    '- Share only with bzr.permissions.create or share links, never with "anyone" unless I ask.',
    "- After each change, list every permission you created and who it reaches.",
    "Docs: https://www.bzr.dev/docs",
  ];
  const v = (s: string, d: string) => s.trim() || d;
  const mine = [
    "",
    `My app: ${v(app.name, "my app")}, for ${v(app.who, "a few people")}.`,
    `Each person saves ${v(app.saves, "their own things")}.`,
    `They share ${v(app.shares, "nothing yet")}.`,
    ...(app.pwa
      ? [
          "Make it installable on phones (a PWA):",
          html
            ? "- Next to index.html, add manifest.webmanifest, sw.js and two icons (192 and 512 px), and link them from index.html."
            : "- Add a web app manifest with name, short name, theme color and icons (192 and 512 px).",
          "- Add a service worker that caches only the app's own files, so it opens fast from the home screen. Never cache requests to Bazaar.",
          '- Show a small "Add to Home Screen" hint on phones: on iPhone it\'s Share → Add to Home Screen.',
        ]
      : []),
    "Explain what you built in plain words when you're done.",
  ];
  return { base: base.join("\n"), mine: mine.join("\n") };
}
