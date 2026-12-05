// Undervisited Radar: rank small Roblox games most likely to pass 100k visits
// within 30 days of a snapshot. Reads every *.in file in MAKEFUN_INPUT_DIR and
// writes a matching <id>.out holding {"ranked":[...]} in MAKEFUN_OUTPUT_DIR.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Game = {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
};

const TARGET = 100_000;
const ELIGIBLE_BELOW = 25_000;
const HORIZON = 30;
const MAX_GROWTH = Math.log(1.13); // cap fitted daily growth at +13% per day

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Platform drift: for each game, total visits in the second half of its daily
// window over the total in the first half; the median across games separates
// no-breakout, quiet, normal and viral weeks.
function platformDrift(games: Game[]): number {
  const ratios: number[] = [];
  for (const g of games) {
    const d = g.daily_visits;
    if (!Array.isArray(d) || d.length < 2) continue;
    const half = Math.floor(d.length / 2);
    let first = 0;
    let second = 0;
    for (let i = 0; i < d.length; i++) {
      if (i < half) first += d[i];
      else second += d[i];
    }
    if (first > 0) ratios.push(second / first);
  }
  return median(ratios);
}

function pickCount(drift: number): number {
  if (drift < 0.94) return 0;
  if (drift < 1.04) return 3;
  if (drift < 1.17) return 6;
  return 10;
}

// Least-squares slope of log(daily visits) over the days that have visits.
// Days before release are zeros and carry no trend, so they are skipped.
function logSlope(daily: number[]): number {
  let n = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < daily.length; i++) {
    if (daily[i] > 0) {
      n++;
      sx += i;
      sy += Math.log(daily[i]);
    }
  }
  if (n < 2) return 0;
  const mx = sx / n;
  const my = sy / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < daily.length; i++) {
    if (daily[i] > 0) {
      num += (i - mx) * (Math.log(daily[i]) - my);
      den += (i - mx) * (i - mx);
    }
  }
  return den > 0 ? num / den : 0;
}

// Visits projected over the next HORIZON days if the recent level (mean of the
// last three days) keeps compounding at the fitted, capped daily growth.
function projectedVisits(g: Game): number {
  const d = g.daily_visits;
  const tail = d.slice(-3);
  const base = tail.reduce((s, v) => s + v, 0) / Math.max(1, tail.length);
  if (base <= 0) return 0;
  let slope = Math.max(-0.08, Math.min(MAX_GROWTH, logSlope(d)));
  // A slope fitted on a handful of launch days is mostly noise: shrink it
  // toward flat in proportion to how little history backs it.
  const observed = d.filter((v) => v > 0).length;
  if (observed < 7) slope *= observed / 7;
  const r = Math.exp(slope);
  if (Math.abs(r - 1) < 1e-9) return base * HORIZON;
  return (base * (Math.pow(r, HORIZON) - 1)) / (r - 1);
}

// Share of the last week's visits that fell on its single biggest day. A lone
// spike that already faded should not be read as a sustained ramp.
function peakShare(daily: number[]): number {
  const week = daily.slice(-7);
  const total = week.reduce((s, v) => s + v, 0);
  if (total <= 0) return 1;
  return Math.max(...week) / total;
}

// Largest one-day multiplicative jump in the window (previous day > 0).
function maxJump(daily: number[]): number {
  let jump = 1;
  for (let i = 1; i < daily.length; i++) {
    if (daily[i - 1] > 0) jump = Math.max(jump, daily[i] / daily[i - 1]);
  }
  return jump;
}

function scoreGame(g: Game): number {
  const need = TARGET - g.visits;
  if (need <= 0) return 0;
  const ratio = projectedVisits(g) / need;
  if (ratio <= 0) return 0;

  let factor = 1;
  // Sustained ramps sit near a 0.2-0.3 peak share; a spike day dominates the
  // week, so the discount steepens fast past 0.3.
  const peak = peakShare(g.daily_visits);
  if (peak > 0.3) factor *= Math.max(0.12, 1 - (peak - 0.3) * 2.2);
  // A breakout grows day over day; a single 10x-plus jump is a spike that
  // fades, so large jumps are divided down hard rather than trimmed.
  const jump = maxJump(g.daily_visits);
  if (jump > 2.5) factor *= Math.pow(2.5 / jump, 0.7);

  // Staying power: favorites per visit and session length, each saturating.
  const favRatio = g.visits > 0 ? g.favorites / g.visits : 0;
  const retention = 0.4 + Math.min(0.5, favRatio * 5) + Math.min(0.4, g.avg_session_min / 60);
  factor *= retention;

  // Long-lived games that are only now moving rarely sustain it for a month.
  if (g.days_since_release > 70) {
    factor *= Math.max(0.55, 1 - (g.days_since_release - 70) / 220);
  }
  return ratio * factor;
}

function rankGames(games: Game[]): string[] {
  const count = pickCount(platformDrift(games));
  if (count === 0) return [];
  const scored: { id: string; score: number }[] = [];
  for (const g of games) {
    if (g.visits >= ELIGIBLE_BELOW) continue;
    const score = scoreGame(g);
    if (score > 0) scored.push({ id: g.id, score });
  }
  scored.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return scored.slice(0, count).map((s) => s.id);
}

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  mkdirSync(outputDir, { recursive: true });
  for (const name of readdirSync(inputDir)) {
    if (!name.endsWith(".in")) continue;
    const raw = readFileSync(join(inputDir, name), "utf8");
    const snapshot = JSON.parse(raw) as { games: Game[] };
    const ranked = rankGames(Array.isArray(snapshot.games) ? snapshot.games : []);
    const outName = `${name.slice(0, -3)}.out`;
    writeFileSync(join(outputDir, outName), `${JSON.stringify({ ranked })}\n`);
  }
}

main();
