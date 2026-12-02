// ==============================================================================
// BACKEND CONFIGURATION (Update to your Render Web Service URL after deploy)
// ==============================================================================
const API_BASE_URL = "https://phato-backend.onrender.com";

// ASCII density ramp from dark to bright
const ASCII_CHARS = ["·", ":", "+", "*", "#", "@"];

// ==============================================================================
// YOUTUBE IFRAME API LOADER & CONTROLLER
// ==============================================================================
let ytPlayer = null;
let ytApiReadyPromise = null;
let loopMonitorInterval = null;
let activeLoopConfig = null;

function loadYouTubeAPI() {
  if (ytApiReadyPromise) return ytApiReadyPromise;
  ytApiReadyPromise = new Promise((resolve) => {
    if (window.YT && window.YT.Player) {
      resolve(window.YT);
      return;
    }
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevCallback === "function") prevCallback();
      resolve(window.YT);
    };
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(tag);
  });
  return ytApiReadyPromise;
}

async function initYouTubePlayer(videoId, startTime, endTime, autoplay = false) {
  await loadYouTubeAPI();
  activeLoopConfig = { videoId, startTime, endTime };

  return new Promise((resolve) => {
    if (ytPlayer) {
      ytPlayer.loadVideoById({
        videoId,
        startSeconds: startTime,
        endSeconds: endTime,
      });
      if (!autoplay) {
        ytPlayer.pauseVideo();
      }
      startHookLoopMonitor();
      resolve(ytPlayer);
      return;
    }

    ytPlayer = new window.YT.Player("yt-player", {
      height: "1",
      width: "1",
      videoId,
      playerVars: {
        autoplay: autoplay ? 1 : 0,
        controls: 0,
        disablekb: 1,
        fs: 0,
        modestbranding: 1,
        playsinline: 1,
        rel: 0,
        start: Math.floor(startTime),
      },
      events: {
        onReady: (event) => {
          if (autoplay) {
            event.target.seekTo(startTime, true);
            event.target.playVideo();
          }
          startHookLoopMonitor();
          resolve(event.target);
        },
        onStateChange: (event) => {
          if (event.data === window.YT.PlayerState.ENDED && activeLoopConfig) {
            event.target.seekTo(activeLoopConfig.startTime, true);
            event.target.playVideo();
          }
        },
      },
    });
  });
}

function startHookLoopMonitor() {
  if (loopMonitorInterval) clearInterval(loopMonitorInterval);
  loopMonitorInterval = setInterval(() => {
    if (!ytPlayer || !activeLoopConfig || typeof ytPlayer.getCurrentTime !== "function") return;
    if (ytPlayer.getPlayerState && ytPlayer.getPlayerState() === window.YT.PlayerState.PLAYING) {
      const current = ytPlayer.getCurrentTime();
      if (current >= activeLoopConfig.endTime - 0.12) {
        ytPlayer.seekTo(activeLoopConfig.startTime, true);
      }
    }
  }, 100);
}

function stopHookPlayback() {
  if (loopMonitorInterval) {
    clearInterval(loopMonitorInterval);
    loopMonitorInterval = null;
  }
  if (ytPlayer && typeof ytPlayer.pauseVideo === "function") {
    ytPlayer.pauseVideo();
  }
}

