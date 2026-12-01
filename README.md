# LASERZ — Neon Arena Tag

A fast first-person laser tag arena shooter that runs in the browser. You play against bots or with friends online. There is no build step.

## Play

**Play online:** https://luffytitan568-dev.github.io/Laserz-Game/ (GitHub Pages, once it's switched on, see [Publishing](#publishing-on-github-pages)).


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
| **Lone Wolf** (version 2) | Just you against waves of aimbots, with 3 lives |
| **Bot Rush** | 30 seconds: tag as many aimbots as you can |
| **Online** | Host a lobby or join a friend's by their player ID |

In Lone Wolf and Bot Rush:

| | You | Aimbots |
| --- | --- | --- |
| Vest | 100 HP | 150 HP |
| Lives | **3** | one each |
| Magazine | your gun's (24 for the VK-47 and P9, 50 for the crystal rifle) | 3 shots |
| Reload | your gun's (`R`, or automatic when empty) | 4 s |
| Aim | yours | depends on the aimbot level (see below) |

- **Headshots:** a headshot does **50** damage and a body hit does **25**, the same as in every other mode.
- **3 lives:** the HUD shows your lives as hearts above your vest bar. In Lone Wolf you're back 2 s after losing a life, and the wave carries on. In Bot Rush you're back in 1.2 s, but the clock keeps running. Lose all 3 and the run ends.
- **Bot warning:** a bot shows a red lock-on line before it fires.
- **Aimbots aim like real players:** their crosshair trails you by their reaction time, so they shoot where you were a moment ago and never lead a moving target. Every shot also has some spread, which grows on long bursts, while the bot is moving, right after it gets hit, and when you dash or jump. Far shots miss more, because the spread is an angle.
- **Shake them off:** dashing or jumping while a bot is still locking on can break its lock, so it has to start over.
- **Bot Rush:** keeps 3 aimbots in the arena.

### Aimbot levels

Pick the level on the setup screen. New players start on **Noob**.

| Level | Reaction | Lock-on | Shots that hit you (standing still / strafing / strafing and jumping) | Aimed at the head | Time between shots | Dash or jump breaks a lock |
| --- | --- | --- | --- | --- | --- | --- |
| **Noob**: for beginners learning the game | 0.4 s | 1.0 s | about 29% / 16% / 12% | 5% | 0.7 s | 80% |
| **Pro**: a fair fight | 0.27 s | 0.6 s | about 47% / 30% / 19% | 15% | 0.5 s | 50% |
| **Elite**: for experts | 0.18 s | 0.45 s | about 66% / 22% / 25% | 25% | 0.4 s | 30% |

The hit rates were measured in simulated Lone Wolf matches.

All levels keep 150 HP, 3 shots and a 4 s reload. Noob bots also wobble more when aiming and rarely dodge.

These numbers live in `SURV`, `AIMBOT_LEVELS` and `RUSH` at the top of `js/game.js`.

## Controls

| Default key | Also | Action |
| --- | --- | --- |
| `W` `A` `S` `D` / arrows | | Move |
| Mouse | | Look around and aim (click the game to capture the mouse) |
| Left click (hold) | | Fire / slash with the knife |
| **`Z`** | `Space` | **Jump**: big jump, about 2.6 m high. It lifts you over low shots |
| **`X`** | `Shift`, `Q` | **Dash** |
| **`C`** (hold) | right click, `E` | **Super charge**: hold to charge, release to fire (see below) |
| `R` | | Reload |
| `1` | mouse wheel | Gun |
| **`3`** | `2`, mouse wheel | **Knife** |
| **`M`** | | **Map**: full-screen arena map showing you, your team and every opponent / bot (press again or `Esc` to close; the match keeps running) |
| `Tab` | | Scoreboard |
| `Esc` | | Pause and release the mouse |

**Change the keys in Settings → Key binds.** Click an ability and press a new key.

