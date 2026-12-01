import "./styles.css";
import { LOOKS, cloneParams, type Look, type LookParams } from "./looks";
import { buildLut, toCube } from "./lut";
import { Renderer, type Settings, type View } from "./renderer";

const LUT_SIZE = 33;
const ORIGINAL = "original";
const THUMB_WIDTH = 192;

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing #${id}`);
  return node as T;
}

const canvas = byId<HTMLCanvasElement>("view");
const stage = byId("stage");
const empty = byId("empty");
const tools = byId("tools");
const divider = byId("divider");
const fileInput = byId<HTMLInputElement>("file");
const looksBox = byId("looks");
const lookNote = byId("lookNote");
const adjustBox = byId("adjustFields");
const zoomBtn = byId<HTMLButtonElement>("zoomBtn");
const splitBtn = byId<HTMLButtonElement>("splitBtn");
const holdBtn = byId<HTMLButtonElement>("holdBtn");
const saveBtn = byId<HTMLButtonElement>("saveBtn");
const cubeBtn = byId<HTMLButtonElement>("cubeBtn");
const resetBtn = byId<HTMLButtonElement>("resetBtn");
const toastBox = byId("toast");

function createRenderer(): Renderer {
  try {
    return new Renderer(canvas);
  } catch (err) {
    empty.querySelector("h1")!.textContent = "WebGL2 is not available";
    empty.querySelector("p")!.textContent =
      "Film Lab needs a browser with WebGL2, such as a current Chrome, Edge, Firefox or Safari.";
    throw err;
  }
}
const renderer = createRenderer();

const presetLuts = new Map(
  LOOKS.map((look) => [look.id, renderer.uploadLut(buildLut(look.params, LUT_SIZE), LUT_SIZE)] as const),
);
let customLut: WebGLTexture | null = null;
let lutDirty = false;

const state = {
  loaded: false,
  name: "photo",
  lookId: LOOKS[0].id,
  params: cloneParams(LOOKS[0].params),
  edited: false,
  strength: 1,
  grainAmount: 1,
  grainSize: 1.3,
  split: false,
  splitFrac: 0.5,
  zoomed: false,
  view: { originX: 0, originY: 0, scale: 1 } as View,
  holding: false,
  seed: 1,
};

const currentLook = (): Look | undefined => LOOKS.find((l) => l.id === state.lookId);
const slugify = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// ---------------------------------------------------------------- rendering

function settings(full: boolean): Settings {
  const look = currentLook();
  const original = !look || (!full && state.holding);
  const grain = look ? (state.params.grain * state.grainAmount) / 255 : 0;
  // When the view shrinks the photo, real grain averages out: scale the preview the same way.
  const viewFactor = full ? 1 : Math.min(1, state.view.scale * state.grainSize);
  const splitX = (state.splitFrac * canvas.width - state.view.originX) / state.view.scale;
  return {
    strength: original ? 0 : state.strength,
    grain: original ? 0 : grain * viewFactor,
    grainSize: state.grainSize,
    splitX: !full && state.split && !original ? splitX : -1,
    seed: state.seed,
  };
}

function useCurrentLut(): void {
  const look = currentLook();
  if (look && state.edited) {
    if (lutDirty || !customLut) {
      customLut = renderer.uploadLut(buildLut(state.params, LUT_SIZE), LUT_SIZE, customLut);
      lutDirty = false;
    }
    renderer.useLut(customLut, LUT_SIZE);
  } else {
    renderer.useLut(presetLuts.get(look?.id ?? LOOKS[0].id)!, LUT_SIZE);
  }
}

function draw(): void {
  useCurrentLut();
  renderer.render(state.view, settings(false));
  divider.hidden = !(state.loaded && state.split);
  divider.style.left = `${state.splitFrac * 100}%`;
  divider.setAttribute("aria-valuenow", String(Math.round(state.splitFrac * 100)));
}

let frame = 0;
function requestRender(): void {
  if (!frame) frame = requestAnimationFrame(() => {
    frame = 0;
    draw();
  });
}

