// Generates README.md and the SVG cards in assets/cards from profile.config.json plus live stats
// (GitHub API and the yust.dev LinkedIn followers API).
// The README is images only: the banner, the stack, projects, hackathons, contributions and a footer row.
// assets/scene is drawn by scripts/make_scene.mjs; assets/projects are the yust.dev link thumbnails.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import satori from "satori";
import * as icons from "simple-icons";
import { DUCK, SCENE } from "./scene_size.mjs";

const cfg = JSON.parse(readFileSync("profile.config.json", "utf8"));
const token = process.env.GITHUB_TOKEN;
async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers: { "user-agent": "profile-gen", ...headers } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}
const gh = (path) => getJson(`https://api.github.com${path}`, token ? { authorization: `Bearer ${token}` } : {});
// A failed source shows "-" instead of breaking the whole profile.
const safe = async (label, fn, fallback) => {
  try {
    return await fn();
  } catch (e) {
    console.warn(`[skip] ${label}: ${e.message}`);
    return fallback;
  }
};
const fmt = (n) => (n == null ? "-" : n >= 10000 ? `${(n / 1000).toFixed(1)}k` : n.toLocaleString("en-US"));
const host = (url) => url.replace(/^\w+:\/\/(www\.)?/, "").replace(/\/$/, "");

// LinkedIn followers from the public profile page: served to link-preview bots with schema.org data
// ("FollowAction" userInteractionCount), so no cookie or API key that can expire. Falls back to the yust.dev API.
async function linkedinFollowers() {
  try {
    const res = await fetch(cfg.linkedinUrl, { headers: { "user-agent": "Twitterbot/1.0", "accept-language": "en-US,en;q=0.9" } });
    const n = (await res.text()).match(/FollowAction"[^}]*?"userInteractionCount":(\d+)/)?.[1];
    if (n) {
      // stats.json is what yust.dev's API reads (LinkedIn blocks Cloudflare, but not GitHub Actions).
      writeFileSync("stats.json", JSON.stringify({ linkedinFollowers: Number(n), updatedAt: new Date().toISOString() }, null, 2) + "\n");
      return Number(n);
    }
    console.warn(`[linkedin] no count in public page (HTTP ${res.status}), using site API`);
  } catch (e) {
    console.warn(`[linkedin] public page failed: ${e.message}, using site API`);
  }
  return (await getJson(cfg.site.followersApi)).followers;
}

const [user, repos, linkedin] = await Promise.all([
  safe("user", () => gh(`/users/${cfg.user}`), {}),
  safe("repos", () => gh(`/users/${cfg.user}/repos?per_page=100`), []),
  safe("linkedin", linkedinFollowers, null),
]);
// Contribution calendar needs a token (GraphQL); without one the card is skipped.
async function graphql(query) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { "user-agent": "profile-gen", authorization: `Bearer ${token}` },
    body: JSON.stringify({ query }),
  });
  const json = await res.json();
  if (!json.data) throw new Error(JSON.stringify(json.errors ?? json));
  return json.data.user.contributionsCollection;
}
const calendar = await safe(
  "contributions",
  async () =>
    (await graphql(`{user(login:"${cfg.user}"){contributionsCollection{contributionCalendar{totalContributions weeks{contributionDays{contributionLevel}}}}}}`))
      .contributionCalendar,
  null,
);
// All-time commits = GitHub's commit contributions summed per year. Unlike commit search, this counts
// private repos and gives the same number with the built-in Actions token as with a personal one.
const commits = await safe(
  "commits",
  async () => {
    const { contributionYears } = await graphql(`{user(login:"${cfg.user}"){contributionsCollection{contributionYears}}}`);
    const years = await Promise.all(
      contributionYears.map((y) =>
        graphql(`{user(login:"${cfg.user}"){contributionsCollection(from:"${y}-01-01T00:00:00Z",to:"${y}-12-31T23:59:59Z"){totalCommitContributions}}}`),
      ),
    );
    return years.reduce((n, c) => n + c.totalCommitContributions, 0);
  },
  null,
);
const stats = [
  ["Commits", commits],
  ["Stars", repos.reduce((n, r) => n + (r.stargazers_count || 0), 0)],
  ["Repos", user.public_repos],
  ["GitHub followers", user.followers],
  ["LinkedIn followers", linkedin],
];

const esc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

