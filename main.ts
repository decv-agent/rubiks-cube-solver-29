// Rubik's Cube solver: two-phase (Kociemba) algorithm, implemented from scratch.
//
// A cube is held in cubie form (corner/edge permutation + orientation).  Phase 1
// drives the cube into the subgroup H (all cubies oriented, UD-slice edges in
// their slice) using the coordinates twist / flip / slice; phase 2 solves inside
// H using corner permutation / edge permutation / slice permutation.  Every
// pruning table is generated at startup by breadth-first search, so the repo
// ships no lookup data.  Search is iterative-deepening DFS with those tables
// as admissible heuristics, bounded by a fixed NODE budget per cube (never by
// the wall clock), so two runs produce byte-identical output.
//
// Move numbering: move = face*3 + power, faces U R F D L B = 0..5, power 0 = a
// clockwise quarter turn, 1 = a half turn, 2 = a counter-clockwise quarter turn.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cubie model
// The six face turns as cubie permutations and orientation changes.  This is
// the interface the kit defines for the 18 moves (generator/subject/cube.mjs).

const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

const FACES = 'URFDLB';
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of each face
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Phase-2 moves: only these stay inside H (U/D any power, R/L/F/B half turns).
const HMOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ---------------------------------------------------------------- facelets
// Kociemba order: faces U,R,F,D,L,B, nine facelets each, read row by row.
const fidx = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)], [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)], [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)], [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)], [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET = [
  [fidx('U', 6), fidx('R', 2)], [fidx('U', 8), fidx('F', 2)], [fidx('U', 4), fidx('L', 2)], [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)], [fidx('D', 2), fidx('F', 8)], [fidx('D', 4), fidx('L', 8)], [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)], [fidx('F', 4), fidx('L', 6)], [fidx('B', 6), fidx('L', 4)], [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

interface Cubie { cp: number[]; co: number[]; ep: number[]; eo: number[] }

function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c: Cubie = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// Apply one face turn (power 0/1/2) to a cubie state; returns a fresh state.
function applyFace(c: Cubie, face: number, power: number): Cubie {
  let cp = c.cp, co = c.co, ep = c.ep, eo = c.eo;
  const m = BASIC[face];
  for (let k = 0; k <= power; k++) {
    const ncp = new Array<number>(8), nco = new Array<number>(8);
    const nep = new Array<number>(12), neo = new Array<number>(12);
    for (let i = 0; i < 8; i++) { ncp[i] = cp[m.cp[i]]; nco[i] = (co[m.cp[i]] + m.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { nep[i] = ep[m.ep[i]]; neo[i] = (eo[m.ep[i]] + m.eo[i]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const Cnk: number[][] = [];
for (let n = 0; n <= 12; n++) {
  Cnk[n] = [];
  for (let k = 0; k <= 12; k++) Cnk[n][k] = k > n ? 0 : k === 0 || k === n ? 1 : Cnk[n - 1][k - 1] + Cnk[n - 1][k];
}

const TW_N = 2187, FL_N = 2048, SL_N = 495, CP_N = 40320, EP_N = 40320, SP_N = 24;

function twistIdx(co: number[]): number {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
function flipIdx(eo: number[]): number {
  let t = 0;
  for (let i = 10; i >= 0; i--) t = t * 2 + eo[i];
  return t;
}
// Index of the set of positions holding the 4 UD-slice edges (FR,FL,BL,BR).
function sliceIdx(ep: number[]): number {
  let idx = 0, k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { idx += Cnk[i][k + 1]; k++; }
  return idx;
}
function permIdx8(p: number[]): number {
  let idx = 0;
  for (let i = 0; i < 8; i++) {
    let s = 0;
    for (let j = i + 1; j < 8; j++) if (p[j] < p[i]) s++;
    idx += s * FACT[7 - i];
  }
  return idx;
}
function permIdx4(p: number[]): number {
  let idx = 0;
  for (let i = 0; i < 4; i++) {
    let s = 0;
    for (let j = i + 1; j < 4; j++) if (p[j] < p[i]) s++;
    idx += s * FACT[3 - i];
  }
  return idx;
}
function cpIdx(cp: number[]): number { return permIdx8(cp); }
function ep8Idx(ep: number[]): number { return permIdx8(ep.slice(0, 8)); }
function spIdx(ep: number[]): number { return permIdx4([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]); }

// Decode helpers for building move tables from representative states.
function twistCo(t: number): number[] {
  const co = new Array<number>(8).fill(0);
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; t = (t / 3) | 0; s += co[i]; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
function flipEo(t: number): number[] {
  const eo = new Array<number>(12).fill(0);
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = t % 2; t = (t / 2) | 0; s += eo[i]; }
  eo[11] = s % 2;
  return eo;
}
function sliceEp(t: number): number[] {
  // Unrank the combination: positions of the slice edges.
  const pos: number[] = [];
  let rem = t;
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (Cnk[p + 1][k + 1] <= rem) p++;
    pos.unshift(p);
    rem -= Cnk[p][k + 1];
  }
  const ep = new Array<number>(12).fill(-1);
  for (let i = 0; i < 4; i++) ep[pos[i]] = 8 + i;
  let v = 0;
  for (let i = 0; i < 12; i++) if (ep[i] === -1) ep[i] = v++;
  return ep;
}
function perm8FromIdx(t: number): number[] {
  const p = [0, 1, 2, 3, 4, 5, 6, 7];
  const out = new Array<number>(8);
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const s = (t / f) | 0;
    t -= s * f;
    out[i] = p.splice(s, 1)[0];
  }
  return out;
}
function perm4FromIdx(t: number): number[] {
  const p = [0, 1, 2, 3];
  const out = new Array<number>(4);
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const s = (t / f) | 0;
    t -= s * f;
    out[i] = p.splice(s, 1)[0];
  }
  return out;
}

// Apply a face turn to corner orientations only / edge orientations only /
// a permutation only; used to build the coordinate move tables.
function turnCo(co: number[], face: number, power: number): number[] {
  let cur = co;
  const m = BASIC[face];
  for (let k = 0; k <= power; k++) {
    const n = new Array<number>(8);
    for (let i = 0; i < 8; i++) n[i] = (cur[m.cp[i]] + m.co[i]) % 3;
    cur = n;
  }
  return cur;
}
function turnEo(eo: number[], face: number, power: number): number[] {
  let cur = eo;
  const m = BASIC[face];
  for (let k = 0; k <= power; k++) {
    const n = new Array<number>(12);
    for (let i = 0; i < 12; i++) n[i] = (cur[m.ep[i]] + m.eo[i]) % 2;
    cur = n;
  }
  return cur;
}
function turnPerm(p: number[], face: number, power: number, n: number): number[] {
  let cur = p;
  const m = BASIC[face];
  const src = n === 8 ? m.cp : m.ep;
  for (let k = 0; k <= power; k++) {
    const next = new Array<number>(n);
    for (let i = 0; i < n; i++) next[i] = cur[src[i]];
    cur = next;
  }
  return cur;
}

// ---------------------------------------------------------------- move tables
let twM!: Uint16Array, flM!: Uint16Array, slM!: Uint16Array;
let cpM!: Uint16Array, epM!: Uint16Array, spM!: Uint16Array; // phase-2 (H moves)
let twD!: Uint8Array, flD!: Uint8Array, slD!: Uint8Array;
let cpD!: Uint8Array, epD!: Uint8Array, spD!: Uint8Array;
// Pair tables (much stronger heuristics): (twist, flip) for phase 1,
// (corner perm, slice perm) and (edge perm, slice perm) for phase 2.
// Slice pairs strengthen phase 1 further (slice interacts with both).
let twFlD!: Uint8Array, cpSpD!: Uint8Array, epSpD!: Uint8Array;
let slTwD!: Uint8Array, slFlD!: Uint8Array;

// BFS over a pair coordinate (a, b); state index a*nB + b.  Unreached states
// (a pair the moves cannot produce) fall back to max of the single tables,
// which is always an admissible lower bound.
function bfsPair(nA: number, nB: number, nMoves: number, transA: (m: number, a: number) => number, transB: (m: number, b: number) => number, startA: number, startB: number, singleA: Uint8Array, singleB: Uint8Array): Uint8Array {
  const n = nA * nB;
  const d = new Uint8Array(n).fill(255);
  const q = new Int32Array(n);
  const s0 = startA * nB + startB;
  d[s0] = 0;
  q[0] = s0;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = q[head++];
    const a = (s / nB) | 0, b = s % nB;
    const nd = d[s] + 1;
    for (let m = 0; m < nMoves; m++) {
      const u = transA(m, a) * nB + transB(m, b);
      if (d[u] === 255) { d[u] = nd; q[tail++] = u; }
    }
  }
  for (let s = 0; s < n; s++) {
    if (d[s] === 255) {
      const a = (s / nB) | 0, b = s % nB;
      d[s] = Math.max(singleA[a], singleB[b]);
    }
  }
  return d;
}

function buildTables(): void {
  twM = new Uint16Array(18 * TW_N);
  flM = new Uint16Array(18 * FL_N);
  slM = new Uint16Array(18 * SL_N);
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0, pw = m % 3;
    for (let t = 0; t < TW_N; t++) twM[m * TW_N + t] = twistIdx(turnCo(twistCo(t), face, pw));
    for (let t = 0; t < FL_N; t++) flM[m * FL_N + t] = flipIdx(turnEo(flipEo(t), face, pw));
    for (let t = 0; t < SL_N; t++) slM[m * SL_N + t] = sliceIdx(turnPerm(sliceEp(t), face, pw, 12));
  }
  cpM = new Uint16Array(10 * CP_N);
  epM = new Uint16Array(10 * EP_N);
  spM = new Uint16Array(10 * SP_N);
  for (let hi = 0; hi < 10; hi++) {
    const mv = HMOVES[hi], face = (mv / 3) | 0, pw = mv % 3;
    for (let t = 0; t < CP_N; t++) cpM[hi * CP_N + t] = permIdx8(turnPerm(perm8FromIdx(t), face, pw, 8));
    for (let t = 0; t < EP_N; t++) {
      const ep = perm8FromIdx(t).concat([8, 9, 10, 11]);
      epM[hi * EP_N + t] = permIdx8(turnPerm(ep, face, pw, 12).slice(0, 8));
    }
    for (let t = 0; t < SP_N; t++) {
      const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(perm4FromIdx(t).map((x) => x + 8));
      spM[hi * SP_N + t] = permIdx4(turnPerm(ep, face, pw, 12).slice(8, 12).map((x) => x - 8));
    }
  }
  twD = bfs(TW_N, 18, (m, t) => twM[m * TW_N + t]);
  flD = bfs(FL_N, 18, (m, t) => flM[m * FL_N + t]);
  slD = bfs(SL_N, 18, (m, t) => slM[m * SL_N + t], SL_SOLVED);
  cpD = bfs(CP_N, 10, (m, t) => cpM[m * CP_N + t]);
  epD = bfs(EP_N, 10, (m, t) => epM[m * EP_N + t]);
  spD = bfs(SP_N, 10, (m, t) => spM[m * SP_N + t]);
  twFlD = bfsPair(TW_N, FL_N, 18, (m, t) => twM[m * TW_N + t], (m, t) => flM[m * FL_N + t], 0, 0, twD, flD);
  slTwD = bfsPair(SL_N, TW_N, 18, (m, t) => slM[m * SL_N + t], (m, t) => twM[m * TW_N + t], SL_SOLVED, 0, slD, twD);
  slFlD = bfsPair(SL_N, FL_N, 18, (m, t) => slM[m * SL_N + t], (m, t) => flM[m * FL_N + t], SL_SOLVED, 0, slD, flD);
  cpSpD = bfsPair(CP_N, SP_N, 10, (m, t) => cpM[m * CP_N + t], (m, t) => spM[m * SP_N + t], 0, 0, cpD, spD);
  epSpD = bfsPair(EP_N, SP_N, 10, (m, t) => epM[m * EP_N + t], (m, t) => spM[m * SP_N + t], 0, 0, epD, spD);
}

// The solved slice coordinate: the 4 UD-slice edges sit at positions 8..11,
// which sliceIdx ranks as C(8,1)+C(9,2)+C(10,3)+C(11,4) = 494 (not 0).
const SL_SOLVED = 494;

// Breadth-first distances from a start index over the given move set.
function bfs(n: number, nMoves: number, trans: (m: number, t: number) => number, start = 0): Uint8Array {
  const d = new Uint8Array(n).fill(255);
  const q = new Int32Array(n);
  d[start] = 0;
  let head = 0, tail = 0;
  q[tail++] = start;
  while (head < tail) {
    const t = q[head++];
    const nd = d[t] + 1;
    for (let m = 0; m < nMoves; m++) {
      const u = trans(m, t);
      if (d[u] === 255) { d[u] = nd; q[tail++] = u; }
    }
  }
  return d;
}

// ---------------------------------------------------------------- search
// Fixed work budgets per cube (nodes of DFS), never the clock: deterministic.
// Phase A banks one solution; Phase B spends the bulk improving it.
const NODE_BUDGET_A = 2000000;
const NODE_BUDGET_B = 25000000;

let nodes = 0;
let budget = NODE_BUDGET_A;
let aborted = false;
let stopAtFirst = false;
// Total-length cap for the phase-2 search: Phase A only looks for solutions
// within this total, so one hard H-state cannot eat the whole budget in a
// deep phase-2 search.  Phase B sets it to 99 (bestLen alone caps it).
let totalCap = 24;
let best: number[] | null = null;
let bestLen = 99;
let initCube: Cubie = { cp: [], co: [], ep: [], eo: [] };
const p1moves = new Int8Array(14);
const p2moves = new Int8Array(40); // phase-2 depth can reach totalCap - d1 (~25) in the rescue pass

function dfs2(depth: number, maxD: number, cp: number, ep: number, sp: number, prevFace: number): boolean {
  if (aborted) return false;
  if (++nodes > budget) { aborted = true; return false; }
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (depth === maxD) return false;
  if (depth + Math.max(cpSpD[cp * SP_N + sp], epSpD[ep * SP_N + sp]) > maxD) return false;
  for (let hi = 0; hi < 10; hi++) {
    const m = HMOVES[hi];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === OPP[prevFace] && face < prevFace) continue;
    p2moves[depth] = m;
    if (dfs2(depth + 1, maxD, cpM[hi * CP_N + cp], epM[hi * EP_N + ep], spM[hi * SP_N + sp], face)) return true;
    if (aborted) return false;
  }
  return false;
}

// Try to finish a phase-1 solution of length d1 with the shortest phase 2
// that still improves on the best total found so far.
function tryPhase2(d1: number): void {
  let c = initCube;
  for (let i = 0; i < d1; i++) {
    const mv = p1moves[i];
    c = applyFace(c, (mv / 3) | 0, mv % 3);
  }
  const cpi = cpIdx(c.cp), epi = ep8Idx(c.ep), spi = spIdx(c.ep);
  const h2 = Math.max(cpSpD[cpi * SP_N + spi], epSpD[epi * SP_N + spi]);
  const cap = Math.min(bestLen - 1 - d1, totalCap - d1);
  if (d1 + h2 >= bestLen || cap < h2) return;
  for (let d2 = h2; d2 <= cap; d2++) {
    if (dfs2(0, d2, cpi, epi, spi, -1)) {
      best = Array.from(p1moves.slice(0, d1)).concat(Array.from(p2moves.slice(0, d2)));
      bestLen = d1 + d2;
      return;
    }
    if (aborted) return;
  }
}

function dfs1(depth: number, maxD: number, tw: number, fl: number, sl: number, prevFace: number): void {
  if (aborted) return;
  if (++nodes > budget) { aborted = true; return; }
  if (depth >= bestLen) return; // no improvement possible through here
  if (tw === 0 && fl === 0 && sl === SL_SOLVED) {
    tryPhase2(depth);
    if (aborted) return;
    if (stopAtFirst && best !== null) { aborted = true; return; }
    if (depth === maxD) return;
  } else if (depth === maxD) {
    return;
  }
  const h1 = Math.max(twFlD[tw * FL_N + fl], slTwD[sl * TW_N + tw], slFlD[sl * FL_N + fl]);
  if (depth + h1 > maxD) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === OPP[prevFace] && face < prevFace) continue;
    p1moves[depth] = m;
    dfs1(depth + 1, maxD, twM[m * TW_N + tw], flM[m * FL_N + fl], slM[m * SL_N + sl], face);
    if (aborted) return;
  }
}

