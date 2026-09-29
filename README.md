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
| Mouse | Aim (top-down) / look (first person) |
| Left click (hold) | Fire laser |
| Right click or `E` (hold) | Overcharge. Release to fire a piercing beam; a full charge tags in one hit |
| `Space` / `Shift` | Dash |
| `R` | Reload (Lone Wolf) |
| `V` | Switch between top-down and first-person view |
| `Tab` | Scoreboard |
| `Esc` | Pause |

## Camera: top-down or first person

Next to the **DEPLOY** button, pick **TOP-DOWN** or **FIRST PERSON**. Press `V` during a match to switch.

In first person:

- **Controls:** the mouse turns and looks up and down. Click the game to capture the mouse, and press `Esc` to release it (this also pauses). `W` `A` `S` `D` move you relative to where you're facing. Mouse sensitivity is in Settings.
- **Shots travel in 3D.** Aim at the glowing head for a headshot (Lone Wolf). Aim too high and you miss; aim too low and you hit the floor.
- **Warnings:** in Lone Wolf, red arcs around the crosshair point toward every bot locking onto you. The HUD shows `LOCK-ON`, then `INCOMING FIRE`.

The 3D view uses [Three.js](https://threejs.org) r128. A copy is included in `vendor/three/`, so it works offline with no build step.

## Two versions

Pick a version at the top of the main menu.

- **Version 1 · Arena Tag:** the original game, with team, free-for-all and zone modes.
- **Version 2 · Lone Wolf:** just you against waves of aimbot bots. You have one life.

| | You | Aimbots |
| --- | --- | --- |
| Vest | 100 HP | 150 HP |
| Magazine | 8 shots | 3 shots |
| Reload | 2 s (`R`, or automatic when empty) | 4 s |
| Aim | yours | perfect: they never miss |

- **Headshot:** hit the glowing core of an operator for **50** damage. A body hit does **25**.
- **Bot warning:** a red sight line shows a bot locking on, and it fires 0.6 s later. An orange ring shows a bot reloading, which is your window to push.
- **Waves:** each wave adds a bot. Clearing a wave restores your vest.

These numbers are all in `SURV` at the top of `js/game.js`.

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
js/game.js      simulation, AI (A* navigation), lasers and top-down rendering
js/fps.js       first-person 3D renderer (Three.js) and its HUD overlay
vendor/three/   Three.js r128 plus the bloom post-processing passes (MIT)
js/ui.js        menus, HUD, announcer, scoreboard, results and settings
```
