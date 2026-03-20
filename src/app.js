const canvas = document.getElementById("c");
const ctx = canvas.getContext("2d", { alpha: false });

const startBtn = document.getElementById("startBtn");
const stopBtn = document.getElementById("stopBtn");
const statusEl = document.getElementById("status");
const micSelect = document.getElementById("micSelect");
const autoToggle = document.getElementById("autoToggle");
const styleSelect = document.getElementById("styleSelect");

const menu = document.getElementById("menu");
const menuTab = document.getElementById("menuTab");
const menuPanel = document.getElementById("menuPanel");

let audioCtx = null;
let analyser = null;
let dataArray = null;
let rafId = null;
let stream = null;

let w = 0;
let h = 0;
let dpr = 1;

const fftSize = 512;
const themeDecisionEveryMs = 220;
const uiIntervalMs = 150;
const themeTransitionMs = 900;

let lastUiUpdate = 0;
let lastThemeDecision = 0;

let smoothedPeak = 0; // 0..1 (suavizado)
let currentThemeId = "dreams";
let targetThemeId = "dreams";
let themeTransitionStart = 0; // performance.now
let lastBeatAt = 0;
let beatFlash = 0; // 0..1, decae rápido para “parpadeo” de color
let lastFrameAt = 0;
let beatSide = 0; // alterna entre accent1/accent2 en cada beat

const colorCycleMs = 180000; // 3 minutos
const variantCount = 4;
const variantHueShiftsDeg = [-26, -8, 12, 26];
const variantTransitionMs = 900;

function rgbToHsl({ r, g, b }) {
  const rr = r / 255;
  const gg = g / 255;
  const bb = b / 255;

  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const l = (max + min) / 2;

  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));

  let h = 0;
  if (d !== 0) {
    switch (max) {
      case rr:
        h = ((gg - bb) / d + (gg < bb ? 6 : 0)) * 60;
        break;
      case gg:
        h = ((bb - rr) / d + 2) * 60;
        break;
      case bb:
        h = ((rr - gg) / d + 4) * 60;
        break;
    }
  }

  return { h, s, l };
}