function solveCube(facelets: string): number[] {
  const cube = fromFacelets(facelets);
  if (cube === null) return [];
  if (cube.cp.every((v, i) => v === i) && cube.co.every((v) => v === 0) && cube.ep.every((v, i) => v === i) && cube.eo.every((v) => v === 0)) return [];
  initCube = cube;
  const tw0 = twistIdx(cube.co), fl0 = flipIdx(cube.eo), sl0 = sliceIdx(cube.ep);
  best = null;
  bestLen = 99;
  nodes = 0;
  aborted = false;
  budget = NODE_BUDGET_A;
  const lb1 = Math.max(twD[tw0], flD[fl0], slD[sl0]);
  // Phase A: bank one solution fast (stop at the first phase-1 state whose
  // phase 2 succeeds within the total cap).  Retry with a looser cap if the
  // first pass finds nothing.  Phase B: spend the bulk budget improving it.
  stopAtFirst = true;
  for (const cap of [24, 30]) {
    totalCap = cap;
    nodes = 0;
    aborted = false;
    budget = NODE_BUDGET_A;
    for (let d1 = lb1; d1 <= 12 && !aborted; d1++) {
      dfs1(0, d1, tw0, fl0, sl0, -1);
      if (best !== null) break;
    }
    if (best !== null) break;
  }
  if (best !== null && bestLen > 16) {
    stopAtFirst = false;
    aborted = false;
    nodes = 0;
    budget = NODE_BUDGET_B;
    totalCap = 99;
    for (let d1 = lb1; d1 <= 12 && !aborted; d1++) {
      dfs1(0, d1, tw0, fl0, sl0, -1);
      if (bestLen <= 16) break; // near the bar already; save the wall budget
      if (d1 >= bestLen) break;
    }
  }
  if (best === null) {
    // Rescue pass: the budget was too small to finish even one phase-1
    // depth.  Deterministic still (fixed, larger node budget).
    nodes = 0;
    aborted = false;
    stopAtFirst = true;
    budget = 60000000;
    for (let d1 = lb1; d1 <= 12 && !aborted; d1++) {
      dfs1(0, d1, tw0, fl0, sl0, -1);
      if (best !== null) break;
    }
  }
  return best ?? [];
}

