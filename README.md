# Bitfront: Citadel

A fast, Krunker-style multiplayer browser FPS built with [three.js](https://threejs.org/) and WebSockets.

- **Map: Citadel**, an original two-site tactical layout: A and B sites, Mid courtyard, A Main / B Long, rafters, two spawns, and callouts shown on the HUD.
- **Movement:** bunny hopping, air strafing, crouch and slide.
- **Classes:** Rifle, Sniper (with scope), SMG, Shotgun.
- **Game rules:** free-for-all, first to 30 kills or the most kills in 6 minutes wins. Respawns, spawn protection, health regen, killfeed, scoreboard (Tab), chat (Enter), minimap.
- **Real multiplayer:** up to 12 players per match. When a public match fills up, a new one opens automatically.
- **Private matches:** click *Create private match* (with or without bots) and share the invite link or room code with friends.
- **Smooth netcode:** other players are interpolated between server snapshots, hits are lag-compensated (the server rewinds targets to what the shooter saw), and shots through walls or fake hits are rejected. Ping is shown in the HUD and on the scoreboard.
- **Directional sound:** gunshots and enemy footsteps are panned left/right so you can hear where people are.
- **Bots** fill public lobbies when fewer than 6 people are playing.
- **Offline practice:** if no server is reachable (e.g. GitHub Pages or `?offline`), the game runs the match in your browser against bots.

## Run locally
```bash
npm install
npm start          # http://localhost:3000
```
Open it in two browser tabs to play against yourself. `GET /stats` shows how many players are online.

## Deploy on Render (multiplayer)
1. Render dashboard → **New +** → **Web Service** → pick this repo.
2. Runtime **Node**, Build Command `npm install`, Start Command `npm start`, plan **Free**.
3. Deploy. Share the `onrender.com` link with friends.

(`render.yaml` is included, so **New + → Blueprint** also works.) A **Static Site** deploy works too, but only in offline/bots mode.

## Controls
`WASD` move · `Space` jump (hold to bunny hop) · `Shift`/`C` crouch, slide while running · `LMB` shoot · `RMB` aim · `R` reload · `Tab` scores · `Enter` chat · `Esc` menu

## Files
| File | What it does |
|---|---|
| `index.html` | Menu, HUD and styles |
| `client.js` | Rendering, input, movement, shooting, effects, sound |
| `shared/map.js` | The Citadel map grid, collision boxes, raycasts |
| `shared/config.js` | Weapon classes, player physics |
| `shared/sim.js` | Match logic, hit validation, bots (runs on the server or in the browser) |
| `server.js` | Node HTTP + WebSocket server |