- **Taken keys:** picking a key another ability already uses swaps the two.
- **Locked keys:** movement keys, `Esc`, `Tab` and `Enter` stay as they are.
- **Labels follow your binds:** the ability boxes on the HUD always show the key bound to each ability.

### Super charge

Hold the super charge key (**C**) and your laser charges up for about 0.85 s. You move at about half speed while charging. Release to fire a thick beam that **goes through every enemy in a line** and does **extra damage**, depending on how long you charged (you need at least a quarter charge to fire):

| Mode | Normal shot | Super charge (quarter → full) |
| --- | --- | --- |
| Arena Tag / Online | 25 | **51 → 100**: a full charge tags out a full-health player in one hit |
| Lone Wolf / Bot Rush | 25 body, 50 head | **38 → 75** to the body, **75 → 150** to the head: a full-charge headshot takes out a 150 HP aimbot in one go |

- **Bounces:** it bounces off **every wall**, not only mirrors (up to 4 times), so you can bank it around corners.
- **Splash:** enemies within about 2.75 m (110 px) of someone it hits take **splash damage**. That's half the hit's damage right next to them, down to a quarter at the edge. Splash **can't tag anyone out**: it always leaves them on at least 1 HP. Only a direct hit finishes someone.
- **Kick:** it pushes you back a little.

After firing it needs **4 seconds** to recharge, shown on the ability box.

## Arenas

**Time of day:** pick **NIGHT** or **MORNING** under the arena list on the setup screen; the host picks it in the online lobby. Morning swaps the dark night for a sunrise sky, bright sunlight and a light haze; each arena keeps its own style. The demo match behind the menu switches too, so you get a preview.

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

You carry a **gun** (`1`) and a **knife** (`3`, or `2`). The ammo panel at the bottom of the screen shows the weapon in your hand, rounds left out of the magazine, reload progress, and which slot is active.

| Weapon | Magazine | Reload | Fire rate | Damage |
| --- | --- | --- | --- | --- |
| **VK-47 rifle** (cartoon AK-47) | 24 | 2.0 s | 6–7 shots/s | 25 |
| **P9 pistol** | 24 | 1.2 s | 5–6 shots/s | 25 |
| **PRISM crystal rifle** (unlocks at 40 tags) | 50 | 2.4 s | a 5-shot burst per click, about 3 bursts/s | 20 per shot |
| **INFERNO minigun** (unlocks at 750 tags) | 120 | 3.2 s | a 10-shot burst per click, about 2 bursts/s | 12 per shot |
| **Knife** | unlimited | 0.5 s between slashes | 2 slashes/s | 50 |

- **Same rules in every mode:** guns work the same in Arena Tag, Lone Wolf, Bot Rush and online. **Headshots do double damage** everywhere, so a VK-47 or P9 headshot does 50. Super charge splash and crystal pickups apply in every mode too. Aimbots in Lone Wolf and Bot Rush still hold 3 shots and reload in 4 s.
- **PRISM crystal rifle:** a bigger "Crystal Fury" style gun: a dark purple-black frame overgrown with purple and blue crystal shards, with a spiky cluster on top, a glowing diamond on each side, shards along the barrel, a crystal magazine, a crystal fin for a stock and a crystal spear tip. Each click fires a quick burst of 5 shots (each strays a little). It's locked until you've tagged 40 times in total, in any mode, which is also when you reach the Operative rank. The setup screen shows your progress, and you get a notice when you unlock it.
- **INFERNO minigun:** a fire-themed six-barrel minigun with a black-and-red housing painted with flames, a carry handle, a big ammo drum, and a front handle. You hold it with **both hands**. Its shots burn orange and trail embers. While you fire, the barrels spin up, glow red-hot and spit fire from the muzzle. It's locked until you've tagged **750** times in total.
  - **Heavy:** you move at **75%** speed while it's out (not while you hold the knife).
  - **Super charge, INFERNO ×5:** fires **5 fire super charges at once** from the barrels, in a narrow fan. Each one **ricochets off every wall** (up to 14 bounces, far past normal range) until it hits a player or bot, for 60% of normal super charge damage. A fire blast bursts from the muzzle and every bounce flares.
  - **The catch:** after a bounce, a ricochet can come back and **hit you**. That does no damage, but you're **burned for 5 s** and move at half of your minigun speed (37.5% of normal). Flames rise off you, the screen glows orange, and you see **BURNED · SLOWED**.
  - Bots don't use it. When a player has one, bots go to the strongest tier, the same as for VOID weapons (see below). The numbers are `WEAPONS.minigun` at the top of `js/game.js`.
