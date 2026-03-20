const startBtn = document.getElementById("startBtn");
const statusEl = document.getElementById("status");
const canvas = document.getElementById("c");
const micSelect = document.getElementById("micSelect");

const ctx = canvas.getContext("2d", { alpha: false });

let audioCtx = null;
let analyser = null;
let dataArray = null;
let rafId = null;
let stream = null;
let resizeListenerAttached = false;

let w = 0;
let h = 0;
let dpr = 1;

const fftSize = 512; // Ajustable: 256/512 suelen ir bien para empezar.
const barCount = 128; // No dibujar todas las bandas para mantener FPS.
const uiIntervalMs = 150;
let lastUiUpdate = 0;
let lastPeak = 0;

function setStatus(msg) {
  statusEl.textContent = msg;
}

function drawIdle() {
  // Dibujamos un patrón de espera para confirmar que el canvas está “vivo”.
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = "rgba(255,255,255,0.05)";
  ctx.lineWidth = 1;

  const step = 48;
  ctx.beginPath();
  for (let x = 0; x <= w; x += step) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  for (let y = 0; y <= h; y += step) {
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();

  ctx.fillStyle = "rgba(255,255,255,0.45)";
  ctx.font = "14px system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("Canvas esperando micrófono", w / 2, h * 0.5);
}

function resize() {
  dpr = window.devicePixelRatio || 1;
  w = window.innerWidth;
  h = window.innerHeight;

  canvas.width = Math.max(1, Math.floor(w * dpr));
  canvas.height = Math.max(1, Math.floor(h * dpr));

  // Dibujamos en coordenadas CSS (pixeles lógicos).
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  if (!analyser) {
    drawIdle();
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

  startBtn.disabled = false;
  lastPeak = 0;
  setStatus("Detenido. Seleccioná un micrófono y apretá Iniciar.");

  drawIdle();
}

function renderLoop() {
  if (!analyser || !dataArray) return;

  // Frecuencias del espectro (0..255).
  analyser.getByteFrequencyData(dataArray);

  // Limpieza completa por frame.
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);

  // Dibujo de barras desde el espectro, agrupando bandas.
  const binCount = analyser.frequencyBinCount;
  const step = binCount / barCount;

  // Línea de referencia sutil (visual “ritmo” base).
  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.beginPath();
  ctx.moveTo(0, h * 0.75);
  ctx.lineTo(w, h * 0.75);
  ctx.stroke();

  let framePeak = 0;

  // Dibujamos barras desde el espectro, agrupando bandas.
  for (let b = 0; b < barCount; b++) {
    const from = Math.floor(b * step);
    const to = Math.min(binCount, Math.floor((b + 1) * step));

    // Tomamos el máximo del segmento para que reaccione rápido a picos.
    let peak = 0;
    for (let i = from; i < to; i++) {
      const v = dataArray[i];
      if (v > peak) peak = v;
    }

    if (peak > framePeak) framePeak = peak;

    const norm = peak / 255; // 0..1
    // Boost suave para que se vea incluso con audio bajo.
    const boosted = Math.pow(norm, 0.65);
    const barH = boosted * h;

    // Color dependiente de la intensidad (sin gradientes por performance).
    const r = Math.floor(30 + 225 * norm);
    const g = Math.floor(60 + 160 * norm);
    const bch = Math.floor(160 + 60 * norm);
    ctx.fillStyle = `rgb(${r}, ${g}, ${bch})`;

    const barW = Math.max(1, w / barCount);
    const x = Math.floor(b * barW);
    const drawW = Math.max(1, Math.floor(barW) - 1);

    // Barras desde abajo.
    ctx.fillRect(x, h - barH, drawW, barH);
  }

  lastPeak = framePeak;
  const now = performance.now();
  if (now - lastUiUpdate > uiIntervalMs) {
    lastUiUpdate = now;
    setStatus(`Escuchando... Nivel: ${Math.round(lastPeak)}/255`);
  }

  rafId = requestAnimationFrame(renderLoop);
}

async function populateMicrophones() {
  // Algunos navegadores devuelven labels solo después de pedir permiso.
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

function selectedDeviceId() {
  const v = micSelect?.value;
  return v && v !== "undefined" ? v : "";
}

async function start() {
  // Regla de oro: solo crear/capturar audio cuando el usuario haga clic.
  startBtn.disabled = true;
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
    // En algunos navegadores conviene forzar el resume explícito tras el gesto del usuario.
    await audioCtx.resume();

    const source = audioCtx.createMediaStreamSource(stream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = fftSize;

    // Suaviza un poco sin hacer el “ritmo” lento.
    analyser.smoothingTimeConstant = 0.85;

    source.connect(analyser);

    dataArray = new Uint8Array(analyser.frequencyBinCount);

    resize();

    // Mantener UI en vivo ante cambios de tamaño.
    if (!resizeListenerAttached) {
      window.addEventListener("resize", resize, { passive: true });
      resizeListenerAttached = true;
    }

    // Loop de render.
    rafId = requestAnimationFrame(renderLoop);

    // Después de pedir permiso, actualizamos labels (si el navegador los bloquea antes).
    try {
      await populateMicrophones();
    } catch {
      // Si falla, seguimos igual.
    }
  } catch (err) {
    console.error(err);
    setStatus(
      "No se pudo acceder al micrófono. Verificá permisos del navegador y que el sitio esté en `http://localhost`."
    );
    startBtn.disabled = false;
  }
}

startBtn.addEventListener("click", start);

// Ajuste inicial (aunque todavía no haya mic).
resize();
setStatus("Presioná “Iniciar” para activar el micrófono.");

// Si el usuario recarga o cambia de pestaña, evitamos estados raros.
document.addEventListener("visibilitychange", () => {
  // No forzamos stop para que sea simple; si querés, lo agregamos luego.
});

// Cargar lista de micrófonos al inicio (best-effort).
if (navigator.mediaDevices?.enumerateDevices) {
  populateMicrophones().catch(() => {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "Micrófono(s) no disponible(s) aún";
    micSelect.appendChild(opt);
  });
}

