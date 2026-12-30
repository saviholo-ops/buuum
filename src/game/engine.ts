import { RaidAudio } from "@/game/audio";

export type RaidImages = {
  santa: HTMLImageElement;
  jet: HTMLImageElement;
  bottle: HTMLImageElement;
  houses: HTMLImageElement[];
  city: HTMLImageElement;
};

export type HudState = {
  phase: "menu" | "play" | "over";
  paused: boolean;
  ready: boolean;
  score: number;
  best: number;
  lives: number;
  combo: number;
  soaked: number;
  jet: boolean;
  muted: boolean;
};

type House = {
  x: number;
  w: number;
  h: number;
  variant: number;
  soaked: boolean;
  fizz: number;
};

type Bottle = { x: number; y: number; extraVx: number; vy: number; spin: number };
type Bullet = { x: number; y: number; vx: number; vy: number; life: number };
type Jet = { x: number; y: number; baseY: number; phase: number; fire: number; life: number; wave: number };
type Bit = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  world: boolean;
  text?: string;
};
type Snow = { x: number; y: number; r: number; v: number; drift: number };

const SAVE_KEY = "raid-santa-v1";
const STEP = 1 / 60;

type Save = { best: number; master: number; music: number; sfx: number; muted: boolean };

function loadSave(): Save {
  const fallback: Save = { best: 0, master: 0.7, music: 0.55, sfx: 0.8, muted: false };
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<Save>;
    return { ...fallback, ...parsed };
  } catch {
    return fallback;
  }
}

function clamp(v: number, a: number, b: number) {
  return Math.max(a, Math.min(b, v));
}

export type ControlsProbe = {
  getYaw: () => number;
  getSpeed: () => number;
  getX: () => number;
  getY: () => number;
  setKeys: (codes: string[]) => void;
  getDebug?: () => unknown;
};

declare global {
  interface Window {
    __controlsTest?: ControlsProbe;
  }
}

export class RaidEngine {
  private ctx: CanvasRenderingContext2D;
  private audio = new RaidAudio();
  private raf = 0;
  private last = 0;
  private acc = 0;
  private w = 1280;
  private h = 720;
  private dpr = 1;
  private unit = 1;
  private reduceMotion = false;

  phase: HudState["phase"] = "menu";
  paused = false;
  private time = 0;
  private survival = 0;
  private cameraX = 0;
  private speed = 200;
  private score = 0;
  private best = 0;
  private lives = 3;
  private combo = 0;
  private comboT = 0;
  private soaked = 0;
  private iframe = 0;
  private flash = 0;
  private shake = 0;
  private dropCd = 0;
  private raidIn = 2.4;
  private nextHouseX = 0;
  private placed = false;

  private santa = { x: 280, y: 240, vx: 0, vy: 0 };
  private houses: House[] = [];
  private bottles: Bottle[] = [];
  private bullets: Bullet[] = [];
  private jet: Jet | null = null;
  private bits: Bit[] = [];
  private snow: Snow[] = [];

  private realKeys = new Set<string>();
  private injected = new Set<string>();
  private stickX = 0;
  private stickY = 0;
  private dropHeld = false;
  private aim: { x: number; y: number } | null = null;
  private pointerId: number | null = null;

  private save: Save;
  private onHud: (hud: HudState) => void;
  private hudTick = 0;

  private onKeyDown: (e: KeyboardEvent) => void;
  private onKeyUp: (e: KeyboardEvent) => void;
  private onBlur: () => void;
  private onVis: () => void;
  private onResize: () => void;
  private onPointerDown: (e: PointerEvent) => void;
  private onPointerMove: (e: PointerEvent) => void;
  private onPointerUp: (e: PointerEvent) => void;
  private ro: ResizeObserver;