function hslToRgb(h, s, l) {
  // h: degrees, s/l: 0..1
  const C = (1 - Math.abs(2 * l - 1)) * s;
  const Hp = (h % 360) / 60;
  const X = C * (1 - Math.abs((Hp % 2) - 1));
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;

  if (Hp >= 0 && Hp < 1) {
    r1 = C;
    g1 = X;
  } else if (Hp >= 1 && Hp < 2) {
    r1 = X;
    g1 = C;
  } else if (Hp >= 2 && Hp < 3) {
    g1 = C;
    b1 = X;
  } else if (Hp >= 3 && Hp < 4) {
    g1 = X;
    b1 = C;
  } else if (Hp >= 4 && Hp < 5) {
    r1 = X;
    b1 = C;
  } else {
    r1 = C;
    b1 = X;
  }

  const m = l - C / 2;
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

function shiftHueColor(color, hueShiftDeg) {
  const { h, s, l } = rgbToHsl(color);
  // Mantener saturación y luminosidad estables; solo rotamos tono.
  return hslToRgb(h + hueShiftDeg, s, l);
}

function getVariantHueShiftDeg(now) {
  const cycle = Math.floor(now / colorCycleMs);
  const posInCycle = now - cycle * colorCycleMs;

  const idxNext = cycle % variantCount;
  const idxPrev = (cycle - 1 + variantCount) % variantCount;

  if (posInCycle < variantTransitionMs) {
    const t = posInCycle / variantTransitionMs;
    return lerp(variantHueShiftsDeg[idxPrev], variantHueShiftsDeg[idxNext], t);
  }

  return variantHueShiftsDeg[idxNext];
}

function applyPaletteVariant(pal, now) {
  const hueShift = getVariantHueShiftDeg(now);

  return {
    bgA: shiftHueColor(pal.bgA, hueShift),
    bgB: shiftHueColor(pal.bgB, hueShift),
    accent1: shiftHueColor(pal.accent1, hueShift),
    accent2: shiftHueColor(pal.accent2, hueShift),
  };
}

const THEMES = {
  tech: {
    name: "Tech",
    bgA: { r: 0, g: 6, b: 22 },
    bgB: { r: 0, g: 220, b: 170 },
    accent1: { r: 0, g: 255, b: 160 },
    accent2: { r: 255, g: 60, b: 220 },
  },
  electronica: {
    name: "Electronica",
    bgA: { r: 0, g: 0, b: 22 },
    bgB: { r: 20, g: 110, b: 255 },
    accent1: { r: 0, g: 240, b: 255 },
    accent2: { r: 190, g: 0, b: 255 },
  },
  chill: {
    name: "Chill",
    bgA: { r: 0, g: 22, b: 55 },
    bgB: { r: 55, g: 140, b: 210 },
    accent1: { r: 120, g: 255, b: 210 },
    accent2: { r: 90, g: 160, b: 255 },
  },
  dreams: {
    name: "Dreams",
    bgA: { r: 28, g: 0, b: 55 },
    bgB: { r: 170, g: 120, b: 255 },
    accent1: { r: 205, g: 170, b: 255 },
    accent2: { r: 80, g: 235, b: 255 },
  },
  hiphop: {
    name: "Hip-Hop",
    bgA: { r: 35, g: 0, b: 0 },
    bgB: { r: 255, g: 125, b: 0 },
    accent1: { r: 255, g: 190, b: 90 },
    accent2: { r: 255, g: 70, b: 140 },
  },
  ambient: {
    name: "Ambient",
    bgA: { r: 0, g: 0, b: 14 },
    bgB: { r: 35, g: 95, b: 165 },
    accent1: { r: 120, g: 200, b: 255 },
    accent2: { r: 190, g: 220, b: 255 },
  },
};

function getThemeParams(themeId) {
  switch (themeId) {
    case "tech":
      return { blobCount: 8, pulseSpeed: 1.25, scanlines: 0.22, pulseToBg: 0.55, glow: 1.15 };
    case "electronica":
      return { blobCount: 7, pulseSpeed: 1.05, scanlines: 0.18, pulseToBg: 0.5, glow: 1.1 };
    case "chill":
      return { blobCount: 6, pulseSpeed: 0.75, scanlines: 0.1, pulseToBg: 0.35, glow: 0.95 };
    case "dreams":
      return { blobCount: 7, pulseSpeed: 0.9, scanlines: 0.12, pulseToBg: 0.4, glow: 1.0 };
    case "hiphop":
      return { blobCount: 7, pulseSpeed: 1.0, scanlines: 0.16, pulseToBg: 0.45, glow: 1.2 };
    case "ambient":
      return { blobCount: 6, pulseSpeed: 0.55, scanlines: 0.08, pulseToBg: 0.28, glow: 0.9 };
    default:
      return { blobCount: 7, pulseSpeed: 1.0, scanlines: 0.14, pulseToBg: 0.4, glow: 1.0 };
  }
}

function clamp(x, min, max) {
  return Math.max(min, Math.min(max, x));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function mixRgb(a, b, t) {
  return {
    r: Math.round(lerp(a.r, b.r, t)),
    g: Math.round(lerp(a.g, b.g, t)),
    b: Math.round(lerp(a.b, b.b, t)),
  };
}

function rgbStr(c) {
  return `rgb(${c.r}, ${c.g}, ${c.b})`;
}

function setStatus(msg) {
  if (!statusEl) return;
  statusEl.textContent = msg;
}

function setMenuExpanded(expanded) {
  menu.classList.toggle("expanded", expanded);
  menuTab.setAttribute("aria-expanded", expanded ? "true" : "false");
  menuPanel.setAttribute("aria-hidden", expanded ? "false" : "true");
}

function updateMenuTabText() {
  // Mantiene la solapa chiquita pero con contexto.
  const autoMode = autoToggle ? autoToggle.checked : true;
  const themeId = autoMode ? currentThemeId : targetThemeId;
  const theme = THEMES[themeId]?.name || "Sintonia";
  menuTab.textContent = `Sintonia - ${theme}`;
}

function toggleMenu() {
  const expanded = menu.classList.contains("expanded");
  setMenuExpanded(!expanded);
  if (!expanded) {
    // Si se expande, actualizamos UI por si el theme cambió mientras estaba minimizado.
    updateMenuTabText();
  }
}

function resize() {
  // En configuraciones multi-monitor, un DPR muy alto vuelve el canvas gigantesco
  // y puede degradar la calidad o el rendimiento (se “pierden” detalles).
  dpr = Math.min(2, window.devicePixelRatio || 1);
  w = window.innerWidth;
  h = window.innerHeight;

  canvas.width = Math.max(1, Math.floor(w * dpr));
  canvas.height = Math.max(1, Math.floor(h * dpr));

  // Dibujamos en coordenadas CSS (pixeles lógicos).
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawIdle(now) {
  // “Color vivo” incluso sin mic para que no se vea negro frío.
  const t = (now || performance.now()) / 1000;
  const a = THEMES[currentThemeId];
  const b = THEMES[targetThemeId];
  const blend = 0.5 + 0.5 * Math.sin(t * 0.25);

  const bgA = mixRgb(a.bgA, b.bgA, blend);
  const bgB = mixRgb(a.bgB, b.bgB, blend);

  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, rgbStr(bgA));
  g.addColorStop(1, rgbStr(bgB));

  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Vignette
  const vig = ctx.createRadialGradient(w * 0.5, h * 0.45, 0, w * 0.5, h * 0.5, Math.max(w, h) * 0.75);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(0,0,0,0.38)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);
}

function computeFeatures() {
  const binCount = analyser.frequencyBinCount;

  // 1) Promedios por regiones
  const bassEnd = Math.max(2, Math.floor(binCount * 0.08));
  const midEnd = Math.max(bassEnd + 1, Math.floor(binCount * 0.22));
  const trebleStart = midEnd;
  const trebleEnd = Math.max(trebleStart + 1, Math.floor(binCount * 0.55));

  let sum = 0;
  let bassSum = 0;
  let midSum = 0;
  let trebleSum = 0;
  let bassN = 0;
  let midN = 0;
  let trebleN = 0;

  // 2) Centroide espectral (normalizado 0..1)
  let weighted = 0;
  let weightSum = 0;

  let framePeak = 0;

  for (let i = 0; i < binCount; i++) {
    const v = dataArray[i] / 255; // 0..1
    sum += v;
    weightSum += dataArray[i];
    weighted += dataArray[i] * i;
    if (dataArray[i] > framePeak) framePeak = dataArray[i];

    if (i < bassEnd) {
      bassSum += v;
      bassN++;
    } else if (i < midEnd) {
      midSum += v;
      midN++;
    } else if (i < trebleEnd) {
      trebleSum += v;
      trebleN++;
    }
  }

  const energy = sum / binCount; // 0..1
  const bass = bassN ? bassSum / bassN : 0;
  const mid = midN ? midSum / midN : 0;
  const treble = trebleN ? trebleSum / trebleN : 0;

  const centroid = weightSum > 0 ? weighted / (weightSum * (binCount - 1)) : 0; // 0..1
  const peak01 = framePeak / 255;

  // Suavizado para detectar “movimiento” entre frames.
  const prevSmoothed = smoothedPeak;
  smoothedPeak = lerp(smoothedPeak, peak01, 0.15);
  const motion = clamp(Math.abs(peak01 - prevSmoothed), 0, 1);

  return { energy, bass, mid, treble, centroid, peak01, motion };
}

function decideTheme(features, now) {
  const { energy, bass, mid, treble, centroid, motion } = features;

  // Scores en 0..1 aproximado.
  const score = {
    tech: energy * 0.42 + centroid * 0.33 + motion * 0.25 + mid * 0.1,
    electronica: energy * 0.45 + (mid * 0.35 + treble * 0.3) * 0.5 + motion * 0.1,
    chill: (1 - energy) * 0.55 + (1 - motion) * 0.35 + (1 - centroid) * 0.2,
    dreams: (1 - motion) * 0.35 + centroid * 0.3 + energy * 0.18 + (1 - bass) * 0.18,
    hiphop: bass * 0.45 + energy * 0.2 + motion * 0.35,
    ambient: (1 - motion) * 0.35 + (1 - energy) * 0.28 + centroid * 0.18 + treble * 0.15,
  };

  const entries = Object.entries(score).sort((a, b) => b[1] - a[1]);
  const best = entries[0];
  const second = entries[1];

  const bestId = best[0];
  const bestScore = best[1];
  const secondScore = second ? second[1] : 0;

  const margin = bestScore - secondScore;
  const minScoreToSwitch = 0.38;
  const minMargin = 0.06;

  if (bestScore < minScoreToSwitch) return;
  if (margin < minMargin) return;
  if (bestId === targetThemeId) return;

  // Evita cambiar demasiado seguido.
  if (now - lastThemeDecision < themeDecisionEveryMs) return;

  targetThemeId = bestId;
  themeTransitionStart = now;
  lastThemeDecision = now;
}

function getBlendedPalette(now) {
  const from = THEMES[currentThemeId];
  const to = THEMES[targetThemeId];

  const elapsed = themeTransitionStart ? now - themeTransitionStart : themeTransitionMs;
  const t = clamp(elapsed / themeTransitionMs, 0, 1);

  if (t >= 1 && currentThemeId !== targetThemeId) {
    currentThemeId = targetThemeId;
    themeTransitionStart = 0;
    updateMenuTabText();
  }

  return {
    t,
    bgA: mixRgb(from.bgA, to.bgA, t),
    bgB: mixRgb(from.bgB, to.bgB, t),
    accent1: mixRgb(from.accent1, to.accent1, t),
    accent2: mixRgb(from.accent2, to.accent2, t),
  };
}

function drawFrame(now) {
  if (!analyser || !dataArray) return;

  analyser.getByteFrequencyData(dataArray);

  const features = computeFeatures();

  const autoMode = autoToggle ? autoToggle.checked : true;
  if (autoMode && now - lastThemeDecision > themeDecisionEveryMs) {
    decideTheme(features, now);
  }

  const palette = getBlendedPalette(now);
  const paletteVar = applyPaletteVariant(palette, now);

  // Fondo full pantalla con gradiente (colores según estilo).
  const params = getThemeParams(autoMode ? currentThemeId : targetThemeId);
  const t = now / 1000;
  const energy = clamp(features.energy, 0, 1);
  const motion = clamp(features.motion, 0, 1);
  const centroid = clamp(features.centroid, 0, 1);

  const pulse = clamp(0.08 + energy * 0.9 + motion * 0.7 + features.peak01 * 0.45, 0, 1);

  // Beat: umbral sensible (para micro con voz/ambiente suele ser mejor relajarlo).
  const beatNow =
    features.energy > 0.08 && motion > 0.12 && features.peak01 > 0.2 && now - lastBeatAt > 140;

  // Decaimiento del flash.
  const dt = lastFrameAt ? now - lastFrameAt : 16;
  lastFrameAt = now;
  beatFlash *= Math.exp(-dt / 120);

  if (beatNow) {
    lastBeatAt = now;
    beatFlash = Math.min(1, beatFlash + 0.9);
    beatSide = 1 - beatSide;
  }

  const ang = (t * 0.12 + centroid * 1.6 + motion * 0.85) * Math.PI * 2;
  const cx = w * 0.5;
  const cy = h * 0.5;
  // “Strobe” del gradiente en beats para que el cambio se note sí o sí.
  const strobe = 1 + beatFlash * 2.2;
  const dx = Math.cos(ang) * w * (0.22 + 0.75 * pulse) * strobe;
  const dy = Math.sin(ang) * h * (0.18 + 0.65 * pulse) * strobe;

  const bg = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
  const baseMix = params.pulseToBg * pulse;
  const flashMix = clamp(beatFlash * 0.95, 0, 1);
  const altA = beatSide ? palette.accent1 : palette.accent2;
  const altB = beatSide ? palette.accent2 : palette.accent1;

  const bgA = mixRgb(paletteVar.bgA, altA, clamp(baseMix + flashMix * 0.95, 0, 1));
  const bgB = mixRgb(paletteVar.bgB, altB, clamp(baseMix + flashMix * 0.95, 0, 1));

  bg.addColorStop(0, rgbStr(bgA));
  bg.addColorStop(1, rgbStr(bgB));
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Vignette para que los “neones” se vean más definidos.
  const vig = ctx.createRadialGradient(w * 0.5, h * 0.45, 0, w * 0.5, h * 0.5, Math.max(w, h) * 0.75);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, beatNow ? "rgba(0,0,0,0.30)" : "rgba(0,0,0,0.40)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);

  // Nebulosa de fondo (sin barras): círculos suaves que responden a energía/movimiento.
  ctx.globalCompositeOperation = "screen";
  const areaFactor = clamp((w * h) / (1920 * 1080), 0.6, 3);
  const blobsBase = params.blobCount + Math.floor(pulse * 6);
  const blobs = Math.min(30, Math.floor(blobsBase * Math.sqrt(areaFactor)));
  const maxDim = Math.max(w, h);
  const accentA = beatSide ? paletteVar.accent1 : paletteVar.accent2;
  const accentB = beatSide ? paletteVar.accent2 : paletteVar.accent1;

  for (let i = 0; i < blobs; i++) {
    const phase = t * (0.10 + i * 0.022) + centroid * 2.6 + i * 2.0 + motion * 0.9;
    const bx = w * (0.5 + 0.33 * Math.cos(phase));
    const by = h * (0.5 + 0.24 * Math.sin(phase * 1.13));

    const baseR = maxDim * (0.11 + i * 0.014);
    const r = baseR * (0.55 + 1.2 * energy + 1.15 * motion + 0.9 * pulse) * params.glow;

    const cMix = mixRgb(accentA, accentB, (i + centroid * 1.2) / (blobs + 0.7));
    const inner = { r: cMix.r, g: cMix.g, b: cMix.b };

    const grad = ctx.createRadialGradient(bx, by, r * 0.02, bx, by, r);
    const alpha = (0.03 + 0.45 * energy + 0.40 * motion) * params.glow * (0.45 + 0.7 * pulse);
    grad.addColorStop(0, `rgba(${inner.r}, ${inner.g}, ${inner.b}, ${clamp(alpha, 0, 0.6)})`);
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  // Scanlines sutiles que “parpadean” con el beat.
  const scanAlpha = params.scanlines * (0.06 + 0.35 * energy + 0.6 * motion) * (beatNow ? 1.8 : 1);
  if (scanAlpha > 0.001) {
    ctx.globalCompositeOperation = "overlay";
    ctx.fillStyle = `rgba(255,255,255,${clamp(scanAlpha, 0, 0.22)})`;
    const step = Math.max(3, Math.floor(16 - 10 * energy - 8 * motion));
    for (let y = 0; y < h; y += step) {
      ctx.fillRect(0, y, w, 1);
    }
  }

  // Flash del beat para que el cambio se note inmediato.
  if (beatNow) {
    ctx.globalCompositeOperation = "screen";
    const a = clamp(0.08 + 0.26 * pulse, 0, 0.45);
    const flash = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) * 0.55);
    const c = mixRgb(paletteVar.accent1, paletteVar.accent2, features.centroid);
    flash.addColorStop(0, `rgba(${c.r}, ${c.g}, ${c.b}, ${a})`);
    flash.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = flash;
    ctx.fillRect(0, 0, w, h);
  }

  ctx.globalCompositeOperation = "source-over";

  // Estado para mostrar dentro del menú (el canvas solo dibuja fondo).
  if (now - lastUiUpdate > uiIntervalMs) {
    lastUiUpdate = now;
    const styleName = THEMES[currentThemeId]?.name || "Sintonia";
    const level = Math.round(features.peak01 * 255);
    const autoMode = autoToggle ? autoToggle.checked : true;
    setStatus(
      autoMode ? `Auto (${styleName}) | Nivel: ${level}/255` : `Manual (${styleName}) | Nivel: ${level}/255`
    );
  }
}

