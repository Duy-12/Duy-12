import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import subsetFont from "subset-font";
import * as simpleIcons from "simple-icons";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const profileDir = path.join(root, "profile");
const cardsDir = path.join(profileDir, "cards");
const config = JSON.parse(await readFile(path.join(profileDir, "config.json"), "utf8"));
const dataPath = path.join(profileDir, "data", "github.json");
const palette = {
  light: {
    card: "#FBF3EC",
    border: "#EAD3CC",
    text: "#1E0B0C",
    secondary: "#7A5E5A",
    empty: "#F1E2DD",
    levels: ["#F1E2DD", "#F7C6BF", "#F08A80", "#E1141A", "#9A0B10"],
    face: ["#9A0B10", "#7C090E", "#E1141A", "#F08A80", "#F7C6BF", "#FCE2DA", "#FFF2E9"]
  },
  dark: {
    card: "#140A0B",
    border: "#2E1A1C",
    text: "#FBF3EC",
    secondary: "#A98F8B",
    empty: "#24100F",
    levels: ["#24100F", "#5A0D12", "#9A1218", "#E1141A", "#FF5A5E"],
    face: ["#24100F", "#3B0C10", "#5A0D12", "#9A1218", "#E1141A", "#FF5A5E", "#FFACA0"]
  }
};

const exampleStats = { commits: 128, pullRequests: 8, issues: 5, stars: 24, repositories: 4, followers: 12 };
const exampleLanguages = [
  { name: "JavaScript", size: 42, color: "#f1e05a" },
  { name: "TypeScript", size: 26, color: "#3178c6" },
  { name: "HTML", size: 18, color: "#e34c26" },
  { name: "CSS", size: 14, color: "#563d7c" }
];

