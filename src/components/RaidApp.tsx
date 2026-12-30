import { useEffect, useRef, useState } from "react";
import { Heart, Pause, Play, Volume2, VolumeX } from "lucide-react";
import santaUrl from "@/assets/sprites/santa.webp";
import jetUrl from "@/assets/sprites/jet.webp";
import bottleUrl from "@/assets/sprites/bottle.webp";
import brickUrl from "@/assets/sprites/house-brick.webp";
import creamUrl from "@/assets/sprites/house-cream.webp";
import bakeryUrl from "@/assets/sprites/house-bakery.webp";
import cityUrl from "@/assets/sprites/city.jpg";
import portraitUrl from "@/assets/sprites/portrait.jpg";
import { RaidEngine, type HudState, type RaidImages } from "@/game/engine";

const INITIAL: HudState = {
  phase: "menu",
  paused: false,
  ready: false,
  score: 0,
  best: 0,
  lives: 3,
  combo: 0,
  soaked: 0,
  jet: false,
  muted: false,
};

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Не загрузился спрайт ${src}`));
    image.src = src;
  });
}

async function loadImages(): Promise<RaidImages> {
  const [santa, jet, bottle, brick, cream, bakery, city] = await Promise.all([
    loadImage(santaUrl),
    loadImage(jetUrl),
    loadImage(bottleUrl),
    loadImage(brickUrl),
    loadImage(creamUrl),
    loadImage(bakeryUrl),
    loadImage(cityUrl),
  ]);
  return { santa, jet, bottle, houses: [brick, cream, bakery], city };
}

export function RaidApp() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<RaidEngine | null>(null);
  const [hud, setHud] = useState<HudState>(INITIAL);
  const [error, setError] = useState<string | null>(null);
  const [levels, setLevels] = useState({ master: 0.7, music: 0.55, sfx: 0.8 });
  const [knob, setKnob] = useState({ x: 0, y: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let engine: RaidEngine | null = null;
    let dead = false;
    loadImages()
      .then((images) => {
        if (dead) return;
        engine = new RaidEngine(canvas, images, setHud);
        engineRef.current = engine;
        setLevels(engine.getLevels());
        engine.start();
      })
      .catch((err: unknown) => {
        if (!dead) setError(err instanceof Error ? err.message : "Ошибка загрузки");
      });
    return () => {
      dead = true;
      engine?.destroy();
      engineRef.current = null;
    };
  }, []);

  const start = () => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.unlockAudio();
    engine.begin();
  };

  return (
    <main className="raid-root">
      <canvas ref={canvasRef} aria-label="Полёт Санты над городом" />

      {hud.phase === "play" && (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-3 p-4 sm:p-6">
          <div>
            <p className="font-display text-3xl leading-none text-gold sm:text-4xl">{hud.score}</p>
            <p className="mt-1 text-sm text-muted">
              крыш {hud.soaked}
              {hud.combo > 1 ? ` · серия x${hud.combo}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-1 pt-1" aria-label={`Жизни: ${hud.lives}`}>
            {Array.from({ length: 5 }, (_, i) => (
              <Heart
                key={i}
                aria-hidden
                className={i < hud.lives ? "size-5 fill-primary text-primary" : "size-5 text-border"}
              />
            ))}
          </div>
          <div className="pointer-events-auto flex gap-2">
            <button
              type="button"
              className="grid size-11 place-items-center rounded-full border border-border bg-surface/80 text-fg"
              onClick={() => engineRef.current?.toggleMute()}
              aria-label={hud.muted ? "Включить звук" : "Выключить звук"}
            >
              {hud.muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
            </button>
            <button
              type="button"
              className="grid size-11 place-items-center rounded-full border border-border bg-surface/80 text-fg"
              onClick={() => engineRef.current?.togglePause()}
              aria-label={hud.paused ? "Продолжить" : "Пауза"}
            >
              {hud.paused ? <Play className="size-5" /> : <Pause className="size-5" />}
            </button>
          </div>
        </div>
      )}

      {hud.jet && hud.phase === "play" && !hud.paused && (
        <p className="pointer-events-none absolute top-20 left-1/2 z-10 -translate-x-1/2 rounded-full border border-gold/50 bg-bg/70 px-4 py-1 text-xs font-bold tracking-[0.18em] text-gold">
          ИСТРЕБИТЕЛЬ
        </p>
      )}

      {hud.phase === "play" && !hud.paused && (
        <div className="absolute inset-x-0 bottom-0 z-10 flex items-end justify-between p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div
            className="raid-stick"
            onPointerDown={(event) => {
              const zone = event.currentTarget;
              zone.setPointerCapture(event.pointerId);
              const move = (ev: PointerEvent) => {
                const rect = zone.getBoundingClientRect();
                const dx = ev.clientX - (rect.left + rect.width / 2);
                const dy = ev.clientY - (rect.top + rect.height / 2);
                const max = rect.width / 2;
                const len = Math.hypot(dx, dy) || 1;
                const k = Math.min(1, max / len);
                setKnob({ x: dx * k, y: dy * k });
                engineRef.current?.setStick(Math.max(-1, Math.min(1, dx / max)), Math.max(-1, Math.min(1, dy / max)));
              };
              move(event.nativeEvent);
              const up = () => {
                setKnob({ x: 0, y: 0 });
                engineRef.current?.setStick(0, 0);
                zone.removeEventListener("pointermove", move);
                zone.removeEventListener("pointerup", up);
              };
              zone.addEventListener("pointermove", move);
              zone.addEventListener("pointerup", up);
            }}
            role="slider"
            aria-label="Рычаг полёта"
            aria-valuemin={-1}
            aria-valuemax={1}
            aria-valuenow={0}
          >
            <span className="raid-knob" style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} />
          </div>
          <button
            type="button"
            className="ml-auto grid size-24 place-items-center rounded-full bg-primary text-center font-display text-sm leading-tight text-on-primary shadow-lg sm:size-20"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              engineRef.current?.setDropHeld(true);
            }}
            onPointerUp={() => engineRef.current?.setDropHeld(false)}
            onPointerCancel={() => engineRef.current?.setDropHeld(false)}
            onLostPointerCapture={() => engineRef.current?.setDropHeld(false)}
          >
            СБРОС
          </button>
        </div>
      )}

      {hud.phase !== "play" && (
        <div className="absolute inset-0 z-20 flex items-end justify-center p-4 sm:items-center sm:p-10">
          <section className="pointer-events-auto w-full max-w-md max-h-[88dvh] overflow-auto rounded-lg border border-border bg-surface/92 p-5 shadow-2xl backdrop-blur-md sm:p-7">
            <img
              src={portraitUrl}
              alt="Санта с фотографии"
              className="mb-4 h-56 w-full rounded-lg object-cover object-[center_15%] ring-2 ring-gold sm:h-72"
            />
            <div>
              <p className="text-xs font-bold tracking-[0.22em] text-gold">НОЧНОЙ ЗАХОД</p>
              <h1 className="font-display text-3xl leading-tight text-fg sm:text-4xl">
                {hud.phase === "over" ? "ЦАХАЛ не дремлет" : "Рейд Санты"}
              </h1>
            </div>
            {hud.phase !== "over" && (
              <p className="mt-4 text-base leading-relaxed text-muted">
                Лети над зимним городом, сбрасывай бутылки Pepsi на крыши и уворачивайся от очередей истребителя.
              </p>
            )}
            {hud.phase === "over" && (
              <p className="mt-3 font-display text-4xl text-gold">{hud.score}</p>
            )}
            <p className="mt-2 text-sm text-muted">
              Рекорд {hud.best}
              {hud.phase === "over" ? ` · крыш залито ${hud.soaked}` : ""}
            </p>
            <ul className="mt-4 space-y-1 text-sm text-fg">
              <li>W A S D или стик — высота и положение</li>
              <li>Пробел или кнопка «Сброс» — бутылка вниз</li>
              <li>Зажми мышь на небе, чтобы вести Санту</li>
            </ul>
            <button
              id="start-flight"
              type="button"
              disabled={!hud.ready}
              onClick={start}
              className="mt-5 flex min-h-12 w-full items-center justify-center rounded-full bg-primary px-6 py-3 font-display text-lg text-on-primary disabled:opacity-50"
            >
              {hud.phase === "over" ? "Ещё заход" : "В полёт"}
            </button>
            {!hud.ready && !error && <p className="mt-3 text-sm text-muted">Санта запрягает сани…</p>}
            {error && <p className="mt-3 text-sm text-primary">{error}</p>}
            <details className="mt-4 text-sm text-muted">
              <summary className="cursor-pointer text-fg">Звук</summary>
              <div className="mt-3 space-y-2">
                {(
                  [
                    ["master", "Общий"],
                    ["music", "Музыка"],
                    ["sfx", "Эффекты"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-3">
                    <span className="w-16 shrink-0">{label}</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(levels[key] * 100)}
                      onChange={(event) => {
                        const next = { ...levels, [key]: Number(event.target.value) / 100 };
                        setLevels(next);
                        engineRef.current?.setLevels(next.master, next.music, next.sfx);
                      }}
                      className="w-full accent-primary"
                    />
                  </label>
                ))}
              </div>
            </details>
          </section>
        </div>
      )}

      {hud.paused && hud.phase === "play" && (
        <div className="absolute inset-0 z-20 grid place-items-center bg-bg/50 p-6">
          <div className="w-full max-w-sm rounded-lg border border-border bg-surface p-6 text-center">
            <h2 className="font-display text-3xl">Пауза</h2>
            <button
              type="button"
              className="mt-5 min-h-12 w-full rounded-full bg-primary px-6 py-3 font-display text-lg text-on-primary"
              onClick={() => engineRef.current?.togglePause()}
            >
              Дальше
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
