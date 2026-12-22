# 🌅 Sunset Grand Prix — Kart Racer

[![make.fun competition](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![make.fun rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/sandiwahyudi19/kart-racer-20261222-entry/rank.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)
[![make.fun reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/sandiwahyudi19/kart-racer-20261222-entry/reward.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600?utm_source=github&utm_medium=readme&utm_campaign=best-kart-racer-game-20261222-1600)

Eight karts. Three laps. One golden-hour coastline. **Sunset Grand Prix** is a complete
top-down kart racer that runs entirely in your browser — no downloads, no libraries, no
image or audio assets. Every kart, palm tree and grandstand fan is drawn with canvas paths,
and every sound (engine hum, drift squeal, item chimes, countdown beeps, the marimba loop)
is synthesised live with WebAudio.

You start fifth on the grid behind seven rivals — Mira, Kaito, Zola, Rex, Ivy, Bruno and
Pippa — each with their own racing line, cornering skill and top speed. Drift through the
sweepers to charge a mini-turbo, thread the glowing boost pads, smash item boxes for a
turbo, a shield or an oil slick to drop behind you, and keep off the grass: the meadow is
slow, the kerbs are kind, and the asphalt is where races are won. The sun is setting, the
lamps are coming on, and the crowd in the grandstand is already bouncing.

## 🏁 Features

- **Full race flow** — title screen with three difficulties (🌅 Cruise, 🏁 Grand Prix,
  🔥 Turbo Cup), countdown with start lights, 3 laps, live positions, final-lap bell,
  chequered flag, results table with finish times and best laps, race again / menu.
- **Drift physics** — hold Shift while steering at speed to slide; the longer the drift,
  the bigger the release boost (blue sparks = super drift). Skid marks, smoke and a
  squealing soundtrack included.
- **Items & hazards** — item boxes give ⚡ Turbo, 🛡 Shield or 🛢 Oil slick; AI rivals use
  them too. Oil spins you out unless your shield saves you. Boost pads launch you down
  the straights.
- **Believable AI** — rivals follow the racing line with personal offsets, lift off for
  tight corners, drift the hairpins, bump each other, and rubber-band just enough to keep
  the pack honest.
- **Race HUD** — big position readout, lap counter, race clock with current/best lap,
  live standings tower, speedometer in km/h with a boost-aware bar, item slot, and a
  minimap showing the whole circuit and every kart.
- **A living sunset circuit** — Catmull-Rom coastal loop with red/white kerbs, sand aprons,
  mown-grass stripes, swaying palms, pines, beach umbrellas, glowing lamps, drifting cloud
  shadows, a fan-filled grandstand and a warm golden-hour wash over everything.
- **Controls for everyone** — arrows/WASD + Shift/Space on keyboard, on-screen touch
  buttons on phones and tablets, pause (P), mute (M) and instant restart (R).
- **Deterministic seeds & screenshot poses** — `?seed=N` reseeds the race;
  `?shot=title|race|drift|results` arranges a real race state for screenshots.

## 🎮 How to play

| Action | Keys |
| --- | --- |
| Accelerate | `↑` or `W` |
| Brake / reverse | `↓` or `S` |
| Steer | `←` `→` or `A` `D` |
| Drift (release for boost) | `Shift` + steer |
| Use item | `Space` |
| Pause / Mute / Restart | `P` / `M` / `R` |

On touch devices, on-screen buttons appear automatically. Pick a difficulty, hit
**START RACE**, wait for the lights… and go. Finish all 3 laps in the best position you
can — first place gets the trophy, everyone gets the sunset.

## ▶️ How to run

Requires Node 22+ (standard library only — nothing to install).

```bash
# Play it locally:
node serve.ts
# then open http://localhost:8080

# Build the make.fun entry bundle (game/, screenshots/, dossier.json):
MAKEFUN_OUTPUT_DIR=out node main.ts
```

You can also just open `game/index.html` in a browser. The game makes no network requests
and works fully offline.

## 🛠 How it's built

- `game/index.html` — page shell, menus (title / pause / results), touch controls.
- `game/src/game.js` — the whole game (~1,100 lines): spline track model, kart physics
  with grip/drift simulation, AI drivers, items, particles, canvas renderer, HUD/minimap,
  and the WebAudio synth. No dependencies.
- `main.ts` / `serve.ts` / `vendor/` — the make.fun entry kit: `main.ts` packages the game
  and writes the judging dossier; `serve.ts` is a tiny local static server.
- `screenshots/` — four captures from the deterministic `?shot=` poses.

## 📜 License

MIT — see [LICENSE](LICENSE). Built for the make.fun kart racer competition; good luck
out there, and mind the oil on turn three. 🏆