let githubData = null;
try {
  githubData = JSON.parse(await readFile(dataPath, "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const isSample = !githubData;
const stats = githubData?.stats ?? exampleStats;
const languages = (githubData?.languages?.length ? githubData.languages : exampleLanguages)
  .slice(0, 10)
  .map((language) => ({ ...language, size: Number(language.size) || 0 }));
const calendarDays = githubData?.calendar?.days?.length
  ? githubData.calendar.days
  : makeExampleCalendar();
const contributionTotal = githubData?.calendar?.total
  ?? calendarDays.reduce((total, day) => total + day.contributionCount, 0);
const streaks = findStreaks(calendarDays);

const headerName = config.name.trim().replace(/\s+/g, " ");
if (!/^[A-Za-z]+(?: [A-Za-z]+)*$/.test(headerName) || headerName.length > 14) {
  throw new Error("profile/config.json name must use letters and spaces and fit in 14 characters for the pixel header.");
}
if (!Array.isArray(config.stack) || config.stack.length > 16) {
  throw new Error("profile/config.json stack must contain no more than 16 tools.");
}
if (!Array.isArray(config.projects) || config.projects.length !== 4) {
  throw new Error("profile/config.json must contain exactly four projects.");
}
if (!Array.isArray(config.links) || config.links.length !== 4) {
  throw new Error("profile/config.json must contain exactly four links.");
}

await mkdir(cardsDir, { recursive: true });
const fontSources = [
  {
    file: "jetbrains-mono-latin-400-normal.woff2",
    range: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
    includes: isLatinCodePoint
  },
  {
    file: "jetbrains-mono-latin-ext-400-normal.woff2",
    range: "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF",
    includes: (codePoint) => isLatinExtCodePoint(codePoint) && !isVietnameseCodePoint(codePoint)
  },
  {
    file: "jetbrains-mono-vietnamese-400-normal.woff2",
    range: "U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB",
    includes: isVietnameseCodePoint
  }
].map((font) => ({
  ...font,
  buffer: null
}));
for (const font of fontSources) {
  font.buffer = await readFile(path.join(root, "node_modules", "@fontsource", "jetbrains-mono", "files", font.file));
}

async function writeCard(name, width, height, draw) {
  for (const theme of ["light", "dark"]) {
    const ctx = createContext(theme);
    const inner = draw(ctx);
    const usesSampleData = isSample && ["stats", "languages", "streak"].includes(name);
    const sample = usesSampleData ? ctx.tx("SAMPLE DATA", width - 34, 34, { size: 10, fill: ctx.colors.secondary, anchor: "end" }) : "";
    const fontText = [...new Set(ctx.text.join(""))];
    const embeddedFonts = [];
    for (const source of fontSources) {
      const characters = fontText.filter((character) => source.includes(character.codePointAt(0))).join("");
      if (!characters) continue;
      const font = await subsetFont(source.buffer, characters, { targetFormat: "woff2" });
      embeddedFonts.push(`@font-face{font-family:JetBrains;src:url(data:font/woff2;base64,${font.toString("base64")}) format('woff2');font-weight:400;unicode-range:${source.range}}`);
    }
    const svg = wrapSvg(width, height, inner, embeddedFonts.join(""), ctx, sample);
    const output = path.join(cardsDir, `${name}-${theme}.svg`);
    await writeFile(output, svg);
    await sharp(Buffer.from(svg)).metadata();
  }
}

function createContext(theme) {
  const colors = palette[theme];
  const text = [];
  const tx = (value, x, y, options = {}) => {
    const content = String(value);
    text.push(content);
    const size = options.size ?? 16;
    const fill = options.fill ?? colors.text;
    const weight = options.weight ?? 400;
    const anchor = options.anchor ?? "start";
    const className = options.className ?? "label";
    return `<text class="${className}" x="${x}" y="${y}" fill="${fill}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${escapeXml(content)}</text>`;
  };
  return { theme, colors, text, tx };
}

function wrapSvg(width, height, inner, fontFaces, ctx, sample) {
  const c = ctx.colors;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">
<style>
${fontFaces}
text{font-family:JetBrains,monospace}
.tile,.pixel,.bar{opacity:1;animation:build 12s ease-in-out infinite}
.face-pixel{opacity:1;animation:face-in 12s ease-in-out infinite both}
.flip{opacity:1;transform-box:fill-box;transform-origin:center;animation:flip 12s ease-in-out infinite}
.stat-block{opacity:1;animation:stat-drop 12s cubic-bezier(.2,.8,.2,1) infinite both}
.stat-number{opacity:1;animation:stat-number 12s ease-out infinite both}
.sweep{opacity:0;animation:sweep 12s ease-in-out infinite}
.streak-day{animation:streak 12s ease-in-out infinite}
@keyframes build{0%,2%{opacity:0}27%,88%{opacity:1}96%,100%{opacity:0}}
@keyframes face-in{0%,2%{opacity:0}27%,88%{opacity:1}96%,100%{opacity:0}}
@keyframes flip{0%,3%{opacity:0;transform:rotateY(90deg)}14%{opacity:1;transform:rotateY(0)}88%{opacity:1;transform:rotateY(0)}96%,100%{opacity:0;transform:rotateY(90deg)}}
@keyframes stat-drop{0%,2%{opacity:0;transform:translateY(-28px)}4%{opacity:1;transform:translateY(0)}88%{opacity:1;transform:translateY(0)}96%,100%{opacity:0;transform:translateY(10px)}}
@keyframes stat-number{0%,2%{opacity:0;transform:translateY(-6px)}4%{opacity:1;transform:translateY(0)}88%{opacity:1;transform:translateY(0)}96%,100%{opacity:0;transform:translateY(8px)}}
@keyframes sweep{0%,42%{transform:translateX(0);opacity:0}43%{transform:translateX(0);opacity:.45}57%{transform:translateX(660px);opacity:.45}61%,100%{transform:translateX(660px);opacity:0}}
@keyframes streak{0%,40%{opacity:0}70%,82%{opacity:1}92%,100%{opacity:0}}
@media(prefers-reduced-motion:reduce){.tile,.pixel,.face-pixel,.bar,.flip,.stat-block,.stat-number,.streak-day{animation:none!important;opacity:1!important;transform:none!important}}
</style>
<rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="18" fill="${c.card}" stroke="${c.border}" stroke-width="2"/>
${sample}
${inner}
</svg>`;
}

function title(ctx, value, y = 42) {
  return ctx.tx(value, 34, y, { size: 13, fill: ctx.colors.secondary });
}

function tile(ctx, x, y, size, color, delay = 0, className = "tile", radius = 3) {
  return `<rect class="${className}" style="animation-delay:${delay}ms" x="${x}" y="${y}" width="${size}" height="${size}" rx="${radius}" fill="${color}"/>`;
}

function iconMarkup(iconName, x, y, size, color, label = "") {
  const icon = iconName ? simpleIcons[iconName] : null;
  if (!icon?.path) {
    const normalizedLabel = label.toLowerCase();
    if (normalizedLabel === "java") {
      return `<g transform="translate(${x} ${y})" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2.5c-1.7 1.2 2.1 2 .4 3.5S11.2 8.2 9.8 9m5.1-6.5c-1.7 1.2 2.1 2 .4 3.5s1.8 2.2.4 3.5"/><path d="M4 11h15l-1.2 8.5H5.2L4 11zm15 1h1a2 2 0 0 1 0 4h-1.6M4.5 22h15"/></g>`;
    }
    if (normalizedLabel.includes("email")) {
      return `<g transform="translate(${x} ${y})" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="${size - 4}" height="${size - 10}" rx="3"/><path d="m3 7 12 9L27 7"/></g>`;
    }
    if (normalizedLabel.includes("linkedin")) {
      return `<g transform="translate(${x} ${y})" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="${size - 4}" height="${size - 4}" rx="5"/><circle cx="9" cy="10" r="1" fill="${color}" stroke="none"/><path d="M9 13v7m6-7v7m0-4c0-4 6-4 6 0v4"/></g>`;
    }
    return `<g transform="translate(${x} ${y})" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="${size - 4}" height="${size - 4}" rx="5"/><path d="M${size * 0.28} ${size * 0.52}h${size * 0.44}M${size * 0.5} ${size * 0.3}v${size * 0.44}"/></g>`;
  }
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path fill="${color}" d="${icon.path}"/></svg>`;
}

const facePixels = await makeFacePixels();

await writeCard("header", 1280, 420, (ctx) => {
  const { colors, tx } = ctx;
  const parts = [title(ctx, "PROFILE / 01 — HELLO")];
  parts.push(`<rect x="30" y="62" width="340" height="340" fill="none" stroke="${colors.border}" stroke-width="2"/>`);
  const cell = 7;
  const gap = 1;
  for (let i = 0; i < facePixels.length; i++) {
    const col = i % 40;
    const row = Math.floor(i / 40);
    const shade = facePixels[i];
    parts.push(tile(ctx, 40 + col * (cell + gap), 72 + row * (cell + gap), cell, shade === null ? colors.card : colors.face[shade], (row + col) * 12, "face-pixel", 2));
  }
  const glyphs = namePixels(headerName.toUpperCase());
  const pixelSize = 8;
  const pitch = 10;
  const advance = 52;
  const startX = 510;
  const startY = 103;
  let order = 0;
  for (let index = 0; index < glyphs.length; index++) {
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        const x = startX + index * advance + col * pitch;
        const y = startY + row * pitch;
        const isLetterPixel = glyphs[index][row][col] === "1";
        if (isLetterPixel) {
          parts.push(tile(ctx, x, y, pixelSize, colors.levels[4], order * 5, "pixel", 2));
          order++;
        }
      }
    }
  }
  parts.push(`<rect class="sweep" x="510" y="90" width="100" height="105" fill="url(#sweep)" opacity="0"/>`);
  parts.push(`<defs><linearGradient id="sweep"><stop offset="0" stop-color="${colors.card}" stop-opacity="0"/><stop offset=".5" stop-color="${colors.text}" stop-opacity=".2"/><stop offset="1" stop-color="${colors.card}" stop-opacity="0"/></linearGradient></defs>`);
  parts.push(tx(config.role, 510, 246, { size: 18 }));
  parts.push(tx(config.location, 510, 286, { size: 15, fill: colors.secondary }));
  parts.push(tx(`github.com/${config.username}`, 510, 354, { size: 13, fill: colors.secondary }));
  return parts.join("");
});

await writeCard("about", 1280, 350, (ctx) => {
  const parts = [title(ctx, "PROFILE / 02 — git log --graph")];
  const items = config.about.slice(0, 4);
  parts.push(`<path d="M54 91v${Math.max(1, items.length - 1) * 61}" fill="none" stroke="${ctx.colors.levels[3]}" stroke-width="2" stroke-dasharray="4 5" class="bar"/>`);
  items.forEach((item, index) => {
    const y = 105 + index * 61;
    const hash = createHash("sha1").update(item.message).digest("hex").slice(0, 7);
    parts.push(tile(ctx, 48, y - 8, 12, ctx.colors.levels[index + 1], index * 110, "pixel", 3));
    parts.push(ctx.tx(index === 0 ? "(HEAD -> main)" : "commit", 80, y, { size: 12, fill: ctx.colors.secondary }));
    parts.push(ctx.tx(hash, 218, y, { size: 12, fill: ctx.colors.levels[3] }));
    parts.push(ctx.tx(item.message, 330, y, { size: 15 }));
    parts.push(ctx.tx(item.date, 1170, y, { size: 12, fill: ctx.colors.secondary, anchor: "end" }));
  });
  return parts.join("");
});

await writeCard("stack", 1280, 340, (ctx) => {
  const parts = [title(ctx, "PROFILE / 03 — STACK")];
  const tools = config.stack;
  if (tools.length === 0) parts.push(ctx.tx("Add tools in profile/config.json", 42, 115, { size: 16, fill: ctx.colors.secondary }));
  tools.forEach((tool, index) => {
    const col = index % 8;
    const row = Math.floor(index / 8);
    const x = 40 + col * 150;
    const y = 76 + row * 116;
    parts.push(`<rect class="flip" style="animation-delay:${index * 105}ms" x="${x}" y="${y}" width="136" height="96" rx="12" fill="${ctx.colors.empty}" stroke="${ctx.colors.border}"/>`);
    const iconColor = tool.name.toLowerCase() === "java" ? ctx.colors.levels[3] : ctx.colors.levels[(index % 4) + 1];
    parts.push(iconMarkup(tool.icon, x + 54, y + 14, 28, iconColor, tool.name));
    parts.push(ctx.tx(tool.name, x + 68, y + 72, { size: 13, anchor: "middle" }));
    for (let j = 0; j < 5; j++) parts.push(tile(ctx, x + 32 + j * 16, y + 82, 7, ctx.colors.levels[(j + index) % 5], index * 100 + j * 14, "pixel", 2));
  });
  return parts.join("");
});

await writeCard("stats", 630, 330, (ctx) => {
  const parts = [title(ctx, "PROFILE / 04 — ACTIVITY")];
  const fields = [
    ["COMMITS", stats.commits],
    ["PULL REQUESTS", stats.pullRequests],
    ["ISSUES", stats.issues],
    ["STARS", stats.stars],
    ["REPOSITORIES", stats.repositories]
  ];
  const max = Math.max(1, ...fields.map(([, value]) => Number(value) || 0));
  const baseY = 266;
  const barWidth = 58;
  const blockHeight = 14;
  const blockPitch = 17;
  fields.forEach(([label, count], index) => {
    const x = 40 + index * 116;
    const value = Number(count) || 0;
    const blocks = value > 0 ? Math.max(1, Math.ceil(Math.log1p(value) / Math.log1p(max) * 8)) : 0;
    const columnDelay = index * 300;
    const numberDelay = columnDelay + blocks * 130;
    parts.push(`<text class="stat-number" style="animation-delay:${numberDelay}ms" x="${x + barWidth / 2}" y="${baseY - blocks * blockPitch - 15}" fill="${ctx.colors.text}" font-size="13" font-weight="400" text-anchor="middle">${escapeXml(formatNumber(count))}</text>`);
    for (let level = 0; level < blocks; level++) {
      const y = baseY - (level + 1) * blockPitch;
      const fill = ctx.colors.levels[Math.min(4, Math.floor(level / 2) + 1)];
      const delay = columnDelay + (blocks - level - 1) * 130;
      parts.push(`<rect class="stat-block" style="animation-delay:${delay}ms" x="${x}" y="${y}" width="${barWidth}" height="${blockHeight}" rx="3" fill="${fill}"/>`);
    }
    parts.push(ctx.tx(label, x + barWidth / 2, baseY + 24, { size: 8, fill: ctx.colors.secondary, anchor: "middle" }));
  });
  parts.push(ctx.tx("LOG-SCALE TOWERS", 42, 314, { size: 9, fill: ctx.colors.secondary }));
  return parts.join("");
});

await writeCard("languages", 630, 330, (ctx) => {
  const parts = [title(ctx, "PROFILE / 05 — LANGUAGES")];
  const total = languages.reduce((sum, item) => sum + item.size, 0);
  const allocations = total ? percentageAllocations(languages, total) : [];
  const colors = languages.map((_, index) => ctx.colors.levels[(index % 4) + 1]);
  const queue = allocations.flatMap((amount, languageIndex) => Array(amount).fill(languageIndex));
  while (queue.length < 100) queue.push(0);
  queue.length = Math.min(100, queue.length);
  for (let i = 0; i < 100; i++) {
    const x = 38 + (i % 10) * 21;
    const y = 74 + Math.floor(i / 10) * 21;
    parts.push(tile(ctx, x, y, 16, colors[queue[i]] ?? ctx.colors.empty, i * 7, "pixel", 3));
  }
  const shown = languages.slice(0, 10);
  shown.forEach((language, index) => {
    const y = 82 + index * 22;
    parts.push(`<rect x="280" y="${y - 9}" width="9" height="9" rx="3" fill="${colors[index]}"/>`);
    const percent = total ? Math.round(language.size / total * 100) : 0;
    parts.push(ctx.tx(language.name, 300, y, { size: 10 }));
    parts.push(ctx.tx(`${percent}%`, 580, y, { size: 10, fill: ctx.colors.secondary, anchor: "end" }));
  });
  parts.push(ctx.tx("100 SQUARES · 1% EACH", 38, 302, { size: 9, fill: ctx.colors.secondary }));
  return parts.join("");
});

await writeCard("streak", 1280, 370, (ctx) => {
  const parts = [title(ctx, "PROFILE / 06 — CONTRIBUTIONS")];
  const dates = calendarDays.map((day) => ({ ...day, dateObject: new Date(`${day.date}T00:00:00Z`) }));
  const start = new Date(dates[0].dateObject);
  start.setUTCDate(start.getUTCDate() - start.getUTCDay());
  const longestDates = new Set(streaks.longestDays.map((day) => day.date));
  const maxCount = Math.max(1, ...dates.map((day) => day.contributionCount));
  const cell = 10;
  const gap = 3;
  dates.forEach((day, index) => {
    const week = Math.floor((day.dateObject - start) / (7 * 24 * 60 * 60 * 1000));
    const weekday = day.dateObject.getUTCDay();
    const level = day.contributionCount === 0 ? 0 : Math.min(4, Math.ceil(day.contributionCount / maxCount * 4));
    const isStreak = longestDates.has(day.date);
    const cls = isStreak ? "streak-day" : "pixel";
    parts.push(tile(ctx, 42 + week * (cell + gap), 91 + weekday * (cell + gap), cell, ctx.colors.levels[level], isStreak ? 1000 + index * 22 : index * 2, cls, 2));
  });
  parts.push(ctx.tx("LESS", 42, 232, { size: 9, fill: ctx.colors.secondary }));
  for (let i = 0; i < 5; i++) parts.push(`<rect x="${78 + i * 18}" y="222" width="12" height="12" rx="2" fill="${ctx.colors.levels[i]}"/>`);
  parts.push(ctx.tx("MORE", 177, 232, { size: 9, fill: ctx.colors.secondary }));
  const longestRange = streaks.longestDays.length
    ? `${shortDate(streaks.longestDays[0].date)} – ${shortDate(streaks.longestDays.at(-1).date)}`
    : "—";
  const currentRange = streaks.currentDays.length
    ? `${shortDate(streaks.currentDays[0].date)} – ${shortDate(streaks.currentDays.at(-1).date)}`
    : "—";
  const metrics = [
    ["TOTAL CONTRIBUTIONS", formatNumber(contributionTotal)],
    ["CURRENT STREAK", `${streaks.currentDays.length} days`],
    ["CURRENT DATES", currentRange],
    ["LONGEST STREAK", `${streaks.longestDays.length} days`],
    ["LONGEST DATES", longestRange]
  ];
  metrics.forEach(([label, value], index) => {
    const y = 102 + index * 43;
    parts.push(ctx.tx(label, 850, y, { size: 10, fill: ctx.colors.secondary }));
    parts.push(ctx.tx(value, 1205, y, { size: 15, anchor: "end" }));
  });
  return parts.join("");
});

await writeCard("project-heading", 1280, 104, (ctx) => [
  title(ctx, "PROFILE / 07 — SELECTED PROJECTS", 45),
  ctx.tx("Things built with curiosity.", 34, 79, { size: 15, fill: ctx.colors.text })
].join(""));

for (let index = 0; index < config.projects.length; index++) {
  const project = config.projects[index];
  await writeCard(`project-${index + 1}`, 630, 250, (ctx) => {
    const parts = [title(ctx, `PROJECT / 0${index + 1}`)];
    parts.push(ctx.tx(project.name, 38, 91, { size: 20 }));
    parts.push(ctx.tx(project.description, 38, 127, { size: 12, fill: ctx.colors.secondary }));
    parts.push(`<circle cx="45" cy="173" r="5" fill="${ctx.colors.levels[(index % 4) + 1]}"/>`);
    parts.push(ctx.tx(project.language, 60, 178, { size: 11, fill: ctx.colors.secondary }));
    project.tags.slice(0, 3).forEach((tag, tagIndex) => {
      const x = 38 + tagIndex * 142;
      parts.push(`<rect x="${x}" y="196" width="128" height="29" rx="8" fill="${ctx.colors.empty}" stroke="${ctx.colors.border}"/>`);
      parts.push(ctx.tx(tag, x + 64, 215, { size: 10, fill: ctx.colors.secondary, anchor: "middle" }));
    });
    return parts.join("");
  });
}

for (let index = 0; index < config.links.length; index++) {
  const link = config.links[index];
  await writeCard(`link-${index + 1}`, 292, 96, (ctx) => [
    `<rect class="flip" style="animation-delay:${index * 130}ms" x="2" y="2" width="288" height="92" rx="14" fill="${ctx.colors.card}" stroke="${ctx.colors.border}" stroke-width="2"/>`,
    iconMarkup(link.icon, 26, 32, 30, ctx.colors.levels[(index % 4) + 1], link.name),
    ctx.tx(link.name, 75, 57, { size: 15 }),
    ctx.tx("OPEN LINK", 266, 57, { size: 9, fill: ctx.colors.secondary, anchor: "end" })
  ].join(""));
}

await writeCard("footer", 1280, 138, (ctx) => {
  const parts = [
    ctx.tx("$ git push origin main", 38, 44, { size: 14 }),
    ctx.tx("Everything up-to-date", 38, 118, { size: 14, fill: ctx.colors.secondary })
  ];
  for (let i = 0; i < 36; i++) {
    const x = 38 + i * 33;
    parts.push(tile(ctx, x, 67, 25, ctx.colors.levels[Math.min(4, Math.floor(i / 8) + 1)], i * 48, "bar", 4));
  }
  return parts.join("");
});

await writeReadme();
await writePreview();
console.log(`Rendered ${await countSvgCards()} light/dark SVG cards, README.md, and profile/preview.html.`);

async function makeFacePixels() {
  const imagePath = path.resolve(root, config.avatar);
  const metadata = await sharp(imagePath).metadata();
  const size = Math.floor(Math.min(metadata.width, metadata.height) * 0.66);
  const left = Math.floor((metadata.width - size) / 2);
  const top = Math.max(0, Math.min(metadata.height - size, Math.floor(metadata.height * 0.17)));
  const { data, info } = await sharp(imagePath)
    .extract({ left, top, width: size, height: size })
    .resize(40, 40, { fit: "cover", position: "attention" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const candidates = new Uint8Array(info.width * info.height);
  const backgroundMask = new Uint8Array(info.width * info.height);
  const queue = [];
  for (let i = 0; i < candidates.length; i++) {
    const r = data[i * info.channels];
    const g = data[i * info.channels + 1];
    const b = data[i * info.channels + 2];
    const nearWhite = Math.min(r, g, b) > 242 && Math.max(r, g, b) - Math.min(r, g, b) < 12;
    candidates[i] = nearWhite || (g > r * 1.2 && g > b * 0.8) || (b > r * 1.2 && g > r * 1.08) ? 1 : 0;
  }
  const addBackground = (index) => {
    if (candidates[index] && !backgroundMask[index]) {
      backgroundMask[index] = 1;
      queue.push(index);
    }
  };
  for (let x = 0; x < info.width; x++) {
    addBackground(x);
    addBackground((info.height - 1) * info.width + x);
  }
  for (let y = 0; y < info.height; y++) {
    addBackground(y * info.width);
    addBackground(y * info.width + info.width - 1);
  }
  for (let index = 0; index < queue.length; index++) {
    const pixel = queue[index];
    const x = pixel % info.width;
    const y = Math.floor(pixel / info.width);
    if (x > 0) addBackground(pixel - 1);
    if (x + 1 < info.width) addBackground(pixel + 1);
    if (y > 0) addBackground(pixel - info.width);
    if (y + 1 < info.height) addBackground(pixel + info.width);
  }
  const result = [];
  for (let i = 0; i < info.width * info.height; i++) {
    const r = data[i * info.channels];
    const g = data[i * info.channels + 1];
    const b = data[i * info.channels + 2];
    const x = i % 40;
    const y = Math.floor(i / 40);
    const ellipse = ((x - 19.5) / 20) ** 2 + ((y - 20) / 21) ** 2;
    if (ellipse > 1 || backgroundMask[i]) {
      result.push(null);
    } else {
      const luminance = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
      result.push(Math.max(0, Math.min(6, Math.floor(luminance * 7))));
    }
  }
  return result;
}

function makeExampleCalendar() {
  const days = [];
  const today = new Date();
  for (let offset = 364; offset >= 0; offset--) {
    const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - offset));
    const seed = date.getUTCDate();
    const dayOfWeek = date.getUTCDay();
    const contributionCount = (seed * 7 + dayOfWeek * 11) % 9 < 4 ? (seed + dayOfWeek) % 7 + 1 : 0;
    days.push({ date: date.toISOString().slice(0, 10), contributionCount });
  }
  days.at(-4).contributionCount = 0;
  days.at(-3).contributionCount = 2;
  days.at(-2).contributionCount = 3;
  days.at(-1).contributionCount = 1;
  return days;
}

function findStreaks(days) {
  let best = [];
  let current = [];
  for (const day of days) {
    if (day.contributionCount > 0) {
      current.push(day);
      if (current.length > best.length) best = [...current];
    } else {
      current = [];
    }
  }
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const lastDate = days.at(-1)?.date;
  let currentDays = [];
  if (lastDate === today || lastDate === yesterday) {
    let index = days.length - 1;
    if (days[index]?.date === today && days[index].contributionCount === 0) index--;
    while (index >= 0 && days[index].contributionCount > 0) currentDays.unshift(days[index--]);
  }
  return { longestDays: best, currentDays };
}

function percentageAllocations(items, total) {
  const exact = items.map((item) => item.size / total * 100);
  const allocation = exact.map(Math.floor);
  let remaining = 100 - allocation.reduce((sum, value) => sum + value, 0);
  const order = exact.map((value, index) => ({ fraction: value - allocation[index], index }))
    .sort((a, b) => b.fraction - a.fraction);
  for (let i = 0; i < remaining; i++) allocation[order[i % order.length].index]++;
  return allocation;
}

function namePixels(name) {
  const glyphs = {
    A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
    C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
    G: ["01111", "10000", "10000", "10111", "10001", "10001", "01111"],
    H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    J: ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
    K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
    L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
    N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
    R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
    W: ["10001", "10001", "10001", "10101", "10101", "10101", "01010"],
    X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
    Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
    Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"]
  };
  return [...name].map((letter) => letter === " " ? Array(7).fill("00000") : glyphs[letter]);
}

function formatNumber(value) {
  return new Intl.NumberFormat("en", { notation: Number(value) >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Number(value) || 0);
}

function shortDate(value) {
  return new Date(`${value}T00:00:00Z`).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
}

function escapeXml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

function picture(name, alt, width) {
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="./profile/cards/${name}-dark.svg"><img src="./profile/cards/${name}-light.svg" width="${width}" alt="${escapeXml(alt)}"></picture>`;
}

function imageRows(names, makeCell) {
  return names.map(makeCell).join("\n");
}

async function writeReadme() {
  const rows = [];
  rows.push(picture("header", `${config.name} — ${config.role}, ${config.location}`, "100%"));
  rows.push(picture("about", "A git log with recent updates", "100%"));
  rows.push(picture("stack", "Technology stack", "100%"));
  rows.push(`<div align="center">\n${picture("stats", "GitHub activity statistics", "49%")} ${picture("languages", "Programming language breakdown", "49%")}\n</div>`);
  rows.push(picture("streak", "Contribution calendar and streaks", "100%"));
  rows.push(picture("project-heading", "Selected projects", "100%"));
  rows.push(`<div align="center">\n${imageRows(config.projects, (project, index) => `<a href="${escapeAttribute(project.url)}">${picture(`project-${index + 1}`, `${project.name}: ${project.description}`, "49%")}</a>`)}\n</div>`);
  rows.push(`<div align="center">\n${imageRows(config.links, (link, index) => `<a href="${escapeAttribute(link.url)}">${picture(`link-${index + 1}`, `${link.name} link`, "23%")}</a>`)}\n</div>`);
  rows.push(picture("footer", "git push origin main — Everything up-to-date", "100%"));
  const readme = `<!-- Generated by profile/render.mjs; edit profile/config.json instead. -->\n<div align="center">\n\n${rows.join("\n\n")}\n\n</div>\n`;
  await writeFile(path.join(root, "README.md"), readme);
}

async function writePreview() {
  const full = ["header", "about", "stack", "streak", "project-heading", "footer"];
  const halves = ["stats", "languages"];
  const projects = config.projects.map((_, index) => `project-${index + 1}`);
  const links = config.links.map((_, index) => `link-${index + 1}`);
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeXml(config.name)} profile cards preview</title>
<style>
*{box-sizing:border-box}body{margin:0;padding:32px;background:#e8e8e8;color:#222;font:14px system-ui,sans-serif}
.theme{max-width:1280px;margin:0 auto 48px;padding:20px;border-radius:16px;background:#fff}
.theme.dark{background:#140a0b;color:#fbf3ec}.theme h1{font-size:18px;font-weight:600}
img{display:block;height:auto;max-width:100%}.full{margin:12px 0}.row{display:flex;justify-content:space-between;gap:1%;margin:12px 0}.half{width:49.5%}
.projects,.links{display:flex;flex-wrap:wrap;gap:1%;justify-content:center;margin:12px 0}.project{width:49.5%}.link{width:24%}
</style>
</head>
<body>
<main>
${["light", "dark"].map((theme) => `<section class="theme ${theme}"><h1>${theme === "light" ? "Light" : "Dark"} theme — GitHub README width (1280px)</h1>${full.slice(0, 3).map((name) => `<div class="full"><img src="./cards/${name}-${theme}.svg" alt="${escapeAttribute(name)} card"></div>`).join("")}<div class="row">${halves.map((name) => `<img class="half" src="./cards/${name}-${theme}.svg" alt="${escapeAttribute(name)} card">`).join("")}</div><div class="full"><img src="./cards/streak-${theme}.svg" alt="Contribution streak card"></div><div class="full"><img src="./cards/project-heading-${theme}.svg" alt="Project heading"></div><div class="projects">${projects.map((name) => `<img class="project" src="./cards/${name}-${theme}.svg" alt="${name} project card">`).join("")}</div><div class="links">${links.map((name) => `<img class="link" src="./cards/${name}-${theme}.svg" alt="${name} profile link">`).join("")}</div><div class="full"><img src="./cards/footer-${theme}.svg" alt="Footer card"></div></section>`).join("\n")}
</main>
</body>
</html>
`;
  await writeFile(path.join(profileDir, "preview.html"), html);
}

async function countSvgCards() {
  return (await import("node:fs/promises")).readdir(cardsDir).then((files) => files.filter((file) => file.endsWith(".svg")).length);
}

function escapeAttribute(value) {
  return escapeXml(value);
}

function isLatinCodePoint(codePoint) {
  return codePoint <= 0x00ff || [0x0131, 0x0152, 0x0153, 0x02bb, 0x02bc, 0x02c6, 0x02da, 0x02dc, 0x0304, 0x0308, 0x0329, 0x2000, 0x20ac, 0x2122, 0x2191, 0x2193, 0x2212, 0x2215, 0xfeff, 0xfffd].some((value) => value === codePoint) || (codePoint >= 0x2000 && codePoint <= 0x206f);
}

function isLatinExtCodePoint(codePoint) {
  return (codePoint >= 0x0100 && codePoint <= 0x02ff)
    || (codePoint >= 0x1d00 && codePoint <= 0x1dbf)
    || (codePoint >= 0x1e00 && codePoint <= 0x1eff)
    || codePoint === 0x2020
    || (codePoint >= 0x20a0 && codePoint <= 0x20c0)
    || codePoint === 0x2113
    || (codePoint >= 0x2c60 && codePoint <= 0x2c7f)
    || (codePoint >= 0xa720 && codePoint <= 0xa7ff);
}

function isVietnameseCodePoint(codePoint) {
  return (codePoint >= 0x0102 && codePoint <= 0x0103)
    || (codePoint >= 0x0110 && codePoint <= 0x0111)
    || (codePoint >= 0x0128 && codePoint <= 0x0129)
    || (codePoint >= 0x0168 && codePoint <= 0x0169)
    || (codePoint >= 0x01a0 && codePoint <= 0x01a1)
    || (codePoint >= 0x01af && codePoint <= 0x01b0)
    || (codePoint >= 0x0300 && codePoint <= 0x0301)
    || (codePoint >= 0x0303 && codePoint <= 0x0304)
    || (codePoint >= 0x0308 && codePoint <= 0x0309)
    || codePoint === 0x0323
    || codePoint === 0x0329
    || (codePoint >= 0x1ea0 && codePoint <= 0x1ef9)
    || codePoint === 0x20ab;
}