- **Thicker lasers for players:** real players' shots (yours and other people's online) are drawn thicker and hit a wider area: 8 px (about 20 cm) extra around the body and 4 px extra around the head. Bots don't get this, since they already aim for you. It's `PLAYER_BEAM_R` in `CFG` at the top of `js/game.js`.
- **Reloading:** guns reload automatically when empty, or press `R`. Your gun keeps reloading while you hold the knife.
- **Knife:** a short-range slash in front of you. You move 15% faster with it out, and it doesn't show you on the enemy radar.
- **Crystals (power-ups):** picking up any crystal restores your vest to full, fills your magazine and makes super charge ready to fire, on top of its own effect. Rapid also gives infinite ammo for 8 s.

### Skins

Each weapon (VK-47, P9 and knife) can wear a skin, picked separately in **SKINS** on the setup screen. Skins **unlock at 100 total tags**; until then the setup screen shows your progress, and you get a notice when they unlock. Other players see your skins online.

| Skin | Look | Effect |
| --- | --- | --- |
| **VOID** | black faceted metal with glowing purple edges. The rifle has the "Void Requiem" void-eye ring, curved blade stock and spikes; the pistol has a glowing slot; the knife has a big glowing violet blade | VOID VK-47 and P9 hold **35 rounds** and fire **4 shots per click**. Each VOID weapon also turns the super charge key (`C`) into a special move (below) |

VOID special moves:

| Weapon | Move | What it does | Cooldown |
| --- | --- | --- | --- |
| **VK-47** | **Void** | your super charge opens a void where it lands. For about 2 s it sucks in enemies within **20 m**, pulling hard, and deals 80 damage per second. Tags show **VOIDED** | 3 s |
| **P9** | **Gravity Crush** | press `C` with the pistol out: every enemy within **20 m** is pinned to the floor for **4 s** (a new crush can catch them again as soon as it's off cooldown). They can't move, jump or dash, though they can still aim and shoot. A purple dome bursts out and pinned players get crushed down with a spinning ring at their feet. If you're pinned, the screen turns purple and shows **GRAVITY LOCKED** | 3 s |
| **Knife → Void Katana** | **Void Slash** | the VOID knife becomes a **katana** with a glowing void blade and aura. It has **no normal slashes**, and it **blocks laser shots coming at you from the front** (within about 60° of where you face) while it's out. Its ammo is its ability: **4 slashes**. Each press of `C` (or right click) starts a quick **draw**: your noob hands pull the katana back to your hip as if into a sheath while void energy spirals into the blade and the aura blazes up. Then, 0.3 s later, a fast draw-slash sends **2 void cuts at once**, crossing in an X, across the whole map. They go through walls, which take no damage. **Every enemy** takes 20 damage, and anyone on a cut line takes 70 (it doesn't stack). Tags show **SLICED**. The ammo panel shows the slashes left | 1.25 s between slashes; 3 s reload after the 4th |

When any VOID move goes off, the whole 3D view flashes inverted, then drains to **black and white** for about a second before the colour bleeds back. The ability box on the HUD shows which move `C` will do right now. All the numbers are in `SKINS.void` at the top of `js/game.js`. 40 px is about 1 m, and the arenas are about 60 by 40 m.

Bots carry a mix of guns: about 1 in 4 Arena Tag bots has the crystal rifle, with a 20-round magazine.

### Bots scale with your loadout

