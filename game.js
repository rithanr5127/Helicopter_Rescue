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
    useMouseSteer: false,
    mouse: {
      x: CANVAS_WIDTH / 2,
      y: CANVAS_HEIGHT / 2,
      rawClientX: 0,
      rawClientY: 0,
      inside: false,
      down: false,
      downForThrust: false,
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

  const PHYSICS = Object.freeze({
    GRAVITY: 195,
    THRUST_ACCEL: 430,
    HORIZONTAL_ACCEL: 330,
    AIR_DRAG_X: 1.75,
    AIR_DRAG_Y: 1.95,
    MAX_FALL_SPEED: 200,
    MAX_RISE_SPEED: 200,
    MAX_HORIZONTAL_SPEED: 225,
    MAX_TILT: 0.36,
    SKID_OFFSET: 16,
    SAFE_LANDING_SPEED: 40,
    SAFE_LANDING_TILT: 0.28,
    HIT_COOLDOWN: 0.9,
    MAX_HULL_HITS: 3,
    WINCH_RANGE_X: 115,
    WINCH_RANGE_Y: 56,
    WINCH_DURATION: 0.45
  });

  const STORAGE_KEY = "helicopter_rescue_g0984_progress";

  const progression = {
    unlockedLevel: 1,
    badges: [],
    liveries: ["Standard"],
    activeLivery: "Standard",

    load() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) {
          return;
        }
        const parsed = JSON.parse(raw);
        if (typeof parsed.unlockedLevel === "number" && parsed.unlockedLevel >= 1) {
          this.unlockedLevel = parsed.unlockedLevel;
        }
        if (Array.isArray(parsed.badges)) {
          this.badges = parsed.badges.filter((b) => typeof b === "string");
        }
        if (Array.isArray(parsed.liveries)) {
          const valid = parsed.liveries.filter((l) => typeof l === "string");
          this.liveries = valid.includes("Standard") ? valid : ["Standard", ...valid];
        }
        if (typeof parsed.activeLivery === "string" && this.liveries.includes(parsed.activeLivery)) {
          this.activeLivery = parsed.activeLivery;
        }
      } catch (_err) {
        // Ignore storage errors in restricted environments
      }
    },

    save() {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            unlockedLevel: this.unlockedLevel,
            badges: this.badges,
            liveries: this.liveries,
            activeLivery: this.activeLivery
          })
        );
      } catch (_err) {
        // Ignore storage errors
      }
    },

    isUnlocked(levelId) {
      return levelId <= this.unlockedLevel;
    },

    grantReward(reward) {
      const granted = [];
      if (!reward) {
        return granted;
      }
      if (typeof reward.unlockLevel === "number" && reward.unlockLevel > this.unlockedLevel) {
        this.unlockedLevel = reward.unlockLevel;
        granted.push(`Level ${reward.unlockLevel} Unlocked`);
      }
      if (reward.badge && !this.badges.includes(reward.badge)) {
        this.badges.push(reward.badge);
        granted.push(`${reward.badge} Badge`);
      }
      if (reward.livery && !this.liveries.includes(reward.livery)) {
        this.liveries.push(reward.livery);
        this.activeLivery = reward.livery;
        granted.push(`${reward.livery} Livery`);
      }
      if (granted.length > 0) {
        this.save();
      }
      return granted;
    },

    reset() {
      this.unlockedLevel = 1;
      this.badges = [];
      this.liveries = ["Standard"];
      this.activeLivery = "Standard";
      this.save();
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
    rescued: 0,
    totalSurvivors: 0,
    hullHits: 0,
    maxHullHits: PHYSICS.MAX_HULL_HITS,
    maxLandingSpeed: 0,
    rewardText: "",
    statusMessage: "",
    feedback: {
      text: "",
      color: "#4ade80",
      timer: 0
    }
  };

  // Level definitions read by the level loader
  const LEVELS = [
    {
      id: 1,
      name: "Level 1: Tutorial",
      subtitle: "Low-hazard training • Max landing speed: 40 px/s • 2 survivors",
      objectiveText: "Land gently (<=40 px/s) at PAD 1, winch 2 survivors, and return to Rescue Base.",
      parTime: 50,
      safeLandingSpeed: 40,
      hardLandingFatal: true,
      reward: {
        unlockLevel: 2,
        badge: "Pilot"
      },
      theme: {
        skyTop: "#0d1b2e",
        skyBottom: "#1d3a5c",
        groundY: 492,
        groundColor: "#132033",
        groundEdge: "#334155"
      },
      spawn: { x: 126, y: 318, angle: 0 },
      rescueBase: {
        x: 38,
        y: 372,
        w: 176,
        h: 120,
        label: "RESCUE BASE"
      },
      landingPads: [
        { id: "pad-1", x: 648, y: 470, w: 176, h: 22, label: "PAD 1", active: true }
      ],
      survivors: [
        { id: "s1", x: 706, y: 470, w: 18, h: 28, state: "waiting", phase: 0.0, highlighted: true },
        { id: "s2", x: 766, y: 470, w: 18, h: 28, state: "waiting", phase: 1.7, highlighted: false }
      ],
      obstacles: [
        { type: "rock", x: 390, y: 424, w: 108, h: 68, label: "LOW RIDGE" }
      ],
      hints: [
        { x: 126, y: 242, text: "W / UP / Hold Click: Thrust Up" },
        { x: 126, y: 258, text: "A / D or Move Pointer: Lean" },
        { x: 444, y: 356, text: "S / Down or Release Click: Descend Gently" },
        { x: 444, y: 372, text: "Keep Touchdown <= 40 px/s!" },
        { x: 736, y: 404, text: "Land -> E or Click Survivor to Winch" }
      ],
      wind: { x: 0 }
    },
    {
      id: 2,
      name: "Level 2: Official Challenge",
      subtitle: "Shifting stage & lift pad • 90s countdown • Max landing: 40 px/s",
      objectiveText: "Extract 3 survivors to Rescue Base within 90 s (all landings <=40 px/s).",
      timeLimit: 90,
      parTime: 65,
      safeLandingSpeed: 40,
      hardLandingFatal: true,
      reward: {
        unlockLevel: 3,
        livery: "Rescue"
      },
      theme: {
        skyTop: "#1a1333",
        skyBottom: "#4a2c40",
        groundY: 492,
        groundColor: "#15192b",
        groundEdge: "#475569"
      },
      spawn: { x: 110, y: 318, angle: 0 },
      rescueBase: {
        x: 28,
        y: 372,
        w: 162,
        h: 120,
        label: "RESCUE BASE"
      },
      landingPads: [
        { id: "pad-a", x: 452, y: 344, w: 132, h: 22, label: "ROOF PAD A", active: true },
        {
          id: "pad-b",
          x: 726,
          y: 256,
          w: 136,
          h: 22,
          label: "LIFT PAD B",
          active: true,
          motion: { axis: "y", amplitude: 44, speed: 1.15, phase: 1.2 }
        }
      ],
      survivors: [
        { id: "s1", padId: "pad-a", x: 498, y: 344, w: 18, h: 28, state: "waiting", phase: 0.4, highlighted: true },
        { id: "s2", padId: "pad-a", x: 540, y: 344, w: 18, h: 28, state: "waiting", phase: 2.1, highlighted: false },
        { id: "s3", padId: "pad-b", x: 794, y: 256, w: 18, h: 28, state: "waiting", phase: 3.4, highlighted: false }
      ],
      obstacles: [
        { type: "barrier", x: 218, y: 446, w: 60, h: 46, label: "HAZARD" },
        { type: "tower", x: 312, y: 280, w: 50, h: 212, label: "TOWER" },
        {
          type: "barrier",
          x: 304,
          y: 124,
          w: 66,
          h: 34,
          label: "GATE",
          motion: { axis: "y", amplitude: 46, speed: 1.45, phase: 0.0 }
        },
        { type: "building", x: 438, y: 366, w: 160, h: 126, label: "" },
        {
          type: "barrier",
          x: 634,
          y: 182,
          w: 60,
          h: 28,
          label: "DRONE",
          motion: { axis: "x", amplitude: 34, speed: 1.65, phase: 0.8 }
        },
        { type: "tower", x: 774, y: 326, w: 40, h: 166, label: "LIFT RAIL" }
      ],
      hints: [],
      wind: { x: 0 }
    }
  ];

  const levelManager = {
    currentIndex: 0,
    scene: null,

    load(index, options = {}) {
      const safeIndex = clamp(index, 0, LEVELS.length - 1);
      const data = LEVELS[safeIndex];
      if (!options.force && !progression.isUnlocked(data.id)) {
        setMissionFeedback(`Complete Level ${data.id - 1} to unlock ${data.name}!`, "#fbbf24", 2.0);
        return null;
      }

      this.currentIndex = safeIndex;

      this.scene = {
        id: data.id,
        name: data.name,
        subtitle: data.subtitle,
        objectiveText: data.objectiveText,
        timeLimit: data.timeLimit || 0,
        parTime: data.parTime || 60,
        safeLandingSpeed: data.safeLandingSpeed || PHYSICS.SAFE_LANDING_SPEED,
        hardLandingFatal: Boolean(data.hardLandingFatal),
        reward: data.reward ? { ...data.reward } : null,
        theme: { ...data.theme },
        wind: { ...data.wind },
        stageTime: 0,
        hints: (data.hints || []).map((h) => ({ ...h })),
        helicopter: {
          x: data.spawn.x,
          y: data.spawn.y,
          w: 64,
          h: 28,
          vx: 0,
          vy: 0,
          angle: data.spawn.angle || 0,
          rotorAngle: 0,
          thrusting: false,
          landed: false,
          landedSurface: null,
          landedPadId: null,
          lastLandingSpeed: 0,
          hitCooldown: 0,
          aboard: 0,
          capacity: 3
        },
        rescueBase: { ...data.rescueBase },
        landingPads: data.landingPads.map((pad) => ({
          ...pad,
          baseX: pad.x,
          baseY: pad.y,
          dx: 0,
          dy: 0,
          vy: 0,
          motion: pad.motion ? { ...pad.motion } : null
        })),
        survivors: data.survivors.map((surv) => {
          const pad = data.landingPads.find((p) => p.id === surv.padId);
          return {
            ...surv,
            homeX: surv.x,
            homeY: surv.y,
            padOffsetX: pad ? surv.x - pad.x : 0,
            highlighted: false,
            winchProgress: 0
          };
        }),
        obstacles: data.obstacles.map((obs) => ({
          ...obs,
          baseX: obs.x,
          baseY: obs.y,
          motion: obs.motion ? { ...obs.motion } : null
        }))
      };

      resetMission(data.survivors.length);
      return this.scene;
    },

    reload() {
      return this.load(this.currentIndex, { force: true });
    },

    next() {
      const nextIdx = (this.currentIndex + 1) % LEVELS.length;
      if (progression.isUnlocked(LEVELS[nextIdx].id)) {
        return this.load(nextIdx);
      }
      return this.load(0, { force: true });
    },

    prev() {
      const prevIdx = (this.currentIndex - 1 + LEVELS.length) % LEVELS.length;
      if (progression.isUnlocked(LEVELS[prevIdx].id)) {
        return this.load(prevIdx);
      }
      return null;
    }
  };

  const uiButtons = {
    menu: [
      { id: "level-0", label: "Level 1: Tutorial", x: 268, y: 264, w: 204, h: 36, levelIndex: 0 },
      { id: "level-1", label: "Level 2: Challenge", x: 488, y: 264, w: 204, h: 36, levelIndex: 1 },
      { id: "start", label: "Start Mission", x: 370, y: 322, w: 220, h: 48, primary: true }
    ],
    playing: [
      { id: "level-0", label: "L1", x: 746, y: 12, w: 32, h: 26, levelIndex: 0 },
      { id: "level-1", label: "L2", x: 782, y: 12, w: 32, h: 26, levelIndex: 1 },
      { id: "restart", label: "Restart", x: 818, y: 12, w: 62, h: 26 }
    ],
    paused: [
      { id: "resume", label: "Resume (Esc)", x: 370, y: 230, w: 220, h: 44, primary: true },
      { id: "restart", label: "Restart (R)", x: 370, y: 288, w: 220, h: 44, primary: false },
      { id: "menu", label: "Main Menu (M)", x: 370, y: 346, w: 220, h: 44, primary: false }
    ],
    win: [
      { id: "next", label: "Next Level", x: 370, y: 278, w: 220, h: 42, primary: true },
      { id: "restart", label: "Restart (R)", x: 370, y: 328, w: 220, h: 40, primary: false },
      { id: "menu", label: "Main Menu (M)", x: 370, y: 376, w: 220, h: 38, primary: false }
    ],
    lose: [
      { id: "restart", label: "Restart (R)", x: 370, y: 292, w: 220, h: 44, primary: true },
      { id: "menu", label: "Main Menu (M)", x: 370, y: 348, w: 220, h: 42, primary: false }
    ]
  };

  function setMissionFeedback(text, color = "#4ade80", duration = 2.0) {
    mission.feedback.text = text;
    mission.feedback.color = color;
    mission.feedback.timer = duration;
  }

  function resetMission(totalSurvivors = 0) {
    mission.timer = 0;
    mission.rescued = 0;
    mission.totalSurvivors = totalSurvivors;
    mission.hullHits = 0;
    mission.maxHullHits = PHYSICS.MAX_HULL_HITS;
    mission.maxLandingSpeed = 0;
    mission.rewardText = "";
    mission.statusMessage = "";
    mission.feedback.text = "";
    mission.feedback.timer = 0;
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
          levelManager.reload();
        }
      } else if (nextState === GameState.MENU) {
        resetMission();
      } else if (nextState === GameState.WIN || nextState === GameState.LOSE) {
        mission.statusMessage = options.message || "";
      }
    },

    restart() {
      input.mouse.downForThrust = false;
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
    if (buttonId.startsWith("level-")) {
      const idx = Number(buttonId.split("-")[1]);
      levelManager.load(idx);
      return;
    }

    switch (buttonId) {
      case "start":
        stateManager.setState(GameState.PLAYING, { reset: true });
        break;
      case "resume":
        stateManager.setState(GameState.PLAYING);
        break;
      case "next":
        input.mouse.downForThrust = false;
        levelManager.next();
        stateManager.setState(GameState.PLAYING, { reset: true, force: true });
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

  function getButtonsForState(stateName) {
    const buttons = uiButtons[stateName];
    if (!buttons) {
      return [];
    }
    if (stateName === GameState.WIN && levelManager.currentIndex + 1 >= LEVELS.length) {
      return buttons.filter((btn) => btn.id !== "next");
    }
    return buttons;
  }

  function handleCanvasClick(x, y) {
    const buttons = getButtonsForState(stateManager.current);
    for (const btn of buttons) {
      if (isPointInRect(x, y, btn)) {
        handleButtonAction(btn.id);
        return true;
      }
    }
    return false;
  }

  function updateInputActions() {
    const k = input.keys;
    input.actions.thrustUp = k.has("KeyW") || k.has("ArrowUp") || input.mouse.downForThrust;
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
    input.mouse.downForThrust = false;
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

    if (e.code === "KeyA" || e.code === "KeyD" || e.code === "ArrowLeft" || e.code === "ArrowRight") {
      input.useMouseSteer = false;
    }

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

    if (e.code === "Digit1" || e.code === "Digit2") {
      const levelIndex = e.code === "Digit1" ? 0 : 1;
      levelManager.load(levelIndex);
      return;
    }

    if (e.code === "BracketLeft") {
      levelManager.prev();
      return;
    }

    if (e.code === "BracketRight") {
      levelManager.next();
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
      const pos = updateMouseFromEvent(e);
      if (pos.inside) {
        input.useMouseSteer = true;
      }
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

        const clickedUi = handleCanvasClick(pos.x, pos.y);
        if (!clickedUi && stateManager.is(GameState.PLAYING)) {
          input.useMouseSteer = true;
          const clickedSurvivor = tryClickExtractSurvivor(pos.x, pos.y);
          input.mouse.downForThrust = !clickedSurvivor;
        }
      }
    });

    window.addEventListener("mouseup", (e) => {
      if (e.button === 0) {
        input.mouse.down = false;
        input.mouse.downForThrust = false;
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
    const drawY = heli.y;

    ctx.save();
    if (heli.hitCooldown > 0 && Math.floor(heli.hitCooldown * 14) % 2 === 0) {
      ctx.globalAlpha = 0.48;
    }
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
    const isRescueLivery = progression.activeLivery === "Rescue";
    ctx.fillStyle = isRescueLivery ? "#fbbf24" : "#ef4444";
    ctx.fillRect(-29, -5.2, 6, 4.5);

    // Tail fin
    ctx.fillStyle = isRescueLivery ? "#ea580c" : "#ef4444";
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
    ctx.fillStyle = isRescueLivery ? "#fef08a" : "#f8fafc";
    ctx.strokeStyle = "#1e293b";
    ctx.lineWidth = 1.8;
    drawRoundedRectPath(-18, -9, 40, 20, 9);
    ctx.fill();
    ctx.stroke();

    // Rescue orange/red lower livery band
    ctx.save();
    drawRoundedRectPath(-18, -9, 40, 20, 9);
    ctx.clip();
    ctx.fillStyle = isRescueLivery ? "#ea580c" : "#ef4444";
    ctx.fillRect(-18, 2, 40, 9);
    ctx.fillStyle = isRescueLivery ? "#38bdf8" : "#f59e0b";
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

  function drawGroundSurface(theme) {
    ctx.save();
    const groundY = theme ? theme.groundY : 492;
    ctx.fillStyle = theme ? theme.groundColor : "#132033";
    ctx.fillRect(0, groundY, CANVAS_WIDTH, CANVAS_HEIGHT - groundY);
    ctx.strokeStyle = theme ? theme.groundEdge : "#334155";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, groundY);
    ctx.lineTo(CANVAS_WIDTH, groundY);
    ctx.stroke();
    ctx.restore();
  }

  function getLandingSurfaces(scene) {
    const surfaces = [
      {
        id: "base",
        type: "base",
        x: scene.rescueBase.x,
        y: scene.rescueBase.y,
        w: scene.rescueBase.w,
        vy: 0,
        label: scene.rescueBase.label
      }
    ];
    for (const pad of scene.landingPads) {
      surfaces.push({
        id: pad.id,
        type: "pad",
        x: pad.x,
        y: pad.y,
        w: pad.w,
        vy: pad.vy || 0,
        label: pad.label
      });
    }
    surfaces.push({
      id: "ground",
      type: "ground",
      x: 0,
      y: scene.theme.groundY,
      w: CANVAS_WIDTH,
      vy: 0,
      label: "GROUND"
    });
    return surfaces;
  }

  function isSurvivorInWinchRange(heli, surv) {
    if (surv.state !== "waiting") {
      return false;
    }
    const dx = Math.abs(surv.x - heli.x);
    const dy = Math.abs(surv.y - (heli.y + PHYSICS.SKID_OFFSET));
    return dx <= PHYSICS.WINCH_RANGE_X && dy <= PHYSICS.WINCH_RANGE_Y;
  }

  function getActiveWinchSurvivor(scene) {
    return scene.survivors.find((s) => s.state === "winching") || null;
  }

  function startWinch(scene, survivor) {
    const heli = scene.helicopter;
    if (!heli.landed || heli.aboard >= heli.capacity || getActiveWinchSurvivor(scene)) {
      return false;
    }
    if (!isSurvivorInWinchRange(heli, survivor)) {
      return false;
    }
    survivor.state = "winching";
    survivor.winchProgress = 0;
    return true;
  }

  function tryClickExtractSurvivor(clickX, clickY) {
    const scene = levelManager.scene;
    if (!scene || !scene.helicopter.landed) {
      return false;
    }
    const heli = scene.helicopter;
    if (heli.aboard >= heli.capacity || getActiveWinchSurvivor(scene)) {
      return false;
    }

    for (const surv of scene.survivors) {
      if (!isSurvivorInWinchRange(heli, surv)) {
        continue;
      }
      // Generous click hit box around survivor body
      const cx = surv.x;
      const cy = surv.y - 14;
      if (Math.abs(clickX - cx) <= 22 && Math.abs(clickY - cy) <= 26) {
        return startWinch(scene, surv);
      }
    }
    return false;
  }

  function updateWinchAndSurvivors(scene, dt) {
    const heli = scene.helicopter;
    const canBoard = heli.landed && heli.aboard < heli.capacity;
    const winchingNow = getActiveWinchSurvivor(scene);

    // Highlight extractable survivors while landed
    for (const surv of scene.survivors) {
      surv.highlighted = canBoard && !winchingNow && isSurvivorInWinchRange(heli, surv);
    }

    // Keyboard E winch while landed
    if (canBoard && !winchingNow && input.justPressed.has("KeyE")) {
      let nearest = null;
      let bestDist = Infinity;
      for (const surv of scene.survivors) {
        if (!isSurvivorInWinchRange(heli, surv)) {
          continue;
        }
        const dist = Math.hypot(surv.x - heli.x, surv.y - (heli.y + PHYSICS.SKID_OFFSET));
        if (dist < bestDist) {
          bestDist = dist;
          nearest = surv;
        }
      }
      if (nearest) {
        startWinch(scene, nearest);
      }
    }

    // Advance active winch extraction
    for (const surv of scene.survivors) {
      if (surv.state !== "winching") {
        continue;
      }
      if (!heli.landed) {
        // Took off before extraction finished: return survivor to pad
        surv.state = "waiting";
        surv.x = surv.homeX;
        surv.y = surv.homeY;
        surv.winchProgress = 0;
        continue;
      }

      surv.winchProgress += dt / PHYSICS.WINCH_DURATION;
      const t = clamp(surv.winchProgress, 0, 1);
      surv.x = surv.homeX + (heli.x - surv.homeX) * t;
      surv.y = surv.homeY + (heli.y + 12 - surv.homeY) * t;

      if (surv.winchProgress >= 1) {
        surv.state = "aboard";
        surv.highlighted = false;
        heli.aboard += 1;
        setMissionFeedback(`+1 SURVIVOR ABOARD (${heli.aboard}/${heli.capacity})`, "#fbbf24", 1.8);
      }
    }

    // Offload aboard survivors when landed at Rescue Base
    if (heli.landed && heli.landedSurface === "base" && heli.aboard > 0) {
      const delivered = heli.aboard;
      for (const surv of scene.survivors) {
        if (surv.state === "aboard") {
          surv.state = "rescued";
        }
      }
      mission.rescued += delivered;
      heli.aboard = 0;

      if (mission.rescued >= mission.totalSurvivors) {
        const newlyGranted = progression.grantReward(scene.reward);
        if (newlyGranted.length > 0) {
          mission.rewardText = `Unlocked: ${newlyGranted.join(" + ")}`;
        } else if (scene.reward && scene.reward.badge) {
          mission.rewardText = `Badge Earned: ${scene.reward.badge}`;
        }
        stateManager.setState(GameState.WIN, {
          message: `Rescued ${mission.rescued}/${mission.totalSurvivors} in ${formatTime(mission.timer)}  •  Max Landing: ${mission.maxLandingSpeed} px/s`
        });
      } else {
        setMissionFeedback(`+${delivered} RESCUED AT BASE!`, "#4ade80", 2.2);
      }
    }
  }

  function triggerHullHit(scene, reason, bounceVx, bounceVy) {
    const heli = scene.helicopter;
    if (heli.hitCooldown > 0) {
      return;
    }

    mission.hullHits += 1;
    heli.hitCooldown = PHYSICS.HIT_COOLDOWN;
    heli.landed = false;
    heli.landedSurface = null;
    if (typeof bounceVx === "number") {
      heli.vx = bounceVx;
    }
    if (typeof bounceVy === "number") {
      heli.vy = bounceVy;
    }

    if (mission.hullHits >= mission.maxHullHits) {
      stateManager.setState(GameState.LOSE, {
        message: `${reason} (${mission.hullHits}/${mission.maxHullHits} hull hits)`
      });
    } else {
      setMissionFeedback(`${reason} (${mission.hullHits}/${mission.maxHullHits} HITS)`, "#f87171", 2.0);
    }
  }

  function getObstacleColliders(scene) {
    const colliders = [];
    for (const obs of scene.obstacles) {
      const padX = obs.type === "rock" ? 10 : obs.type === "tower" ? 8 : 2;
      const padTop = obs.type === "rock" ? 12 : 4;
      colliders.push({
        x: obs.x + padX,
        y: obs.y + padTop,
        w: Math.max(12, obs.w - padX * 2),
        h: Math.max(12, obs.h - padTop),
        label: obs.label || obs.type.toUpperCase()
      });
    }

    // Landing pad underside/edge colliders (below the top landing surface)
    for (const pad of scene.landingPads) {
      colliders.push({
        x: pad.x + 2,
        y: pad.y + 6,
        w: Math.max(8, pad.w - 4),
        h: Math.max(6, pad.h - 6),
        label: pad.label || "PAD"
      });
    }

    // Rescue base hangar walls (below the safe rooftop landing deck)
    const base = scene.rescueBase;
    colliders.push({
      x: base.x + 8,
      y: base.y + 18,
      w: base.w - 16,
      h: base.h - 18,
      label: "RESCUE BASE"
    });
    return colliders;
  }

  function getHelicopterHitbox(heli) {
    return {
      x: heli.x - 24,
      y: heli.y - 14,
      w: 48,
      h: 14 + PHYSICS.SKID_OFFSET - 2
    };
  }

  function resolveObstacleCollisions(scene) {
    const heli = scene.helicopter;
    const hb = getHelicopterHitbox(heli);
    const hbLeft = hb.x;
    const hbRight = hb.x + hb.w;
    const hbTop = hb.y;
    const hbBottom = hb.y + hb.h;

    for (const box of getObstacleColliders(scene)) {
      const overlapLeft = hbRight - box.x;
      const overlapRight = box.x + box.w - hbLeft;
      const overlapTop = hbBottom - box.y;
      const overlapBottom = box.y + box.h - hbTop;

      if (overlapLeft > 0 && overlapRight > 0 && overlapTop > 0 && overlapBottom > 0) {
        const minX = Math.min(overlapLeft, overlapRight);
        const minY = Math.min(overlapTop, overlapBottom);

        if (minX < minY) {
          if (overlapLeft < overlapRight) {
            heli.x -= overlapLeft;
            heli.vx = -110;
            heli.vy = Math.min(heli.vy, -30);
            triggerHullHit(scene, "HULL IMPACT!", -110, heli.vy);
          } else {
            heli.x += overlapRight;
            heli.vx = 110;
            heli.vy = Math.min(heli.vy, -30);
            triggerHullHit(scene, "HULL IMPACT!", 110, heli.vy);
          }
        } else {
          if (overlapTop < overlapBottom) {
            heli.y -= overlapTop;
            heli.vy = -90;
            triggerHullHit(scene, "ROTOR / SKID IMPACT!", heli.vx * 0.5, -90);
          } else {
            heli.y += overlapBottom;
            heli.vy = 80;
            triggerHullHit(scene, "ROTOR IMPACT!", heli.vx * 0.5, 80);
          }
        }
        return;
      }
    }
  }

  function checkTouchdown(scene, prevBottom) {
    const heli = scene.helicopter;
    const newBottom = heli.y + PHYSICS.SKID_OFFSET;
    if (heli.vy < 0) {
      return;
    }

    const surfaces = getLandingSurfaces(scene);
    const maxSafeSpeed = scene.safeLandingSpeed || PHYSICS.SAFE_LANDING_SPEED;
    for (const surface of surfaces) {
      const margin = surface.type === "ground" ? 0 : 8;
      const withinX = heli.x >= surface.x + margin && heli.x <= surface.x + surface.w - margin;
      if (withinX && prevBottom <= surface.y + 8 && newBottom >= surface.y) {
        const relativeVy = heli.vy - (surface.vy || 0);
        const touchdownSpeed = Math.round(Math.max(0, relativeVy));
        const tiltOk = Math.abs(heli.angle) <= PHYSICS.SAFE_LANDING_TILT;
        const speedOk = touchdownSpeed <= maxSafeSpeed;

        heli.y = surface.y - PHYSICS.SKID_OFFSET;
        heli.lastLandingSpeed = touchdownSpeed;

        if (!speedOk || !tiltOk) {
          const reason = !speedOk
            ? `HARD LANDING (${touchdownSpeed} px/s > ${maxSafeSpeed} px/s)!`
            : "UNLEVEL LANDING!";
          if (scene.hardLandingFatal) {
            mission.hullHits = Math.max(mission.hullHits, 1);
            stateManager.setState(GameState.LOSE, { message: reason });
          } else {
            // Always bounce off terrain/pad even if invulnerable so helicopter never clips underground
            heli.vy = -85;
            heli.vx *= 0.45;
            triggerHullHit(scene, reason, heli.vx, -85);
          }
        } else {
          mission.maxLandingSpeed = Math.max(mission.maxLandingSpeed, touchdownSpeed);
          heli.vy = 0;
          heli.vx = 0;
          heli.landed = true;
          heli.landedSurface = surface.type;
          heli.landedPadId = surface.id || null;
        }
        return;
      }
    }
  }

  function updateShiftingStage(scene, dt) {
    scene.stageTime += dt;
    const t = scene.stageTime;
    const heli = scene.helicopter;

    // Shift moving obstacles
    for (const obs of scene.obstacles) {
      if (!obs.motion) {
        continue;
      }
      const offset = Math.sin(t * obs.motion.speed + (obs.motion.phase || 0)) * obs.motion.amplitude;
      if (obs.motion.axis === "x") {
        obs.x = obs.baseX + offset;
      } else {
        obs.y = obs.baseY + offset;
      }
    }

    // Shift moving landing pads and carry anchored survivors + landed helicopter
    for (const pad of scene.landingPads) {
      const prevX = pad.x;
      const prevY = pad.y;
      if (pad.motion) {
        const offset = Math.sin(t * pad.motion.speed + (pad.motion.phase || 0)) * pad.motion.amplitude;
        if (pad.motion.axis === "x") {
          pad.x = pad.baseX + offset;
        } else {
          pad.y = pad.baseY + offset;
        }
      }
      pad.dx = pad.x - prevX;
      pad.dy = pad.y - prevY;
      pad.vy = dt > 0 ? pad.dy / dt : 0;

      if (pad.dx !== 0 || pad.dy !== 0) {
        for (const surv of scene.survivors) {
          if (surv.padId === pad.id) {
            surv.homeX = pad.x + surv.padOffsetX;
            surv.homeY = pad.y;
            if (surv.state === "waiting") {
              surv.x = surv.homeX;
              surv.y = surv.homeY;
            }
          }
        }
        if (heli.landed && heli.landedPadId === pad.id) {
          heli.x += pad.dx;
          heli.y += pad.dy;
        }
      }
    }
  }

  function updateHelicopterFlight(scene, dt) {
    const heli = scene.helicopter;
    const thrustUp = input.actions.thrustUp;
    const descend = input.actions.descend;
    const moveLeft = input.actions.moveLeft;
    const moveRight = input.actions.moveRight;

    if (heli.hitCooldown > 0) {
      heli.hitCooldown = Math.max(0, heli.hitCooldown - dt);
    }

    heli.thrusting = thrustUp;
    heli.rotorAngle += dt * (thrustUp ? 36 : heli.landed ? 16 : 26);

    // Take off from landed state on thrust
    if (heli.landed) {
      if (thrustUp) {
        heli.landed = false;
        heli.landedSurface = null;
        heli.landedPadId = null;
        heli.vy = -42;
      } else {
        heli.vx = 0;
        heli.vy = 0;
        heli.angle += (0 - heli.angle) * Math.min(1, 14 * dt);
        return;
      }
    }

    // Horizontal tilt target: keyboard overrides pointer lean
    let targetAngle = 0;
    if (moveLeft && !moveRight) {
      targetAngle = -PHYSICS.MAX_TILT;
    } else if (moveRight && !moveLeft) {
      targetAngle = PHYSICS.MAX_TILT;
    } else if (input.useMouseSteer && input.mouse.inside) {
      const dx = input.mouse.x - heli.x;
      const deadzone = 14;
      if (Math.abs(dx) > deadzone) {
        const effectiveDx = dx - Math.sign(dx) * deadzone;
        targetAngle = clamp(effectiveDx / 150, -1, 1) * PHYSICS.MAX_TILT;
      }
    }

    heli.angle += (targetAngle - heli.angle) * Math.min(1, 9 * dt);

    // Vertical forces: thrust up vs gravity / gentle descent
    let ay = PHYSICS.GRAVITY;
    if (thrustUp) {
      ay -= PHYSICS.THRUST_ACCEL * Math.cos(heli.angle);
    } else if (descend) {
      // Gentle descent control: softly settles vertical speed toward ~28 px/s (safe <= 40 px/s)
      const gentleTargetVy = 28;
      if (heli.vy > gentleTargetVy + 8) {
        ay -= 360;
      } else {
        ay = (gentleTargetVy - heli.vy) * 4.5;
      }
    }

    // Horizontal acceleration from helicopter tilt + wind
    const ax = Math.sin(heli.angle) * PHYSICS.HORIZONTAL_ACCEL * (thrustUp ? 1.15 : 0.85) + (scene.wind.x || 0);

    heli.vx += ax * dt;
    heli.vy += ay * dt;

    // Air drag for responsive control and gentle descent on mouse release
    const dragX = Math.exp(-PHYSICS.AIR_DRAG_X * dt);
    const dragY = Math.exp(-PHYSICS.AIR_DRAG_Y * dt);
    heli.vx *= dragX;
    heli.vy *= dragY;

    heli.vx = clamp(heli.vx, -PHYSICS.MAX_HORIZONTAL_SPEED, PHYSICS.MAX_HORIZONTAL_SPEED);
    heli.vy = clamp(heli.vy, -PHYSICS.MAX_RISE_SPEED, PHYSICS.MAX_FALL_SPEED);

    const prevBottom = heli.y + PHYSICS.SKID_OFFSET;
    heli.x += heli.vx * dt;
    heli.y += heli.vy * dt;

    // Keep within screen boundaries
    const minX = 34;
    const maxX = CANVAS_WIDTH - 34;
    const minY = 70;
    if (heli.x < minX) {
      heli.x = minX;
      heli.vx = Math.max(0, heli.vx);
    } else if (heli.x > maxX) {
      heli.x = maxX;
      heli.vx = Math.min(0, heli.vx);
    }
    if (heli.y < minY) {
      heli.y = minY;
      heli.vy = Math.max(0, heli.vy);
    }

    // Touchdown & landing speed check on terrain, pads, and rescue base
    checkTouchdown(scene, prevBottom);

    // Check obstacle & base-wall collisions while airborne
    if (!heli.landed && stateManager.is(GameState.PLAYING)) {
      resolveObstacleCollisions(scene);
    }

    // Final terrain floor clamp so collision push-out never forces helicopter below ground
    const maxHeliY = scene.theme.groundY - PHYSICS.SKID_OFFSET;
    if (heli.y > maxHeliY) {
      heli.y = maxHeliY;
      heli.vy = Math.min(0, heli.vy);
    }
  }

  function update(dt) {
    loopMetrics.totalTime += dt;
    stateManager.stateTime += dt;
    updateInputActions();

    switch (stateManager.current) {
      case GameState.MENU:
        if (mission.feedback.timer > 0) {
          mission.feedback.timer = Math.max(0, mission.feedback.timer - dt);
        }
        break;
      case GameState.PLAYING:
        mission.timer += dt;
        if (mission.feedback.timer > 0) {
          mission.feedback.timer = Math.max(0, mission.feedback.timer - dt);
        }
        if (levelManager.scene) {
          const scene = levelManager.scene;
          if (scene.timeLimit > 0 && mission.timer >= scene.timeLimit) {
            mission.timer = scene.timeLimit;
            stateManager.setState(GameState.LOSE, {
              message: `TIME EXPIRED (0.0 s remaining)!`
            });
            break;
          }
          updateShiftingStage(scene, dt);
          updateHelicopterFlight(scene, dt);
          if (stateManager.is(GameState.PLAYING)) {
            updateWinchAndSurvivors(scene, dt);
          }
        }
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
    const theme = levelManager.scene ? levelManager.scene.theme : null;
    const sky = ctx.createLinearGradient(0, 0, 0, CANVAS_HEIGHT);
    sky.addColorStop(0, theme ? theme.skyTop : "#0d1b2e");
    sky.addColorStop(1, theme ? theme.skyBottom : "#1b3352");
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
    const hasLevel = typeof btn.levelIndex === "number";
    const levelLocked = hasLevel && !progression.isUnlocked(LEVELS[btn.levelIndex].id);
    const hovered = !levelLocked && input.mouse.inside && isPointInRect(input.mouse.x, input.mouse.y, btn);
    const isSelectedLevel = hasLevel && btn.levelIndex === levelManager.currentIndex;

    ctx.save();
    if (btn.primary) {
      ctx.fillStyle = hovered ? "#fbbf24" : "#f59e0b";
      ctx.strokeStyle = "#fde68a";
    } else if (levelLocked) {
      ctx.fillStyle = "#111827";
      ctx.strokeStyle = "#334155";
    } else if (isSelectedLevel) {
      ctx.fillStyle = hovered ? "#0284c7" : "#0369a1";
      ctx.strokeStyle = "#38bdf8";
    } else {
      ctx.fillStyle = hovered ? "#273b59" : "#1e293b";
      ctx.strokeStyle = "#475569";
    }
    ctx.lineWidth = 2;

    ctx.fillRect(btn.x, btn.y, btn.w, btn.h);
    ctx.strokeRect(btn.x, btn.y, btn.w, btn.h);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = btn.primary ? "#0f172a" : levelLocked ? "#64748b" : "#f8fafc";
    ctx.font = btn.h <= 36 ? "bold 12px system-ui, sans-serif" : "bold 16px system-ui, sans-serif";
    const displayLabel = levelLocked
      ? (btn.w < 60 ? `${btn.label}🔒` : `🔒 ${btn.label}`)
      : btn.label;
    ctx.fillText(displayLabel, btn.x + btn.w / 2, btn.y + btn.h / 2);
    ctx.restore();
  }

  function drawMenu() {
    const currentDef = LEVELS[levelManager.currentIndex];
    ctx.save();
    ctx.fillStyle = "rgba(11, 19, 32, 0.86)";
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2;
    ctx.fillRect(210, 102, 540, 326);
    ctx.strokeRect(210, 102, 540, 326);

    ctx.textAlign = "center";
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 32px system-ui, sans-serif";
    ctx.fillText("HELICOPTER RESCUE", CANVAS_WIDTH / 2, 158);

    ctx.fillStyle = "#f59e0b";
    ctx.font = "600 15px system-ui, sans-serif";
    ctx.fillText("G0984  •  Emergency  •  Land Safely & Extract Survivors", CANVAS_WIDTH / 2, 192);

    ctx.fillStyle = "#cbd5e1";
    ctx.font = "13px system-ui, sans-serif";
    ctx.fillText(
      `Selected: ${currentDef.name} — ${currentDef.subtitle}`,
      CANVAS_WIDTH / 2,
      224
    );

    ctx.fillStyle = "#94a3b8";
    ctx.font = "12px system-ui, sans-serif";
    ctx.fillText(`Objective: ${currentDef.objectiveText}`, CANVAS_WIDTH / 2, 244);

    for (const btn of uiButtons.menu) {
      drawButton(btn);
    }

    // Earned badges & liveries on Menu
    ctx.font = "600 12px system-ui, sans-serif";
    if (mission.feedback.timer > 0 && mission.feedback.text) {
      ctx.fillStyle = mission.feedback.color;
      ctx.fillText(mission.feedback.text, CANVAS_WIDTH / 2, 400);
    } else {
      const rewardParts = [];
      for (const b of progression.badges) {
        rewardParts.push(`🏅 ${b} Badge`);
      }
      if (progression.liveries.includes("Rescue")) {
        rewardParts.push("🚁 Rescue Livery");
      }
      const rewardText =
        rewardParts.length > 0
          ? `Rewards: ${rewardParts.join("  •  ")}`
          : "Beat Level 1 (all landings <= 40 px/s) to earn the Pilot Badge & unlock Level 2";
      ctx.fillStyle = rewardParts.length > 0 ? "#4ade80" : "#94a3b8";
      ctx.fillText(rewardText, CANVAS_WIDTH / 2, 400);
    }
    ctx.restore();
  }

  function getObjectiveStatus(scene) {
    const waitingCount = scene.survivors.filter(
      (s) => s.state === "waiting" || s.state === "winching"
    ).length;
    const extractedCount = mission.totalSurvivors - waitingCount;
    const aboardCount = scene.helicopter.aboard;
    const rescuedCount = mission.rescued;

    let directive = scene.objectiveText;
    if (rescuedCount >= mission.totalSurvivors) {
      directive = "All survivors rescued safely!";
    } else if (aboardCount > 0 && (waitingCount === 0 || aboardCount >= scene.helicopter.capacity)) {
      directive = `Return ${aboardCount} survivor${aboardCount > 1 ? "s" : ""} to Rescue Base`;
    } else if (waitingCount > 0) {
      directive = `Extract survivors (${waitingCount} waiting)${aboardCount > 0 ? " or return to Base" : ""}`;
    }

    return {
      waitingCount,
      extractedCount,
      aboardCount,
      rescuedCount,
      directive,
      step1Done: waitingCount === 0,
      step2Done: rescuedCount >= mission.totalSurvivors
    };
  }

  function drawHudCard(x, y, w, h) {
    ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 1;
    drawRoundedRectPath(x, y, w, h, 4);
    ctx.fill();
    ctx.stroke();
  }

  function drawHUD(scene, objStatus) {
    const heli = scene.helicopter;
    const winchingSurv = getActiveWinchSurvivor(scene);

    // Live vertical descent speed (or last touchdown speed when landed)
    const maxSafeSpeed = scene.safeLandingSpeed || PHYSICS.SAFE_LANDING_SPEED;
    const gaugeMax = Math.max(100, maxSafeSpeed * 2.5);
    const liveSpeed = heli.landed ? heli.lastLandingSpeed : Math.round(Math.max(0, heli.vy));
    const speedRatio = clamp(liveSpeed / gaugeMax, 0, 1);
    const speedColor =
      liveSpeed > maxSafeSpeed
        ? "#ef4444"
        : liveSpeed > maxSafeSpeed * 0.75
          ? "#fbbf24"
          : "#4ade80";
    const hullColor =
      mission.hullHits >= 2 ? "#ef4444" : mission.hullHits === 1 ? "#fbbf24" : "#4ade80";

    ctx.save();

    // Top HUD bar background
    ctx.fillStyle = "rgba(9, 16, 29, 0.92)";
    ctx.fillRect(0, 0, CANVAS_WIDTH, 50);
    ctx.strokeStyle = "#2a3f5f";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 50);
    ctx.lineTo(CANVAS_WIDTH, 50);
    ctx.stroke();

    // 1. Level & Objective Summary Card (x: 10..214)
    drawHudCard(10, 6, 204, 38);
    ctx.textAlign = "left";
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 11px system-ui, sans-serif";
    ctx.fillText(scene.name.toUpperCase(), 18, 21);
    ctx.fillStyle = "#38bdf8";
    ctx.font = "11px system-ui, sans-serif";
    ctx.fillText(
      `OBJ: ${objStatus.step1Done ? "✓" : "•"} Extract ${objStatus.extractedCount}/${mission.totalSurvivors}  ${objStatus.step2Done ? "✓" : "•"} Base ${objStatus.rescuedCount}/${mission.totalSurvivors}`,
      18,
      37
    );

    // 2. Survivors Aboard & Rescued Card (x: 220..362)
    drawHudCard(220, 6, 142, 38);
    ctx.font = "bold 11px monospace";
    ctx.fillStyle = "#fbbf24";
    ctx.fillText(`ABOARD : ${heli.aboard}/${heli.capacity}`, 228, 20);
    // Capacity seat pips
    for (let i = 0; i < heli.capacity; i += 1) {
      ctx.fillStyle = i < heli.aboard ? "#fbbf24" : "#334155";
      ctx.fillRect(322 + i * 11, 12, 8, 8);
    }
    ctx.fillStyle = "#4ade80";
    ctx.fillText(`RESCUED: ${mission.rescued}/${mission.totalSurvivors}`, 228, 37);

    // 3. Landing Speed Card (x: 368..508)
    drawHudCard(368, 6, 140, 38);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "bold 10px monospace";
    ctx.fillText(`LAND <=${maxSafeSpeed}`, 376, 19);
    ctx.textAlign = "right";
    ctx.fillStyle = speedColor;
    ctx.font = "bold 12px monospace";
    ctx.fillText(`${liveSpeed} px/s`, 500, 20);

    // Speed gauge bar with safe limit tick
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(376, 28, 124, 8);
    ctx.fillStyle = speedColor;
    ctx.fillRect(376, 28, 124 * speedRatio, 8);
    const safeTickX = 376 + 124 * (maxSafeSpeed / gaugeMax);
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(safeTickX - 1, 26, 2, 12);

    // 4. Hull Hits Card (x: 514..634)
    ctx.textAlign = "left";
    drawHudCard(514, 6, 120, 38);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "bold 10px monospace";
    ctx.fillText("HULL HITS", 522, 19);
    ctx.textAlign = "right";
    ctx.fillStyle = hullColor;
    ctx.font = "bold 12px monospace";
    ctx.fillText(`${mission.hullHits}/${mission.maxHullHits}`, 626, 20);

    for (let i = 0; i < mission.maxHullHits; i += 1) {
      const damaged = i < mission.hullHits;
      ctx.fillStyle = damaged ? "#ef4444" : "#22c55e";
      ctx.fillRect(522 + i * 35, 28, 30, 8);
    }

    // 5. Timer Card (x: 642..738)
    const isCountdown = scene.timeLimit > 0;
    const displaySeconds = isCountdown
      ? Math.max(0, scene.timeLimit - mission.timer)
      : mission.timer;
    let timerColor = "#f8fafc";
    if (isCountdown) {
      if (displaySeconds <= 10) {
        timerColor = Math.sin(loopMetrics.totalTime * 10) > 0 ? "#ef4444" : "#fca5a5";
      } else if (displaySeconds <= 25) {
        timerColor = "#fbbf24";
      }
    }

    ctx.textAlign = "left";
    drawHudCard(642, 6, 96, 38);
    ctx.fillStyle = isCountdown && displaySeconds <= 10 ? "#fca5a5" : "#94a3b8";
    ctx.font = "bold 10px monospace";
    ctx.fillText(isCountdown ? "TIME LEFT" : "TIMER", 650, 19);
    ctx.fillStyle = timerColor;
    ctx.font = "bold 13px monospace";
    ctx.fillText(formatTime(displaySeconds), 650, 36);

    // 6. Level Switch Buttons & Shortcut Hints (x: 746..950)
    for (const btn of uiButtons.playing) {
      drawButton(btn);
    }
    ctx.textAlign = "right";
    ctx.fillStyle = "#94a3b8";
    ctx.font = "11px system-ui, sans-serif";
    ctx.fillText("Esc: Pause", 948, 20);
    ctx.fillText("R: Restart", 948, 36);

    // Active Objective Banner below HUD bar
    ctx.textAlign = "left";
    ctx.font = "600 12px system-ui, sans-serif";
    const objLabel = `OBJECTIVE: ${objStatus.directive}`;
    const objWidth = Math.min(460, ctx.measureText(objLabel).width + 24);
    ctx.fillStyle = "rgba(9, 16, 29, 0.78)";
    ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
    ctx.lineWidth = 1;
    drawRoundedRectPath(10, 56, objWidth, 24, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#e2e8f0";
    ctx.fillText(objLabel, 22, 72);

    // Contextual landed / winch prompt or feedback banner
    if (mission.feedback.timer > 0 && mission.feedback.text) {
      ctx.textAlign = "center";
      ctx.font = "bold 14px system-ui, sans-serif";
      ctx.fillStyle = mission.feedback.color;
      ctx.fillText(mission.feedback.text, CANVAS_WIDTH / 2, 98);
    } else if (heli.landed) {
      const anyExtractable = scene.survivors.some((s) => s.highlighted);
      let prompt = "";
      if (winchingSurv) {
        prompt = "WINCHING SURVIVOR ABOARD...";
      } else if (anyExtractable) {
        prompt = "LANDED SAFELY — Press E or Click a Survivor to Winch";
      } else if (heli.aboard > 0 && heli.landedSurface !== "base") {
        prompt = "Survivor Aboard — Fly Back to Rescue Base Rooftop Pad";
      }
      if (prompt) {
        ctx.textAlign = "center";
        ctx.font = "bold 13px system-ui, sans-serif";
        ctx.fillStyle = "#4ade80";
        ctx.fillText(prompt, CANVAS_WIDTH / 2, 98);
      }
    }

    ctx.restore();
  }

  function drawShiftingTracks(scene) {
    ctx.save();
    ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);

    const movingItems = [...scene.obstacles, ...scene.landingPads];
    for (const item of movingItems) {
      if (!item.motion) {
        continue;
      }
      const cx = item.baseX + item.w / 2;
      const cy = item.baseY + item.h / 2;
      ctx.beginPath();
      if (item.motion.axis === "x") {
        ctx.moveTo(cx - item.motion.amplitude, cy);
        ctx.lineTo(cx + item.motion.amplitude, cy);
      } else {
        ctx.moveTo(cx, cy - item.motion.amplitude);
        ctx.lineTo(cx, cy + item.motion.amplitude);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawPlayingScene() {
    const scene = levelManager.scene;
    if (!scene) {
      return;
    }
    const t = loopMetrics.totalTime;

    drawGroundSurface(scene.theme);
    drawShiftingTracks(scene);

    // Subtle in-world tutorial hints when defined on the level
    if (scene.hints && scene.hints.length > 0) {
      ctx.save();
      ctx.textAlign = "center";
      ctx.font = "600 12px system-ui, sans-serif";
      ctx.fillStyle = "rgba(186, 230, 253, 0.72)";
      for (const hint of scene.hints) {
        ctx.fillText(hint.text, hint.x, hint.y);
      }
      ctx.restore();
    }

    for (const obs of scene.obstacles) {
      drawObstacleSprite(obs, t);
    }

    drawRescueBaseSprite(scene.rescueBase, t);

    for (const pad of scene.landingPads) {
      drawLandingPadSprite(pad, t);
    }

    for (const surv of scene.survivors) {
      if (surv.state === "waiting" || surv.state === "winching") {
        drawSurvivorSprite(surv, t);
      }
    }

    // Active winch cable
    const winchingSurv = getActiveWinchSurvivor(scene);
    if (winchingSurv) {
      ctx.save();
      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(scene.helicopter.x, scene.helicopter.y + 10);
      ctx.lineTo(winchingSurv.x, winchingSurv.y - 24);
      ctx.stroke();
      ctx.restore();
    }

    drawHelicopterSprite(scene.helicopter, t);

    const objStatus = getObjectiveStatus(scene);
    drawHUD(scene, objStatus);
  }

  function drawModalOverlay({ title, titleColor, subtitle, stats, buttons }) {
    ctx.save();
    ctx.fillStyle = "rgba(5, 10, 18, 0.74)";
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    const boxX = 240;
    const boxY = 92;
    const boxW = 480;
    const boxH = 344;

    ctx.fillStyle = "rgba(15, 23, 42, 0.96)";
    ctx.strokeStyle = titleColor;
    ctx.lineWidth = 2;
    drawRoundedRectPath(boxX, boxY, boxW, boxH, 8);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = titleColor;
    ctx.font = "bold 28px system-ui, sans-serif";
    ctx.fillText(title, CANVAS_WIDTH / 2, 138);

    ctx.fillStyle = "#cbd5e1";
    ctx.font = "14px system-ui, sans-serif";
    ctx.fillText(subtitle, CANVAS_WIDTH / 2, 170);

    if (stats && stats.length > 0) {
      const cardW = 136;
      const gap = 10;
      const totalW = stats.length * cardW + (stats.length - 1) * gap;
      const startX = (CANVAS_WIDTH - totalW) / 2;
      const cardY = 194;
      const cardH = 52;

      stats.forEach((stat, idx) => {
        const cx = startX + idx * (cardW + gap);
        ctx.fillStyle = "rgba(30, 41, 59, 0.85)";
        ctx.strokeStyle = "#334155";
        ctx.lineWidth = 1;
        drawRoundedRectPath(cx, cardY, cardW, cardH, 5);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#94a3b8";
        ctx.font = "bold 10px monospace";
        ctx.fillText(stat.label, cx + cardW / 2, cardY + 18);

        ctx.fillStyle = stat.color || "#f8fafc";
        ctx.font = "bold 16px monospace";
        ctx.fillText(stat.value, cx + cardW / 2, cardY + 39);
      });
    }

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

  function drawCollisionDebug(scene) {
    ctx.save();
    ctx.lineWidth = 1.5;

    // Helicopter hitbox
    const hb = getHelicopterHitbox(scene.helicopter);
    ctx.strokeStyle = "#22c55e";
    ctx.strokeRect(hb.x, hb.y, hb.w, hb.h);

    // Obstacle / pad-body / base-wall colliders
    ctx.strokeStyle = "#ef4444";
    for (const box of getObstacleColliders(scene)) {
      ctx.strokeRect(box.x, box.y, box.w, box.h);
    }

    // Landing surfaces
    ctx.strokeStyle = "#38bdf8";
    for (const surf of getLandingSurfaces(scene)) {
      ctx.beginPath();
      ctx.moveTo(surf.x, surf.y);
      ctx.lineTo(surf.x + surf.w, surf.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawDebugOverlay() {
    if (!debugConfig.showOverlay) {
      return;
    }

    if (stateManager.is(GameState.PLAYING) && levelManager.scene) {
      drawCollisionDebug(levelManager.scene);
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
      case GameState.WIN: {
        drawPlayingScene();
        const scene = levelManager.scene;
        const parTime = scene ? scene.parTime : 60;
        const rating =
          mission.hullHits === 0 && mission.timer <= parTime
            ? "★★★ PERFECT RESCUE"
            : mission.hullHits <= 1
              ? "★★☆ MISSION CLEARED"
              : "★☆☆ SAFE EXTRACTION";
        const winSubtitle = mission.rewardText
          ? `${rating}  •  ${mission.rewardText}`
          : `${scene ? scene.name : "Mission"}  •  ${rating}`;
        drawModalOverlay({
          title: "MISSION COMPLETE",
          titleColor: "#22c55e",
          subtitle: winSubtitle,
          stats: [
            { label: "RESCUED", value: `${mission.rescued}/${mission.totalSurvivors}`, color: "#4ade80" },
            { label: "CLEAR TIME", value: formatTime(mission.timer), color: "#fbbf24" },
            { label: "MAX TOUCH", value: `${mission.maxLandingSpeed} px/s`, color: "#38bdf8" }
          ],
          buttons: getButtonsForState(GameState.WIN)
        });
        break;
      }
      case GameState.LOSE: {
        drawPlayingScene();
        const scene = levelManager.scene;
        const isCountdown = scene && scene.timeLimit > 0;
        const timeStatValue = isCountdown
          ? formatTime(Math.max(0, scene.timeLimit - mission.timer))
          : formatTime(mission.timer);
        drawModalOverlay({
          title: "MISSION FAILED",
          titleColor: "#ef4444",
          subtitle: mission.statusMessage || `${scene ? scene.name : "Mission"} — Hull integrity lost`,
          stats: [
            { label: "RESCUED", value: `${mission.rescued}/${mission.totalSurvivors}`, color: "#cbd5e1" },
            { label: isCountdown ? "TIME LEFT" : "ELAPSED", value: timeStatValue, color: "#fbbf24" },
            { label: "HULL HITS", value: `${mission.hullHits}/${mission.maxHullHits}`, color: "#ef4444" }
          ],
          buttons: getButtonsForState(GameState.LOSE)
        });
        break;
      }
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
    progression.load();
    levelManager.load(0, { force: true });
    bindEvents();
    loopMetrics.rafId = requestAnimationFrame(gameLoop);

    window.HelicopterRescue = {
      GameState,
      LEVELS,
      progression,
      getState: () => stateManager.current,
      setState: (next, opts) => stateManager.setState(next, opts),
      loadLevel: (idx, opts) => levelManager.load(idx, opts),
      nextLevel: () => levelManager.next(),
      getCurrentLevel: () => levelManager.scene,
      getInput: () => input
    };
  }

  init();
})();