function loop(now) {
  drawFrame(now);
  rafId = requestAnimationFrame(loop);
}

function selectedDeviceId() {
  const v = micSelect?.value;
  return v && v !== "undefined" ? v : "";
}

async function populateMicrophones() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const mics = devices.filter((d) => d.kind === "audioinput");

  micSelect.innerHTML = "";

  if (mics.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "No se detectaron microfonos";
    micSelect.appendChild(opt);
    return;
  }

  for (const [idx, mic] of mics.entries()) {
    const opt = document.createElement("option");
    opt.value = mic.deviceId || "";
    opt.textContent = mic.label ? mic.label : `Micrófono ${idx + 1}`;
    micSelect.appendChild(opt);
  }
}

async function start() {
  startBtn.disabled = true;
  stopBtn.disabled = false;
  setStatus("Solicitando micrófono...");

  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Tu navegador no soporta getUserMedia.");
    }

    const deviceId = selectedDeviceId();
    const audioConstraints = deviceId
      ? { audio: { deviceId: { exact: deviceId } } }
      : { audio: true };

    stream = await navigator.mediaDevices.getUserMedia(audioConstraints);

    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    await audioCtx.resume();

    const source = audioCtx.createMediaStreamSource(stream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = fftSize;
    analyser.smoothingTimeConstant = 0.85;

    source.connect(analyser);
    dataArray = new Uint8Array(analyser.frequencyBinCount);

    smoothedPeak = 0;
    lastThemeDecision = 0;
    themeTransitionStart = 0;
    if (isAutoMode()) {
      targetThemeId = currentThemeId;
      themeTransitionStart = 0;
    } else {
      targetThemeId = styleSelect?.value || currentThemeId;
      themeTransitionStart = performance.now();
    }

    resize();
    rafId = requestAnimationFrame(loop);

    // Después de permiso, actualizar nombres de micrófonos (si el navegador los oculta antes).
    try {
      await populateMicrophones();
    } catch {
      // no-op
    }

    setStatus(`Estilo: ${THEMES[currentThemeId].name} | Listo. Hacé ruido.`);
  } catch (err) {
    console.error(err);
    setStatus(
      "No se pudo acceder al micrófono. Verificá permisos del navegador y que el sitio esté en `http://localhost`."
    );
    startBtn.disabled = false;
    stopBtn.disabled = true;
    analyser = null;
    dataArray = null;
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
  }
}

