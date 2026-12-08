# stoppage-time-tactics-desk

[![make.fun · best-soccer-game-20261207-1600](https://make.fun/badge/best-soccer-game-20261207-1600.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![rank](https://make.fun/badge/best-soccer-game-20261207-1600/0xZep0/stoppage-time-tactics-desk/rank.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![reward](https://make.fun/badge/best-soccer-game-20261207-1600/0xZep0/stoppage-time-tactics-desk/reward.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)

**STOPPAGE TIME — Floodlit Tactics Desk.** A 5v5, 90-second soccer game presented as a
printed match-day technical sheet: risograph duotone in deep green and bone, chalk
pitch markings with misregistration, halftone floodlight glow, flip-tile scoreboard,
brass match clock.

One mechanic carries it: a physical **tactics lever** — ATTACK / BALANCE / DEFEND —
reshapes your team's formation live (watch the dashed shape line redraw), trading
attacking shape against team stamina. Hold SPACE to charge a shot; overcharge and
the ball rises, harder for the keeper. A draw at full time goes to golden goal.

## Controls

- **WASD / arrows** — move the nearest man (acid ring)
- **Mouse** — aim shots
- **Hold SPACE / mouse, release** — charged shot · **J** — pass · **SPACE** near a carrier — tackle
- **1 / 2 / 3** or click — throw the tactics lever · **SHIFT** — sprint · **Q** — switch man · **M** — mute

## Run it

Static files, no build step, no network: serve `game/` with any static server
(`node serve.ts`, then http://localhost:8080) or open `game/index.html` in Chrome.

Entry program: `MAKEFUN_OUTPUT_DIR=out node main.ts` writes the dossier.
