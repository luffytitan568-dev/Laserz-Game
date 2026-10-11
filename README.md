# LASERZ — Neon Arena Tag

A fast laser tag arena shooter that runs in the browser. You play it top-down or in first person, against bots or with friends online. There is no build step.

## Play

Serve the folder and open it in a modern browser:

```bash
python3 -m http.server 8000   # then visit http://localhost:8000
```

Opening `index.html` straight from disk also works for solo play. Google sign-in needs the page served over `http(s)`.

The first screen is the **login page**. Sign in with Google, or continue as a guest. Either way you get a permanent **player ID** such as `LZ-7K3F-Q92D`, and then you land on your **dashboard**.

## Dashboard

- **Play tab:** your rank and headline numbers, the game modes, and your recent matches.
- **Stats tab** (or the **STATS →** button):
  - KPI tiles: matches, win rate, tags, K/D, accuracy, headshots, best streak and time played
  - charts of tags and accuracy per match (hover for details) and matches by mode
  - personal bests and a full match history
  - a filter by game mode

### Game modes

| Mode | What it is |
| --- | --- |
| **Arena Tag** (version 1) | Team Tag, Free-for-All or Zone Control against bots |
| **Lone Wolf** (version 2) | Just you against waves of aimbots, with one life |
| **Bot Rush** | 30 seconds: tag as many aimbots as you can |
| **Online** | Host a lobby or join a friend's by their player ID |

In Lone Wolf and Bot Rush:

| | You | Aimbots |
| --- | --- | --- |
| Vest | 100 HP | 150 HP |
| Magazine | 8 shots | 3 shots |
| Reload | 2 s (`R`, or automatic when empty) | 4 s |
| Aim | yours | perfect: they never miss |

- **Headshots:** a headshot does **50** damage and a body hit does **25**.
- **Bot warning:** a bot shows a red lock-on line for 0.6 s before it fires.
- **Bot Rush:** keeps 3 aimbots in the arena. If you're tagged you're back in 1.2 s, but the clock keeps running.

These numbers live in `SURV` and `RUSH` at the top of `js/game.js`.

