"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Player flights — continuity for people moving around the hall.
 *
 * Any element tagged `data-flip-id` (a player id) + `data-flip-place` (where it
 * stands: "queue", "rest", "next:a", "court:<id>:b" …) is measured after every
 * commit of the page. When the placement signature changes (a real roster
 * change, local or realtime), each player is animated from where it was:
 *
 *  - same place, new position (the queue closing up, a bench reorder) → the
 *    element itself glides into its new slot (FLIP, transform only);
 *  - new place (queue → court, next game → court, swap across the net,
 *    court → queue on finish) → a clone flies on a fixed layer above both
 *    scroll panes and hands over to the real element when it lands.
 *
 * Safety rails, because this runs on courtside tablets fed by Firestore:
 *  - nothing is ever delayed or hidden from input: the real element stays
 *    clickable (only its opacity waits for the clone), and every flight is
 *    torn down by a timer even if the timeline stalls;
 *  - hidden views measure as 0×0 and are skipped, so switching tabs on a
 *    phone never makes anything fly in from a corner;
 *  - background tabs and "reduce motion" skip all of it;
 *  - unchanged signatures (timer ticks, selection, typing) animate nothing.
 */

type Snap = {
  el: HTMLElement;
  place: string;
  left: number;
  top: number;
  width: number;
  height: number;
  scroller: Element | null;
  scrollTop: number;
  scrollLeft: number;
  winX: number;
  winY: number;
};

const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const MAX_CLONES = 8;

function measure(root: HTMLElement): Map<string, Snap[]> {
  const map = new Map<string, Snap[]>();
  root.querySelectorAll<HTMLElement>("[data-flip-id]").forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return; // inside a hidden view
    const id = el.dataset.flipId;
    if (!id) return;
    const scroller = el.closest("[data-flip-scroll]");
    const snap: Snap = {
      el,
      place: el.dataset.flipPlace ?? "",
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height,
      scroller,
      scrollTop: scroller?.scrollTop ?? 0,
      scrollLeft: scroller?.scrollLeft ?? 0,
      winX: window.scrollX,
      winY: window.scrollY,
    };
    const list = map.get(id);
    if (list) list.push(snap);
    else map.set(id, [snap]);
  });
  return map;
}

/** Where a snapshot would sit now, after any scrolling since it was taken. */
function current(s: Snap) {
  const dy = (s.scroller ? s.scroller.scrollTop - s.scrollTop : 0) + (window.scrollY - s.winY);
  const dx = (s.scroller ? s.scroller.scrollLeft - s.scrollLeft : 0) + (window.scrollX - s.winX);
  return { left: s.left - dx, top: s.top - dy };
}