function syncBackground(): void {
  const rgb = getComputedStyle(stage).backgroundColor.match(/[\d.]+/g);
  if (rgb) renderer.background = [Number(rgb[0]) / 255, Number(rgb[1]) / 255, Number(rgb[2]) / 255];
}
matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => {
  syncBackground();
  requestRender();
});

// ---------------------------------------------------------------- view: fit, 100%, pan

function fitView(): View {
  const { imageWidth: iw, imageHeight: ih } = renderer;
  const scale = Math.min(1, (canvas.width * 0.94) / iw, (canvas.height * 0.94) / ih);
  return { scale, originX: (canvas.width - iw * scale) / 2, originY: (canvas.height - ih * scale) / 2 };
}

/** Keep a zoomed image covering the canvas, or centred when it is smaller than the canvas. */
function clampView(v: View): View {
  const axis = (origin: number, size: number, extent: number) =>
    size <= extent ? (extent - size) / 2 : Math.min(0, Math.max(extent - size, origin));
  return {
    scale: v.scale,
    originX: axis(v.originX, renderer.imageWidth * v.scale, canvas.width),
    originY: axis(v.originY, renderer.imageHeight * v.scale, canvas.height),
  };
}

function setZoom(zoomed: boolean): void {
  if (!state.loaded) return;
  state.zoomed = zoomed;
  if (zoomed) {
    // Keep the image point under the canvas centre where it is.
    const v = state.view;
    const cx = (canvas.width / 2 - v.originX) / v.scale;
    const cy = (canvas.height / 2 - v.originY) / v.scale;
    state.view = clampView({ scale: 1, originX: canvas.width / 2 - cx, originY: canvas.height / 2 - cy });
  } else {
    state.view = fitView();
  }
  zoomBtn.setAttribute("aria-pressed", String(zoomed));
  stage.classList.toggle("zoomed", zoomed);
  requestRender();
}

function resizeCanvas(): void {
  const dpr = window.devicePixelRatio || 1;
  const rect = stage.getBoundingClientRect();
  canvas.width = Math.max(1, Math.round(rect.width * dpr));
  canvas.height = Math.max(1, Math.round(rect.height * dpr));
  if (state.loaded) state.view = state.zoomed ? clampView(state.view) : fitView();
  draw();
}
new ResizeObserver(resizeCanvas).observe(stage);

let pan: { x: number; y: number; originX: number; originY: number } | null = null;
canvas.addEventListener("pointerdown", (e) => {
  if (!state.zoomed) return;
  pan = { x: e.clientX, y: e.clientY, originX: state.view.originX, originY: state.view.originY };
  canvas.setPointerCapture(e.pointerId);
  stage.classList.add("panning");
});
canvas.addEventListener("pointermove", (e) => {
  if (!pan) return;
  const dpr = window.devicePixelRatio || 1;
  state.view = clampView({
    scale: state.view.scale,
    originX: pan.originX + (e.clientX - pan.x) * dpr,
    originY: pan.originY + (e.clientY - pan.y) * dpr,
  });
  requestRender();
});
const endPan = () => {
  pan = null;
  stage.classList.remove("panning");
};
canvas.addEventListener("pointerup", endPan);
canvas.addEventListener("pointercancel", endPan);
canvas.addEventListener("dblclick", () => setZoom(!state.zoomed));
zoomBtn.addEventListener("click", () => setZoom(!state.zoomed));

// ---------------------------------------------------------------- compare: split and hold

function setSplit(on: boolean): void {
  state.split = on;
  splitBtn.setAttribute("aria-pressed", String(on));
  requestRender();
}
splitBtn.addEventListener("click", () => setSplit(!state.split));

