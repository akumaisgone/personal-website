(function () {
  function getHostWindow() {
    try {
      if (window.top && window.top.location && window.top.location.origin === window.location.origin) {
        return window.top;
      }
    } catch (_) {}
    return window;
  }

  function createLowpassSquareBuffer(ctx, freq, durationSec, gainPeak, glideToFreq) {
    const sr = ctx.sampleRate || 44100;
    const length = Math.max(1, Math.floor(sr * durationSec));
    const buf = ctx.createBuffer(1, length, sr);
    const data = buf.getChannelData(0);

    // 1-pole low-pass around ~2200Hz to remove harsh high harmonics
    const dt = 1 / sr;
    const rc = 1 / (2 * Math.PI * 2200);
    const alpha = dt / (rc + dt);

    let phase = 0;
    let lp = 0;
    const splitSample = Math.floor(sr * 0.045);

    for (let i = 0; i < length; i++) {
      const f = glideToFreq && i >= splitSample ? glideToFreq : freq;
      phase += (f / sr);
      if (phase >= 1) phase -= Math.floor(phase);
      const sq = phase < 0.5 ? 1 : -1;
      lp += alpha * (sq - lp);

      const t = i / length;
      const attack = Math.min(1, i / Math.max(1, Math.floor(sr * 0.003)));
      const decay = Math.pow(0.015, t);
      data[i] = lp * gainPeak * attack * decay;
    }
    return buf;
  }

  function buildEngine() {
    let ctx = null;
    let masterGain = null;
    let typeBuf = null;
    let moveBuf = null;
    let chimeBuf = null;
    let keepAliveStarted = false;

    function initCtx() {
      if (ctx) return true;
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return false;
      ctx = new AudioCtor();
      masterGain = ctx.createGain();
      masterGain.gain.value = 1;
      masterGain.connect(ctx.destination);

      typeBuf = createLowpassSquareBuffer(ctx, 560, 0.05, 0.085, 0);
      moveBuf = createLowpassSquareBuffer(ctx, 680, 0.042, 0.07, 0);
      chimeBuf = createLowpassSquareBuffer(ctx, 740, 0.115, 0.09, 980);
      return true;
    }

    function startKeepAlive() {
      if (!ctx || keepAliveStarted || ctx.state !== 'running') return;
      keepAliveStarted = true;
      try {
        // Sub-audible 1s loop prevents mobile OS from suspending the audio hardware between scenes
        const sr = ctx.sampleRate || 44100;
        const buf = ctx.createBuffer(1, sr, sr);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const g = ctx.createGain();
        g.gain.value = 0.00001;
        src.connect(g);
        g.connect(ctx.destination);
        src.start(0);
      } catch (_) {}
    }

    function triggerSilentUnlock() {
      if (!ctx) return;
      try {
        const buf = ctx.createBuffer(1, 1, ctx.sampleRate || 22050);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        src.start(0);
      } catch (_) {}
    }

    function ensure() {
      if (!initCtx()) return;
      if (ctx.state !== 'running') {
        triggerSilentUnlock();
        ctx.resume()
          .then(() => {
            if (ctx.state === 'running') startKeepAlive();
          })
          .catch(() => {});
      } else {
        startKeepAlive();
      }
    }

    function playBuffer(buf) {
      if (!initCtx()) return;
      if (ctx.state === 'running') {
        startKeepAlive();
        try {
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(masterGain);
          src.start(0);
        } catch (_) {}
        return;
      }
      const queuedAt = performance.now();
      triggerSilentUnlock();
      ctx.resume()
        .then(() => {
          if (ctx.state !== 'running') return;
          startKeepAlive();
          if (performance.now() - queuedAt > 110) return;
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(masterGain);
          src.start(0);
        })
        .catch(() => {});
    }

    function attachUnlockers(targetWin) {
      const events = ['pointerdown', 'mousedown', 'touchstart', 'touchend', 'click', 'keydown'];
      events.forEach((ev) => {
        targetWin.addEventListener(ev, ensure, { passive: true, capture: true });
      });
      targetWin.document.addEventListener('visibilitychange', () => {
        if (!ctx) return;
        if (targetWin.document.visibilityState === 'visible') {
          ensure();
        }
      });
    }

    return {
      ensure,
      attachUnlockers,
      typeBeep: () => playBuffer(typeBuf),
      moveBeep: () => playBuffer(moveBuf),
      advanceChime: () => playBuffer(chimeBuf),
      state: () => (ctx ? ctx.state : 'uninitialized'),
    };
  }

  const host = getHostWindow();
  if (!host.__akumaSfx) {
    host.__akumaSfx = buildEngine();
    host.__akumaSfx.attachUnlockers(host);
    host.__akumaSfx.ensure();
  }
  const engine = host.__akumaSfx;
  if (host !== window) {
    engine.attachUnlockers(window);
    engine.ensure();
  }
  window.akumaSfx = engine;

  // Restore fullscreen on first interaction when already entered earlier this session
  if (window.self === window.top) {
    const restoreFullscreen = () => {
      try {
        if (sessionStorage.getItem('akuma_fullscreen_wanted') !== '1') return;
        if (document.fullscreenElement || document.webkitFullscreenElement) return;
        const el = document.documentElement;
        if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
        else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
      } catch (_) {}
    };
    ['pointerdown', 'keydown'].forEach((ev) => {
      window.addEventListener(ev, restoreFullscreen, { passive: true, capture: true });
    });
  }

  function setupVerticalMonitorAdvisory() {
    if (window.self !== window.top) return;
    if (document.getElementById('pc-vertical-advisory')) return;

    const isCoarsePointer = () => window.matchMedia('(pointer: coarse)').matches;
    const isDismissed = () => {
      try {
        return sessionStorage.getItem('akuma_pc_portrait_ok') === '1';
      } catch (_) {
        return false;
      }
    };

    const style = document.createElement('style');
    style.textContent = `
      #pc-vertical-advisory {
        position: fixed;
        inset: 0;
        background: #000000;
        color: #ffffff;
        font-family: "Press Start 2P", "Courier New", monospace;
        display: none;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 22px;
        padding: 32px;
        text-align: center;
        z-index: 99999;
      }
      #pc-vertical-advisory.active {
        display: flex;
      }
      .pc-screen-icon {
        width: 74px;
        height: 46px;
        border: 3px solid #ffffff;
        border-radius: 4px;
        position: relative;
        box-shadow: 0 0 12px rgba(255, 255, 255, 0.25);
        animation: tiltMonitor 3.6s ease-in-out infinite;
      }
      .pc-screen-icon::after {
        content: "";
        position: absolute;
        left: 50%;
        bottom: -11px;
        transform: translateX(-50%);
        width: 24px;
        height: 3px;
        background: #ffffff;
      }
      @keyframes tiltMonitor {
        0%, 20% { transform: rotate(-90deg); }
        50%, 80% { transform: rotate(0deg); }
        100% { transform: rotate(-90deg); }
      }
      .pc-adv-title {
        font-size: clamp(12px, 1.8vw, 20px);
        line-height: 1.8;
        text-shadow: 0 0 10px rgba(255, 255, 255, 0.35);
      }
      .pc-adv-sub {
        max-width: min(620px, 86vw);
        font-size: clamp(8.5px, 1.1vw, 13px);
        color: #b5b5b5;
        line-height: 2;
      }
      .pc-adv-skip {
        margin-top: 8px;
        font-size: clamp(7px, 0.85vw, 10px);
        color: #666666;
        letter-spacing: 0.05em;
      }
    `;

    const overlay = document.createElement('div');
    overlay.id = 'pc-vertical-advisory';
    overlay.setAttribute('aria-live', 'polite');
    overlay.innerHTML = `
      <div class="pc-screen-icon"></div>
      <div class="pc-adv-title">ROTATE YOUR SCREEN</div>
      <div class="pc-adv-sub">it is advised to open this site on a horizontally placed screen</div>
      <div class="pc-adv-skip">(click anywhere to continue anyway)</div>
    `;

    function update() {
      const verticalPc = !isCoarsePointer() && window.innerHeight > window.innerWidth && !isDismissed();
      overlay.classList.toggle('active', verticalPc);
    }

    overlay.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      engine.ensure();
      engine.advanceChime();
      try {
        sessionStorage.setItem('akuma_pc_portrait_ok', '1');
      } catch (_) {}
      overlay.classList.remove('active');
    });

    const mount = () => {
      if (!document.head || !document.body) return;
      document.head.appendChild(style);
      document.body.appendChild(overlay);
      update();
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', mount);
    } else {
      mount();
    }
    window.addEventListener('resize', update);
  }

  setupVerticalMonitorAdvisory();
})();
