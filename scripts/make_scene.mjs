// Draws the banner's two picture strips and the project cards from the yust.dev trailer code: the night Nile and the duck.
// Only needed after changing the scene, and only runs next to the yust.dev folders:
//   node scripts/make_scene.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const source = new URL("../../output/trailer/source/src/", import.meta.url);
const { BAYER, river } = await import(new URL("sky-scenes.ts", source));
const { ANIM, tuftSvg } = await import(new URL("tuft.ts", source));
const { SCENE, DUCK } = await import("./scene_size.mjs");
const TONE = ["#1a1a1a", "#1f252a", "#25303a", "#304550", "#45606c", "#658089", "#8ea7ad", "#b7cacd", "#dfeaeb"].map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
mkdirSync("assets/scene", { recursive: true });

const { cols, rows, frames, fps } = SCENE;
const UNIT = 1920 / cols, TOP = 210, WATER = 700; // the part of the trailer's frame that is shown
const pixels = Buffer.alloc(cols * frames * rows * 3);
for (let f = 0; f < frames; f++)
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const sx = c * UNIT, sy = TOP + r * UNIT;
      let light = river(sx, sy, sy - WATER, 6900, 1, 20 + f / fps, 0);
      // Darker behind the words
      const far = Math.min(1, Math.max(0, (sx - 760) / 520));
      light *= 0.42 + 0.58 * far * far * (3 - 2 * far);
      const tone = TONE[Math.max(0, Math.min(8, Math.floor(light * 8 + BAYER[((r & 7) << 3) + (c & 7)])))];
      pixels.set(tone, (r * cols * frames + f * cols + c) * 3);
    }
execFileSync("convert", ["-size", `${cols * frames}x${rows}`, "-depth", "8", "rgb:-", "-colors", "9", "-define", "png:exclude-chunks=date,time", "PNG8:assets/scene/nile.png"], { input: pixels });

// Stands, looks around, stands, waves
const at = (name, i) => ANIM[name][i % ANIM[name].length];
const cells = Array.from({ length: DUCK.frames }, (_, i) =>
  i < 20 ? at("idle", i) : i < 20 + ANIM.look.length ? ANIM.look[i - 20] : i >= DUCK.frames - ANIM.wave.length ? ANIM.wave[i - DUCK.frames + ANIM.wave.length] : at("idle", i));
const size = tuftSvg(cells[0]).match(/viewBox="([^"]+)"/)[1].split(" ").map(Number);
const inner = cells.map((c, i) => `<g transform="translate(${i * size[2] - size[0]} ${-size[1]})">${tuftSvg(c).replace(/^<svg[^>]*>|<\/svg>$/g, "")}</g>`).join("");
execFileSync("convert", ["-background", "none", "svg:-", "-define", "png:exclude-chunks=date,time", "assets/scene/duck.png"], {
  input: `<svg xmlns="http://www.w3.org/2000/svg" width="${size[2] * cells.length}" height="${size[3]}" viewBox="0 0 ${size[2] * cells.length} ${size[3]}" shape-rendering="crispEdges">${inner}</svg>`,
});
console.log("duck cell", size, "wave", ANIM.wave.length, "look", ANIM.look.length);

// Project cards: the yust.dev link thumbnails with round corners. The gaps are part of the
// pictures (right of the left card, left of the right card, under the first row), so two always fit a row.
const { projects } = JSON.parse(readFileSync("profile.config.json", "utf8"));
mkdirSync("assets/projects", { recursive: true });
projects.forEach((project, i) => {
  const slug = project.url.split("/").pop();
  const thumbnail = new URL(`../../yust.dev/public/static/images/og/projects/${slug}.jpg`, import.meta.url).pathname;
  const mask = "roundrectangle 0,0 1199,629 26,26";
  execFileSync("convert", [
    thumbnail, "(", "-size", "1200x630", "xc:black", "-fill", "white", "-draw", mask, ")", "-alpha", "off", "-compose", "CopyOpacity", "-composite",
    "-compose", "over", "-background", "none", "-gravity", i % 2 ? "NorthEast" : "NorthWest", "-extent", `1222x${i < 2 ? 660 : 630}`, "-quality", "88", project.image,
  ]);
});
