import { DrawStroke } from '../../../shared/protocol.js';

const MAX_POINTS_PER_STROKE = 512;
const MAX_STROKES = 4000;
/** Cap on a whole drawing (~5x a frantic round), so it can't bloat broadcasts. */
const MAX_POINTS_TOTAL = 100_000;
const CANVAS_MAX = 1000; // points are normalized 0–1000

/** Rebuild an untrusted stroke with only known, bounded fields (null = reject). */
export function sanitizeStroke(s: DrawStroke | null | undefined): DrawStroke | null {
  if (!s || !Array.isArray(s.points)) return null;
  const points: number[] = [];
  const len = Math.min(s.points.length, MAX_POINTS_PER_STROKE) & ~1; // whole x,y pairs
  for (let i = 0; i < len; i++) {
    const n = s.points[i];
    if (typeof n !== 'number' || !Number.isFinite(n)) return null;
    points.push(Math.max(0, Math.min(CANVAS_MAX, Math.round(n))));
  }
  if (points.length < 2) return null;
  const clean: DrawStroke = {
    color: typeof s.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(s.color) ? s.color : '#ffffff',
    width: Math.max(1, Math.min(40, Number(s.width) || 4)),
    points,
  };
  if (s.erase === true) clean.erase = true;
  return clean;
}

/** Whether a drawing still has room for another stroke. */
export function hasRoomFor(strokes: DrawStroke[], next: DrawStroke): boolean {
  if (strokes.length >= MAX_STROKES) return false;
  const used = strokes.reduce((n, s) => n + s.points.length, 0);
  return used + next.points.length <= MAX_POINTS_TOTAL;
}

/** Sanitize a complete submitted drawing. */
export function sanitizeStrokes(strokes: unknown): DrawStroke[] {
  if (!Array.isArray(strokes)) return [];
  const out: DrawStroke[] = [];
  let used = 0;
  for (const s of strokes) {
    const clean = sanitizeStroke(s);
    if (!clean) continue;
    used += clean.points.length;
    if (out.length >= MAX_STROKES || used > MAX_POINTS_TOTAL) break;
    out.push(clean);
  }
  return out;
}