// ---- theme (matches yust.dev) ----
const C = { card: "#1a1a1a", line: "#303030", white: "#ffffff", text: "#a1a1aa", dim: "#8b8b93", accent: "#8ea7ad" };
const OUT = "assets/cards";
const font = (f) => readFileSync(`assets/fonts/${f}`);
const fonts = [
  { name: "Geist", data: font("Geist-Regular.ttf"), weight: 400 },
  { name: "Geist", data: font("Geist-SemiBold.ttf"), weight: 600 },
];
const el = (style, children = "") => ({ type: "div", props: { style: { display: "flex", ...style }, children } });
const card = (style, children) =>
  el({ width: "100%", height: "100%", background: C.card, border: `1px solid ${C.line}`, borderRadius: 18, ...style }, children);
const text = (size, color, value, extra = {}) => el({ fontFamily: "Geist", fontSize: size, color, ...extra }, value);
const title = (size, color, value, extra = {}) => text(size, color, value, { fontWeight: 600, letterSpacing: -size / 50, ...extra });

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
// The content hash goes in the filename: raw.githubusercontent.com caches each path for minutes,
// so a changed card needs a new path to show up right away.
async function draw(name, w, h, tree, post = (s) => s) {
  const svg = post(await satori(tree, { width: w, height: h, fonts }));
  const path = `${OUT}/${name}.${createHash("sha1").update(svg).digest("hex").slice(0, 8)}.svg`;
  writeFileSync(path, svg);
  return path;
}

// Header row = one wide card + square icon cards, all the same height so they line up in one row.
const ROW_H = 120;
const header = await draw(
  "header",
  1245,
  ROW_H,
  card({ alignItems: "center", padding: "0 44px" }, [
    title(42, C.white, cfg.name),
    el({ width: 1, height: 44, background: C.line, margin: "0 32px" }),
    text(30, C.text, cfg.greeting),
  ]),
);

const ICONS = {
  linkedin:
    "M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 1 1 0-4.125 2.062 2.062 0 0 1 0 4.125zM7.119 20.452H3.554V9h3.565v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z",
  x: "M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z",
};
const iconSrc = (name, color) =>
  `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="${color}" d="${ICONS[name]}"/></svg>`).toString("base64")}`;
const socialCards = [];
for (const s of cfg.social) {
  socialCards.push(
    await draw(
      `social-${s.icon}`,
      ROW_H,
      ROW_H,
      card({ alignItems: "center", justifyContent: "center" }, [
        { type: "img", props: { src: iconSrc(s.icon, C.white), width: 52, height: 52 } },
      ]),
    ),
  );
}

// A strip of frames side by side, played by sliding it one frame at a time behind a window.
const strip = (file, id, { x, y, w, h, frames, fps, dot }) =>
  `<style>.${id}{image-rendering:pixelated;animation:${id} ${frames / fps}s steps(${frames}) infinite}@keyframes ${id}{to{transform:translateX(-${w * frames}px)}}@media(prefers-reduced-motion:reduce){.${id}{animation:none}}</style>` +
  `<svg x="${x}" y="${y}" width="${w * dot}" height="${h * dot}" viewBox="0 0 ${w} ${h}"><image class="${id}" width="${w * frames}" height="${h}" href="data:image/png;base64,${readFileSync(file).toString("base64")}"/></svg>`;
const HERO = { w: 1200, h: 500, scene: SCENE.rows * SCENE.dot };
const DUCK_CELL = 21;
const hero = await draw(
  "hero",
  HERO.w,
  HERO.h,
  card({ background: "transparent", flexDirection: "column", justifyContent: "space-between" }, [
    el({ flexDirection: "column", justifyContent: "flex-end", height: HERO.scene, padding: "0 56px 52px" }, [
      title(64, C.white, cfg.fullName),
      text(26, "#c4c4cc", cfg.tagline, { marginTop: 14 }),
    ]),
    el(
      { height: HERO.h - HERO.scene, borderTop: `1px solid ${C.line}`, padding: "0 56px", alignItems: "center", justifyContent: "space-between" },
      stats.map(([label, n]) => el({ flexDirection: "column" }, [title(34, C.white, fmt(n)), text(18, C.dim, label, { marginTop: 6 })])),
    ),
  ]),
  (svg) =>
    svg.replace(
      /(<svg[^>]*>)/,
      `$1<defs><clipPath id="round"><rect width="${HERO.w}" height="${HERO.h}" rx="18"/></clipPath></defs><g clip-path="url(#round)"><rect width="${HERO.w}" height="${HERO.h}" fill="${C.card}"/>` +
        strip("assets/scene/nile.png", "nile", { x: 0, y: 0, w: SCENE.cols, h: SCENE.rows, ...SCENE }) +
        strip("assets/scene/duck.png", "duck", { x: 1000, y: HERO.scene - DUCK_CELL * DUCK.dot, w: DUCK_CELL, h: DUCK_CELL, ...DUCK }) +
        "</g>",
    ),
);

// Stack strip: monochrome logos only.
const stack = await draw(
  "stack",
  1200,
  120,
  card({ alignItems: "center", justifyContent: "space-around", padding: "0 40px" }, [
    ...cfg.stack.map((k) => ({
      type: "img",
      props: {
        src: `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="${C.white}" d="${icons[k].path}"/></svg>`).toString("base64")}`,
        width: 44,
        height: 44,
      },
    })),
  ]),
  // each logo brightens in turn, then the row rests
  (svg) => {
    let i = 0;
    return svg
      .replace(/<image /g, () => `<image class="logo" style="animation-delay:${(i++ * 0.35).toFixed(2)}s" `)
      .replace(/(<svg[^>]*>)/, `$1<style>.logo{opacity:.5;animation:lit 4.9s ease-in-out infinite}@keyframes lit{0%,24%,100%{opacity:.5}8%{opacity:1}}</style>`);
  },
);