divider.addEventListener("pointerdown", (e) => {
  divider.setPointerCapture(e.pointerId);
  const move = (ev: PointerEvent) => {
    const rect = stage.getBoundingClientRect();
    state.splitFrac = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
    requestRender();
  };
  const up = () => {
    divider.removeEventListener("pointermove", move);
    divider.removeEventListener("pointerup", up);
  };
  divider.addEventListener("pointermove", move);
  divider.addEventListener("pointerup", up);
});
divider.addEventListener("keydown", (e) => {
  const step = e.shiftKey ? 0.1 : 0.02;
  if (e.key === "ArrowLeft") state.splitFrac = Math.max(0, state.splitFrac - step);
  else if (e.key === "ArrowRight") state.splitFrac = Math.min(1, state.splitFrac + step);
  else return;
  e.preventDefault();
  requestRender();
});

function hold(on: boolean): void {
  if (state.holding === on) return;
  state.holding = on;
  holdBtn.classList.toggle("active", on);
  requestRender();
}
holdBtn.addEventListener("pointerdown", () => hold(true));
for (const type of ["pointerup", "pointerleave", "pointercancel"] as const) holdBtn.addEventListener(type, () => hold(false));

// ---------------------------------------------------------------- looks and thumbnails

const cardIds = [ORIGINAL, ...LOOKS.map((l) => l.id)];
const thumbs = new Map<string, HTMLCanvasElement>();
for (const id of cardIds) {
  const look = LOOKS.find((l) => l.id === id);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "look";
  button.dataset.id = id;
  button.title = look?.description ?? "Your photo as it is";
  button.setAttribute("aria-pressed", "false");
  const thumb = document.createElement("canvas");
  thumb.className = "thumb";
  thumb.width = THUMB_WIDTH;
  thumb.height = 128;
  thumb.setAttribute("aria-hidden", "true");
  const label = document.createElement("span");
  label.className = "look-name";
  label.textContent = look?.name ?? "Original";
  button.append(thumb, label);
  button.addEventListener("click", () => selectLook(id));
  looksBox.append(button);
  thumbs.set(id, thumb);
}

function renderThumbs(): void {
  const { imageWidth: iw, imageHeight: ih } = renderer;
  const height = Math.max(1, Math.round((THUMB_WIDTH * ih) / iw));
  for (const id of cardIds) {
    const look = LOOKS.find((l) => l.id === id);
    renderer.useLut(presetLuts.get(look?.id ?? LOOKS[0].id)!, LUT_SIZE);
    const pixels = renderer.readPixels(THUMB_WIDTH, height, THUMB_WIDTH / iw, {
      strength: look ? 1 : 0,
      grain: 0,
      grainSize: 1.3,
      splitX: -1,
      seed: 1,
    });
    const thumb = thumbs.get(id)!;
    thumb.width = THUMB_WIDTH;
    thumb.height = height;
    thumb.getContext("2d")!.putImageData(pixels, 0, 0);
  }
}

function selectLook(id: string): void {
  state.lookId = id;
  const look = currentLook();
  if (look) state.params = cloneParams(look.params);
  state.edited = false;
  for (const b of looksBox.querySelectorAll<HTMLButtonElement>(".look")) {
    b.setAttribute("aria-pressed", String(b.dataset.id === id));
  }
  lookNote.textContent = look ? look.description : "Your photo as it is.";
  for (const input of adjustInputs) input.disabled = !look;
  cubeBtn.disabled = !look;
  syncAdjustFields();
  requestRender();
}

// ---------------------------------------------------------------- mix sliders

function bindRange(id: string, apply: (value: number) => string): void {
  const input = byId<HTMLInputElement>(id);
  const output = byId<HTMLOutputElement>(`${id}Out`);
  const update = () => {
    output.textContent = apply(Number(input.value));
    requestRender();
  };
  input.addEventListener("input", update);
  update();
}
bindRange("strength", (v) => {
  state.strength = v / 100;
  return `${v}%`;
});
bindRange("grain", (v) => {
  state.grainAmount = v / 100;
  return v === 0 ? "Off" : `${v}%`;
});
bindRange("grainSize", (v) => {
  state.grainSize = v;
  return `${v.toFixed(1)} px`;
});

// ---------------------------------------------------------------- adjust look

interface AdjustField {
  label: string;
  min: number;
  max: number;
  step: number;
  get(p: LookParams): number;
  set(p: LookParams, value: number): void;
  format(value: number): string;
}

