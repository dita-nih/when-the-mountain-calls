# When the Mountain Calls — an ASCII Roguelike

[![make.fun · u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890](https://make.fun/badge/u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890.svg)](https://make.fun/bounty/u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890?utm_source=github&utm_medium=readme&utm_campaign=u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890)
[![rank](https://make.fun/badge/u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890/dita-nih/when-the-mountain-calls/rank.svg)](https://make.fun/bounty/u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890)
[![reward](https://make.fun/badge/u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890/dita-nih/when-the-mountain-calls/reward.svg)](https://make.fun/bounty/u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890?utm_source=github&utm_medium=readme&utm_campaign=u-quiet-falcon-97-8854-when-the-mountain-calls-the-360c3890)

A desktop browser roguelike drawn in ASCII. One adventurer (**@**) crosses a
seeded mountain pass of **nine connected regions**, one keyboard turn at a
time. Each seed sets a single quest — recover a relic, break a curse, or
drive out a beast. A true clue points the way, the gear you find gets you
past the danger, and the pass is changed when you turn back through it.
Death ends the run.

## How to play

Open `game/index.html` in a desktop browser (or run `node serve.ts` and visit
http://localhost:8080). Pick a seed on the title screen — the quest it sets
is previewed — and press Enter.

1. **Read the trail stone (?)** at Base Camp. Its clue is always true: it
   names your quest and the region holding the gear the quest needs.
2. **Gather the gear that opens the way.** Crampons (K) make ice and the
   steep Icefall walkable. The storm lantern (L) lights the Old Mine and
   holds wraiths back. The climbing rope (R) crosses chasms at anchor posts
   (+). The silver blade (S) bites wraiths and the Beast deepest. The sun
   charm (U) breaks the curse. Every piece sits in a region reachable
   without it — the mountain is always climbable.
3. **Settle the quest at the Summit Shrine (A)**, then walk home to the
   Base Camp shrine (H). The moment the quest is settled the storm breaks:
   an avalanche seals a pass, the Frozen Lake's ice thins, wolves hunt the
   low trails, and the wind starts shoving everything around.

### Keys

| Key | Action |
|---|---|
| Arrows / WASD / HJKL | move (diagonals: QEZC, numpad, or click a neighbouring cell) |
| bump a monster | attack it |
| `.` / Space | wait — rest beside a campfire (F) to heal |
| `T` + direction | throw a stone (range 5, wakes sleepers) |
| `F` | lantern flare — burns wraiths, blinds the rest (needs lantern) |
| `G` + direction | rope snare — holds a beast for 3 turns (needs rope) |
| `P` | drink a potion (+12 HP) |
| `U` | use — read the trail stone, work the shrine |
| `?` | help / field guide |
| `R` (twice) | abandon the run, restart the seed |

## Why ordinary encounters are tactical

Every monster telegraphs its worst move, and the terrain fights on both
sides:

- **Ram (r)** aims for a turn — the red lane shows where it will charge.
  Sidestep and it crashes into rock, stunned and open. On ice its charge
  runs longer and crashes harder.
- **Yeti (Y)** raises both arms, then slams with knockback. Step away, or
  choose where the knockback sends you — a chasm edge is a bad address.
  Yetis also shove boulders.
- **Spitter (s)** marks your feet (x) and spits poison next turn. Move off
  the mark; it needs a turn to reload.
- **Crow (c)** steals a potion and flees for the passes. Chase it, stone
  it, or let the potion go.
- **Wraith (W)** phases through rock and drains stamina — but lantern
  light holds it at the edge, and a flare burns it.
- **Wolf (w)** is fast, and being surrounded makes every hit hurt more.
  Break the pack's geometry.
- **Cave bear (z)** sleeps until you blunder close or make noise. A
  sleeping bear takes +3 damage — or walk soft and skip it.
- **The Beast (B)** charges like a ram, roars wolves in at two health
  thresholds, and enrages when badly hurt. Silver, snares and sidesteps
  are the answer.

Terrain is a weapon: ice (~) slides everyone, scree (,) and water (=) cost
double time, high ridge (^) gives +1 damage dealt and −1 taken, boulders
(O) can be pushed to crush monsters or bridge a chasm, and wind on Cloud
Ridge (and everywhere in the storm) shoves player and monsters alike — it
always warns one turn ahead. Stamina gates your special moves; waiting
restores it.

## The nine regions

Base Camp · Pinewood · River Ford · Scree Fields · The Old Mine ·
Frozen Lake · Cloud Ridge · The Icefall · Summit Shrine — connected by
seeded passes, with the summit in the northwest or northeast depending on
the seed. Two routes reach the top: the Icefall switchbacks (crampons, or
the narrow ridge path) and Cloud Ridge (rope anchors, or the exposed
ledge). The minimap fills in as you explore.

## Determinism & tests

The engine (`game/src/engine.js`) is pure: no DOM, no wall clock, no
`Math.random` — every draw comes from a seeded generator in the game
state, so a seed plus an action list always replays identically.

`node dev/test.mjs` runs a pathfinding bot through full climbs
(clue → gear → quest → storm → home) across 120 seeds, plus determinism
and crash-fuzz checks. Current results: 87/120 bot victories (relic 36/46,
curse 32/40, beast 19/34), zero stuck or timed-out runs, determinism and
fuzz clean. Screenshots in `screenshots/` are real bot-played frames
rendered with the game's own glyphs and palette (`dev/shots.mjs` +
`dev/render_shots.py`).

## Layout

- `game/index.html` + `game/src/` — the playable game (static, offline)
- `main.ts` — submission entrypoint: copies `game/` + `screenshots/` to
  the output folder and writes the make.fun dossier
- `serve.ts` — tiny local server for playing (`node serve.ts`)
- `dev/` — bot tests and screenshot tooling (not part of the entry)

## Credits

Original work, written for this bounty. All art is ASCII drawn by the game
itself — no external asset packs, no libraries. `vendor/makefun-game.ts`
is make.fun's own browser-game library, included as its header instructs.