  constructor(
    private canvas: HTMLCanvasElement,
    private images: RaidImages,
    onHud: (hud: HudState) => void,
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D недоступен");
    this.ctx = ctx;
    this.onHud = onHud;
    this.save = loadSave();
    this.best = this.save.best;
    this.audio.setLevels(this.save.master, this.save.music, this.save.sfx);
    this.audio.setMuted(this.save.muted);
    this.reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    this.onKeyDown = (e) => {
      if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) {
        e.preventDefault();
      }
      if ((this.phase === "menu" || this.phase === "over") && (e.code === "Enter" || e.code === "Space")) {
        this.unlockAudio();
        this.begin();
        return;
      }
      if (e.code === "KeyP" && this.phase === "play") this.togglePause();
      if (e.code === "KeyM") this.toggleMute();
      this.realKeys.add(e.code);
    };
    this.onKeyUp = (e) => this.realKeys.delete(e.code);
    this.onBlur = () => this.realKeys.clear();
    this.onVis = () => {
      if (document.hidden) this.realKeys.clear();
      else this.audio.resume();
    };
    this.onResize = () => this.resize();
    this.onPointerDown = (e) => {
      if (this.phase !== "play" || this.paused) return;
      if (e.button !== 0) return;
      this.pointerId = e.pointerId;
      this.canvas.setPointerCapture(e.pointerId);
      this.aim = this.toWorld(e.clientX, e.clientY);
    };
    this.onPointerMove = (e) => {
      if (this.pointerId !== e.pointerId || !this.aim) return;
      this.aim = this.toWorld(e.clientX, e.clientY);
    };
    this.onPointerUp = (e) => {
      if (this.pointerId !== e.pointerId) return;
      this.pointerId = null;
      this.aim = null;
    };

    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
    document.addEventListener("visibilitychange", this.onVis);
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerUp);
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.canvas);
    this.resize();
    this.seedSnow();
    this.resetWorld(true);
    this.installProbe();
  }

  start() {
    this.stopLoop();
    this.last = 0;
    this.raf = requestAnimationFrame(this.frame);
    this.emit();
  }

  destroy() {
    this.stopLoop();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    document.removeEventListener("visibilitychange", this.onVis);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.ro.disconnect();
    if (window.__controlsTest) delete window.__controlsTest;
  }

  unlockAudio() {
    this.audio.unlock();
  }

  begin() {
    this.audio.unlock();
    this.phase = "play";
    this.paused = false;
    this.score = 0;
    this.lives = 3;
    this.combo = 0;
    this.comboT = 0;
    this.soaked = 0;
    this.survival = 0;
    this.iframe = 0;
    this.flash = 0;
    this.shake = 0;
    this.dropCd = 0.15;
    this.raidIn = 2.2;
    this.injected.clear();
    this.resetWorld(false);
    this.emit();
  }

  togglePause() {
    if (this.phase !== "play") return;
    this.paused = !this.paused;
    this.realKeys.clear();
    this.aim = null;
    this.emit();
  }

  toggleMute() {
    this.audio.setMuted(!this.audio.muted);
    this.persist();
    this.emit();
  }

  setLevels(master: number, music: number, sfx: number) {
    this.save.master = master;
    this.save.music = music;
    this.save.sfx = sfx;
    this.audio.setLevels(master, music, sfx);
    this.persist();
  }

  getLevels() {
    return { master: this.save.master, music: this.save.music, sfx: this.save.sfx };
  }

  setStick(x: number, y: number) {
    this.stickX = clamp(x, -1, 1);
    this.stickY = clamp(y, -1, 1);
  }

  setDropHeld(held: boolean) {
    this.dropHeld = held;
  }

  private installProbe() {
    // Side-scroller, not a chase-cam vehicle: A decreases screen X, D increases it, W decreases Y.
    window.__controlsTest = {
      getYaw: () => 0,
      getSpeed: () => (this.phase === "play" && !this.paused ? this.speed : 0),
      getX: () => this.santa.x,
      getY: () => this.santa.y,
      setKeys: (codes) => {
        this.injected = new Set(codes);
      },
      getDebug: () => ({
        bottles: this.bottles.length,
        houses: this.houses.length,
        bullets: this.bullets.length,
        santa: { ...this.santa },
        camera: this.cameraX,
        speed: this.speed,
        unit: this.unit,
        w: this.w,
        h: this.h,
        ground: this.ground(),
        house: this.houses.slice(0, 4).map((h) => ({ x: h.x, w: h.w, hh: h.h, soaked: h.soaked })),
        bottle: this.bottles.slice(0, 3),
      }),
    };
  }

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    if (!this.last) this.last = now;
    let delta = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.acc += delta;
    let steps = 0;
    while (this.acc >= STEP && steps < 5) {
      this.step(STEP);
      this.acc -= STEP;
      steps += 1;
    }
    if (this.acc > STEP) this.acc = 0;
    this.draw();
    this.hudTick += delta;
    if (this.hudTick > 0.12) {
      this.hudTick = 0;
      this.emit();
    }
  };

  private step(dt: number) {
    if (this.w < 20 || this.h < 20) return;
    this.time += dt;
    this.updateSnow(dt);
    if (this.paused) return;

    const attract = this.phase === "menu";
    const playing = this.phase === "play";
    if (!attract && !playing) {
      this.updateBits(dt);
      return;
    }

    const u = this.unit;
    this.speed = (attract ? 130 : 240 + Math.min(340, this.survival * 5.5)) * u;
    if (playing) this.survival += dt;
    this.cameraX += this.speed * dt;
    this.audio.tick();

    this.steer(dt, attract);
    this.ensureHouses();
    this.updateBottles(dt);
    this.updateJet(dt, playing);
    this.updateBullets(dt, playing);
    this.updateBits(dt);
    if (this.comboT > 0) {
      this.comboT -= dt;
      if (this.comboT <= 0) this.combo = 0;
    }
    if (this.iframe > 0) this.iframe -= dt;
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 1.4);
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 28);
    if (this.dropCd > 0) this.dropCd -= dt;

    const wantDrop =
      playing &&
      (this.dropHeld || this.held("Space") || this.held("KeyK") || this.held("KeyJ"));
    if (wantDrop && this.dropCd <= 0) this.launchBottle();
  }

  private steer(dt: number, attract: boolean) {
    const u = this.unit;
    if (attract) {
      const bob = this.reduceMotion ? 0 : Math.sin(this.time * 0.8) * this.h * 0.06;
      this.santa.x = this.w * 0.3;
      this.santa.y = this.h * 0.34 + bob;
      this.santa.vx = 0;
      this.santa.vy = 0;
      return;
    }

    let ax = 0;
    let ay = 0;
    if (this.held("KeyA") || this.held("ArrowLeft")) ax -= 1;
    if (this.held("KeyD") || this.held("ArrowRight")) ax += 1;
    if (this.held("KeyW") || this.held("ArrowUp")) ay -= 1;
    if (this.held("KeyS") || this.held("ArrowDown")) ay += 1;
    const keying = ax !== 0 || ay !== 0;
    if (!keying && (this.stickX !== 0 || this.stickY !== 0)) {
      ax = this.stickX;
      ay = this.stickY;
    } else if (!keying && this.aim) {
      ax = clamp((this.aim.x - this.santa.x) / (90 * u), -1, 1);
      ay = clamp((this.aim.y - this.santa.y) / (90 * u), -1, 1);
    }
    ax = clamp(ax, -1, 1);
    ay = clamp(ay, -1, 1);

    const accel = 3400 * u;
    const maxV = 680 * u;
    if (ax !== 0 && Math.sign(ax) !== Math.sign(this.santa.vx)) this.santa.vx *= Math.exp(-16 * dt);
    if (ay !== 0 && Math.sign(ay) !== Math.sign(this.santa.vy)) this.santa.vy *= Math.exp(-16 * dt);
    this.santa.vx += ax * accel * dt;
    this.santa.vy += ay * accel * dt;
    if (ax === 0) this.santa.vx *= Math.exp(-10 * dt);
    if (ay === 0) this.santa.vy *= Math.exp(-10 * dt);
    this.santa.vx = clamp(this.santa.vx, -maxV, maxV);
    this.santa.vy = clamp(this.santa.vy, -maxV, maxV);
    this.santa.x += this.santa.vx * dt;
    this.santa.y += this.santa.vy * dt;
    const ground = this.ground();
    this.santa.x = clamp(this.santa.x, this.w * 0.08, this.w * 0.66);
    this.santa.y = clamp(this.santa.y, this.h * 0.08, ground - 130 * u);
  }

  private launchBottle() {
    const u = this.unit;
    this.dropCd = 0.3;
    this.bottles.push({
      x: this.cameraX + this.santa.x + 18 * u,
      y: this.santa.y + 36 * u,
      extraVx: this.santa.vx * 0.35,
      vy: 80 * u,
      spin: Math.random() * Math.PI,
    });
    if (this.bottles.length > 16) this.bottles.shift();
    this.audio.drop();
  }

  private updateBottles(dt: number) {
    const u = this.unit;
    const ground = this.ground();
    const next: Bottle[] = [];
    for (const bottle of this.bottles) {
      bottle.vy += 1500 * u * dt;
      bottle.x += (bottle.extraVx + this.speed) * dt;
      bottle.y += bottle.vy * dt;
      bottle.spin += dt * 5;
      let spent = false;
      if (bottle.vy > 0) {
        for (const house of this.houses) {
          if (house.soaked) continue;
          const roof = ground - house.h;
          if (
            bottle.x > house.x + house.w * 0.08 &&
            bottle.x < house.x + house.w * 0.92 &&
            bottle.y >= roof - 4 &&
            bottle.y <= roof + house.h * 0.42
          ) {
            this.soak(house, bottle.x, roof);
            spent = true;
            break;
          }
        }
      }
      if (!spent && bottle.y >= ground - 8) {
        this.burst(bottle.x, ground - 6, false);
        this.audio.splash(false);
        spent = true;
      }
      if (!spent && bottle.x > this.cameraX - 200 && bottle.x < this.cameraX + this.w + 400) {
        next.push(bottle);
      }
    }
    this.bottles = next;
  }

  private soak(house: House, x: number, roof: number) {
    house.soaked = true;
    house.fizz = 2.4;
    this.combo += 1;
    this.comboT = 2.15;
    const points = 100 + (this.combo - 1) * 40;
    this.score += points;
    this.soaked += 1;
    if (this.score > this.best) this.best = this.score;
    if (this.soaked === 12 || this.soaked === 30) {
      this.lives = Math.min(5, this.lives + 1);
      this.float(this.cameraX + this.santa.x, this.santa.y - 50 * this.unit, "ЖИЗНЬ", "#f0c14a");
    }
    this.float(x, roof - 10, `+${points}`, "#f0c14a");
    if (this.combo >= 3) {
      this.float(x, roof - 36 * this.unit, `x${this.combo}`, "#fff7f4");
    }
    this.burst(x, roof + 8, true);
    this.audio.splash(true);
    if (!this.reduceMotion) this.shake = Math.max(this.shake, 5);
    this.persist();
  }

  private updateJet(dt: number, playing: boolean) {
    const u = this.unit;
    if (!this.jet) {
      this.raidIn -= dt;
      if (this.raidIn <= 0) this.jet = this.makeJet(playing);
      return;
    }

    const jet = this.jet;
    jet.life -= dt;
    jet.x += (this.speed - 270 * u) * dt;
    jet.y = jet.baseY + Math.sin(this.time * 1.15 + jet.phase) * 46 * u;
    const sx = jet.x - this.cameraX;
    if (playing && sx < this.w - 10 && sx > this.santa.x + 40) {
      jet.fire -= dt;
      const interval = Math.max(0.34, 0.72 - this.survival * 0.008);
      if (jet.fire <= 0) {
        jet.fire = interval;
        this.fire(jet);
      }
    }
    if (sx < -380 || jet.life <= 0) {
      this.jet = null;
      this.raidIn = playing ? Math.max(3.1, 7.2 - this.survival * 0.06) : 5.5;
    }
  }

  private makeJet(hostile: boolean): Jet {
    const u = this.unit;
    const baseY = hostile
      ? clamp(this.santa.y + (Math.random() - 0.5) * 160 * u, this.h * 0.12, this.ground() - 200 * u)
      : this.h * 0.28;
    return {
      x: this.cameraX + this.w + 120 * u,
      y: baseY,
      baseY,
      phase: Math.random() * Math.PI * 2,
      fire: 0.45,
      life: hostile ? 9 : 6,
      wave: hostile && this.survival > 24 ? 1 : 0,
    };
  }

  private fire(jet: Jet) {
    const u = this.unit;
    const mix = jet.wave === 1 ? 0.62 : 0.22;
    const dx = this.cameraX + this.santa.x - jet.x;
    const dy = (this.santa.y - jet.y) * mix;
    const base = Math.atan2(dy, dx);
    const spreads = jet.wave === 1 ? [-0.22, 0, 0.22] : [-0.38, -0.14, 0.14, 0.38];
    const sp = (500 + Math.min(220, this.survival * 3.5)) * u;
    for (const spread of spreads) {
      const a = base + spread;
      this.bullets.push({
        x: jet.x - 40 * u,
        y: jet.y + 4 * u,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 3.4,
      });
    }
    if (this.bullets.length > 48) this.bullets.splice(0, this.bullets.length - 48);
    this.audio.shot();
  }

  private updateBullets(dt: number, playing: boolean) {
    const u = this.unit;
    const hitR = 24 * u;
    const next: Bullet[] = [];
    for (const bullet of this.bullets) {
      bullet.life -= dt;
      bullet.x += (bullet.vx + this.speed) * dt;
      bullet.y += bullet.vy * dt;
      const sx = bullet.x - this.cameraX;
      if (bullet.life <= 0 || sx < -120 || sx > this.w + 160 || bullet.y < -120 || bullet.y > this.h + 120) {
        continue;
      }
      if (playing && this.iframe <= 0) {
        const dx = sx - this.santa.x;
        const dy = bullet.y - (this.santa.y - 6 * u);
        if (dx * dx + dy * dy < hitR * hitR) {
          this.damage();
          continue;
        }
      }
      next.push(bullet);
    }
    this.bullets = next;
  }

  private damage() {
    this.lives -= 1;
    this.iframe = 1.45;
    this.flash = 1;
    this.combo = 0;
    this.comboT = 0;
    if (!this.reduceMotion) this.shake = 16;
    this.audio.hurt();
    if (this.lives <= 0) {
      this.phase = "over";
      this.paused = false;
      this.audio.over();
      this.persist();
      this.emit();
    }
  }

  private ensureHouses() {
    const u = this.unit;
    const ahead = this.cameraX + this.w + 280 * u;
    const specs = [
      { h: 280, aspect: this.images.houses[0] ? this.images.houses[0].width / this.images.houses[0].height : 0.5 },
      { h: 210, aspect: this.images.houses[1] ? this.images.houses[1].width / this.images.houses[1].height : 1 },
      { h: 250, aspect: this.images.houses[2] ? this.images.houses[2].width / this.images.houses[2].height : 0.7 },
    ];
    while (this.nextHouseX < ahead) {
      const variant = Math.floor(Math.random() * specs.length);
      const spec = specs[variant] ?? specs[0]!;
      const jitter = 0.9 + Math.random() * 0.18;
      const h = spec.h * u * jitter;
      const w = h * spec.aspect;
      this.houses.push({ x: this.nextHouseX, w, h, variant, soaked: false, fizz: 0 });
      this.nextHouseX += w + (48 + Math.random() * 130) * u;
    }
    const left = this.cameraX - 240 * u;
    if (this.houses.length > 24) this.houses = this.houses.filter((house) => house.x + house.w > left);
  }

  private updateSnow(dt: number) {
    for (const flake of this.snow) {
      flake.y += flake.v * dt;
      flake.x += flake.drift * dt;
      if (flake.y > this.h + 8) {
        flake.y = -8;
        flake.x = Math.random() * this.w;
      }
      if (flake.x < -10) flake.x = this.w + 8;
      if (flake.x > this.w + 10) flake.x = -8;
    }
  }

  private updateBits(dt: number) {
    const u = this.unit;
    const next: Bit[] = [];
    for (const bit of this.bits) {
      bit.life -= dt;
      if (bit.life <= 0) continue;
      bit.vy += (bit.text ? -10 : 500 * u) * dt;
      bit.x += bit.vx * dt;
      bit.y += bit.vy * dt;
      next.push(bit);
    }
    this.bits = next;
    for (const house of this.houses) {
      if (house.fizz <= 0) continue;
      house.fizz -= dt;
      if (Math.random() < dt * 10) {
        this.bits.push({
          x: house.x + Math.random() * house.w,
          y: this.ground() - house.h + Math.random() * 20,
          vx: (Math.random() - 0.5) * 30,
          vy: -40 - Math.random() * 50,
          life: 0.6,
          max: 0.6,
          size: 3 + Math.random() * 3,
          color: Math.random() < 0.5 ? "#7eb6ff" : "#ffd0d4",
          world: true,
        });
      }
    }
  }

  private burst(x: number, y: number, hit: boolean) {
    const u = this.unit;
    const n = hit ? 16 : 8;
    const colors = hit ? ["#0b63d8", "#e10600", "#f4f7fb", "#9ec5ff"] : ["#d5e2ee", "#ffffff", "#9bb0c4"];
    for (let i = 0; i < n; i += 1) {
      const a = -Math.PI * 0.15 - Math.random() * Math.PI * 0.7;
      const sp = (80 + Math.random() * 220) * u;
      this.bits.push({
        x,
        y,
        vx: Math.cos(a) * sp * (Math.random() < 0.5 ? -1 : 1),
        vy: Math.sin(a) * sp,
        life: 0.45 + Math.random() * 0.35,
        max: 0.8,
        size: (hit ? 4 : 3) + Math.random() * 4,
        color: colors[i % colors.length] ?? "#fff",
        world: true,
      });
    }
  }

  private float(x: number, y: number, text: string, color: string) {
    this.bits.push({
      x,
      y,
      vx: 0,
      vy: -36 * this.unit,
      life: 0.85,
      max: 0.85,
      size: 22 * this.unit,
      color,
      world: true,
      text,
    });
  }

  private draw() {
    const ctx = this.ctx;
    const { w, h } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const mag = this.reduceMotion ? 0 : this.shake;
    ctx.save();
    if (mag > 0) ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    this.drawCity(ctx);
    this.drawGround(ctx);
    this.drawHouses(ctx);
    this.drawBottles(ctx);
    this.drawJet(ctx);
    this.drawSanta(ctx);
    this.drawBullets(ctx);
    this.drawBits(ctx);
    this.drawSnow(ctx);
    if (this.flash > 0 && this.phase === "play") {
      ctx.fillStyle = `rgba(225, 6, 0, ${0.28 * this.flash})`;
      ctx.fillRect(0, 0, w, h);
    }
    this.drawVignette(ctx);
    ctx.restore();
  }

  private drawCity(ctx: CanvasRenderingContext2D) {
    const img = this.images.city;
    if (!img.naturalWidth) return;
    const dh = this.h;
    const dw = img.width * (dh / img.height);
    const scroll = this.cameraX * 0.32;
    const start = Math.floor(scroll / dw) - 1;
    const end = start + Math.ceil(this.w / dw) + 3;
    for (let i = start; i <= end; i += 1) {
      const x = i * dw - scroll;
      const mirror = ((i % 2) + 2) % 2 === 1;
      if (mirror) {
        ctx.save();
        ctx.translate(x + dw, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(img, 0, 0, dw, dh);
        ctx.restore();
      } else {
        ctx.drawImage(img, x, 0, dw, dh);
      }
    }
    ctx.fillStyle = "rgba(4, 8, 16, 0.28)";
    ctx.fillRect(0, 0, this.w, this.h);
  }

  private drawGround(ctx: CanvasRenderingContext2D) {
    const ground = this.ground();
    const g = ctx.createLinearGradient(0, ground - 50 * this.unit, 0, this.h);
    g.addColorStop(0, "rgba(7, 16, 24, 0)");
    g.addColorStop(0.35, "rgba(186, 204, 220, 0.18)");
    g.addColorStop(1, "rgba(214, 226, 236, 0.78)");
    ctx.fillStyle = g;
    ctx.fillRect(0, ground - 50 * this.unit, this.w, this.h);
  }

  private drawHouses(ctx: CanvasRenderingContext2D) {
    const ground = this.ground();
    for (const house of this.houses) {
      const sx = house.x - this.cameraX;
      if (sx > this.w + 40 || sx + house.w < -40) continue;
      ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
      ctx.beginPath();
      ctx.ellipse(sx + house.w * 0.5, ground - 4, house.w * 0.42, 8 * this.unit, 0, 0, Math.PI * 2);
      ctx.fill();
      const img = this.images.houses[house.variant];
      if (img) ctx.drawImage(img, sx, ground - house.h, house.w, house.h);
      if (house.soaked) {
        ctx.fillStyle = "rgba(11, 99, 216, 0.55)";
        ctx.beginPath();
        ctx.ellipse(sx + house.w * 0.5, ground - house.h + 10 * this.unit, house.w * 0.28, 7 * this.unit, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "rgba(225, 6, 0, 0.4)";
        ctx.beginPath();
        ctx.ellipse(sx + house.w * 0.42, ground - house.h + 8 * this.unit, house.w * 0.12, 4 * this.unit, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawBottles(ctx: CanvasRenderingContext2D) {
    const img = this.images.bottle;
    const bw = 22 * this.unit;
    const bh = bw * (img.height / Math.max(1, img.width));
    for (const bottle of this.bottles) {
      const sx = bottle.x - this.cameraX;
      ctx.save();
      ctx.translate(sx, bottle.y);
      ctx.rotate(bottle.spin);
      ctx.drawImage(img, -bw / 2, -bh / 2, bw, bh);
      ctx.restore();
    }
  }

  private drawJet(ctx: CanvasRenderingContext2D) {
    if (!this.jet) return;
    const img = this.images.jet;
    const jw = 188 * this.unit;
    const jh = jw * (img.height / Math.max(1, img.width));
    const sx = this.jet.x - this.cameraX;
    const bob = this.reduceMotion ? 0 : Math.sin(this.time * 8) * 2;
    ctx.save();
    ctx.translate(sx, this.jet.y + bob);
    ctx.drawImage(img, -jw * 0.55, -jh / 2, jw, jh);
    ctx.restore();
  }

  private drawSanta(ctx: CanvasRenderingContext2D) {
    const img = this.images.santa;
    const u = this.unit;
    const sw = 150 * u;
    const sh = sw * (img.height / Math.max(1, img.width));
    const ground = this.ground();
    const bob = this.reduceMotion ? 0 : Math.sin(this.time * 3.1) * 7 * u;
    const rot = this.reduceMotion ? 0 : Math.sin(this.time * 2) * 0.045;
    ctx.fillStyle = "rgba(0, 0, 0, 0.3)";
    ctx.beginPath();
    ctx.ellipse(this.santa.x, ground - 2, 46 * u, 10 * u, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.translate(this.santa.x, this.santa.y + bob);
    ctx.rotate(rot);
    if (this.iframe > 0 && Math.floor(this.time * 16) % 2 === 0) ctx.globalAlpha = 0.4;
    ctx.drawImage(img, -sw / 2, -sh * 0.58, sw, sh);
    ctx.restore();
  }

  private drawBullets(ctx: CanvasRenderingContext2D) {
    ctx.lineWidth = Math.max(2, 3 * this.unit);
    ctx.lineCap = "round";
    for (const bullet of this.bullets) {
      const sx = bullet.x - this.cameraX;
      const mag = Math.hypot(bullet.vx, bullet.vy) || 1;
      const len = 18 * this.unit;
      ctx.strokeStyle = "rgba(255, 214, 120, 0.95)";
      ctx.beginPath();
      ctx.moveTo(sx, bullet.y);
      ctx.lineTo(sx - (bullet.vx / mag) * len, bullet.y - (bullet.vy / mag) * len);
      ctx.stroke();
      ctx.fillStyle = "#fff4d2";
      ctx.beginPath();
      ctx.arc(sx, bullet.y, 2.4 * this.unit, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawBits(ctx: CanvasRenderingContext2D) {
    for (const bit of this.bits) {
      const alpha = clamp(bit.life / bit.max, 0, 1);
      const sx = bit.world ? bit.x - this.cameraX : bit.x;
      ctx.globalAlpha = alpha;
      if (bit.text) {
        ctx.fillStyle = bit.color;
        ctx.font = `800 ${Math.max(14, bit.size)}px Unbounded, Manrope, sans-serif`;
        ctx.textAlign = "center";
        ctx.fillText(bit.text, sx, bit.y);
      } else {
        ctx.fillStyle = bit.color;
        ctx.beginPath();
        ctx.arc(sx, bit.y, bit.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  private drawSnow(ctx: CanvasRenderingContext2D) {
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    for (const flake of this.snow) {
      ctx.globalAlpha = 0.45 + flake.r * 0.08;
      ctx.beginPath();
      ctx.arc(flake.x, flake.y, flake.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private drawVignette(ctx: CanvasRenderingContext2D) {
    const g = ctx.createRadialGradient(
      this.w * 0.5,
      this.h * 0.45,
      this.h * 0.2,
      this.w * 0.5,
      this.h * 0.5,
      this.h * 0.78,
    );
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, "rgba(0,0,0,0.38)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
  }

  private ground() {
    return this.h * 0.9;
  }

  private held(code: string) {
    return this.realKeys.has(code) || this.injected.has(code);
  }

  private resetWorld(attract: boolean) {
    this.cameraX = 0;
    this.houses = [];
    this.bottles = [];
    this.bullets = [];
    this.bits = [];
    this.jet = null;
    this.nextHouseX = -30 * this.unit;
    this.placed = true;
    this.santa.x = this.w * 0.32;
    this.santa.y = this.h * 0.34;
    this.santa.vx = 0;
    this.santa.vy = 0;
    if (attract) this.raidIn = 1.2;
    this.ensureHouses();
  }

  private seedSnow() {
    this.snow = [];
    const count = Math.round(clamp(this.w * this.h * 0.00012, 40, 110));
    for (let i = 0; i < count; i += 1) {
      this.snow.push({
        x: Math.random() * this.w,
        y: Math.random() * this.h,
        r: 1 + Math.random() * 2.4,
        v: 30 + Math.random() * 70,
        drift: -18 + Math.random() * 36,
      });
    }
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, rect.width);
    this.h = Math.max(1, rect.height);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.unit = clamp(Math.min(this.w / 520, this.h / 720), 0.55, 1.45);
    if (!this.placed || this.phase === "menu") {
      this.santa.x = this.w * 0.32;
      this.santa.y = this.h * 0.34;
    }
    this.santa.x = clamp(this.santa.x, this.w * 0.08, this.w * 0.66);
    this.seedSnow();
  }

  private toWorld(clientX: number, clientY: number) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / Math.max(1, rect.width)) * this.w,
      y: ((clientY - rect.top) / Math.max(1, rect.height)) * this.h,
    };
  }

  private persist() {
    this.save.best = this.best;
    this.save.muted = this.audio.muted;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.save));
    } catch {
      /* ignore quota */
    }
  }

  private emit() {
    this.onHud({
      phase: this.phase,
      paused: this.paused,
      ready: true,
      score: this.score,
      best: this.best,
      lives: this.lives,
      combo: this.combo,
      soaked: this.soaked,
      jet: Boolean(this.jet) && this.phase === "play",
      muted: this.audio.muted,
    });
  }

  private stopLoop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
}
