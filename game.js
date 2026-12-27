(() => {
  "use strict";

  const CANVAS_WIDTH = 960;
  const CANVAS_HEIGHT = 540;
  const MAX_DELTA_TIME = 0.05;

  const GameState = Object.freeze({
    MENU: "menu",
    PLAYING: "playing",
    PAUSED: "paused",
    WIN: "win",
    LOSE: "lose"
  });

  const VALID_STATES = new Set(Object.values(GameState));

  const PREVENT_DEFAULT_CODES = new Set([
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "Space"
  ]);

  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  const input = {
    keys: new Set(),
    justPressed: new Set(),
    mouse: {
      x: CANVAS_WIDTH / 2,
      y: CANVAS_HEIGHT / 2,
      rawClientX: 0,
      rawClientY: 0,
      inside: false,
      down: false,
      justClicked: false,
      lastClick: null
    },
    actions: {
      thrustUp: false,
      descend: false,
      moveLeft: false,
      moveRight: false,
      winch: false
    }
  };

  const debugConfig = {
    showOverlay: true
  };

  const loopMetrics = {
    rafId: null,
    lastTimestamp: 0,
    dt: 0,
    fps: 60,
    totalTime: 0
  };

  const mission = {
    timer: 0,
    statusMessage: ""
  };

  const uiButtons = {
    menu: [
      { id: "start", label: "Start Mission", x: 370, y: 310, w: 220, h: 48, primary: true }
    ],
    paused: [
      { id: "resume", label: "Resume (Esc)", x: 370, y: 230, w: 220, h: 44, primary: true },
      { id: "restart", label: "Restart (R)", x: 370, y: 288, w: 220, h: 44, primary: false },
      { id: "menu", label: "Main Menu (M)", x: 370, y: 346, w: 220, h: 44, primary: false }
    ],
    win: [
      { id: "restart", label: "Play Again (R)", x: 370, y: 285, w: 220, h: 46, primary: true },
      { id: "menu", label: "Main Menu (M)", x: 370, y: 345, w: 220, h: 44, primary: false }
    ],
    lose: [
      { id: "restart", label: "Retry Mission (R)", x: 370, y: 285, w: 220, h: 46, primary: true },
      { id: "menu", label: "Main Menu (M)", x: 370, y: 345, w: 220, h: 44, primary: false }
    ]
  };

  function resetMission() {
    mission.timer = 0;
    mission.statusMessage = "";
  }

  const stateManager = {
    current: GameState.MENU,
    previous: null,
    stateTime: 0,

    is(stateName) {
      return this.current === stateName;
    },

    setState(nextState, options = {}) {
      if (!VALID_STATES.has(nextState)) {
        console.warn(`Invalid game state: "${nextState}"`);
        return false;
      }

      const prevState = this.current;
      if (prevState === nextState && !options.force) {
        return false;
      }

      this.onExit(prevState, nextState);
      this.previous = prevState;
      this.current = nextState;
      this.stateTime = 0;
      this.onEnter(nextState, prevState, options);
      return true;
    },

    onExit(_prevState, _nextState) {
      // Reserved for state cleanup hooks
    },

    onEnter(nextState, prevState, options) {
      if (nextState === GameState.PLAYING) {
        const resuming = prevState === GameState.PAUSED && !options.reset;
        if (!resuming) {
          resetMission();
        }
      } else if (nextState === GameState.MENU) {
        resetMission();
      } else if (nextState === GameState.WIN || nextState === GameState.LOSE) {
        mission.statusMessage = options.message || "";
      }
    },

    restart() {
      this.setState(GameState.PLAYING, { reset: true, force: true });
    },

    togglePause() {
      if (this.current === GameState.PLAYING) {
        this.setState(GameState.PAUSED);
      } else if (this.current === GameState.PAUSED) {
        this.setState(GameState.PLAYING);
      }
    }
  };

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function getCanvasCoords(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const contentWidth = canvas.clientWidth || rect.width;
    const contentHeight = canvas.clientHeight || rect.height;
    const offsetX = clientX - rect.left - canvas.clientLeft;
    const offsetY = clientY - rect.top - canvas.clientTop;
    const scaleX = CANVAS_WIDTH / contentWidth;
    const scaleY = CANVAS_HEIGHT / contentHeight;

    return {
      x: clamp(offsetX * scaleX, 0, CANVAS_WIDTH),
      y: clamp(offsetY * scaleY, 0, CANVAS_HEIGHT),
      inside:
        offsetX >= 0 &&
        offsetX <= contentWidth &&
        offsetY >= 0 &&
        offsetY <= contentHeight
    };
  }

  function isPointInRect(x, y, rect) {
    return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
  }

  function handleButtonAction(buttonId) {
    switch (buttonId) {
      case "start":
        stateManager.setState(GameState.PLAYING, { reset: true });
        break;
      case "resume":
        stateManager.setState(GameState.PLAYING);
        break;
      case "restart":
        stateManager.restart();
        break;
      case "menu":
        stateManager.setState(GameState.MENU);
        break;
      default:
        break;
    }
  }

  function handleCanvasClick(x, y) {
    const buttons = uiButtons[stateManager.current];
    if (!buttons) {
      return;
    }
    for (const btn of buttons) {
      if (isPointInRect(x, y, btn)) {
        handleButtonAction(btn.id);
        break;
      }
    }
  }

  function updateInputActions() {
    const k = input.keys;
    input.actions.thrustUp = k.has("KeyW") || k.has("ArrowUp") || input.mouse.down;
    input.actions.descend = k.has("KeyS") || k.has("ArrowDown");
    input.actions.moveLeft = k.has("KeyA") || k.has("ArrowLeft");
    input.actions.moveRight = k.has("KeyD") || k.has("ArrowRight");
    input.actions.winch = k.has("KeyE");
  }

  function clearFrameInputEdges() {
    input.justPressed.clear();
    input.mouse.justClicked = false;
  }

  function clearHeldInputs() {
    input.keys.clear();
    input.justPressed.clear();
    input.mouse.down = false;
    input.mouse.justClicked = false;
    updateInputActions();
  }

  function handleKeyDown(e) {
    if (PREVENT_DEFAULT_CODES.has(e.code)) {
      e.preventDefault();
    }

    if (!input.keys.has(e.code)) {
      input.justPressed.add(e.code);
    }
    input.keys.add(e.code);

    if (e.code === "F3" || e.code === "Backquote") {
      e.preventDefault();
      debugConfig.showOverlay = !debugConfig.showOverlay;
      return;
    }

    if (e.code === "Escape") {
      if (stateManager.is(GameState.PLAYING) || stateManager.is(GameState.PAUSED)) {
        e.preventDefault();
        stateManager.togglePause();
      }
      return;
    }

    if (e.code === "KeyR") {
      if (
        stateManager.is(GameState.PLAYING) ||
        stateManager.is(GameState.PAUSED) ||
        stateManager.is(GameState.WIN) ||
        stateManager.is(GameState.LOSE)
      ) {
        e.preventDefault();
        stateManager.restart();
      }
      return;
    }

    if (e.code === "KeyM") {
      if (
        stateManager.is(GameState.PAUSED) ||
        stateManager.is(GameState.WIN) ||
        stateManager.is(GameState.LOSE)
      ) {
        e.preventDefault();
        stateManager.setState(GameState.MENU);
      }
      return;
    }

    if (e.code === "Enter" || e.code === "Space") {
      if (stateManager.is(GameState.MENU)) {
        e.preventDefault();
        stateManager.setState(GameState.PLAYING, { reset: true });
      }
    }
  }

  function updateMouseFromEvent(e) {
    input.mouse.rawClientX = Math.round(e.clientX);
    input.mouse.rawClientY = Math.round(e.clientY);
    const pos = getCanvasCoords(e.clientX, e.clientY);
    input.mouse.x = pos.x;
    input.mouse.y = pos.y;
    input.mouse.inside = pos.inside;
    return pos;
  }

  function bindEvents() {
    window.addEventListener("keydown", handleKeyDown);

    window.addEventListener("keyup", (e) => {
      input.keys.delete(e.code);
    });

    window.addEventListener("mousemove", (e) => {
      updateMouseFromEvent(e);
    });

    canvas.addEventListener("mouseleave", () => {
      input.mouse.inside = false;
    });

    canvas.addEventListener("mousedown", (e) => {
      if (e.button === 0) {
        const pos = updateMouseFromEvent(e);
        input.mouse.down = true;
        input.mouse.justClicked = true;
        input.mouse.lastClick = {
          x: Math.round(pos.x),
          y: Math.round(pos.y)
        };
        handleCanvasClick(pos.x, pos.y);
      }
    });

    window.addEventListener("mouseup", (e) => {
      if (e.button === 0) {
        input.mouse.down = false;
      }
    });

    window.addEventListener("blur", clearHeldInputs);

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        clearHeldInputs();
      } else {
        loopMetrics.lastTimestamp = 0;
      }
    });
  }

  function update(dt) {
    loopMetrics.totalTime += dt;
    stateManager.stateTime += dt;
    updateInputActions();

    switch (stateManager.current) {
      case GameState.MENU:
        break;
      case GameState.PLAYING:
        mission.timer += dt;
        break;
      case GameState.PAUSED:
      case GameState.WIN:
      case GameState.LOSE:
        break;
      default:
        break;
    }

    clearFrameInputEdges();
  }

  function formatTime(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const tenths = Math.floor((seconds * 10) % 10);
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
  }

  function drawBackdrop() {
    const sky = ctx.createLinearGradient(0, 0, 0, CANVAS_HEIGHT);
    sky.addColorStop(0, "#0d1b2e");
    sky.addColorStop(1, "#1b3352");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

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
  }

  function drawButton(btn) {
    const hovered = input.mouse.inside && isPointInRect(input.mouse.x, input.mouse.y, btn);
    ctx.save();
    ctx.fillStyle = btn.primary
      ? (hovered ? "#fbbf24" : "#f59e0b")
      : (hovered ? "#273b59" : "#1e293b");
    ctx.strokeStyle = btn.primary ? "#fde68a" : "#475569";
    ctx.lineWidth = 2;

    ctx.fillRect(btn.x, btn.y, btn.w, btn.h);
    ctx.strokeRect(btn.x, btn.y, btn.w, btn.h);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = btn.primary ? "#0f172a" : "#f8fafc";
    ctx.font = "bold 16px system-ui, sans-serif";
    ctx.fillText(btn.label, btn.x + btn.w / 2, btn.y + btn.h / 2);
    ctx.restore();
  }

  function drawMenu() {
    ctx.save();
    ctx.fillStyle = "rgba(11, 19, 32, 0.84)";
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2;
    ctx.fillRect(210, 120, 540, 290);
    ctx.strokeRect(210, 120, 540, 290);

    ctx.textAlign = "center";
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 32px system-ui, sans-serif";
    ctx.fillText("HELICOPTER RESCUE", CANVAS_WIDTH / 2, 182);

    ctx.fillStyle = "#f59e0b";
    ctx.font = "600 15px system-ui, sans-serif";
    ctx.fillText("G0984  •  Emergency  •  Land Safely & Extract Survivors", CANVAS_WIDTH / 2, 218);

    ctx.fillStyle = "#94a3b8";
    ctx.font = "14px system-ui, sans-serif";
    ctx.fillText("Press Enter / Space or click Start Mission", CANVAS_WIDTH / 2, 274);

    for (const btn of uiButtons.menu) {
      drawButton(btn);
    }
    ctx.restore();
  }

  function drawPlayingScene() {
    ctx.save();
    ctx.fillStyle = "rgba(11, 19, 32, 0.78)";
    ctx.fillRect(0, 0, CANVAS_WIDTH, 42);
    ctx.strokeStyle = "#2a3f5f";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 42);
    ctx.lineTo(CANVAS_WIDTH, 42);
    ctx.stroke();

    ctx.fillStyle = "#f8fafc";
    ctx.font = "600 14px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("STATE: PLAYING", 18, 26);

    ctx.textAlign = "center";
    ctx.fillStyle = "#f59e0b";
    ctx.fillText(`TIMER: ${formatTime(mission.timer)}`, CANVAS_WIDTH / 2, 26);

    ctx.textAlign = "right";
    ctx.fillStyle = "#94a3b8";
    ctx.fillText(`FPS: ${Math.round(loopMetrics.fps)}  •  dt: ${(loopMetrics.dt * 1000).toFixed(1)} ms`, CANVAS_WIDTH - 18, 26);

    ctx.textAlign = "center";
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "15px system-ui, sans-serif";
    ctx.fillText("Move mouse or press W A S D / Arrows / E  •  Esc: Pause  |  R: Restart", CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2 - 20);
    ctx.restore();
  }

  function drawModalOverlay({ title, titleColor, subtitle, buttons }) {
    ctx.save();
    ctx.fillStyle = "rgba(5, 10, 18, 0.72)";
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    ctx.fillStyle = "rgba(15, 23, 42, 0.94)";
    ctx.strokeStyle = titleColor;
    ctx.lineWidth = 2;
    ctx.fillRect(260, 110, 440, 315);
    ctx.strokeRect(260, 110, 440, 315);

    ctx.textAlign = "center";
    ctx.fillStyle = titleColor;
    ctx.font = "bold 28px system-ui, sans-serif";
    ctx.fillText(title, CANVAS_WIDTH / 2, 165);

    ctx.fillStyle = "#cbd5e1";
    ctx.font = "15px system-ui, sans-serif";
    ctx.fillText(subtitle, CANVAS_WIDTH / 2, 200);

    for (const btn of buttons) {
      drawButton(btn);
    }
    ctx.restore();
  }

  function drawPointerReticle() {
    if (!input.mouse.inside) {
      return;
    }

    const x = Math.round(input.mouse.x);
    const y = Math.round(input.mouse.y);

    ctx.save();
    ctx.strokeStyle = input.mouse.down ? "#22c55e" : "#38bdf8";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x, y, input.mouse.down ? 9 : 7, 0, Math.PI * 2);
    ctx.moveTo(x - 12, y);
    ctx.lineTo(x + 12, y);
    ctx.moveTo(x, y - 12);
    ctx.lineTo(x, y + 12);
    ctx.stroke();

    const label = `(${x}, ${y})`;
    ctx.font = "11px monospace";
    const textW = ctx.measureText(label).width;
    const tagX = x + 14 + textW > CANVAS_WIDTH - 6 ? x - textW - 18 : x + 12;
    const tagY = y - 14 < 12 ? y + 18 : y - 10;

    ctx.fillStyle = "rgba(11, 19, 32, 0.85)";
    ctx.fillRect(tagX - 3, tagY - 10, textW + 6, 14);
    ctx.fillStyle = input.mouse.down ? "#4ade80" : "#7dd3fc";
    ctx.textAlign = "left";
    ctx.fillText(label, tagX, tagY + 1);
    ctx.restore();
  }

  function drawDebugOverlay() {
    if (!debugConfig.showOverlay) {
      return;
    }

    const boxX = 16;
    const boxY = 438;
    const boxW = 928;
    const boxH = 88;

    const heldKeys = Array.from(input.keys);
    const keyListText = heldKeys.length > 0 ? heldKeys.join(", ") : "None";
    const truncatedKeys = keyListText.length > 34 ? `${keyListText.slice(0, 31)}...` : keyListText;

    const lastClickText = input.mouse.lastClick
      ? `(${input.mouse.lastClick.x}, ${input.mouse.lastClick.y})`
      : "None";

    const activeActions = [];
    if (input.actions.thrustUp) activeActions.push("THRUST");
    if (input.actions.descend) activeActions.push("DESCEND");
    if (input.actions.moveLeft) activeActions.push("LEFT");
    if (input.actions.moveRight) activeActions.push("RIGHT");
    if (input.actions.winch) activeActions.push("WINCH");

    ctx.save();
    ctx.fillStyle = "rgba(8, 15, 28, 0.88)";
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 1.5;
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeRect(boxX, boxY, boxW, boxH);

    // Header
    ctx.fillStyle = "#38bdf8";
    ctx.font = "bold 11px monospace";
    ctx.textAlign = "left";
    ctx.fillText("INPUT DEBUG OVERLAY (F3 / ` to toggle)", boxX + 12, boxY + 17);

    ctx.textAlign = "right";
    ctx.fillStyle = "#94a3b8";
    ctx.fillText(`STATE: ${stateManager.current.toUpperCase()}`, boxX + boxW - 12, boxY + 17);

    ctx.strokeStyle = "rgba(56, 189, 248, 0.25)";
    ctx.beginPath();
    ctx.moveTo(boxX + 10, boxY + 24);
    ctx.lineTo(boxX + boxW - 10, boxY + 24);
    ctx.stroke();

    // Column 1: Pointer & Canvas Coords
    ctx.textAlign = "left";
    ctx.font = "12px monospace";
    ctx.fillStyle = "#e2e8f0";
    ctx.fillText(
      `Canvas Pointer : (${Math.round(input.mouse.x)}, ${Math.round(input.mouse.y)}) ${input.mouse.inside ? "[IN]" : "[OUT]"}`,
      boxX + 12,
      boxY + 44
    );
    ctx.fillStyle = "#94a3b8";
    ctx.fillText(
      `Client Pointer : (${input.mouse.rawClientX}, ${input.mouse.rawClientY})`,
      boxX + 12,
      boxY + 62
    );
    ctx.fillStyle = input.mouse.down ? "#4ade80" : "#cbd5e1";
    ctx.fillText(
      `Mouse Left Btn : ${input.mouse.down ? "DOWN" : "UP"}  | Last Click: ${lastClickText}`,
      boxX + 12,
      boxY + 80
    );

    // Column 2: Keyboard & Actions
    const col2X = boxX + 390;
    ctx.fillStyle = "#e2e8f0";
    ctx.fillText(`Held Keys (${heldKeys.length}): ${truncatedKeys}`, col2X, boxY + 44);

    ctx.fillStyle = activeActions.length > 0 ? "#fbbf24" : "#94a3b8";
    ctx.fillText(
      `Controls Active: ${activeActions.length > 0 ? activeActions.join(" + ") : "IDLE"}`,
      col2X,
      boxY + 62
    );

    ctx.fillStyle = "#94a3b8";
    ctx.fillText(
      `Lean Target X  : ${Math.round(input.mouse.x)} / ${CANVAS_WIDTH}`,
      col2X,
      boxY + 80
    );

    ctx.restore();
  }

  function render() {
    drawBackdrop();

    switch (stateManager.current) {
      case GameState.MENU:
        drawMenu();
        break;
      case GameState.PLAYING:
        drawPlayingScene();
        break;
      case GameState.PAUSED:
        drawPlayingScene();
        drawModalOverlay({
          title: "PAUSED",
          titleColor: "#f59e0b",
          subtitle: `Mission Time: ${formatTime(mission.timer)}`,
          buttons: uiButtons.paused
        });
        break;
      case GameState.WIN:
        drawPlayingScene();
        drawModalOverlay({
          title: "MISSION COMPLETE",
          titleColor: "#22c55e",
          subtitle: mission.statusMessage || `All survivors rescued in ${formatTime(mission.timer)}`,
          buttons: uiButtons.win
        });
        break;
      case GameState.LOSE:
        drawPlayingScene();
        drawModalOverlay({
          title: "MISSION FAILED",
          titleColor: "#ef4444",
          subtitle: mission.statusMessage || `Time elapsed: ${formatTime(mission.timer)}`,
          buttons: uiButtons.lose
        });
        break;
      default:
        break;
    }

    drawDebugOverlay();
    drawPointerReticle();
  }

  function gameLoop(timestamp) {
    if (!loopMetrics.lastTimestamp) {
      loopMetrics.lastTimestamp = timestamp;
    }

    const rawDt = (timestamp - loopMetrics.lastTimestamp) / 1000;
    const dt = Math.min(Math.max(rawDt, 0), MAX_DELTA_TIME);
    loopMetrics.lastTimestamp = timestamp;
    loopMetrics.dt = dt;
    if (rawDt > 0) {
      const instantFps = 1 / rawDt;
      loopMetrics.fps = loopMetrics.fps * 0.9 + Math.min(instantFps, 240) * 0.1;
    }

    update(dt);
    render();
    loopMetrics.rafId = requestAnimationFrame(gameLoop);
  }

  function init() {
    bindEvents();
    loopMetrics.rafId = requestAnimationFrame(gameLoop);

    window.HelicopterRescue = {
      GameState,
      getState: () => stateManager.current,
      setState: (next, opts) => stateManager.setState(next, opts),
      getInput: () => input
    };
  }

  init();
})();