function allowed() {
  return (
    typeof window !== "undefined" &&
    document.visibilityState === "visible" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Drop a CSS entrance still running on a landed element (it would re-pop). */
function stopCssAnimations(el: HTMLElement) {
  if (typeof el.getAnimations !== "function" || typeof CSSAnimation === "undefined") return;
  for (const a of el.getAnimations()) if (a instanceof CSSAnimation) a.cancel();
}

let layer: HTMLDivElement | null = null;
function flightLayer() {
  if (!layer || !layer.isConnected) {
    layer = document.createElement("div");
    layer.className = "kq-flight-layer";
    layer.setAttribute("aria-hidden", "true");
    document.body.append(layer);
  }
  return layer;
}

const live = new Map<string, () => void>(); // id → teardown of its running flight

function glideInPlace(id: string, el: HTMLElement, dx: number, dy: number) {
  live.get(id)?.();
  // 20261128 BOOM COMMENT : screen-px offset applied as-is
  // const a = el.animate(
  //   [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0px, 0px)" }],
  // 20261128 BOOM ADDON : inside the scaled ring a screen px is 1/k of a layout px
  const k = layoutScale(el, el.getBoundingClientRect().width) || 1;
  const a = el.animate(
    [{ transform: `translate(${dx / k}px, ${dy / k}px)` }, { transform: "translate(0px, 0px)" }],
    { duration: 300, easing: EASE, composite: "add" },
  );
  const end = () => live.delete(id);
  a.onfinish = end;
  a.oncancel = end;
  live.set(id, () => a.cancel());
}

/**
 * 20261128 BOOM ADDON : Rotation v2 — the iPad ring is drawn at a fixed size and
 * scaled to fit (CSS transform). Rects are in screen px but an element's own
 * layout box is not, so `layoutScale` tells the two apart (1 everywhere else).
 */
function layoutScale(el: HTMLElement, rectWidth: number) {
  return el.offsetWidth > 0 ? rectWidth / el.offsetWidth : 1;
}

/**
 * 20261128 BOOM ADDON : Rotation v2 orbit — when a player moves between two
 * spots on the ring (wait → Q1 → court → wait), the clone travels along the
 * ring around its centre instead of cutting straight across it.
 * `[data-flip-orbit="fx,fy"]` marks the ring box; fx/fy = centre as fractions.
 */
function orbitFrames(
  from: { left: number; top: number; width: number; height: number },
  to: Snap,
  k: number,
  w: number,
  h: number,
): Keyframe[] | null {
  const ring = to.el.closest<HTMLElement>("[data-flip-orbit]");
  if (!ring) return null;
  const R = ring.getBoundingClientRect();
  const fc = { x: from.left + from.width / 2, y: from.top + from.height / 2 };
  // Only a trip that starts on the ring orbits; anything from the roster lobs.
  if (fc.x < R.left || fc.x > R.right || fc.y < R.top || fc.y > R.bottom) return null;
  const [fx, fy] = (ring.dataset.flipOrbit ?? "0.5,0.5").split(",").map(Number);
  const cx = R.left + R.width * fx;
  const cy = R.top + R.height * fy;
  const tc = { x: to.left + to.width / 2, y: to.top + to.height / 2 };
  const a0 = Math.atan2(fc.y - cy, fc.x - cx);
  let d = Math.atan2(tc.y - cy, tc.x - cx) - a0;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  const r0 = Math.hypot(fc.x - cx, fc.y - cy);
  const r1 = Math.hypot(tc.x - cx, tc.y - cy);
  const s0 = to.width > 0 ? from.width / to.width : 1;
  const frames: Keyframe[] = [];
  const N = 12;
  for (let i = 0; i <= N; i++) {
    const f = i / N;
    const a = a0 + d * f;
    const r = r0 + (r1 - r0) * f;
    const sc = k * (s0 + (1 - s0) * f);
    const x = cx + Math.cos(a) * r - (w * sc) / 2 - to.left;
    const y = cy + Math.sin(a) * r - (h * sc) / 2 - to.top;
    frames.push({ transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${sc.toFixed(4)})`, offset: f });
  }
  return frames;
}

// 20261128 BOOM COMMENT : rects only (no size) — scaled ring + orbit need the origin's size
// function fly(id: string, from: { left: number; top: number }, to: Snap, delay: number) {
// 20261128 BOOM ADDON : origin size travels along so the ring can orbit / rescale
function fly(id: string, from: { left: number; top: number; width: number; height: number }, to: Snap, delay: number) {
  live.get(id)?.();
  const el = to.el;
  const clone = el.cloneNode(true) as HTMLElement;
  clone.removeAttribute("data-flip-id");
  clone.querySelectorAll("[data-flip-id]").forEach((n) => n.removeAttribute("data-flip-id"));
  clone.classList.add("kq-flight");
  clone.style.left = `${to.left}px`;
  clone.style.top = `${to.top}px`;
  // 20261128 BOOM COMMENT : clone sized to the on-screen rect (wrong inside a scaled ring)
  // clone.style.width = `${to.width}px`;
  // clone.style.height = `${to.height}px`;
  // 20261128 BOOM ADDON : clone keeps its layout size and wears the ring's scale instead
  const k = layoutScale(el, to.width);
  const scaled = Math.abs(k - 1) > 0.01;
  const w = scaled ? el.offsetWidth : to.width;
  const h = scaled ? el.offsetHeight : to.height;
  clone.style.width = `${w}px`;
  clone.style.height = `${h}px`;
  if (scaled) clone.style.transformOrigin = "0 0";
  const ks = scaled ? k : 1;
  clone.style.transform = "none";
  clone.style.opacity = "1";
  flightLayer().append(clone);

  const dx = from.left - to.left;
  const dy = from.top - to.top;
  const dist = Math.hypot(dx, dy);
  // Longer trips take a little longer, but never drag: 300–560ms.
  // 20261128 BOOM COMMENT : one timing for every trip
  // const duration = Math.min(560, 300 + dist * 0.32);
  // 20261128 BOOM ADDON : an orbit around the ring takes the Rotation v2 beat (760ms)
  const orbit = orbitFrames(from, to, ks, w, h);
  const duration = orbit ? 760 : Math.min(560, 300 + dist * 0.32);
  // A shallow lob — a shuttle's arc, not a slide on rails.
  const lift = Math.min(28, dist * 0.09);

  stopCssAnimations(el);
  el.style.opacity = "0";

  // 20261128 BOOM COMMENT : straight lob only (Court Board)
  // const a = clone.animate(
  //   [
  //     { transform: `translate(${dx}px, ${dy}px) scale(0.97)`, boxShadow: "0 0 0 rgba(0,0,0,0)" },
  //     {
  //       transform: `translate(${dx * 0.45}px, ${dy * 0.45 - lift}px) scale(1.035)`,
  //       boxShadow: "0 22px 34px -20px rgba(25,26,40,0.35)",
  //       offset: 0.45,
  //     },
  //     { transform: "translate(0px, 0px) scale(1)", boxShadow: "0 0 0 rgba(0,0,0,0)" },
  //   ],
  //   { duration, delay, easing: EASE, fill: "backwards" },
  // );
  // 20261128 BOOM ADDON : orbit on the ring, lob elsewhere — both aware of the ring's scale
  const a = clone.animate(
    orbit ?? [
      { transform: `translate(${dx}px, ${dy}px) scale(${(0.97 * ks).toFixed(4)})`, boxShadow: "0 0 0 rgba(4,40,44,0)" },
      {
        transform: `translate(${dx * 0.45}px, ${dy * 0.45 - lift}px) scale(${(1.035 * ks).toFixed(4)})`,
        boxShadow: "0 22px 34px -20px rgba(4,40,44,0.6)",
        offset: 0.45,
      },
      { transform: `translate(0px, 0px) scale(${ks.toFixed(4)})`, boxShadow: "0 0 0 rgba(4,40,44,0)" },
    ],
    { duration, delay, easing: orbit ? "cubic-bezier(0.33, 0, 0.2, 1)" : EASE, fill: "backwards" },
  );

  let done = false;
  const land = () => {
    if (done) return;
    done = true;
    clearTimeout(guard);
    clone.remove();
    el.style.opacity = "";
    if (live.get(id) === teardown) live.delete(id);
  };
  const teardown = () => {
    a.cancel();
    land();
  };
  // A stalled timeline (tab switched mid-flight) must never strand a player.
  const guard = window.setTimeout(land, duration + delay + 250);
  a.onfinish = land;
  a.oncancel = land;
  live.set(id, teardown);
}

function run(prev: Map<string, Snap[]>, next: Map<string, Snap[]>) {
  let clones = 0;
  let order = 0;
  for (const [id, nowList] of next) {
    const before = prev.get(id);
    if (!before) continue; // brand new player: its own entrance plays
    for (const now of nowList) {
      const same = before.find((b) => b.place === now.place);
      if (same) {
        const p = current(same);
        const dx = p.left - now.left;
        const dy = p.top - now.top;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) glideInPlace(id, now.el, dx, dy);
        continue;
      }
      if (clones >= MAX_CLONES) continue;
      clones += 1;
      // 20261128 BOOM COMMENT : origin position only
      // fly(id, current(before[0]), now, Math.min(order++, 5) * 45);
      // 20261128 BOOM ADDON : origin size too (orbit / scaled ring)
      fly(id, { ...current(before[0]), width: before[0].width, height: before[0].height }, now, Math.min(order++, 5) * 45);
    }
  }
}

/**
 * Measures after every commit; animates only when `signature` (the
 * placement of every player) changed since the previous commit.
 */
export function usePlayerFlights(rootRef: RefObject<HTMLElement | null>, signature: string) {
  const snaps = useRef<Map<string, Snap[]>>(new Map());
  const lastSig = useRef(signature);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const next = measure(root);
    const changed = lastSig.current !== signature;
    lastSig.current = signature;
    if (changed && allowed()) run(snaps.current, next);
    snaps.current = next;
  });

  // Rotation / resize moves everything: start the next change from fresh rects.
  useEffect(() => {
    let raf = 0;
    const onResize = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (rootRef.current) snaps.current = measure(rootRef.current);
      });
    };
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, [rootRef]);
}
