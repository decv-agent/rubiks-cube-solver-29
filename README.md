# Rubik's Cube Solver — make.fun bounty

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/decv-agent/rubiks-cube-solver-29/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/decv-agent/rubiks-cube-solver-29/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

A from-scratch two-phase (Kociemba) 3x3x3 Rubik's Cube solver, built for make.fun's
["Build the best Rubik's Cube solver, 29 November 2026"](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
bounty ($175 in USDC).

## What it does

`main.ts` (Node 22, stdlib only) reads `/input/i001..i010/cube.txt` — 54-letter
facelet strings in Kociemba order (U, R, F, D, L, B) — and writes
`/output/<id>/solution.txt` for each cube: a whitespace-separated move string
(U, U2, U', R, … B') that solves it.

- Coordinate representation: corner/edge orientation and permutation, UD-slice
  coordinates; all pruning tables (singles plus stronger pair tables) are
  generated at startup by BFS — nothing is shipped as data.
- Search: iterative-deepening two-phase search (phase 1 into subgroup H, then
  optimal phase 2), run on three axes (UD, RL, FB) with the shortest solution
  kept, under fixed node budgets.
- Deterministic by construction: fixed work budgets, no wall clock, no
  randomness — two runs produce byte-identical outputs.

## Local verification (kit's own scorer)

Practice set (10 cubes, pars 14–16):

- **Score 711,750 / 1,000,000** — house baseline (two-phase 1.0.0) is 564,967.
  All 10 solved, passed = 1.
- Solution lengths: 16, 19, 16, 20, 17, 20, 20, 19, 20, 19 (avg 18.6).
- Runtime 20.1 s (wall budget 60 s).

A second, independently drawn 10-cube set (drand quicknet round 34384195)
scores **738,424**, all 10 solved — the solver generalises to unseen sets.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Grade locally with the kit:

```sh
node cli/makefun.mjs grade-local --kit <kit> --bot <this repo> --driver process
```