const percent = (v: number) => `${Math.round(v * 100)}%`;
const signed = (v: number) => {
  const n = Math.round(v * 1000);
  return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0";
};
const levels = (v: number) => `${Math.round(v * 255)}`;

// Black and white points stay inside each preset's neighbouring curve points, keeping the curve monotone.
const ADJUST: AdjustField[] = [
  { label: "Saturation", min: 0.4, max: 1.4, step: 0.01, get: (p) => p.sat, set: (p, v) => { p.sat = v; }, format: percent },
  { label: "Shadow saturation", min: 0.5, max: 1.5, step: 0.01, get: (p) => p.satShadow, set: (p, v) => { p.satShadow = v; }, format: percent },
  { label: "Highlight saturation", min: 0.5, max: 1.5, step: 0.01, get: (p) => p.satHighlight, set: (p, v) => { p.satHighlight = v; }, format: percent },
  { label: "Shadow tint · green ↔ magenta", min: -0.03, max: 0.03, step: 0.001, get: (p) => p.shadowTint[0], set: (p, v) => { p.shadowTint[0] = v; }, format: signed },
  { label: "Shadow tint · blue ↔ yellow", min: -0.03, max: 0.03, step: 0.001, get: (p) => p.shadowTint[1], set: (p, v) => { p.shadowTint[1] = v; }, format: signed },
  { label: "Highlight tint · green ↔ magenta", min: -0.03, max: 0.03, step: 0.001, get: (p) => p.highlightTint[0], set: (p, v) => { p.highlightTint[0] = v; }, format: signed },
  { label: "Highlight tint · blue ↔ yellow", min: -0.03, max: 0.03, step: 0.001, get: (p) => p.highlightTint[1], set: (p, v) => { p.highlightTint[1] = v; }, format: signed },
  { label: "Black point", min: 0, max: 0.05, step: 0.001, get: (p) => p.curve[0][1], set: (p, v) => { p.curve[0] = [0, v]; }, format: levels },
  { label: "White point", min: 0.95, max: 1, step: 0.001, get: (p) => p.curve[p.curve.length - 1][1], set: (p, v) => { p.curve[p.curve.length - 1] = [1, v]; }, format: levels },
];

const adjustInputs: HTMLInputElement[] = [];
const adjustOutputs: HTMLOutputElement[] = [];
ADJUST.forEach((field, i) => {
  const id = `adjust-${i}`;
  const wrap = document.createElement("div");
  wrap.className = "field";
  wrap.innerHTML = `<div class="field-head"><label for="${id}"></label><output for="${id}"></output></div><input type="range" id="${id}">`;
  wrap.querySelector("label")!.textContent = field.label;
  const input = wrap.querySelector("input")!;
  const output = wrap.querySelector("output")!;
  input.min = String(field.min);
  input.max = String(field.max);
  input.step = String(field.step);
  input.addEventListener("input", () => {
    const value = Number(input.value);
    field.set(state.params, value);
    output.textContent = field.format(value);
    state.edited = true;
    lutDirty = true;
    resetBtn.disabled = false;
    requestRender();
  });
  adjustBox.append(wrap);
  adjustInputs.push(input);
  adjustOutputs.push(output);
});

function syncAdjustFields(): void {
  ADJUST.forEach((field, i) => {
    const value = field.get(state.params);
    adjustInputs[i].value = String(value);
    adjustOutputs[i].textContent = field.format(value);
  });
  resetBtn.disabled = !state.edited;
}

resetBtn.addEventListener("click", () => selectLook(state.lookId));

// ---------------------------------------------------------------- opening photos

