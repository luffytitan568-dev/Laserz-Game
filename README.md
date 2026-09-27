# LASERZ — Neon Arena Tag

A fast, top-down laser tag arena shooter that runs in the browser. It has no dependencies and no build step.

## Play

Open `index.html` in any modern browser. You can also serve the folder:

```bash
python3 -m http.server 8000   # then visit http://localhost:8000
```

## Controls

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` / arrows | Move |
| Mouse | Aim |
| Left click (hold) | Fire laser |
| Right click or `E` (hold) | Overcharge. Release to fire a piercing beam; a full charge tags in one hit |
| `Space` / `Shift` | Dash |
| `Tab` | Scoreboard |
| `Esc` | Pause |

## Features

- **3 modes:** Team Tag, Free-for-All and Zone Control.
- **3 arenas:** Foundry, Prism and Void. Each has **mirror walls** that reflect lasers, so you can bank shots around corners.
- **Laser heat:** fire in bursts or overheat. The **overcharge** beam pierces every operator in its path, and the **dash** helps you break an enemy's aim.
- **Power-ups:** Rapid Fire, Overshield, Ricochet (every wall reflects) and Haste.
- **Bots** find their way around walls, strafe, dodge, grab power-ups and fight over the zone. There are 4 skill levels, from Rookie to Insane.
- **Announcer:** multi-tags, streaks, Bank Shot, Long Shot, Revenge, Shutdown and First Tag, with an optional voice announcer.
- **HUD:** vest integrity, heat gauge, ability cooldowns, kill feed, radar (enemies show up only while they fire), damage direction indicators and hitmarkers.
- **Sound:** all effects and the music are synthesized live with WebAudio.
- **Career stats and rank** are saved locally.

## Structure

```
index.html      markup for the menus and HUD
css/style.css   UI styling
js/audio.js     synthesized sound effects and music sequencer
js/maps.js      arena layouts and map previews
js/game.js      simulation, AI (A* navigation), lasers and rendering
js/ui.js        menus, HUD, announcer, scoreboard, results and settings
```