// Hackathon chips: one image per win so each links to its blog post. Widths must add to < 100% in one row.
// The cup and its metals are the ones on yust.dev/hacks (src/components/trophy.ts).
const MEDAL = {
  1: ["1st", { H: "#fff3b0", W: "#fffbe6", M: "#ffd21f", S: "#f0a30a", D: "#b8690b" }],
  2: ["2nd", { H: "#ffffff", W: "#ffffff", M: "#cfd6de", S: "#9aa5b3", D: "#687282" }],
  3: ["3rd", { H: "#ffd9b0", W: "#ffeedd", M: "#dd8a45", S: "#b3602a", D: "#7c3d1a" }],
};
const CUP = ["..HHHHHHHH..", "MMMWMMMSSDDD", "M.MWMMMSSD.D", "M.MWMMMSSD.D", "MMMWMMMSSDDD", "..MMWMMSSD..", "...MWMSSD...", "....MMSD....", ".....MD.....", ".....MD.....", "...MMMSSD...", "..HMMMMSSD.."];
// A shine crosses each cup in turn
const cup = (metal, x, y, size, order) => {
  const px = [];
  CUP.forEach((row, r) =>
    [...row].forEach((k, c) => {
      if (k === ".") return;
      px.push(`<rect x="${c}" y="${r}" width="1.02" height="1.02" fill="${metal[k]}"/>`);
      px.push(`<rect class="shine" x="${c}" y="${r}" width="1.02" height="1.02" fill="#fff" style="animation-delay:${(order * 0.5 + (c + r) * 0.05).toFixed(2)}s"/>`);
    }),
  );
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 12 12" shape-rendering="crispEdges">${px.join("")}</svg>`;
};

// All wins in one card (separate chips looked like mismatched widgets side by side).
const hackathons = await draw(
  "hackathons",
  1200,
  150,
  card(
    { alignItems: "center" },
    cfg.hackathons.map((hk) =>
      el({ width: 288, paddingLeft: 104, flexDirection: "column" }, [
        title(21, C.white, hk.event, { whiteSpace: "nowrap" }),
        text(17, C.text, `${MEDAL[hk.place][0]} place, ${hk.project}`, { marginTop: 6 }),
      ]),
    ),
  ),
  (svg) =>
    svg.replace(
      /<\/svg>$/,
      `<style>.shine{opacity:0;animation:shine 6s linear infinite}@keyframes shine{0%,6%,100%{opacity:0}3%{opacity:.75}}@media(prefers-reduced-motion:reduce){.shine{animation:none}}</style>${cfg.hackathons
        .map((hk, i) => cup(MEDAL[hk.place][1], 32 + i * 288, 49, 52, i))
        .join("")}</svg>`,
    ),
);