Bots get stronger based on what the real players in the match carry. The strongest loadout sets the level for every bot. A **BOTS POWERED UP** banner shows at the start when they're boosted.

| Strongest loadout | Bots |
| --- | --- |
| Standard guns | normal |
| PRISM crystal rifle | tighter aim, faster reactions and lock-ons, fire a little faster, aim at the head a bit more, 15% more HP |
| Any **VOID** skin, or the **INFERNO minigun** | really strong: half the spread, much faster reactions and fire rate, rarely lose their lock, aim at the head far more, 60% more HP |

**Online VOID cooldowns:** in an online match with 2 or more real players, every VOID cooldown is **3× longer** (the VK-47 void, Gravity Crush, and the katana's slash and reload). A toast says so at the start. The ability boxes on the HUD count down the seconds left on every cooldown (dash, super charge and VOID moves). The numbers are `BOT_BOOST` and `VOID_ONLINE_CD` in `js/game.js`.

Pick your gun on the setup screen or in the online lobby. The guns and the knife are drawn cel-shaded with black outlines and a neon strip in your team colour. 

## First person

LASERZ is played in first person only. The menus show a 3D chase camera following the demo match behind them.

- **Shots travel in 3D.** A headshot means hitting the glowing head; aim too high and you miss, too low and you hit the floor. Jumping lifts your whole hitbox.
- **Lock-on warnings:** in Lone Wolf and Bot Rush, red arcs around the crosshair point to bots locking onto you.

- **Raw mouse input:** while the mouse is captured, turning uses raw mouse movement (no OS acceleration) where the browser supports it, so the view moves 1:1 with your hand.
- **Walking feel:** the head bob follows your footsteps and eases in and out. The camera leans slightly into strafes and dips when you land. The gun lags a touch behind fast turns. Other players' legs step in the direction they're actually moving.
- **Auto quality:** if the frame rate drops below about 50 FPS, the game renders at a lower resolution (down to 60%). If that isn't enough, it turns the glow off for that session and tells you; switch **Bloom & Glow** back on in Settings to undo it. The glow itself is blurred at half resolution. Turn on **Show FPS** in Settings to see your frame rate.

If your browser can't start WebGL, the game tells you how to turn on hardware acceleration instead of starting. The 3D view uses [Three.js](https://threejs.org) r128, included in `vendor/three/`.

### If your cursor shows up in a match

The game captures your mouse (pointer lock) so the crosshair can follow it. The browser releases it when you press `Esc`, and also when something else takes focus: a notification, a game or chat overlay, a touchpad gesture, or the Windows key. When that happens, the match pauses, or shows **CLICK TO AIM** if it can't capture the mouse. The camera never turns while the mouse is free, so your cursor and the crosshair can't drift apart. Click the game, or press any key, to capture the mouse again. Clicks always shoot, even if the browser refuses to capture the mouse. In that case the cursor turns into a crosshair and you aim by moving the mouse over the game.

## Online play

Arena Tag (Team Tag, Free-for-All, Zone Control) can be played online with other people and bots together.

**Quick Match** (dashboard, or **QUICK MATCH ONLINE** on the Arena Tag setup screen):

- **If there's an open public game:** you join it, even mid-match, and take over one of its bots.
- **If there isn't:** you start a public game right away with 7 bots, using the mode, arena, skill and length from your Arena Tag setup. Anyone else who presses Quick Match drops into your game in place of a bot.

**With friends:**

1. One player clicks **HOST A LOBBY** on the dashboard, or **HOST WITH FRIENDS** on the Arena Tag setup screen to use that setup. They share the **Lobby ID** shown (their player ID).
2. Friends type that ID into **JOIN**. Dashes, spaces and capitals don't matter.
3. The host picks the mode, arena, length, bot skill and bots to fill, can swap players between teams, and presses **START MATCH**. Up to 12 operators can play.

**Joining a running match:** a player who joins after the match has started takes over a bot, on the team with fewer real players. If they leave, a bot takes their place again, so the teams stay even. A match with no bots left is full until it ends.

How it works:

- **Direct connections:** players connect peer to peer over WebRTC using [PeerJS](https://peerjs.com), included in `vendor/peerjs/`. You don't need your own server.
- **Matchmaking:** by default, players find each other through the free public PeerJS server.
- **Running your own matchmaking server:** to use your own, run `npm i peer && npx peerjs --port 9000` and set `peer` in `js/config.js`. For a quick test you can also add `?peer=host:port/` to the URL.
- **Public games:** Quick Match uses a few fixed public lobby IDs (`laserz-pub-0` to `laserz-pub-5`) on the matchmaking server, so there's no game server to run.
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

**Your data is kept safe automatically.** Every save is also copied to a second store in the browser (IndexedDB). If the browser ever clears the main store, the game puts the copy back at startup and you stay signed in with all your stats. The game also asks the browser to keep its storage persistent so it isn't cleared to free up space. You only get signed out when you press the sign-out button. Clearing all your browsing data for the site removes both copies, though.

Your player ID comes from your Google account, so it's the same on every device you sign in on. Your stats, though, are saved in each browser separately. There is no game server, so the Google token is only used to read your name and picture and to derive that ID; it isn't verified by a backend. Stats and match history are stored per player ID in the browser's local storage.

## Features

- **3 arenas** with **mirror walls** that reflect lasers, so you can bank shots around corners.
- **Magazines, a knife, super charge, dash and a big jump**, all on rebindable keys.
- **Power-ups:** Rapid Fire, Overshield, Ricochet and Haste crystals. Every crystal also restores your vest and ammo and readies super charge.
- **Bots** find their way around walls, strafe, dodge (with dashes and jumps), grab power-ups and fight over the zone. There are 4 skill levels.
- **Bots aim like real players** in every mode. Their crosshair trails a moving target by their reaction time, and every shot has some spread, so keep moving. Against a player standing still / strafing, Arena Tag bots hit about 22% / 18% (Rookie), 31% / 19% (Veteran), 34% / 27% (Elite) and 38% / 23% (Insane). The settings live in `DIFF` at the top of `js/game.js`.
- **Announcer and HUD:** multi-tags, streaks, Bank Shot, Revenge and more; heat, ammo and ability gauges; kill feed; radar; hit markers.
- **Sound:** all effects and the music are synthesized live with WebAudio.

## Structure

```
index.html         login, dashboard, lobby, setup, HUD and results markup
css/style.css      UI styling
js/config.js       Google Client ID and PeerJS server settings
js/audio.js        synthesized sound effects and music
js/maps.js         arena layouts, themes, pits, per-arena physics and map previews
js/game.js         simulation, AI, lasers, modes, HUD and radar/map drawing
js/fps.js          first-person 3D renderer (Three.js), themed arenas, noob avatars and cartoon gun models
js/net.js          online lobby and match sync (PeerJS)
js/stats.js        profile and player ID, Google sign-in, match history, stats charts
js/ui.js           screens, HUD, announcer, scoreboard, results and settings
vendor/three/      Three.js r128 and its bloom passes (MIT)
vendor/peerjs/     PeerJS 1.5.5 (MIT)
```

## Publishing on GitHub Pages

The game is plain static files, so GitHub Pages can host it as is (`.nojekyll` makes Pages serve every file untouched).

1. Merge the game into `main`.
2. Free GitHub Pages needs a public repository: **Settings → General → Danger Zone → Change visibility → Public**.
3. **Settings → Pages → Build and deployment → Source: Deploy from a branch**, pick **`main`** and **`/ (root)`**, then **Save**.
4. After a minute or two the game is live at `https://luffytitan568-dev.github.io/Laserz-Game/`. Every push to `main` updates it.

Online play works there through the free PeerJS server. For Google sign-in, add `https://luffytitan568-dev.github.io` to the OAuth client's authorized origins (see [Turning on Google sign-in](#turning-on-google-sign-in)).