function stop() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = null;

  if (stream) {
    for (const track of stream.getTracks()) track.stop();
    stream = null;
  }

  if (audioCtx) {
    audioCtx.close().catch(() => {});
    audioCtx = null;
  }

  analyser = null;
  dataArray = null;
  smoothedPeak = 0;

  startBtn.disabled = false;
  stopBtn.disabled = true;
  targetThemeId = currentThemeId;

  setStatus("Detenido. Seleccioná un micrófono y apretá Iniciar.");
  drawIdle(performance.now());
}

function isAutoMode() {
  return autoToggle ? autoToggle.checked : true;
}

function setManualTheme(id, animate) {
  const themeId = id || currentThemeId;
  targetThemeId = themeId;
  themeTransitionStart = animate === false ? 0 : performance.now();
  lastThemeDecision = 0;
  updateMenuTabText();
}

function init() {
  setMenuExpanded(false);
  updateMenuTabText();

  resize();
  drawIdle(performance.now());

  startBtn.addEventListener("click", start);
  stopBtn.addEventListener("click", stop);
  menuTab.addEventListener("click", toggleMenu);

  if (autoToggle) {
    // Al inicio respetamos el toggle; si está en manual, sincronizamos el target al select.
    styleSelect.value = currentThemeId;
    styleSelect.disabled = isAutoMode();

    autoToggle.addEventListener("change", () => {
      const autoMode = isAutoMode();
      styleSelect.disabled = autoMode;

      if (autoMode) {
        // Reiniciamos decisión para que el auto “agarre” rápido.
        lastThemeDecision = 0;
        targetThemeId = currentThemeId;
        themeTransitionStart = 0;
        updateMenuTabText();
      } else {
        setManualTheme(styleSelect.value, true);
      }
    });

    styleSelect.addEventListener("change", () => {
      if (!isAutoMode()) {
        setManualTheme(styleSelect.value, true);
      }
    });
  }

  window.addEventListener("resize", resize, { passive: true });

  if (navigator.mediaDevices?.enumerateDevices) {
    // Best-effort: a veces las labels aparecen solo después del permiso.
    populateMicrophones().catch(() => {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "Micrófono(s) no disponible(s) aún";
      micSelect.appendChild(opt);
    });
  }

  setStatus("Presioná Iniciar para activar el micrófono.");
}

init();