// ==============================================================================
// UTILITIES (Time formatting, Image Compression, LRC Parsing)
// ==============================================================================
function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toString().padStart(2, "0")}`;
}

function formatLrcTimestamp(sec) {
  const mins = Math.floor(sec / 60);
  const rem = (sec % 60).toFixed(2).padStart(5, "0");
  return `[${mins.toString().padStart(2, "0")}:${rem}]`;
}

function compressPortraitImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 320;
        let { width, height } = img;
        if (width > height && width > maxSide) {
          height = Math.round((height * maxSide) / width);
          width = maxSide;
        } else if (height >= width && height > maxSide) {
          width = Math.round((width * maxSide) / height);
          height = maxSide;
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#000000";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
        const approxKB = Math.round((dataUrl.length * 3) / 4 / 1024);
        resolve({ dataUrl, width, height, approxKB });
      };
      img.onerror = () => reject(new Error("Invalid image file."));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error("Failed to read file."));
    reader.readAsDataURL(file);
  });
}

function cleanSongQuery(title) {
  return title
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/official\s*(music\s*)?video|audio|lyrics|hd|4k|mv|visualizer/gi, " ")
    .replace(/[|•–—-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseLrcString(lrcText) {
  const lines = lrcText.split(/\r?\n/);
  const parsed = [];
  const regex = /\[(\d{1,2}):(\d{2}(?:\.\d{1,3})?)\](.*)/;

  for (const raw of lines) {
    const match = raw.match(regex);
    if (match) {
      const mins = parseInt(match[1], 10);
      const secs = parseFloat(match[2]);
      const text = match[3].trim();
      if (text) {
        parsed.push({ time: mins * 60 + secs, text });
      }
    }
  }
  return parsed.sort((a, b) => a.time - b.time);
}

function buildFinalLyricsArray(editorText, startTime, endTime) {
  const timestamped = parseLrcString(editorText);
  if (timestamped.length > 0) {
    return timestamped.filter((l) => l.time >= startTime - 1 && l.time <= endTime);
  }

  // Fallback: evenly distribute plain lines across hook duration
  const plainLines = editorText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (plainLines.length === 0) return [];
  const duration = Math.max(1, endTime - startTime);
  const step = duration / plainLines.length;
  return plainLines.map((text, idx) => ({
    time: Number((startTime + idx * step).toFixed(2)),
    text,
  }));
}

// ==============================================================================
// CREATOR MODE CONTROLLER
// ==============================================================================
function initCreatorMode() {
  const creatorView = document.getElementById("creator-view");
  creatorView.classList.remove("hidden");

  const state = {
    imageDataUrl: "",
    selectedTrack: null,
    startTime: 0,
    hookDuration: 30,
    rawLrcEntries: [],
    isPreviewing: false,
  };

  const imageInput = document.getElementById("image-input");
  const previewThumb = document.getElementById("preview-thumb");
  const uploadPlaceholder = document.getElementById("upload-placeholder");
  const imageMeta = document.getElementById("image-meta");

  const searchForm = document.getElementById("search-form");
  const searchInput = document.getElementById("search-input");
  const searchBtn = document.getElementById("search-btn");
  const searchStatus = document.getElementById("search-status");
  const searchResults = document.getElementById("search-results");

  const hookSection = document.getElementById("hook-section");
  const selectedTrackTitle = document.getElementById("selected-track-title");
  const hookRangeBadge = document.getElementById("hook-range-badge");
  const startSlider = document.getElementById("start-slider");
  const durationSlider = document.getElementById("duration-slider");
  const startTimeVal = document.getElementById("start-time-val");
  const durationVal = document.getElementById("duration-val");
  const previewHookBtn = document.getElementById("preview-hook-btn");

  const lyricsSection = document.getElementById("lyrics-section");
  const lyricsStatus = document.getElementById("lyrics-status");
  const lyricsEditor = document.getElementById("lyrics-editor");

  const generateSection = document.getElementById("generate-section");
  const generateBtn = document.getElementById("generate-btn");
  const shareResult = document.getElementById("share-result");
  const shareUrlInput = document.getElementById("share-url-input");
  const copyLinkBtn = document.getElementById("copy-link-btn");
  const openPreviewLink = document.getElementById("open-preview-link");

  function updateReadyState() {
    if (state.imageDataUrl && state.selectedTrack) {
      generateSection.classList.remove("hidden");
    }
  }

  function syncHookUI() {
    if (!state.selectedTrack) return;
    const maxStart = Math.max(0, state.selectedTrack.duration - 15);
    startSlider.max = String(maxStart);

    if (state.startTime > maxStart) {
      state.startTime = maxStart;
      startSlider.value = String(maxStart);
    }

    const maxAllowedDur = Math.min(45, state.selectedTrack.duration - state.startTime);
    if (state.hookDuration > maxAllowedDur) {
      state.hookDuration = Math.max(10, maxAllowedDur);
      durationSlider.value = String(state.hookDuration);
    }

    const endTime = Math.min(state.selectedTrack.duration, state.startTime + state.hookDuration);
    startTimeVal.textContent = formatTime(state.startTime);
    durationVal.textContent = `${state.hookDuration}s`;
    hookRangeBadge.textContent = `${formatTime(state.startTime)} - ${formatTime(endTime)}`;

    if (state.rawLrcEntries.length > 0) {
      const sliced = state.rawLrcEntries.filter(
        (line) => line.time >= state.startTime - 0.5 && line.time <= endTime
      );
      lyricsEditor.value = sliced
        .map((l) => `${formatLrcTimestamp(l.time)} ${l.text}`)
        .join("\n");
    }
  }

  // 1. Portrait Upload & Compression
  imageInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressPortraitImage(file);
      state.imageDataUrl = compressed.dataUrl;
      previewThumb.src = compressed.dataUrl;
      previewThumb.classList.remove("hidden");
      uploadPlaceholder.classList.add("hidden");
      imageMeta.textContent = `Compressed: ${compressed.width}×${compressed.height}px (~${compressed.approxKB} KB)`;
      imageMeta.classList.remove("hidden");
      updateReadyState();
    } catch (err) {
      imageMeta.textContent = err.message;
      imageMeta.classList.remove("hidden");
    }
  });

  // 2. YouTube Song Search
  searchForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const query = searchInput.value.trim();
    if (!query) return;

    searchBtn.disabled = true;
    searchBtn.textContent = "...";
    searchStatus.textContent = "Searching YouTube...";
    searchStatus.classList.remove("hidden");
    searchResults.innerHTML = "";

    try {
      const res = await fetch(`${API_BASE_URL}/api/search?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Search error");

      const tracks = data.results || [];
      if (tracks.length === 0) {
        searchStatus.textContent = "No playable tracks found. Try another query.";
        return;
      }

      searchStatus.classList.add("hidden");
      tracks.forEach((track) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "track-item";
        btn.innerHTML = `
          <img class="track-thumb" src="${track.thumbnail}" alt="" loading="lazy" />
          <div class="track-info">
            <div class="track-title"></div>
            <div class="track-dur">${formatTime(track.duration)}</div>
          </div>
        `;
        btn.querySelector(".track-title").textContent = track.title;
        btn.addEventListener("click", () => selectTrack(track, btn));
        searchResults.appendChild(btn);
      });
    } catch (err) {
      searchStatus.textContent = `Error: ${err.message}`;
    } finally {
      searchBtn.disabled = false;
      searchBtn.textContent = "Search";
    }
  });

  // 3. Track Selection + LRCLIB Fetch
  async function selectTrack(track, cardEl) {
    document.querySelectorAll(".track-item").forEach((el) => el.classList.remove("active"));
    cardEl.classList.add("active");

    stopHookPlayback();
    state.isPreviewing = false;
    previewHookBtn.textContent = "▶ Preview Hook";

    state.selectedTrack = track;
    state.startTime = Math.min(30, Math.max(0, Math.floor(track.duration * 0.25)));
    state.hookDuration = Math.min(30, track.duration - state.startTime);

    startSlider.value = String(state.startTime);
    durationSlider.value = String(state.hookDuration);
    selectedTrackTitle.textContent = track.title;

    hookSection.classList.remove("hidden");
    lyricsSection.classList.remove("hidden");
    updateReadyState();

    // Fetch synced lyrics from LRCLIB
    state.rawLrcEntries = [];
    lyricsStatus.textContent = "Fetching synced lyrics...";
    lyricsEditor.value = "";
    syncHookUI();

    try {
      const cleanQ = cleanSongQuery(track.title);
      const lrcRes = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(cleanQ)}`);
      if (lrcRes.ok) {
        const lrcList = await lrcRes.json();
        const match = Array.isArray(lrcList)
          ? lrcList.find((item) => item.syncedLyrics)
          : null;
        if (match && match.syncedLyrics) {
          state.rawLrcEntries = parseLrcString(match.syncedLyrics);
          lyricsStatus.textContent = "Auto-synced via LRCLIB";
          syncHookUI();
          return;
        }
      }
      lyricsStatus.textContent = "No synced LRC found — add custom lines";
    } catch {
      lyricsStatus.textContent = "Offline — enter custom captions";
    }
  }

  startSlider.addEventListener("input", () => {
    state.startTime = parseInt(startSlider.value, 10);
    syncHookUI();
    if (state.isPreviewing && state.selectedTrack) {
      const endTime = state.startTime + state.hookDuration;
      activeLoopConfig = {
        videoId: state.selectedTrack.videoId,
        startTime: state.startTime,
        endTime,
      };
      if (ytPlayer && typeof ytPlayer.seekTo === "function") {
        ytPlayer.seekTo(state.startTime, true);
      }
    }
  });

  durationSlider.addEventListener("input", () => {
    state.hookDuration = parseInt(durationSlider.value, 10);
    syncHookUI();
    if (state.isPreviewing && state.selectedTrack) {
      activeLoopConfig.endTime = state.startTime + state.hookDuration;
    }
  });

  previewHookBtn.addEventListener("click", async () => {
    if (!state.selectedTrack) return;
    if (state.isPreviewing) {
      stopHookPlayback();
      state.isPreviewing = false;
      previewHookBtn.textContent = "▶ Preview Hook";
      return;
    }

    state.isPreviewing = true;
    previewHookBtn.textContent = "■ Stop Preview";
    const endTime = state.startTime + state.hookDuration;
    await initYouTubePlayer(state.selectedTrack.videoId, state.startTime, endTime, true);
  });

  // 4. Generate Share Link
  generateBtn.addEventListener("click", async () => {
    if (!state.imageDataUrl || !state.selectedTrack) return;

    stopHookPlayback();
    state.isPreviewing = false;
    previewHookBtn.textContent = "▶ Preview Hook";

    generateBtn.disabled = true;
    generateBtn.textContent = "Creating Portrait...";

    const endTime = Math.min(state.selectedTrack.duration, state.startTime + state.hookDuration);
    const lyrics = buildFinalLyricsArray(lyricsEditor.value, state.startTime, endTime);

    try {
      const res = await fetch(`${API_BASE_URL}/api/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image: state.imageDataUrl,
          videoId: state.selectedTrack.videoId,
          songTitle: state.selectedTrack.title,
          startTime: state.startTime,
          endTime,
          lyrics,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to generate link");

      const shareUrl = `${window.location.origin}${window.location.pathname}?id=${encodeURIComponent(
        data.id
      )}`;
      shareUrlInput.value = shareUrl;
      openPreviewLink.href = shareUrl;
      shareResult.classList.remove("hidden");
    } catch (err) {
      alert(`Could not create link: ${err.message}`);
    } finally {
      generateBtn.disabled = false;
      generateBtn.textContent = "Generate Shareable Link";
    }
  });

  copyLinkBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(shareUrlInput.value);
      copyLinkBtn.textContent = "Copied!";
      setTimeout(() => (copyLinkBtn.textContent = "Copy Link"), 1800);
    } catch {
      shareUrlInput.select();
      document.execCommand("copy");
    }
  });
}

