// Draws "how it works" from catalog.yaml: inputs → the brain → the stream → outputs.
//
//   node scripts/diagram.mjs          writes docs/images/how-it-works.svg (wide) and
//                                     docs/images/how-it-works-tall.svg (for phones)
//
// test/catalog.test.js fails if the files don't match the catalog, so run this after
// changing catalog.yaml.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const OUT = {
  wide: join(ROOT, "docs/images/how-it-works.svg"),
  tall: join(ROOT, "docs/images/how-it-works-tall.svg"),
};

export function loadCatalog() {
  return yaml.load(readFileSync(join(ROOT, "catalog.yaml"), "utf8"));
}

const C = {
  bg: "#0b0d12", panel: "#12151c", line: "#262b36", text: "#f2f2f5", muted: "#8b8b98",
  accent: "#7dd3fc", warm: "#fbbf24", green: "#86efac",
};
const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`;
const MONO = `'SF Mono', ui-monospace, Menlo, Consolas, monospace`;
const GROUPS = [["screen", "Screens"], ["app", "Apps"], ["push", "Pushed to"]];

const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function chip(x, y, w, h, label, { stroke = C.line, color = C.text, size = 15, sub } = {}) {
  let s = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${C.panel}" stroke="${stroke}"/>`;
  s += `<text x="${x + 16}" y="${y + h / 2 + size * 0.35}" font-size="${size}" fill="${color}">${esc(label)}</text>`;
  if (sub) s += `<text x="${x + w - 14}" y="${y + h / 2 + 4}" font-size="11" fill="${C.muted}" font-family="${MONO}" text-anchor="end">${esc(sub)}</text>`;
  return s;
}

const heading = (x, y, label, anchor = "start") =>
  `<text x="${x}" y="${y}" font-size="12" letter-spacing="2.4" fill="${C.muted}" font-family="${MONO}" text-anchor="${anchor}">${esc(label)}</text>`;

const curve = (x1, y1, x2, y2, color) => {
  const mx = (x1 + x2) / 2;
  return `<path d="M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}" fill="none" stroke="${color}" stroke-opacity=".45" stroke-width="1.5"/>`;
};
const vcurve = (x1, y1, x2, y2, color) => {
  const my = (y1 + y2) / 2;
  return `<path d="M${x1} ${y1} C${x1} ${my} ${x2} ${my} ${x2} ${y2}" fill="none" stroke="${color}" stroke-opacity=".45" stroke-width="1.5"/>`;
};

function brainBox(x, y, w) {
  const steps = [["Sync and store", "calendars, albums, records"], ["Claude plans the week", "conflicts, drivers, shopping"], ["Compose one stream", "what shows, in what order, for whom"]];
  let s = `<rect x="${x}" y="${y}" width="${w}" height="196" rx="18" fill="${C.panel}" stroke="${C.accent}" stroke-opacity=".7"/>`;
  s += `<text x="${x + 22}" y="${y + 36}" font-size="18" font-weight="700" fill="${C.text}">Your hub Worker</text>`;
  s += `<text x="${x + w - 22}" y="${y + 36}" font-size="11" fill="${C.muted}" font-family="${MONO}" text-anchor="end">on your Cloudflare</text>`;
  steps.forEach(([a, b], i) => {
    const sy = y + 66 + i * 42;
    s += `<circle cx="${x + 30}" cy="${sy}" r="4" fill="${C.accent}"/>`;
    s += `<text x="${x + 44}" y="${sy + 5}" font-size="15" fill="${C.text}">${esc(a)}</text>`;
    s += `<text x="${x + 44}" y="${sy + 23}" font-size="12" fill="${C.muted}">${esc(b)}</text>`;
  });
  return s;
}

