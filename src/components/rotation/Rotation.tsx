"use client";

// 20261128 BOOM ADDON : Rotation v2 "Night Court" — the live dashboard drawn as
// the club's one loop (wait → queue → court → back to wait).
//  · <RingStage>  iPad / large screens: the ring, scaled to fit its pane
//  · <LoopTrack>  phones: the same loop unrolled into one vertical line
// Presentation only: every tap calls the page's existing handlers, unchanged,
// and every player keeps the data-flip-* tags the flight layer relies on.

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Court, Player } from "@/lib/types";
import { MAX_QUEUED_GAMES } from "@/lib/types";
import type { ResolvedQueuedGame } from "@/hooks/useKortq";
import { initialOf } from "../Avatar";
import { IconDice, IconFlag, IconPlay, IconReturn, IconSparkle, IconTap, IconTrash, IconUserPlus, IconX } from "../icons";
import { trackBusy } from "../motion";

/** Same 20-minute mark as CourtTimer: past it a game reads as overtime. */
const OVER_MS = 20 * 60 * 1000;

export interface RotationProps {
  isAdmin: boolean;
  games: Court[];
  courtCount: number;
  slotsFree: number;
  playersById: Map<string, Player>;
  queue: ResolvedQueuedGame[];
  queueFull: boolean;
  waiting: Player[]; // the open pool (assignable), in queue order
  resting: Player[];
  selectedIds: Set<string>;
  pickActive: boolean; // a Q substitution / fill is waiting for a tap in the pool
  qSel: { queueId: string; playerId: string } | null;
  fillQId: string | null;
  finishingIds: Set<string>;
  pairWarn: (ids: string[]) => number;
  freeSlotHint: string;
  onFinish: (gameId: string) => unknown;
  onCancel: (gameId: string) => unknown;
  onSend: () => unknown;
  onFair: (queueId: string | null) => unknown;
  onRandom: (queueId: string | null) => unknown;
  onToggleFill: (queueId: string) => void;
  onDeleteQ: (queueId: string) => unknown;
  onQPlayerTap: (queueId: string, playerId: string) => void;
  onRemoveFromQ: (queueId: string, playerId: string) => void;
  onWaitingTap: (playerId: string) => void;
  onPickManually: () => void;
  onCreateFromSelected: () => unknown;
}

// ── Ring geometry (the ring box's own pixels: 780 × 760) ──────────────
const W = 780;
const H = 760;
const CX = 390;
const CY = 380;
const R = 300;
function at(deg: number, r = R): CSSProperties {
  const a = (deg * Math.PI) / 180;
  // Numbers (not "px" strings) so server and client serialise the style identically.
  return { left: Math.round((CX + Math.cos(a) * r) * 10) / 10, top: Math.round((CY + Math.sin(a) * r) * 10) / 10 };
}
function courtAngles(n: number): number[] {
  if (n <= 1) return [-90];
  if (n === 2) return [-125, -55];
  return Array.from({ length: n }, (_, i) => -150 + (i * 120) / (n - 1));
}
const Q_ANGLES = [18, 46, 74]; // Q2, Q3, then the next empty Q