// Contribution heatmap in the night Nile tones instead of GitHub green.
const LEVEL = { NONE: "#262626", FIRST_QUARTILE: "#304550", SECOND_QUARTILE: "#45606c", THIRD_QUARTILE: "#8ea7ad", FOURTH_QUARTILE: "#dfeaeb" };
let contrib = null;
if (calendar) {
  const weeks = calendar.weeks.slice(-53);
  const CELL = 17;
  const PADX = 52;
  const TOP = 100; // padding 40 + header 40 + gap 20
  const STEP_X = (1200 - 2 * PADX - CELL) / (weeks.length - 1);
  const STEP_Y = 20.6;
  const GRID_H = Math.ceil(6 * STEP_Y + CELL);
  const cells = [];
  weeks.forEach((w, wi) => {
    const offset = wi === 0 ? 7 - w.contributionDays.length : 0; // first week may start mid-week
    w.contributionDays.forEach((d, di) => {
      const x = (PADX + wi * STEP_X).toFixed(1);
      const y = (TOP + (di + offset) * STEP_Y).toFixed(1);
      cells.push(`<rect class="c" x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="2" fill="${LEVEL[d.contributionLevel]}" style="animation-delay:${(wi * 0.03 + di * 0.02).toFixed(2)}s"/>`);
    });
  });
  // A wave sweeps across every 5s. Cells start visible, so the grid is never blank.
  const style = `<style>.c{transform-box:fill-box;transform-origin:center;animation:wave 5s ease-in-out 1s infinite}@keyframes wave{0%,14%,100%{opacity:1;transform:scale(1)}6%{opacity:.35;transform:scale(.72)}}@media(prefers-reduced-motion:reduce){.c{animation:none}}</style>`;
  contrib = await draw(
    "contributions",
    1200,
    TOP + GRID_H + 40,
    card({ flexDirection: "column", padding: `40px ${PADX}px` }, [
      el({ height: 40, justifyContent: "space-between", alignItems: "center" }, [
        el({ alignItems: "baseline" }, [
          title(32, C.white, calendar.totalContributions.toLocaleString("en-US")),
          text(20, C.dim, "contributions in the last year", { marginLeft: 16 }),
        ]),
        el({ alignItems: "center" }, [
          text(16, C.dim, "less", { marginRight: 8 }),
          ...Object.values(LEVEL).map((c) => el({ width: 13, height: 13, borderRadius: 2, background: c, marginRight: 4 })),
          text(16, C.dim, "more", { marginLeft: 4 }),
        ]),
      ]),
    ]),
    (svg) => svg.replace(/<\/svg>$/, `${style}${cells.join("")}</svg>`),
  );
}

// ---- readme ----
// No scroll trigger is possible: GitHub strips loading="lazy" and runs no JS, so card animations loop instead.
const img = (src, alt, attrs = 'width="100%"') => `<img src="${src}" ${attrs} alt="${esc(alt)}" />`;
const link = (href, inner) => `<a href="${href}">${inner}</a>`;
const block = (lines) => ['<p align="center">', ...lines, "</p>", ""];

const md = [
  "<!-- Generated by scripts/gen_profile.mjs. Edit profile.config.json instead. -->",
  "",
  ...block([img(hero, `${cfg.fullName}, ${cfg.tagline}. ${stats.map(([l, n]) => `${fmt(n)} ${l.toLowerCase()}`).join(", ")}`)]),
  ...block([img(stack, `Stack: ${cfg.stack.map((k) => icons[k].title).join(", ")}`)]),
  // Two per row, no whitespace between them or they stop fitting side by side
  ...block([cfg.projects.map((p) => link(p.url, img(p.image, p.alt, 'width="50%"'))).join("")]),
  ...block([
    link(
      `${cfg.site.url}/hacks`,
      img(hackathons, `Hackathons: ${cfg.hackathons.map((hk) => `${MEDAL[hk.place][0]} place at ${hk.event} with ${hk.project}`).join("; ")}`),
    ),
  ]),
  ...(contrib ? block([img(contrib, `${calendar.totalContributions} contributions in the last year`)]) : []),
  // no whitespace between the header images, or the row wraps
  ...block([
    link(cfg.site.url, img(header, `${cfg.greeting}. Find me on LinkedIn and X.`, 'width="83%"')) +
      cfg.social.map((s, i) => link(s.url, img(socialCards[i], s.label, 'width="8%"'))).join(""),
  ]),
];
writeFileSync("README.md", md.join("\n"));