async function loadImage(blob: Blob, name: string): Promise<void> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
  } catch {
    toast("That file could not be opened as an image.");
    return;
  }
  const max = renderer.maxSize;
  if (bitmap.width > max || bitmap.height > max) {
    const k = max / Math.max(bitmap.width, bitmap.height);
    const resized = await createImageBitmap(bitmap, {
      resizeWidth: Math.floor(bitmap.width * k),
      resizeHeight: Math.floor(bitmap.height * k),
      resizeQuality: "high",
    });
    bitmap.close();
    bitmap = resized;
    toast(`Large photo: working at ${bitmap.width}×${bitmap.height}, the most this GPU allows.`);
  }
  renderer.setImage(bitmap);
  bitmap.close();
  state.loaded = true;
  state.name = slugify(name.replace(/\.[^.]+$/, "")).slice(0, 60) || "photo";
  state.seed = crypto.getRandomValues(new Uint32Array(1))[0];
  empty.hidden = true;
  tools.hidden = false;
  saveBtn.disabled = false;
  stage.classList.add("has-image");
  renderThumbs();
  setZoom(false);
}

fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  if (file) void loadImage(file, file.name);
  fileInput.value = "";
});

window.addEventListener("dragover", (e) => {
  e.preventDefault();
  stage.classList.add("dragging");
});
window.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) stage.classList.remove("dragging");
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  stage.classList.remove("dragging");
  const file = e.dataTransfer?.files[0];
  if (file) void loadImage(file, file.name);
});
window.addEventListener("paste", (e) => {
  const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
  if (file) void loadImage(file, file.name || "pasted");
});

// ?src=<url> opens a photo straight away (handy for demos and testing).
const src = new URLSearchParams(location.search).get("src");
if (src) {
  fetch(src)
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(r.statusText))))
    .then((blob) => loadImage(blob, src.split("/").pop() ?? "photo"))
    .catch(() => toast("Could not load the photo from that link."));
}

// ---------------------------------------------------------------- export

function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function exportSlug(): string {
  const look = currentLook();
  if (!look) return ORIGINAL;
  return slugify(look.name) + (state.edited ? "-edited" : "");
}

saveBtn.addEventListener("click", async () => {
  if (!state.loaded) return;
  saveBtn.disabled = true;
  saveBtn.textContent = "Rendering…";
  await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  try {
    useCurrentLut();
    const { imageWidth: w, imageHeight: h } = renderer;
    const pixels = renderer.readPixels(w, h, 1, settings(true));
    const out = document.createElement("canvas");
    out.width = w;
    out.height = h;
    out.getContext("2d")!.putImageData(pixels, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, "image/jpeg", 0.95));
    if (!blob) throw new Error("JPEG encoding failed");
    download(blob, `${state.name}-${exportSlug()}.jpg`);
    toast(`Saved a ${w}×${h} JPG.`);
  } catch (err) {
    console.error(err);
    toast("Could not export this photo.");
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = "Save JPG";
    requestRender();
  }
});

cubeBtn.addEventListener("click", () => {
  const look = currentLook();
  if (!look) return;
  const title = `Film Lab ${look.name}${state.edited ? " (edited)" : ""}`;
  const text = toCube(buildLut(state.params, LUT_SIZE), LUT_SIZE, title);
  download(new Blob([text], { type: "text/plain" }), `film-lab-${exportSlug()}.cube`);
});

// ---------------------------------------------------------------- keyboard and toasts

window.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const target = e.target as HTMLElement;
  if (target instanceof HTMLButtonElement || (target instanceof HTMLInputElement && target.type !== "range")) return;
  if (e.code === "Space") {
    e.preventDefault();
    hold(true);
  } else if (e.key === "z" || e.key === "Z") setZoom(!state.zoomed);
  else if (e.key === "s" || e.key === "S") setSplit(!state.split);
  else if (/^[1-4]$/.test(e.key)) selectLook(cardIds[Number(e.key) - 1]);
});
window.addEventListener("keyup", (e) => {
  if (e.code === "Space") hold(false);
});

let toastTimer = 0;
function toast(message: string): void {
  toastBox.textContent = message;
  toastBox.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastBox.classList.remove("show"), 3200);
}

syncBackground();
selectLook(LOOKS[0].id);

// Development-only handle for checking renders from the browser console.
if (import.meta.env.DEV) Object.assign(window, { filmLab: { renderer, state, settings, useCurrentLut, selectLook } });