// ==============================================================================
// VIEWER MODE: MEDIAPIPE FACE LANDMARKER + LIVING ASCII ENGINE
// ==============================================================================
async function detectFaceLandmarks(imgElement) {
  try {
    const vision = await import(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm"
    );
    const filesetResolver = await vision.FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
    );
    const faceLandmarker = await vision.FaceLandmarker.createFromOptions(filesetResolver, {
      baseOptions: {
        modelAssetPath:
          "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
        delegate: "CPU",
      },
      runningMode: "IMAGE",
      numFaces: 1,
    });

    const result = faceLandmarker.detect(imgElement);
    faceLandmarker.close();

    if (result.faceLandmarks && result.faceLandmarks.length > 0) {
      const lm = result.faceLandmarks[0];
      // Standard MediaPipe FaceMesh eye & forehead indices
      const leftEyeIdx = [33, 133, 159, 145, 160, 144, 158, 153];
      const rightEyeIdx = [362, 263, 386, 374, 387, 373, 385, 380];
      const foreheadIdx = [10, 151, 338, 297, 109, 67];

      const getBox = (indices) => {
        let minX = 1, maxX = 0, minY = 1, maxY = 0;
        for (const i of indices) {
          const p = lm[i];
          if (!p) continue;
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
        return {
          cx: (minX + maxX) * 0.5,
          cy: (minY + maxY) * 0.5,
          rx: Math.max(0.028, (maxX - minX) * 0.65),
          ry: Math.max(0.016, (maxY - minY) * 0.85),
        };
      };

      const avgForeheadY =
        foreheadIdx.reduce((acc, idx) => acc + (lm[idx]?.y ?? 0.25), 0) / foreheadIdx.length;

      return {
        leftEye: getBox(leftEyeIdx),
        rightEye: getBox(rightEyeIdx),
        hairlineY: Math.max(0.14, avgForeheadY),
      };
    }
  } catch {
    // Fall back gracefully if CDN or WASM is blocked
  }

  // Proportional fallback coordinates for centered portraits
  return {
    leftEye: { cx: 0.39, cy: 0.43, rx: 0.048, ry: 0.022 },
    rightEye: { cx: 0.61, cy: 0.43, rx: 0.048, ry: 0.022 },
    hairlineY: 0.28,
  };
}

