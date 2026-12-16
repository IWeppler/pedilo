"use client";

import { useEffect, useRef } from "react";

/** Contornos de Bricolage Grotesque 800 (licencia OFL), solo con los comandos M, L, Q y Z. */
const FOUR = {
  width: 569,
  height: 661,
  d: "M569 542L0 542L0 391Q48 337 82 288Q115 239 139 193Q163 146 182 99Q200 51 219 0L483 0L483 661L322 661L322 121L318 121Q301 174 277 224Q253 273 225 318Q197 362 164 403L164 407L569 407L569 542Z",
};
const ZERO = {
  width: 540,
  height: 688,
  d: "M267 688Q202 688 152 665Q102 641 68 597Q34 553 17 491Q0 428 0 350Q0 238 32 160Q63 82 124 41Q185 0 273 0Q360 0 420 41Q479 81 510 159Q540 236 540 346Q540 425 523 488Q505 551 471 596Q436 640 385 664Q334 688 267 688ZM272 559Q299 559 318 547Q337 534 349 509Q361 483 367 444Q372 405 372 353Q372 279 362 230Q351 180 329 155Q306 130 269 130Q234 130 212 154Q189 178 179 226Q168 274 168 347Q168 400 174 440Q180 479 193 506Q206 532 226 546Q245 559 272 559Z",
};
const DIGITS = [FOUR, ZERO, FOUR];

/** Distancia entre puntos y alcance del puntero, en unidades del dibujo (un número mide unas 680). */
const STEP = 7;
const REACH = 150;
const MAX_PULL = 60;
const STIFFNESS = 0.045;
const DAMPING = 0.86;

interface Point {
  x: number;
  y: number;
  /** Corrimiento y velocidad. */
  dx: number;
  dy: number;
  vx: number;
  vy: number;
}

/** Pasa el contorno a puntos parejos: así se puede deformar cualquier tramo, también los rectos. */
function toContours(d: string): Point[][] {
  const contours: Point[][] = [];
  let x = 0;
  let y = 0;
  for (const [, command, values] of d.matchAll(/([MLQZ])([^MLQZ]*)/g)) {
    const n = values!.trim().split(" ").map(Number);
    if (command === "Z") continue;
    const [toX, toY] = n.slice(-2) as [number, number];
    if (command === "M") {
      contours.push([]);
    } else {
      const [cx, cy] = command === "Q" ? (n as [number, number]) : [(x + toX) / 2, (y + toY) / 2];
      const steps = Math.max(1, Math.round(Math.hypot(toX - x, toY - y) / STEP));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const at = (a: number, b: number, c: number) => (1 - t) ** 2 * a + 2 * (1 - t) * t * b + t ** 2 * c;
        contours.at(-1)!.push({ x: at(x, cx, toX), y: at(y, cy, toY), dx: 0, dy: 0, vx: 0, vy: 0 });
      }
    }
    x = toX;
    y = toY;
  }
  return contours;
}

const toPath = (contours: Point[][]) =>
  contours.map((c) => `M${c.map((p) => `${(p.x + p.dx).toFixed(1)} ${(p.y + p.dy).toFixed(1)}`).join("L")}Z`).join("");

/** El 404 gigante. Es blando: el puntero lo arrastra y vuelve solo a su forma. */
export function Soft404() {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const area = root.current?.parentElement;
    if (!area || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const digits = [...root.current!.querySelectorAll("svg")].map((svg, i) => ({
      svg,
      path: svg.querySelector("path")!,
      unit: DIGITS[i]!.width,
      contours: toContours(DIGITS[i]!.d),
    }));
    let last: { x: number; y: number } | null = null;
    let frame = 0;

    const tick = () => {
      let moving = false;
      for (const digit of digits) {
        let changed = false;
        for (const p of digit.contours.flat()) {
          if (!p.dx && !p.dy && !p.vx && !p.vy) continue;
          changed = true;
          p.vx = (p.vx - p.dx * STIFFNESS) * DAMPING;
          p.vy = (p.vy - p.dy * STIFFNESS) * DAMPING;
          p.dx += p.vx;
          p.dy += p.vy;
          if (Math.abs(p.dx) + Math.abs(p.dy) + Math.abs(p.vx) + Math.abs(p.vy) < 0.1) p.dx = p.dy = p.vx = p.vy = 0;
        }
        if (changed) digit.path.setAttribute("d", toPath(digit.contours));
        moving ||= changed;
      }
      frame = moving ? requestAnimationFrame(tick) : 0;
    };

    const onMove = (e: PointerEvent) => {
      const from = last;
      last = { x: e.clientX, y: e.clientY };
      if (!from) return;
      for (const digit of digits) {
        const box = digit.svg.getBoundingClientRect();
        const scale = digit.unit / box.width;
        const limit = (v: number) => Math.max(-MAX_PULL, Math.min(MAX_PULL, v * scale));
        const pullX = limit(last.x - from.x);
        const pullY = limit(last.y - from.y);
        const x = (last.x - box.left) * scale;
        const y = (last.y - box.top) * scale;
        for (const p of digit.contours.flat()) {
          const near = 1 - Math.hypot(p.x + p.dx - x, p.y + p.dy - y) / REACH;
          if (near <= 0) continue;
          p.vx += pullX * near * near * 0.35;
          p.vy += pullY * near * near * 0.35;
        }
      }
      frame ||= requestAnimationFrame(tick);
    };
    const onLeave = () => {
      last = null;
    };

    area.addEventListener("pointermove", onMove);
    area.addEventListener("pointerleave", onLeave);
    return () => {
      cancelAnimationFrame(frame);
      area.removeEventListener("pointermove", onMove);
      area.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return (
    <div className="lost-digits" ref={root} aria-hidden>
      {DIGITS.map(({ width, height, d }, i) => (
        <svg key={i} viewBox={`0 0 ${width} ${height}`}>
          <path d={d} />
        </svg>
      ))}
    </div>
  );
}