## Controls

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` / arrows | Move |
| Mouse | Aim (top-down) / look (first person) |
| Left click (hold) | Fire laser |
| Right click or `E` (hold) | Overcharge (Arena Tag). Release to fire a piercing beam; a full charge tags in one hit |
| `Space` | **Big jump**, about 2.6 m high. In first person it lifts you over low shots |
| `Shift` / `Q` | Dash |
| `R` | Reload (Lone Wolf, Bot Rush) |
| `V` | Switch between top-down and first-person view |
| `Tab` | Scoreboard |
| `Esc` | Pause (in first person it also releases the mouse) |

## Arenas

| Arena | Style | Twist |
| --- | --- | --- |
| **Foundry**, **Prism**, **Void** | neon | mirror walls for bank shots |
| **8-BIT** | retro pixel bricks on a checkerboard | Bomberman-style grid of blocks, a few glass blocks that reflect |
| **Warzone** | crates, sandbags, concrete, sheet metal | **5 craters**: fall in and you're out. Jump or dash across, or go around. If someone shot you in the last 4 s before you fell, they get the tag (**PIT PUSH**) |
| **Frostbite** | snow and ice | the floor is **slippery** and ice walls reflect lasers |
| **Orbital** | space station under a starfield | **low gravity**: floaty jumps, about 1.1 s in the air |

Bots path around craters and won't dash into them, but they can still get knocked in. Arena layouts, themes and physics live in `js/maps.js`.

## Characters

Every operator is a classic Roblox-style **noob**:

- **Look:** a yellow blocky head with the smiley face, yellow arms, a blue shirt and green pants.
- **Team colour:** a glowing laser-tag vest in your team's colour over the shirt.
- **Animation:** the legs walk, both arms hold the gun, and noobs flail when they fall into a crater.

The head sits exactly on the headshot hitbox.

**Settings → Head glow:**

- **On (default):** heads glow in the team colour, so headshots are easier to line up.
- **Off:** plain yellow heads, for a pro experience.

It only changes how heads look on your screen, so each player picks their own, even online.

## Weapons

Pick a gun on the setup screen or in the online lobby. It only changes the look and sound; damage is the same.

- **VK-47 rifle:** cartoon AK-47 style, with a wooden stock and handguard and a curved banana magazine.
- **P9 pistol:** a compact sidearm with slide and grip.

Both are drawn cel-shaded with black outlines and a neon strip in your team colour, in first person, on other players and in the top-down view. Bots carry a mix of both.

## First person

Pick **CAMERA → FIRST PERSON** on the setup screen or in the lobby, or press `V` in a match.

- **Shots travel in 3D.** A headshot means hitting the glowing head; aim too high and you miss, too low and you hit the floor. Jumping lifts your whole hitbox.
- **Lock-on warnings:** in Lone Wolf and Bot Rush, red arcs around the crosshair point to bots locking onto you.
- **Each player picks their own view online.** Your camera decides how your own shots travel.

The 3D view uses [Three.js](https://threejs.org) r128, included in `vendor/three/`.

## Online play

1. One player clicks **HOST A LOBBY** on the dashboard and shares the **Lobby ID** shown (their player ID).
2. Friends type that ID into **JOIN**. Dashes, spaces and capitals don't matter.
3. The host picks the mode (Team Tag, Free-for-All or Zone Control), arena, length and bots to fill, can swap players between teams, and presses **START MATCH**. Up to 12 operators can play.

How it works:

- **Direct connections:** players connect peer to peer over WebRTC using [PeerJS](https://peerjs.com), included in `vendor/peerjs/`. You don't need your own server.
- **Matchmaking:** by default, players find each other through the free public PeerJS server.
- **Running your own matchmaking server:** to use your own, run `npm i peer && npx peerjs --port 9000` and set `peer` in `js/config.js`. For a quick test you can also add `?peer=host:port/` to the URL.
- **Who runs the match:** the host's browser runs the match, bots included. Guests send their movement and trigger about 30 times a second and get the match state about 20 times a second.

Limits:

- **Strict networks:** a few very strict networks (some offices and schools, some mobile carriers) block direct WebRTC connections. Those need a TURN relay, which this project doesn't include.
- **Trust:** guests' positions are trusted, within speed limits. That's fine among friends, but it isn't cheat-proof.

## Turning on Google sign-in

Google sign-in needs a free OAuth Client ID that belongs to whoever hosts the game:

1. Open [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials).
2. Choose **Create credentials → OAuth client ID → Web application**.
3. Under **Authorized JavaScript origins**, add every address you serve the game from, e.g. `http://localhost:8000` or `https://<you>.github.io`.
4. Paste the client ID into `googleClientId` in `js/config.js`.

Until then the login page explains that Google sign-in isn't set up and offers guest play.

Your player ID comes from your Google account, so it's the same on every device you sign in on. Your stats, though, are saved in each browser separately. There is no game server, so the Google token is only used to read your name and picture and to derive that ID; it isn't verified by a backend. Stats and match history are stored per player ID in the browser's local storage.

## Features

- **3 arenas** with **mirror walls** that reflect lasers, so you can bank shots around corners.
- **Laser heat, overcharge, dash and a big jump.**
- **Power-ups:** Rapid Fire, Overshield, Ricochet and Haste.
- **Bots** find their way around walls, strafe, dodge (with dashes and jumps), grab power-ups and fight over the zone. There are 4 skill levels.
- **Announcer and HUD:** multi-tags, streaks, Bank Shot, Revenge and more; heat, ammo and ability gauges; kill feed; radar; hit markers.
- **Sound:** all effects and the music are synthesized live with WebAudio.

## Structure

```
index.html         login, dashboard, lobby, setup, HUD and results markup
css/style.css      UI styling
js/config.js       Google Client ID and PeerJS server settings
js/audio.js        synthesized sound effects and music
js/maps.js         arena layouts, themes, pits, per-arena physics and map previews
js/game.js         simulation, AI, lasers, modes and top-down rendering
js/fps.js          first-person 3D renderer (Three.js), themed arenas, noob avatars and cartoon gun models
js/net.js          online lobby and match sync (PeerJS)
js/stats.js        profile and player ID, Google sign-in, match history, stats charts
js/ui.js           screens, HUD, announcer, scoreboard, results and settings
vendor/three/      Three.js r128 and its bloom passes (MIT)
vendor/peerjs/     PeerJS 1.5.5 (MIT)
```