class LivingAsciiRenderer {
  constructor(canvas, imgElement, landmarks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.img = imgElement;
    this.landmarks = landmarks;

    this.particles = [];
    this.cellSize = 8;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = 0;
    this.height = 0;

    this.startTime = null;
    this.running = false;
    this.rafId = null;

    // Blink scheduler
    this.nextBlinkAt = 2800;
    this.blinkStart = 0;
    this.blinkDuration = 210;

    // Interactive ripple wave state
    this.ripples = [];
    this.pointerActive = false;
    this.lastPointerEmit = 0;

    this.bindEvents();
    this.resize();
  }

  bindEvents() {
    window.addEventListener("resize", () => this.resize());

    const emitRipple = (clientX, clientY, forceEmit = false) => {
      const now = performance.now();
      if (!forceEmit && now - this.lastPointerEmit < 28) return;
      this.lastPointerEmit = now;

      const rect = this.canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      this.ripples.push({ x, y, born: now });
      if (this.ripples.length > 14) this.ripples.shift();
    };

    this.canvas.addEventListener("pointerdown", (e) => {
      this.pointerActive = true;
      emitRipple(e.clientX, e.clientY, true);
    });

    this.canvas.addEventListener("pointermove", (e) => {
      if (this.pointerActive || e.pointerType === "mouse") {
        emitRipple(e.clientX, e.clientY, false);
      }
    });

    window.addEventListener("pointerup", () => {
      this.pointerActive = false;
    });

    this.canvas.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches[0]) {
          emitRipple(e.touches[0].clientX, e.touches[0].clientY, true);
        }
      },
      { passive: true }
    );

    this.canvas.addEventListener(
      "touchmove",
      (e) => {
        if (e.touches[0]) {
          emitRipple(e.touches[0].clientX, e.touches[0].clientY, false);
        }
      },
      { passive: true }
    );
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;

    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.buildParticleGrid();
  }

  buildParticleGrid() {
    // Reserve bottom 24% safe zone so lyrics never cover the portrait
    const safeBottomHeight = Math.max(135, this.height * 0.24);
    const usableHeight = this.height - safeBottomHeight - 24;
    const usableWidth = this.width - 24;

    const imgAspect = this.img.naturalWidth / Math.max(1, this.img.naturalHeight);
    let drawW = usableWidth;
    let drawH = drawW / imgAspect;
    if (drawH > usableHeight) {
      drawH = usableHeight;
      drawW = drawH * imgAspect;
    }

    const offsetX = (this.width - drawW) * 0.5;
    const offsetY = Math.max(14, (usableHeight - drawH) * 0.5 + 10);

    // Responsive grid density
    this.cellSize = this.width < 520 ? 6 : 7;
    const cols = Math.max(24, Math.floor(drawW / this.cellSize));
    const rows = Math.max(24, Math.floor(drawH / this.cellSize));

    const offscreen = document.createElement("canvas");
    offscreen.width = cols;
    offscreen.height = rows;
    const octx = offscreen.getContext("2d", { willReadFrequently: true });
    octx.drawImage(this.img, 0, 0, cols, rows);
    const pixels = octx.getImageData(0, 0, cols, rows).data;

    const prevMap = new Map();
    for (const p of this.particles) {
      prevMap.set(`${p.gx},${p.gy}`, p);
    }

    const nextParticles = [];
    const { leftEye, rightEye, hairlineY } = this.landmarks;

    for (let gy = 0; gy < rows; gy++) {
      const ny = (gy + 0.5) / rows;
      for (let gx = 0; gx < cols; gx++) {
        const idx = (gy * cols + gx) * 4;
        const r = pixels[idx];
        const g = pixels[idx + 1];
        const b = pixels[idx + 2];

        const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        if (lum < 0.055) continue; // Skip pure/near-black background

        const nx = (gx + 0.5) / cols;
        const charIdx = Math.min(
          ASCII_CHARS.length - 1,
          Math.floor(lum * ASCII_CHARS.length)
        );
        const char = ASCII_CHARS[charIdx];

        // Check eye region membership
        const dLeft =
          Math.pow((nx - leftEye.cx) / leftEye.rx, 2) +
          Math.pow((ny - leftEye.cy) / leftEye.ry, 2);
        const dRight =
          Math.pow((nx - rightEye.cx) / rightEye.rx, 2) +
          Math.pow((ny - rightEye.cy) / rightEye.ry, 2);
        const isEye = dLeft <= 1.0 || dRight <= 1.0;

        // Check upper hair region (above hairline & outer crown)
        const isHair = !isEye && ny < hairlineY + 0.05;

        const targetX = offsetX + (gx + 0.5) * this.cellSize;
        const targetY = offsetY + (gy + 0.5) * this.cellSize;

        const existing = prevMap.get(`${gx},${gy}`);
        const angle = Math.random() * Math.PI * 2;
        const dist = Math.max(this.width, this.height) * (0.45 + Math.random() * 0.55);

        nextParticles.push({
          gx,
          gy,
          targetX,
          targetY,
          startX: existing ? existing.x : this.width * 0.5 + Math.cos(angle) * dist,
          startY: existing ? existing.y : this.height * 0.42 + Math.sin(angle) * dist,
          x: existing ? existing.x : targetX,
          y: existing ? existing.y : targetY,
          vx: 0,
          vy: 0,
          r,
          g,
          b,
          char,
          isEye,
          isHair,
          phase: nx * 9.0 + ny * 6.0,
        });
      }
    }

    this.particles = nextParticles;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.startTime = performance.now();
    this.nextBlinkAt = this.startTime + 2900;
    const loop = (now) => {
      if (!this.running) return;
      this.render(now);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  render(now) {
    const ctx = this.ctx;
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, this.width, this.height);

    // 2.2s cubic easeOut scatter-to-assemble progress
    const elapsed = now - this.startTime;
    const rawT = Math.min(1, Math.max(0, elapsed / 2200));
    const assembleEase = 1 - Math.pow(1 - rawT, 3);

    // Eye blink envelope (0 = open, >0.45 = closed)
    let blinkAmount = 0;
    if (now >= this.nextBlinkAt && this.blinkStart === 0) {
      this.blinkStart = now;
    }
    if (this.blinkStart > 0) {
      const bElapsed = now - this.blinkStart;
      if (bElapsed <= this.blinkDuration) {
        blinkAmount = Math.sin((bElapsed / this.blinkDuration) * Math.PI);
      } else {
        this.blinkStart = 0;
        this.nextBlinkAt = now + 3500 + Math.random() * 700;
      }
    }

    // Prune expired ripples
    const rippleLife = 680;
    this.ripples = this.ripples.filter((rp) => now - rp.born < rippleLife);

    ctx.font = `600 ${this.cellSize + 1}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const waveRadius = 95;

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];

      // Base assembled coordinate
      let baseX = p.startX + (p.targetX - p.startX) * assembleEase;
      let baseY = p.startY + (p.targetY - p.startY) * assembleEase;

      // Flowing hair strand shimmer (exclusively upper hair region)
      let shimmerBoost = 1;
      if (p.isHair && rawT > 0.75) {
        const wave = Math.sin(now * 0.0024 + p.phase);
        baseX += wave * 1.45;
        baseY += Math.cos(now * 0.0019 + p.phase) * 0.65;
        shimmerBoost = 1 + wave * 0.1;
      }

      // Interactive radial touch/cursor ripple force
      let forceX = 0;
      let forceY = 0;
      let glowBoost = 0;

      for (let rIdx = 0; rIdx < this.ripples.length; rIdx++) {
        const rp = this.ripples[rIdx];
        const age = (now - rp.born) / rippleLife;
        const dx = baseX - rp.x;
        const dy = baseY - rp.y;
        const dist = Math.hypot(dx, dy);

        if (dist > 0.5 && dist < waveRadius) {
          const falloff = 1 - dist / waveRadius;
          const decay = 1 - age;
          const rippleWave = Math.sin(falloff * Math.PI * 1.35 - age * 5.5);
          const strength = Math.max(0, rippleWave) * falloff * decay * 14;
          forceX += (dx / dist) * strength;
          forceY += (dy / dist) * strength;
          glowBoost = Math.max(glowBoost, falloff * decay * 95);
        }
      }

      // Spring physics back to exact coordinates
      const targetPosX = baseX + forceX;
      const targetPosY = baseY + forceY;
      p.vx = (p.vx + (targetPosX - p.x) * 0.24) * 0.72;
      p.vy = (p.vy + (targetPosY - p.y) * 0.24) * 0.72;
      p.x += p.vx;
      p.y += p.vy;

      // Automatic eye blink morphing
      let drawChar = p.char;
      let lumScale = shimmerBoost;
      if (p.isEye && blinkAmount > 0.45) {
        drawChar = "—";
        lumScale *= 0.42;
      }

      const cr = Math.min(255, Math.round(p.r * lumScale + glowBoost));
      const cg = Math.min(255, Math.round(p.g * lumScale + glowBoost));
      const cb = Math.min(255, Math.round(p.b * lumScale + glowBoost));

      ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
      ctx.fillText(drawChar, p.x, p.y);
    }
  }
}

// ==============================================================================
// VIEWER MODE CONTROLLER
// ==============================================================================
async function initViewerMode(shareId) {
  const viewerView = document.getElementById("viewer-view");
  const tapOverlay = document.getElementById("tap-overlay");
  const expiredOverlay = document.getElementById("expired-overlay");
  const overlayTrackName = document.getElementById("overlay-track-name");
  const songPill = document.getElementById("song-pill");
  const lyricDisplay = document.getElementById("lyric-display");
  const canvas = document.getElementById("ascii-canvas");

  viewerView.classList.remove("hidden");

  let portraitData;
  try {
    const res = await fetch(`${API_BASE_URL}/api/get/${encodeURIComponent(shareId)}`);
    if (!res.ok) {
      tapOverlay.classList.add("hidden");
      expiredOverlay.classList.remove("hidden");
      return;
    }
    portraitData = await res.json();
  } catch {
    tapOverlay.classList.add("hidden");
    expiredOverlay.classList.remove("hidden");
    return;
  }

  overlayTrackName.textContent = portraitData.songTitle || "";
  songPill.textContent = portraitData.songTitle || "";

  // Preload image & run MediaPipe Face Landmarker while waiting for tap
  const imgElement = new Image();
  imgElement.crossOrigin = "anonymous";
  const imageLoadedPromise = new Promise((resolve) => {
    imgElement.onload = () => resolve();
    imgElement.src = portraitData.image;
  });

  await imageLoadedPromise;
  const landmarks = await detectFaceLandmarks(imgElement);
  const renderer = new LivingAsciiRenderer(canvas, imgElement, landmarks);

  // Pre-warm YouTube Player API
  loadYouTubeAPI();

  let started = false;
  const startExperience = async () => {
    if (started) return;
    started = true;
    tapOverlay.classList.add("hidden");

    // Start ASCII scatter-to-assemble animation immediately
    renderer.start();

    // Start YouTube hook audio loop
    await initYouTubePlayer(
      portraitData.videoId,
      portraitData.startTime,
      portraitData.endTime,
      true
    );

    // Synced caption loop driven by ytPlayer.getCurrentTime()
    const lyrics = Array.isArray(portraitData.lyrics) ? portraitData.lyrics : [];
    let lastRenderedText = "";

    const syncCaptions = () => {
      if (ytPlayer && typeof ytPlayer.getCurrentTime === "function" && lyrics.length > 0) {
        const currentSec = ytPlayer.getCurrentTime();
        let activeLine = "";

        for (let i = 0; i < lyrics.length; i++) {
          if (currentSec >= lyrics[i].time) {
            activeLine = lyrics[i].text;
          } else {
            break;
          }
        }

        if (activeLine !== lastRenderedText) {
          lastRenderedText = activeLine;
          lyricDisplay.classList.remove("lyric-animate");
          void lyricDisplay.offsetWidth; // Force reflow to restart animation
          lyricDisplay.textContent = activeLine;
          if (activeLine) {
            lyricDisplay.classList.add("lyric-animate");
          }
        }
      }
      requestAnimationFrame(syncCaptions);
    };

    requestAnimationFrame(syncCaptions);
  };

  tapOverlay.addEventListener("click", startExperience);
  tapOverlay.addEventListener("touchstart", startExperience, { passive: true });
}

// ==============================================================================
// ENTRYPOINT ROUTER
// ==============================================================================
document.addEventListener("DOMContentLoaded", () => {
  const params = new URLSearchParams(window.location.search);
  const shareId = params.get("id");
  if (shareId) {
    initViewerMode(shareId);
  } else {
    initCreatorMode();
  }
});
