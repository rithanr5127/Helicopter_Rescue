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
    showOverlay: false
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

  // Sample scene entities used to render and inspect all procedural sprites
  const spriteShowcase = {
    helicopter: {
      x: 340,
      y: 195,
      w: 64,
      h: 28,
      angle: 0.06,
      rotorAngle: 0,
      thrusting: true,
      landed: false,
      aboard: 1,
      capacity: 3
    },
    rescueBase: {
      x: 36,
      y: 372,
      w: 168,
      h: 120,
      padY: 372,
      label: "RESCUE BASE"
    },
    landingPads: [
      { x: 420, y: 470, w: 120, h: 22, label: "PAD A", active: true },
      { x: 740, y: 316, w: 124, h: 22, label: "PAD B", active: false }
    ],
    survivors: [
      { x: 462, y: 470, w: 18, h: 28, state: "waiting", phase: 0.0, highlighted: true },
      { x: 502, y: 470, w: 18, h: 28, state: "waiting", phase: 1.8, highlighted: false },
      { x: 802, y: 316, w: 18, h: 28, state: "waiting", phase: 3.1, highlighted: false }
    ],
    obstacles: [
      { type: "rock", x: 258, y: 378, w: 92, h: 114, label: "ROCK" },
      { type: "tower", x: 586, y: 230, w: 54, h: 262, label: "TOWER" },
      { type: "building", x: 722, y: 338, w: 160, h: 154, label: "ROOFTOP" },
      { type: "barrier", x: 648, y: 446, w: 66, h: 46, label: "HAZARD" }
    ]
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

  // ---------------------------------------------------------------------------
  // Procedural Sprites (pure Canvas 2D, no external image files)
  // ---------------------------------------------------------------------------

  function drawRoundedRectPath(x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  function drawHazardStripes(x, y, w, h, stripeW = 8) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();

    ctx.fillStyle = "#0f172a";
    ctx.fillRect(x, y, w, h);

    ctx.fillStyle = "#f59e0b";
    for (let sx = -h; sx < w + h; sx += stripeW * 2) {
      ctx.beginPath();
      ctx.moveTo(x + sx, y + h);
      ctx.lineTo(x + sx + stripeW, y + h);
      ctx.lineTo(x + sx + stripeW + h, y);
      ctx.lineTo(x + sx + h, y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawHelicopterSprite(heli, time) {
    const bobOffset = heli.landed ? 0 : Math.sin(time * 3.2) * 3;
    const drawY = heli.y + bobOffset;

    ctx.save();
    ctx.translate(heli.x, drawY);
    ctx.rotate(heli.angle || 0);

    // Thruster downwash glow when thrusting
    if (heli.thrusting) {
      const pulse = 0.65 + 0.35 * Math.sin(time * 24);
      const washGrad = ctx.createRadialGradient(0, 18, 2, 0, 26, 26);
      washGrad.addColorStop(0, `rgba(251, 191, 36, ${0.4 * pulse})`);
      washGrad.addColorStop(1, "rgba(251, 191, 36, 0)");
      ctx.fillStyle = washGrad;
      ctx.beginPath();
      ctx.ellipse(0, 24, 24, 10, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Landing skids & struts
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    // Struts
    ctx.moveTo(-12, 8);
    ctx.lineTo(-15, 16);
    ctx.moveTo(10, 8);
    ctx.lineTo(14, 16);
    // Skid runner
    ctx.moveTo(-22, 16);
    ctx.lineTo(22, 16);
    ctx.lineTo(26, 13);
    ctx.stroke();

    // Tail boom
    ctx.fillStyle = "#e2e8f0";
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-12, -3);
    ctx.lineTo(-36, -6);
    ctx.lineTo(-36, -2);
    ctx.lineTo(-12, 3);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Tail stripe
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(-29, -5.2, 6, 4.5);

    // Tail fin
    ctx.fillStyle = "#ef4444";
    ctx.beginPath();
    ctx.moveTo(-32, -4);
    ctx.lineTo(-39, -15);
    ctx.lineTo(-33, -15);
    ctx.lineTo(-27, -4);
    ctx.closePath();
    ctx.fill();

    // Spinning tail rotor
    const tailSpin = Math.sin((heli.rotorAngle || time * 26) * 1.4);
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-36, -5 - 7 * tailSpin);
    ctx.lineTo(-36, -5 + 7 * tailSpin);
    ctx.stroke();
    ctx.fillStyle = "#f59e0b";
    ctx.beginPath();
    ctx.arc(-36, -5, 2, 0, Math.PI * 2);
    ctx.fill();

    // Main fuselage body
    ctx.fillStyle = "#f8fafc";
    ctx.strokeStyle = "#1e293b";
    ctx.lineWidth = 1.8;
    drawRoundedRectPath(-18, -9, 40, 20, 9);
    ctx.fill();
    ctx.stroke();

    // Rescue orange/red lower livery band
    ctx.save();
    drawRoundedRectPath(-18, -9, 40, 20, 9);
    ctx.clip();
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(-18, 2, 40, 9);
    ctx.fillStyle = "#f59e0b";
    ctx.fillRect(-18, 0, 40, 2.5);
    ctx.restore();

    // Cockpit canopy
    ctx.fillStyle = "#38bdf8";
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(4, -8);
    ctx.quadraticCurveTo(21, -8, 22, 1);
    ctx.lineTo(4, 1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Canopy glint
    ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(8, -5.5);
    ctx.lineTo(15, -4);
    ctx.stroke();

    // Cabin side window & rescue cross
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(-9, -5.5, 9, 6);
    // Passenger dots in cabin window
    const aboard = heli.aboard || 0;
    for (let i = 0; i < aboard; i += 1) {
      ctx.fillStyle = "#fbbf24";
      ctx.beginPath();
      ctx.arc(-6.8 + i * 3, -2.5, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Small white rescue cross on side
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(-14.5, 3.5, 5, 1.8);
    ctx.fillRect(-12.9, 1.9, 1.8, 5);

    // Searchlight / nose beacon
    ctx.fillStyle = "#fde047";
    ctx.beginPath();
    ctx.arc(20, 4, 2, 0, Math.PI * 2);
    ctx.fill();

    // Rotor mast & turbine fairing
    ctx.fillStyle = "#475569";
    ctx.fillRect(-7, -13, 14, 4);
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(-2, -18, 4, 6);

    // Main rotor blades (animated horizontal span)
    const bladeFactor = Math.cos(heli.rotorAngle || time * 24);
    const bladeSpan = 36 * Math.abs(bladeFactor) + 8;

    // Motion blur disc
    ctx.strokeStyle = "rgba(226, 232, 240, 0.28)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-38, -18);
    ctx.lineTo(38, -18);
    ctx.stroke();

    // Spinning blades
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-bladeSpan, -18);
    ctx.lineTo(bladeSpan, -18);
    ctx.stroke();

    // Rotor tip warning stripes
    ctx.fillStyle = "#f59e0b";
    ctx.fillRect(-bladeSpan, -19.5, 5, 3);
    ctx.fillRect(bladeSpan - 5, -19.5, 5, 3);

    // Rotor hub cap
    ctx.fillStyle = "#f59e0b";
    ctx.beginPath();
    ctx.arc(0, -18, 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawLandingPadSprite(pad, time) {
    const { x, y, w, h, label, active } = pad;
    const blink = Math.sin(time * 5) > 0;

    ctx.save();

    // Pad deck base
    ctx.fillStyle = "#334155";
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 2;
    drawRoundedRectPath(x, y, w, h, 4);
    ctx.fill();
    ctx.stroke();

    // Hazard stripe trim along lower edge
    drawHazardStripes(x + 6, y + h - 7, w - 12, 5, 7);

    // Top landing surface highlight
    ctx.fillStyle = active ? "#38bdf8" : "#64748b";
    ctx.fillRect(x + 4, y, w - 8, 3);

    // Center "H" marker
    const cx = x + w / 2;
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(cx - 8, y + 4, 3, 9);
    ctx.fillRect(cx + 5, y + 4, 3, 9);
    ctx.fillRect(cx - 8, y + 7.5, 16, 2.5);

    // Corner beacon lights
    const beaconColor = active
      ? (blink ? "#38bdf8" : "#0284c7")
      : (blink ? "#f59e0b" : "#92400e");
    ctx.fillStyle = beaconColor;
    ctx.beginPath();
    ctx.arc(x + 6, y - 2, 3, 0, Math.PI * 2);
    ctx.arc(x + w - 6, y - 2, 3, 0, Math.PI * 2);
    ctx.fill();

    if (active && blink) {
      ctx.fillStyle = "rgba(56, 189, 248, 0.25)";
      ctx.beginPath();
      ctx.arc(x + 6, y - 2, 7, 0, Math.PI * 2);
      ctx.arc(x + w - 6, y - 2, 7, 0, Math.PI * 2);
      ctx.fill();
    }

    if (label) {
      ctx.fillStyle = "#94a3b8";
      ctx.font = "bold 10px monospace";
      ctx.textAlign = "center";
      ctx.fillText(label, cx, y + h + 13);
    }

    ctx.restore();
  }

  function drawSurvivorSprite(survivor, time) {
    // Survivor anchor (x, y) is bottom-center (feet standing on pad/ground)
    const { x, y, phase = 0, highlighted = false, state = "waiting" } = survivor;
    const wave = Math.sin(time * 7 + phase);
    const bounce = state === "waiting" ? Math.abs(Math.sin(time * 3.5 + phase)) * 1.5 : 0;
    const sy = y - bounce;

    ctx.save();

    // Optional highlight ring when clickable/in-range
    if (highlighted) {
      const pulse = 0.65 + 0.35 * Math.sin(time * 6);
      ctx.strokeStyle = `rgba(34, 197, 94, ${pulse})`;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.ellipse(x, y, 13, 4, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Legs
    ctx.strokeStyle = "#1e293b";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x - 2.5, sy - 9);
    ctx.lineTo(x - 3.5, sy - 1);
    ctx.moveTo(x + 2.5, sy - 9);
    ctx.lineTo(x + 3.5, sy - 1);
    ctx.stroke();

    // High-vis rescue jacket torso
    ctx.fillStyle = "#f97316";
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 1.2;
    drawRoundedRectPath(x - 5, sy - 20, 10, 12, 3);
    ctx.fill();
    ctx.stroke();

    // Reflective vest stripe
    ctx.fillStyle = "#fde047";
    ctx.fillRect(x - 4, sy - 15, 8, 2.5);

    // Waving arms
    ctx.strokeStyle = "#fed7aa";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    // Left arm waving up
    ctx.moveTo(x - 5, sy - 18);
    ctx.lineTo(x - 9, sy - 25 + wave * 3);
    // Right arm waving up
    ctx.moveTo(x + 5, sy - 18);
    ctx.lineTo(x + 9, sy - 25 - wave * 3);
    ctx.stroke();

    // Head
    ctx.fillStyle = "#fed7aa";
    ctx.beginPath();
    ctx.arc(x, sy - 24, 4, 0, Math.PI * 2);
    ctx.fill();

    // Safety helmet / cap
    ctx.fillStyle = "#facc15";
    ctx.beginPath();
    ctx.arc(x, sy - 25.5, 4.2, Math.PI, 0);
    ctx.fill();

    // Distress SOS indicator above head
    if (state === "waiting") {
      const bob = Math.sin(time * 5 + phase) * 2;
      ctx.fillStyle = "#ef4444";
      ctx.beginPath();
      ctx.moveTo(x, sy - 33 + bob);
      ctx.lineTo(x - 4, sy - 39 + bob);
      ctx.lineTo(x + 4, sy - 39 + bob);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  function drawRescueBaseSprite(base, time) {
    const { x, y, w, h, label } = base;
    const blink = Math.sin(time * 4) > 0;
    const padH = 18;
    const buildingY = y + padH;
    const buildingH = h - padH;

    ctx.save();

    // Main hangar structure
    ctx.fillStyle = "#1e293b";
    ctx.strokeStyle = "#475569";
    ctx.lineWidth = 2;
    ctx.fillRect(x + 6, buildingY, w - 12, buildingH);
    ctx.strokeRect(x + 6, buildingY, w - 12, buildingH);

    // Hangar facade panels
    ctx.fillStyle = "#334155";
    ctx.fillRect(x + 14, buildingY + 14, w - 28, buildingH - 22);

    // Hangar bay doors
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(x + 24, buildingY + buildingH - 46, 54, 46);
    ctx.strokeStyle = "#64748b";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 24, buildingY + buildingH - 46, 54, 46);
    // Door shutter lines
    for (let dy = 10; dy < 44; dy += 9) {
      ctx.beginPath();
      ctx.moveTo(x + 25, buildingY + buildingH - 46 + dy);
      ctx.lineTo(x + 77, buildingY + buildingH - 46 + dy);
      ctx.stroke();
    }

    // Medevac Red Cross emblem
    const crossX = x + w - 46;
    const crossY = buildingY + 26;
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(crossX - 16, crossY, 32, 32);
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(crossX - 4, crossY + 5, 8, 22);
    ctx.fillRect(crossX - 11, crossY + 12, 22, 8);

    // Rooftop landing deck (safe drop-off pad)
    ctx.fillStyle = "#334155";
    ctx.strokeStyle = "#22c55e";
    ctx.lineWidth = 2;
    drawRoundedRectPath(x, y, w, padH, 4);
    ctx.fill();
    ctx.stroke();

    // Green safe zone bar & "H"
    ctx.fillStyle = "#22c55e";
    ctx.fillRect(x + 6, y, w - 12, 3.5);
    const padCx = x + w / 2;
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(padCx - 9, y + 4.5, 3, 9);
    ctx.fillRect(padCx + 6, y + 4.5, 3, 9);
    ctx.fillRect(padCx - 9, y + 8, 18, 2.5);

    // Corner green beacons
    ctx.fillStyle = blink ? "#4ade80" : "#15803d";
    ctx.beginPath();
    ctx.arc(x + 8, y - 3, 3.5, 0, Math.PI * 2);
    ctx.arc(x + w - 8, y - 3, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // Control antenna & blinking beacon on right side
    const antX = x + w - 14;
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(antX, y);
    ctx.lineTo(antX, y - 26);
    ctx.moveTo(antX - 5, y - 16);
    ctx.lineTo(antX + 5, y - 16);
    ctx.stroke();

    ctx.fillStyle = blink ? "#ef4444" : "#7f1d1d";
    ctx.beginPath();
    ctx.arc(antX, y - 28, 3, 0, Math.PI * 2);
    ctx.fill();

    if (label) {
      ctx.fillStyle = "#4ade80";
      ctx.font = "bold 11px monospace";
      ctx.textAlign = "center";
      ctx.fillText(label, padCx, buildingY + buildingH + 15);
    }

    ctx.restore();
  }

  function drawObstacleSprite(obs, time) {
    const { type, x, y, w, h, label } = obs;
    const blink = Math.sin(time * 5.5) > 0;

    ctx.save();

    if (type === "rock") {
      // Jagged cliff / rock spire
      ctx.fillStyle = "#475569";
      ctx.strokeStyle = "#1e293b";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y + h);
      ctx.lineTo(x + w * 0.14, y + h * 0.36);
      ctx.lineTo(x + w * 0.38, y + h * 0.12);
      ctx.lineTo(x + w * 0.56, y);
      ctx.lineTo(x + w * 0.82, y + h * 0.28);
      ctx.lineTo(x + w, y + h);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Sunlit rock facet
      ctx.fillStyle = "#64748b";
      ctx.beginPath();
      ctx.moveTo(x + w * 0.38, y + h * 0.12);
      ctx.lineTo(x + w * 0.56, y);
      ctx.lineTo(x + w * 0.52, y + h);
      ctx.lineTo(x + w * 0.22, y + h);
      ctx.closePath();
      ctx.fill();
    } else if (type === "tower") {
      // Steel lattice / radio tower
      ctx.strokeStyle = "#94a3b8";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + 4, y + h);
      ctx.lineTo(x + w * 0.38, y + 18);
      ctx.moveTo(x + w - 4, y + h);
      ctx.lineTo(x + w * 0.62, y + 18);
      ctx.stroke();

      // Cross-bracing
      const segments = Math.max(4, Math.floor((h - 18) / 28));
      const stepY = (h - 18) / segments;
      ctx.lineWidth = 1.4;
      for (let i = 0; i < segments; i += 1) {
        const t0 = i / segments;
        const t1 = (i + 1) / segments;
        const y0 = y + 18 + i * stepY;
        const y1 = y0 + stepY;
        const left0 = x + w * 0.38 - t0 * (w * 0.38 - 4);
        const right0 = x + w * 0.62 + t0 * (w * 0.38 - 4);
        const left1 = x + w * 0.38 - t1 * (w * 0.38 - 4);
        const right1 = x + w * 0.62 + t1 * (w * 0.38 - 4);

        ctx.beginPath();
        ctx.moveTo(left0, y0);
        ctx.lineTo(right1, y1);
        ctx.moveTo(right0, y0);
        ctx.lineTo(left1, y1);
        ctx.moveTo(left0, y0);
        ctx.lineTo(right0, y0);
        ctx.stroke();
      }

      // Spire mast + red aviation warning light
      const cx = x + w / 2;
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, y + 18);
      ctx.lineTo(cx, y);
      ctx.stroke();

      ctx.fillStyle = blink ? "#ef4444" : "#7f1d1d";
      ctx.beginPath();
      ctx.arc(cx, y, 4, 0, Math.PI * 2);
      ctx.fill();
      if (blink) {
        ctx.fillStyle = "rgba(239, 68, 68, 0.28)";
        ctx.beginPath();
        ctx.arc(cx, y, 9, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (type === "building") {
      // Flooded / city building supporting a rooftop pad
      ctx.fillStyle = "#1e293b";
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = 2;
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);

      // Lit and dark windows grid
      const cols = Math.max(2, Math.floor((w - 24) / 24));
      const rows = Math.max(2, Math.floor((h - 24) / 26));
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const lit = (r + c * 2) % 3 !== 0;
          ctx.fillStyle = lit ? "#fde68a" : "#0f172a";
          ctx.fillRect(x + 14 + c * 24, y + 14 + r * 26, 12, 15);
        }
      }
    } else {
      // Generic industrial hazard barrier
      ctx.fillStyle = "#334155";
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 2;
      drawRoundedRectPath(x, y, w, h, 4);
      ctx.fill();
      ctx.stroke();
      drawHazardStripes(x + 4, y + 6, w - 8, 10, 7);
      drawHazardStripes(x + 4, y + h - 16, w - 8, 10, 7);
    }

    if (label) {
      ctx.fillStyle = "#94a3b8";
      ctx.font = "bold 10px monospace";
      ctx.textAlign = "center";
      ctx.fillText(label, x + w / 2, y + h + 13);
    }

    ctx.restore();
  }

  function drawGroundSurface() {
    ctx.save();
    const groundY = 492;
    ctx.fillStyle = "#132033";
    ctx.fillRect(0, groundY, CANVAS_WIDTH, CANVAS_HEIGHT - groundY);
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, groundY);
    ctx.lineTo(CANVAS_WIDTH, groundY);
    ctx.stroke();
    ctx.restore();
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
        spriteShowcase.helicopter.rotorAngle += dt * 28;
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
    const t = loopMetrics.totalTime;

    drawGroundSurface();

    // Obstacles
    for (const obs of spriteShowcase.obstacles) {
      drawObstacleSprite(obs, t);
    }

    // Rescue Base
    drawRescueBaseSprite(spriteShowcase.rescueBase, t);

    // Landing Pads
    for (const pad of spriteShowcase.landingPads) {
      drawLandingPadSprite(pad, t);
    }

    // Survivors
    for (const surv of spriteShowcase.survivors) {
      drawSurvivorSprite(surv, t);
    }

    // Helicopter
    drawHelicopterSprite(spriteShowcase.helicopter, t);

    // Top bar
    ctx.save();
    ctx.fillStyle = "rgba(11, 19, 32, 0.82)";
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
    ctx.fillText("SPRITE SHOWCASE  •  STATE: PLAYING", 18, 26);

    ctx.textAlign = "center";
    ctx.fillStyle = "#f59e0b";
    ctx.fillText(`TIMER: ${formatTime(mission.timer)}`, CANVAS_WIDTH / 2, 26);

    ctx.textAlign = "right";
    ctx.fillStyle = "#94a3b8";
    ctx.fillText("F3: Debug  •  Esc: Pause  •  R: Restart", CANVAS_WIDTH - 18, 26);

    // Subtle helicopter label
    ctx.textAlign = "center";
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "bold 10px monospace";
    ctx.fillText("HELICOPTER", spriteShowcase.helicopter.x, spriteShowcase.helicopter.y + 34);
    ctx.fillText("SURVIVORS", 482, 422);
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

    if (debugConfig.showOverlay) {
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
    }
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