function frame(w, h, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="${FONT}" role="img" aria-labelledby="t">
<title id="t">How Homestream works: inputs flow into your hub Worker, which composes one stream of cards for every screen and app.</title>
<rect width="${w}" height="${h}" rx="20" fill="${C.bg}"/>
${body}
</svg>
`;
}

export function render(catalog, layout = "wide") {
  return layout === "tall" ? renderTall(catalog) : renderWide(catalog);
}

function renderWide({ inputs, components, outputs }) {
  const W = 1200, top = 92, rowH = 40, chipH = 30;
  const inX = 40, inW = 280;
  const midX = 430, midW = 340;
  const outX = 880, outW = 280;
  let body = "", lines = "";

  body += heading(inX, 56, "INPUTS") + heading(midX, 56, "THE BRAIN") + heading(outX, 56, "OUTPUTS");

  const brainY = top, brainMidY = brainY + 98;
  inputs.forEach((inp, i) => {
    const y = top + i * rowH;
    body += chip(inX, y, inW, chipH, inp.name, { sub: inp.mode.split(" ")[0] });
    lines += curve(inX + inW, y + chipH / 2, midX, brainMidY, C.accent);
  });
  body += brainBox(midX, brainY, midW);

  // The stream: a card chip per component.
  const streamY = brainY + 196 + 54;
  body += `<line x1="${midX + midW / 2}" y1="${brainY + 196}" x2="${midX + midW / 2}" y2="${streamY - 10}" stroke="${C.accent}" stroke-opacity=".7" stroke-width="2"/>`;
  body += heading(midX, streamY - 24, "THE STREAM");
  const cols = 2, cw = (midW - 10) / cols, ch = 28;
  const rows = Math.ceil(components.length / cols);
  body += `<rect x="${midX - 12}" y="${streamY - 8}" width="${midW + 24}" height="${rows * 34 + 12}" rx="16" fill="none" stroke="${C.warm}" stroke-opacity=".5" stroke-dasharray="4 5"/>`;
  components.forEach((c, i) => {
    const x = midX + (i % cols) * (cw + 10), y = streamY + Math.floor(i / cols) * 34;
    body += chip(x, y, cw, ch, c.name, { size: 13.5, stroke: "#3a3320" });
  });
  const streamMidY = streamY + (rows * 34) / 2;
  const streamRight = midX + midW + 12;

  let y = top;
  for (const [kind, label] of GROUPS) {
    const group = outputs.filter(o => o.kind === kind);
    if (!group.length) continue;
    body += `<text x="${outX + 4}" y="${y + 12}" font-size="11" letter-spacing="1.6" fill="${C.warm}" font-family="${MONO}">${esc(label.toUpperCase())}</text>`;
    y += 22;
    for (const o of group) {
      body += chip(outX, y, outW, chipH, o.name);
      lines += curve(streamRight, streamMidY, outX, y + chipH / 2, C.warm);
      y += rowH;
    }
    y += 8;
  }

  const H = Math.max(top + inputs.length * rowH, streamY + rows * 34 + 10, y) + 40;
  return frame(W, H, lines + body);
}

function renderTall({ inputs, components, outputs }) {
  const W = 600, pad = 28, gap = 10, cw = (W - pad * 2 - gap) / 2, ch = 30, rowH = 38;
  let body = "", y = 50;

  const grid = (items, stroke, size = 14) => {
    items.forEach((it, i) => {
      body += chip(pad + (i % 2) * (cw + gap), y + Math.floor(i / 2) * rowH, cw, ch, it.name, { size, stroke });
    });
    y += Math.ceil(items.length / 2) * rowH;
  };
  const arrow = () => {
    body += `<line x1="${W / 2}" y1="${y + 4}" x2="${W / 2}" y2="${y + 34}" stroke="${C.accent}" stroke-opacity=".7" stroke-width="2"/>`;
    body += `<path d="M${W / 2 - 6} ${y + 28} L${W / 2} ${y + 38} L${W / 2 + 6} ${y + 28}" fill="none" stroke="${C.accent}" stroke-width="2"/>`;
    y += 50;
  };

  body += heading(pad, y, "INPUTS"); y += 16;
  grid(inputs);
  arrow();
  body += heading(pad, y, "THE BRAIN"); y += 16;
  body += brainBox(pad, y, W - pad * 2); y += 196;
  arrow();
  body += heading(pad, y, "THE STREAM"); y += 16;
  grid(components, "#3a3320", 13.5);
  arrow();
  body += heading(pad, y, "OUTPUTS"); y += 14;
  for (const [kind, label] of GROUPS) {
    const group = outputs.filter(o => o.kind === kind);
    if (!group.length) continue;
    body += `<text x="${pad + 4}" y="${y + 14}" font-size="11" letter-spacing="1.6" fill="${C.warm}" font-family="${MONO}">${esc(label.toUpperCase())}</text>`;
    y += 24;
    grid(group);
    y += 4;
  }
  return frame(W, y + 24, body);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const catalog = loadCatalog();
  for (const [layout, path] of Object.entries(OUT)) {
    writeFileSync(path, render(catalog, layout));
    console.log(`wrote ${path.slice(ROOT.length + 1)}`);
  }
}