// ── Small shared bits ────────────────────────────────────────────────
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function clock(ms: number) {
  const s = Math.floor(Math.max(0, ms) / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function IconWarn({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3.5 2.8 19.5h18.4L12 3.5Z" />
      <path d="M12 10v4.2M12 17.2v.1" />
    </svg>
  );
}

/** A button whose handler may return a promise: shows "busy" while in flight. */
function BusyButton({
  onClick,
  className,
  children,
  disabled,
  label,
  title,
  pressed,
}: {
  onClick: () => unknown;
  className: string;
  children: ReactNode;
  disabled?: boolean;
  label?: string;
  title?: string;
  pressed?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      onClick={() => trackBusy(onClick(), setBusy)}
      disabled={disabled || busy}
      aria-label={label}
      aria-pressed={pressed}
      title={title}
      className={`${className} ${busy ? "is-busy" : ""}`}
    >
      {children}
    </button>
  );
}

/** Random draw: the dice tumbles on every tap. */
function DiceButton({ onClick, className, disabled, label, children }: { onClick: () => unknown; className: string; disabled?: boolean; label?: string; children?: ReactNode }) {
  const [rolls, setRolls] = useState(0);
  return (
    <BusyButton
      onClick={() => {
        setRolls((n) => n + 1);
        return onClick();
      }}
      className={className}
      disabled={disabled}
      label={label}
      title={label}
    >
      <span key={rolls} className={rolls > 0 ? "anim-roll inline-flex" : "inline-flex"}>
        <IconDice className="h-[18px] w-[18px]" />
      </span>
      {children}
    </BusyButton>
  );
}

function warnText(warnA: number, warnB: number) {
  if (warnA > 0 && warnB > 0) return "คู่ซ้ำทั้งสองทีม";
  const n = warnA || warnB;
  return `ทีม ${warnA > 0 ? "A" : "B"} เคยจับคู่กันแล้ว ${n} เกม`;
}

// ── Court pod: a game being played ───────────────────────────────────
function GamePod({
  g,
  byId,
  isAdmin,
  finishing,
  onFinish,
  onCancel,
  now,
  pos,
}: {
  g: Court;
  byId: Map<string, Player>;
  isAdmin: boolean;
  finishing: boolean;
  onFinish: (id: string) => unknown;
  onCancel: (id: string) => unknown;
  now: number;
  pos: CSSProperties | null; // null = list form (phones)
}) {
  // A game sent a moment ago (here or on another device) lands with a ring;
  // an old game mounted by a reload or a tab switch arrives quietly.
  const [fresh, setFresh] = useState(() => g.startedAt != null && Date.now() - g.startedAt < 4000);
  useEffect(() => {
    if (!fresh) return;
    const t = setTimeout(() => setFresh(false), 1300);
    return () => clearTimeout(t);
  }, [fresh]);

  const elapsed = g.startedAt != null ? now - g.startedAt : 0;
  const over = g.startedAt != null && elapsed >= OVER_MS;
  const p = Math.min(1, Math.max(0, elapsed / OVER_MS));
  const side = (ids: string[], s: "a" | "b") => (
    <span className={`rt-pod-team ${s === "b" ? "rt-side-b" : ""}`}>
      {ids.map((id) => {
        const pl = byId.get(id);
        if (!pl) return null;
        return (
          <span key={id} className="rt-pname" data-flip-id={id} data-flip-place={`game:${g.id}:${s}`}>
            {pl.name}
          </span>
        );
      })}
    </span>
  );

  return (
    <article
      className={`rt-pod ${pos ? "rt-on-ring" : "rt-in-list"} ${over ? "is-over" : ""} ${fresh ? "rt-fresh" : ""}`}
      style={{ ...(pos ?? {}), ["--p" as string]: p.toFixed(4) }}
      aria-label={`เกม #${g.index}${over ? " เกินเวลา" : ""}`}
    >
      <span className="rt-dial" role="timer" aria-label={`เล่นมาแล้ว ${clock(elapsed)}`}>
        <span className="rt-dial-t">{g.startedAt != null ? clock(elapsed) : "--:--"}</span>
      </span>
      <div className="rt-pod-body">
        <b className="rt-pod-n">
          เกม #{g.index}
          {over && <span className="rt-over-chip">เกินเวลา</span>}
        </b>
        {side(g.teamA, "a")}
        {side(g.teamB, "b")}
      </div>
      {isAdmin && pos && (
        <>
          <button
            type="button"
            className={`rt-pod-fin ${finishing ? "is-busy" : ""}`}
            onClick={() => onFinish(g.id)}
            disabled={finishing}
            aria-label={finishing ? `กำลังจบเกม #${g.index}` : `จบเกม #${g.index} แล้วคืนผู้เล่นกลับคิว`}
            title="จบเกม + กลับคิว"
          >
            <IconFlag />
          </button>
          <button type="button" className="rt-pod-x" onClick={() => onCancel(g.id)} aria-label={`ยกเลิกเกม #${g.index}`} title="ยกเลิกเกม">
            <IconReturn />
          </button>
        </>
      )}
      {isAdmin && !pos && (
        <div className="rt-pod-actions">
          <button type="button" className="rt-btn rt-btn-glass rt-btn-sm" onClick={() => onCancel(g.id)}>
            <IconReturn className="h-4 w-4" />
            ยกเลิก
          </button>
          <button type="button" className={`rt-btn rt-btn-aqua rt-btn-sm ${finishing ? "is-busy" : ""}`} onClick={() => onFinish(g.id)} disabled={finishing}>
            <IconFlag className="h-4 w-4" />
            {finishing ? "กำลังจบเกม…" : "จบเกม + กลับคิว"}
          </button>
        </div>
      )}
    </article>
  );
}

function FreePod({ pos, cta, hint }: { pos: CSSProperties | null; cta: (() => unknown) | null; hint: string }) {
  return (
    <article className={`rt-pod rt-pod-free ${pos ? "rt-on-ring" : "rt-in-list"}`} style={pos ?? undefined}>
      <b>สนามว่าง</b>
      {cta ? (
        <BusyButton onClick={cta} className="rt-btn rt-btn-aqua rt-btn-sm">
          <IconPlay className="h-4 w-4" />
          เรียกคิว 1 ลงสนาม
        </BusyButton>
      ) : (
        <span>{hint}</span>
      )}
    </article>
  );
}

// ── Hub: Q1, the game that goes on next ──────────────────────────────
function HubPill({ p, q, side, sel, warn, isAdmin, onTap, onRemove }: { p: Player; q: ResolvedQueuedGame; side: "a" | "b"; sel: boolean; warn: boolean; isAdmin: boolean; onTap: () => void; onRemove: () => void }) {
  const label = (
    <>
      <span className="rt-hp-name">{p.name}</span>
      <small className="rt-games">{p.gamesPlayed ?? 0} เกม</small>
    </>
  );
  return (
    <span className={`rt-hp ${side === "b" ? "rt-side-b" : ""} ${sel ? "is-sel" : ""} ${warn ? "is-warn" : ""}`} data-flip-id={p.id} data-flip-place={`q:${q.id}:${side}`}>
      {isAdmin ? (
        <>
          <button type="button" className="rt-hp-main" onClick={onTap} aria-pressed={sel} title={`${p.name} — แตะเพื่อสลับ / เปลี่ยนตัว`}>
            {label}
          </button>
          <button type="button" className="rt-hp-x" onClick={onRemove} aria-label={`เอา ${p.name} ออกจากคิวที่ ${q.number}`}>
            <IconX />
          </button>
        </>
      ) : (
        <span className="rt-hp-main">{label}</span>
      )}
    </span>
  );
}

function Hub({ p, list }: { p: RotationProps; list: boolean }) {
  const q = p.queue[0];
  const where = list ? "rt-in-list" : "";
  if (!q) {
    const canDraw = p.waiting.length >= 4;
    const picked = p.selectedIds.size;
    return (
      <section className={`rt-hub ${where}`} aria-label="คิวถัดไป">
        <p className="rt-hub-k">ยังไม่มีคิวเกม</p>
        {p.isAdmin ? (
          picked > 0 ? (
            <BusyButton onClick={p.onCreateFromSelected} className="rt-go">
              <IconTap />
              จัดเป็นคิวที่ 1 · {picked} คน
            </BusyButton>
          ) : (
            <>
              <div className="rt-hub-acts">
                <BusyButton onClick={() => p.onFair(null)} disabled={!canDraw} className="rt-btn rt-btn-aqua">
                  <IconSparkle className="h-[18px] w-[18px]" />
                  จับแฟร์
                </BusyButton>
                <DiceButton onClick={() => p.onRandom(null)} disabled={!canDraw} className="rt-btn rt-btn-glass" label="สุ่ม">
                  สุ่ม
                </DiceButton>
                <button type="button" onClick={p.onPickManually} className="rt-btn rt-btn-glass">
                  <IconTap className="h-[18px] w-[18px]" />
                  เลือกเอง
                </button>
              </div>
              <p className="rt-hub-why">{canDraw ? "จับแฟร์ · ไม่ซ้ำคู่ หรือแตะชื่อคนรอเพื่อเลือกเอง" : "ผู้เล่นว่างยังไม่ถึง 4 คน — เลือกเองได้ หรือรอคนจบเกม"}</p>
            </>
          )
        ) : (
          <p className="rt-hub-why">รอแอดมินจัดคิวถัดไป</p>
        )}
      </section>
    );
  }

  const complete = q.count === 4;
  const full2v2 = q.teamA.length === 2 && q.teamB.length === 2;
  const canSend = full2v2 && p.slotsFree > 0;
  const sendWhy = !full2v2 ? `ยังไม่ครบ 4 คน (${q.count}/4)` : p.slotsFree === 0 ? `สนามเต็ม ${p.games.length}/${p.courtCount} · จบเกมก่อน` : "";
  const canDraw = p.waiting.length + q.count >= 4;
  const filling = p.fillQId === q.id;
  const selId = p.qSel?.queueId === q.id ? p.qSel.playerId : null;
  const warnA = p.pairWarn(q.teamA.map((x) => x.id));
  const warnB = p.pairWarn(q.teamB.map((x) => x.id));
  const seats = (n: number) =>
    Array.from({ length: Math.max(0, 2 - n) }, (_, i) => (
      <span key={`seat-${i}`} className={`rt-hseat ${filling ? "is-fill" : ""}`}>
        {filling ? "แตะคนรอ" : "ว่าง"}
      </span>
    ));
  const team = (players: Player[], side: "a" | "b", warn: boolean) => (
    <div className="rt-hub-team">
      {players.map((pl) => (
        <HubPill
          key={pl.id}
          p={pl}
          q={q}
          side={side}
          sel={selId === pl.id}
          warn={warn}
          isAdmin={p.isAdmin}
          onTap={() => p.onQPlayerTap(q.id, pl.id)}
          onRemove={() => p.onRemoveFromQ(q.id, pl.id)}
        />
      ))}
      {seats(players.length)}
    </div>
  );

  return (
    <section className={`rt-hub ${where} ${filling ? "is-filling" : ""}`} aria-label="คิวที่ 1 · ลงสนามต่อไป">
      <p className="rt-hub-k">
        คิว 1<span>{q.count}/4</span>
      </p>
      {team(q.teamA, "a", warnA > 0)}
      <span className="rt-hub-vs" role="status">
        {selId ? (
          "แตะอีกคนเพื่อสลับ หรือแตะคนรอเพื่อเปลี่ยนตัว"
        ) : filling ? (
          `แตะคนรอเพื่อเติมคิว (${q.count}/4)`
        ) : warnA || warnB ? (
          <span className="rt-warn">
            <IconWarn />
            {warnText(warnA, warnB)}
          </span>
        ) : (
          "พบ"
        )}
      </span>
      {team(q.teamB, "b", warnB > 0)}
      {p.isAdmin ? (
        <>
          <BusyButton onClick={p.onSend} disabled={!canSend} className="rt-go" label={canSend ? "เรียกคิวที่ 1 ลงสนาม" : sendWhy}>
            {canSend && <IconPlay />}
            <span>{canSend ? "ลงสนาม" : sendWhy}</span>
          </BusyButton>
          <div className="rt-hub-tools">
            {!complete && (
              <button type="button" className={`rt-ib ${filling ? "is-on" : ""}`} onClick={() => p.onToggleFill(q.id)} aria-pressed={filling} aria-label={filling ? "เติมผู้เล่นเสร็จแล้ว" : "เติมผู้เล่นเข้าคิวที่ 1"} title={filling ? "เสร็จแล้ว" : "เติมผู้เล่น"}>
                <IconUserPlus />
              </button>
            )}
            <BusyButton onClick={() => p.onFair(q.id)} disabled={!canDraw} className="rt-ib" label={q.count > 0 ? "จับแฟร์คิวที่ 1 ใหม่" : "จับแฟร์คิวที่ 1"} title="จับแฟร์">
              <IconSparkle />
            </BusyButton>
            <DiceButton onClick={() => p.onRandom(q.id)} disabled={!canDraw} className="rt-ib" label={q.count > 0 ? "สุ่มคิวที่ 1 ใหม่" : "สุ่มคิวที่ 1"} />
            <BusyButton onClick={() => p.onDeleteQ(q.id)} className="rt-ib" label="ลบคิวที่ 1" title="ลบคิว">
              <IconTrash />
            </BusyButton>
          </div>
        </>
      ) : (
        <p className="rt-hub-why">{!complete ? `ยังไม่ครบ ${q.count}/4` : canSend ? "พร้อมลงสนาม · รอแอดมินเรียก" : "รอสนามว่าง"}</p>
      )}
    </section>
  );
}

// ── Queue node: Q2 / Q3 ──────────────────────────────────────────────
function QNode({ p, q, pos }: { p: RotationProps; q: ResolvedQueuedGame; pos: CSSProperties | null }) {
  const complete = q.count === 4;
  const canDraw = p.waiting.length + q.count >= 4;
  const filling = p.fillQId === q.id;
  const selId = p.qSel?.queueId === q.id ? p.qSel.playerId : null;
  const warnA = p.pairWarn(q.teamA.map((x) => x.id));
  const warnB = p.pairWarn(q.teamB.map((x) => x.id));
  // Keep A in the first two seats and B in the last two, so the sides read left/right.
  const seats: ([Player, "a" | "b"] | null)[] = [
    q.teamA[0] ? [q.teamA[0], "a"] : null,
    q.teamA[1] ? [q.teamA[1], "a"] : null,
    q.teamB[0] ? [q.teamB[0], "b"] : null,
    q.teamB[1] ? [q.teamB[1], "b"] : null,
  ];
  return (
    <article className={`rt-qn ${pos ? "rt-on-ring" : "rt-in-list"} ${filling ? "is-filling" : ""}`} style={pos ?? undefined} aria-label={`คิวที่ ${q.number}`}>
      <header>
        <b>คิว {q.number}</b>
        <span>{q.count}/4</span>
        {(warnA > 0 || warnB > 0) && (
          <span className="rt-warn" title={warnText(warnA, warnB)} aria-label={warnText(warnA, warnB)}>
            <IconWarn />
          </span>
        )}
        {p.isAdmin && (
          <span className="rt-qn-tools">
            {!complete && (
              <button type="button" className={`rt-ib rt-ib-s ${filling ? "is-on" : ""}`} onClick={() => p.onToggleFill(q.id)} aria-pressed={filling} aria-label={filling ? "เติมผู้เล่นเสร็จแล้ว" : `เติมผู้เล่นเข้าคิวที่ ${q.number}`} title={filling ? "เสร็จแล้ว" : "เติมผู้เล่น"}>
                <IconUserPlus />
              </button>
            )}
            <BusyButton onClick={() => p.onFair(q.id)} disabled={!canDraw} className="rt-ib rt-ib-s" label={q.count > 0 ? `จับแฟร์คิวที่ ${q.number} ใหม่` : `จับแฟร์คิวที่ ${q.number}`} title="จับแฟร์">
              <IconSparkle />
            </BusyButton>
            <DiceButton onClick={() => p.onRandom(q.id)} disabled={!canDraw} className="rt-ib rt-ib-s" label={q.count > 0 ? `สุ่มคิวที่ ${q.number} ใหม่` : `สุ่มคิวที่ ${q.number}`} />
            <BusyButton onClick={() => p.onDeleteQ(q.id)} className="rt-ib rt-ib-s" label={`ลบคิวที่ ${q.number}`} title="ลบคิว">
              <IconTrash />
            </BusyButton>
          </span>
        )}
      </header>
      <div className="rt-qn-beads">
        {seats.map((s, i) => {
          if (!s) return <span key={`e${i}`} className={`rt-mini rt-mini-empty ${filling ? "is-fill" : ""}`} aria-hidden><i /></span>;
          const [pl, side] = s;
          const sel = selId === pl.id;
          const warn = side === "a" ? warnA > 0 : warnB > 0;
          return (
            <span key={pl.id} className={`rt-mini ${side === "b" ? "rt-side-b" : ""} ${sel ? "is-sel" : ""} ${warn ? "is-warn" : ""}`} data-flip-id={pl.id} data-flip-place={`q:${q.id}:${side}`}>
              {p.isAdmin ? (
                <button type="button" className="rt-mini-btn" onClick={() => p.onQPlayerTap(q.id, pl.id)} aria-pressed={sel} title={`${pl.name} — แตะเพื่อสลับ / เปลี่ยนตัว`}>
                  <i>{pl.skill}</i>
                  <b>{pl.name}</b>
                  <small className="rt-games">{pl.gamesPlayed ?? 0} เกม</small>
                </button>
              ) : (
                <>
                  <i>{pl.skill}</i>
                  <b>{pl.name}</b>
                  <small className="rt-games">{pl.gamesPlayed ?? 0} เกม</small>
                </>
              )}
              {p.isAdmin && sel && (
                <button type="button" className="rt-mini-x" onClick={() => p.onRemoveFromQ(q.id, pl.id)} aria-label={`เอา ${pl.name} ออกจากคิวที่ ${q.number}`}>
                  <IconX />
                </button>
              )}
            </span>
          );
        })}
      </div>
    </article>
  );
}

/** The next free place in line — arrange it by Fair, random, or by hand. */
function NewQNode({ p, pos }: { p: RotationProps; pos: CSSProperties | null }) {
  const number = p.queue.length + 1;
  const canDraw = p.waiting.length >= 4;
  const picked = p.selectedIds.size;
  return (
    <article className={`rt-qn rt-qn-new ${pos ? "rt-on-ring" : "rt-in-list"}`} style={pos ?? undefined} aria-label={`จัดคิวที่ ${number}`}>
      <header>
        <b>คิว {number}</b>
        <span>ว่าง</span>
      </header>
      {picked > 0 ? (
        <BusyButton onClick={p.onCreateFromSelected} className="rt-btn rt-btn-aqua rt-btn-sm w-full">
          จัดเป็นคิวที่ {number} · {picked} คน
        </BusyButton>
      ) : (
        <div className="rt-qn-new-act">
          <BusyButton onClick={() => p.onFair(null)} disabled={!canDraw} className="rt-btn rt-btn-glass rt-btn-sm" label={`จับแฟร์คิวที่ ${number}`}>
            <IconSparkle className="h-4 w-4" />
            แฟร์
          </BusyButton>
          <DiceButton onClick={() => p.onRandom(null)} disabled={!canDraw} className="rt-btn rt-btn-glass rt-btn-sm" label={`สุ่มคิวที่ ${number}`}>
            สุ่ม
          </DiceButton>
          <button type="button" onClick={p.onPickManually} className="rt-btn rt-btn-glass rt-btn-sm">
            <IconTap className="h-4 w-4" />
            เลือกเอง
          </button>
        </div>
      )}
    </article>
  );
}

// ── Waiting bead ─────────────────────────────────────────────────────
function Bead({ p, pl, pos, place, light }: { p: RotationProps; pl: Player; pos: CSSProperties | null; place: string; light?: boolean }) {
  const games = pl.gamesPlayed ?? 0;
  const sel = p.selectedIds.has(pl.id);
  // Same rule as the roster rows: while a pick is in progress every waiting
  // player is a valid tap; otherwise the 1–4 selection cap applies.
  const clickable = p.isAdmin && (p.pickActive || sel || p.selectedIds.size < 4);
  const cls = `rt-bead ${pos ? "rt-on-ring" : ""} ${light ? "rt-light" : ""} ${sel ? "is-sel" : ""} ${p.pickActive && p.isAdmin ? "is-pick" : ""}`;
  const body = (
    <>
      <i>{initialOf(pl.name)}</i>
      <b>{pl.name}</b>
      <small>{games}</small>
    </>
  );
  if (!p.isAdmin) {
    return (
      <span className={cls} style={pos ?? undefined} data-flip-id={pl.id} data-flip-place={place} aria-label={`${pl.name} เล่นจบ ${games} เกม`}>
        {body}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={cls}
      style={pos ?? undefined}
      data-flip-id={pl.id}
      data-flip-place={place}
      onClick={() => p.onWaitingTap(pl.id)}
      disabled={!clickable}
      aria-pressed={sel}
      aria-label={`${pl.name} เล่นจบ ${games} เกม`}
    >
      {body}
    </button>
  );
}

// ── iPad: the ring, fitted to its pane ───────────────────────────────
function RingSvg() {
  const arrows = [-120, -60, 32, 60].map((d) => {
    const a = (d * Math.PI) / 180;
    const x = CX + Math.cos(a) * R;
    const y = CY + Math.sin(a) * R;
    return <path key={d} className="rt-arrow" d="M-7 -8 L5 0 L-7 8" transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${d + 90})`} />;
  });
  return (
    <svg className="rt-ring-svg" viewBox={`0 0 ${W} ${H}`} aria-hidden>
      <circle cx={CX} cy={CY} r={R} className="rt-orbit" />
      <circle cx={CX} cy={CY} r={R} className="rt-flow" />
      <circle cx={CX} cy={CY} r={R - 86} className="rt-inner" />
      {arrows}
    </svg>
  );
}

export function RingStage(p: RotationProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(0);
  useLayoutEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const fit = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      // A little breathing room around the ring; never upscale past 1.15.
      setK(w > 0 && h > 0 ? Math.min(w / (W + 24), h / (H + 12), 1.15) : 0);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const now = useNow();

  const slots = Math.max(p.courtCount, p.games.length);
  const angles = courtAngles(slots);
  const q1 = p.queue[0];
  const q1Full = !!q1 && q1.teamA.length === 2 && q1.teamB.length === 2;
  const rest = p.queue.slice(1);
  const shown = p.waiting.slice(0, 9);
  const span = 80; // degrees of the waiting arc, from the bottom (98°) round to the left
  const step = shown.length > 1 ? span / Math.max(shown.length - 1, 4) : 0;

  return (
    <div ref={hostRef} className="rt-stage">
      <div className="rt-fit" style={{ transform: `scale(${k}) translate(-50%, -50%)`, visibility: k > 0 ? "visible" : "hidden" }}>
        <section className="rt-ring" aria-label="วงหมุนของก๊วน: รอ → คิว → สนาม" data-flip-orbit={`${CX / W},${CY / H}`}>
          <RingSvg />
          <span className="rt-label" style={at(0)}>ลงสนาม</span>
          <span className="rt-label" style={at(84)}>เข้าคิว</span>
          <span className="rt-label" style={at(194)}>จบเกม</span>

          {p.games.map((g, i) => (
            <GamePod
              key={g.id}
              g={g}
              byId={p.playersById}
              isAdmin={p.isAdmin}
              finishing={p.finishingIds.has(g.id)}
              onFinish={p.onFinish}
              onCancel={p.onCancel}
              now={now}
              pos={at(angles[i] ?? -90)}
            />
          ))}
          {Array.from({ length: p.slotsFree }, (_, i) => (
            <FreePod
              key={`free-${i}`}
              pos={at(angles[p.games.length + i] ?? -90)}
              cta={i === 0 && p.isAdmin && q1Full ? p.onSend : null}
              hint={p.freeSlotHint}
            />
          ))}

          {rest.map((q, i) => (
            <QNode key={q.id} p={p} q={q} pos={at(Q_ANGLES[i])} />
          ))}
          {p.isAdmin && !p.queueFull && p.queue.length > 0 && <NewQNode p={p} pos={at(Q_ANGLES[p.queue.length - 1])} />}

          {shown.map((pl, i) => (
            <Bead key={pl.id} p={p} pl={pl} pos={at(98 + i * step)} place="ring" />
          ))}
          {p.waiting.length > shown.length && (
            <span className="rt-bead rt-on-ring rt-bead-more" style={at(98 + shown.length * step)} aria-label={`รออีก ${p.waiting.length - shown.length} คน ดูในรายชื่อด้านขวา`}>
              <i>+{p.waiting.length - shown.length}</i>
            </span>
          )}

          <Hub p={p} list={false} />
        </section>
      </div>
    </div>
  );
}

// ── Phones: the loop unrolled ────────────────────────────────────────
export function LoopTrack(p: RotationProps) {
  const now = useNow();
  const q1 = p.queue[0];
  const q1Full = !!q1 && q1.teamA.length === 2 && q1.teamB.length === 2;
  return (
    <div className="rt-track">
      <section className="rt-step" aria-label="ในสนาม">
        <div className="rt-step-h">
          <h2>ในสนาม</h2>
          <span>
            {p.games.length}/{p.courtCount} คอร์ต
          </span>
        </div>
        {p.games.map((g) => (
          <GamePod key={g.id} g={g} byId={p.playersById} isAdmin={p.isAdmin} finishing={p.finishingIds.has(g.id)} onFinish={p.onFinish} onCancel={p.onCancel} now={now} pos={null} />
        ))}
        {Array.from({ length: p.slotsFree }, (_, i) => (
          <FreePod key={`free-${i}`} pos={null} cta={i === 0 && p.isAdmin && q1Full ? p.onSend : null} hint={p.freeSlotHint} />
        ))}
      </section>

      <section className="rt-step" aria-label="ต่อไป">
        <div className="rt-step-h">
          <h2>ต่อไป</h2>
          <span>
            {p.queue.length}/{MAX_QUEUED_GAMES} คิว
          </span>
        </div>
        <Hub p={p} list />
        {p.queue.slice(1).map((q) => (
          <QNode key={q.id} p={p} q={q} pos={null} />
        ))}
        {p.isAdmin && !p.queueFull && p.queue.length > 0 && <NewQNode p={p} pos={null} />}
      </section>

      <section className="rt-step" aria-label="รอเข้าคิว">
        <div className="rt-step-h">
          <h2>รอเข้าคิว</h2>
          <span>{p.waiting.length} คน</span>
        </div>
        {p.waiting.length > 0 ? (
          <div className="rt-beads-grid">
            {p.waiting.map((pl) => (
              <Bead key={pl.id} p={p} pl={pl} pos={null} place="loop" light />
            ))}
          </div>
        ) : (
          <p className="rt-note">ยังไม่มีคนรอ</p>
        )}
      </section>

      <p className="rt-note">
        <IconReturn />
        จบเกมแล้ววนกลับมาต่อท้ายคิวรอ
      </p>
      {p.resting.length > 0 && <p className="rt-note mt-2">พักอยู่นอกวง: {p.resting.map((r) => r.name).join(", ")}</p>}
    </div>
  );
}