// ---------------------------------------------------------------- main
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------------------------------------------------------------- axes
// The phase-1 subgroup depends on which pair of opposite faces is the
// "vertical" axis.  Solving the same cube with the UD, RL and FB axes gives
// three different optimal two-phase lengths; the shortest wins.  An axis
// change is a whole-cube rotation: a facelet (cubie position + face normal)
// moves by the rotation, and colours are renamed by the same rotation (the
// rename puts the centres back where the parser expects them); a solution
// of the rotated cube maps back by the inverse rotation on move faces
// (powers unchanged: rotations preserve clockwise).  Positions are 3D
// (x: R+, y: U+, z: F+), derived from the net.
function posOf(idx: number): [number, number, number] {
  const f = (idx / 9) | 0, r = ((idx % 9) / 3) | 0, c = idx % 3;
  if (f === 0) return [c - 1, 1, r - 1];
  if (f === 1) return [1, 1 - r, 1 - c];
  if (f === 2) return [c - 1, 1 - r, 1];
  if (f === 3) return [c - 1, -1, 1 - r];
  if (f === 4) return [-1, 1 - r, c - 1];
  return [1 - c, 1 - r, -1];
}
const NORMAL: [number, number, number][] = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function faceOfNormal(n: [number, number, number]): number {
  for (let f = 0; f < 6; f++) if (NORMAL[f][0] === n[0] && NORMAL[f][1] === n[1] && NORMAL[f][2] === n[2]) return f;
  return -1;
}
// (row, col) of a facelet on face f at cubie position (x, y, z).
function rcOf(x: number, y: number, z: number, f: number): [number, number] {
  if (f === 0) return [z + 1, x + 1];
  if (f === 3) return [1 - z, x + 1];
  if (f === 1) return [1 - y, 1 - z];
  if (f === 4) return [1 - y, z + 1];
  if (f === 2) return [1 - y, x + 1];
  return [1 - y, 1 - x];
}
const POS: [number, number, number][] = [];
for (let i = 0; i < 54; i++) POS.push(posOf(i));
// rot1: U->R, R->D, D->L, L->U (about the F-B axis).  rot2: U->F, F->D,
// D->B, B->U (about the R-L axis).  lmap renames colours the same way;
// back relabels move faces by the inverse rotation.
const AXES: { rot: ((x: number, y: number, z: number) => [number, number, number]) | null; lmap: number[]; back: number[] }[] = [
  { rot: null, lmap: [0, 1, 2, 3, 4, 5], back: [0, 1, 2, 3, 4, 5] },
  { rot: (x, y, z) => [y, -x, z], lmap: [1, 3, 2, 4, 0, 5], back: [4, 0, 2, 1, 3, 5] },
  { rot: (x, y, z) => [x, -z, y], lmap: [2, 1, 3, 5, 4, 0], back: [5, 1, 0, 2, 4, 3] },
];
function axisTransform(s: string, ax: (typeof AXES)[number]): string {
  if (ax.rot === null) return s;
  const out = new Array<string>(54);
  for (let i = 0; i < 54; i++) {
    const f = (i / 9) | 0;
    const p = POS[i];
    const q = ax.rot(p[0], p[1], p[2]);
    const n = ax.rot(NORMAL[f][0], NORMAL[f][1], NORMAL[f][2]);
    const f2 = faceOfNormal(n);
    const rc = rcOf(q[0], q[1], q[2], f2);
    out[f2 * 9 + rc[0] * 3 + rc[1]] = FACES[ax.lmap[FACES.indexOf(s[i])]];
  }
  return out.join('');
}
// Solve with every axis, keep the shortest solution (mapped back).
function solveAllAxes(facelets: string): number[] {
  let bestMoves: number[] | null = null;
  for (const ax of AXES) {
    const mv = solveCube(axisTransform(facelets, ax));
    if (mv.length === 0) continue; // solved already, or this axis failed
    const mapped = mv.map((m) => ax.back[(m / 3) | 0] * 3 + (m % 3));
    if (bestMoves === null || mapped.length < bestMoves.length) bestMoves = mapped;
    if (bestMoves.length <= 16) break; // near the bar; the other axes add little
  }
  return bestMoves ?? []; // [] here means the cube was already solved, or
  // (only if every axis failed, which the rescue pass makes near-impossible)
  // no solution was found
}

buildTables();
for (const id of readdirSync(I).sort()) {
  if (!/^i\d{3}$/.test(id)) continue;
  const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const moves = solveAllAxes(s);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
