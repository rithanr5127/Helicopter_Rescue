(() => {
  "use strict";

  const CANVAS_WIDTH = 960;
  const CANVAS_HEIGHT = 540;

  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  const state = {
    initialized: true,
    lastTime: 0,
    elapsed: 0,
    keys: new Set(),
    mouse: {
      x: CANVAS_WIDTH / 2,
      y: CANVAS_HEIGHT / 2,
      down: false
    }
  };

  function getCanvasCoords(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = CANVAS_WIDTH / rect.width;
    const scaleY = CANVAS_HEIGHT / rect.height;
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY
    };
  }

  function bindInput() {
    window.addEventListener("keydown", (e) => {
      state.keys.add(e.code);
    });

    window.addEventListener("keyup", (e) => {
      state.keys.delete(e.code);
    });

    canvas.addEventListener("mousemove", (e) => {
      const pos = getCanvasCoords(e.clientX, e.clientY);
      state.mouse.x = pos.x;
      state.mouse.y = pos.y;
    });

    canvas.addEventListener("mousedown", (e) => {
      if (e.button === 0) {
        const pos = getCanvasCoords(e.clientX, e.clientY);
        state.mouse.x = pos.x;
        state.mouse.y = pos.y;
        state.mouse.down = true;
      }
    });

    window.addEventListener("mouseup", (e) => {
      if (e.button === 0) {
        state.mouse.down = false;
      }
    });
  }

  function update(dt) {
    state.elapsed += dt;
  }

  function render() {
    // Background gradient
    const sky = ctx.createLinearGradient(0, 0, 0, CANVAS_HEIGHT);
    sky.addColorStop(0, "#0d1b2e");
    sky.addColorStop(1, "#1b3352");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    // Subtle frame grid
    ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
    ctx.lineWidth = 1;
    for (let x = 40; x < CANVAS_WIDTH; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, CANVAS_HEIGHT);
      ctx.stroke();
    }
    for (let y = 40; y < CANVAS_HEIGHT; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(CANVAS_WIDTH, y);
      ctx.stroke();
    }

    // Center title card (initial scaffold verification)
    ctx.fillStyle = "rgba(11, 19, 32, 0.78)";
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2;
    const cardW = 540;
    const cardH = 160;
    const cardX = (CANVAS_WIDTH - cardW) / 2;
    const cardY = (CANVAS_HEIGHT - cardH) / 2;
    ctx.fillRect(cardX, cardY, cardW, cardH);
    ctx.strokeRect(cardX, cardY, cardW, cardH);

    ctx.textAlign = "center";
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 30px system-ui, sans-serif";
    ctx.fillText("HELICOPTER RESCUE (G0984)", CANVAS_WIDTH / 2, cardY + 58);

    ctx.fillStyle = "#f59e0b";
    ctx.font = "600 15px system-ui, sans-serif";
    ctx.fillText("Emergency  •  960 × 540 Canvas Ready", CANVAS_WIDTH / 2, cardY + 92);

    ctx.fillStyle = "#94a3b8";
    ctx.font = "14px system-ui, sans-serif";
    ctx.fillText("Core scaffold initialized — awaiting game systems", CANVAS_WIDTH / 2, cardY + 124);
  }

  function loop(timestamp) {
    if (!state.lastTime) {
      state.lastTime = timestamp;
    }
    const dt = Math.min((timestamp - state.lastTime) / 1000, 0.05);
    state.lastTime = timestamp;

    update(dt);
    render();
    requestAnimationFrame(loop);
  }

  function init() {
    bindInput();
    requestAnimationFrame(loop);
  }

  init();
})();
