# Raven Platforms

A bright, sunny 2D platform game starring a knight.

## Play
Open `index.html` in a modern browser, or enable GitHub Pages:
1. Open the repository **Settings**.
2. Choose **Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**.
4. Select branch `main` and folder `/ (root)`, then Save.
5. After GitHub publishes it, the game will be available at the Pages URL shown there.

## Controls
- A / D or Left / Right: move
- W / Up / Space: jump
- J or click: slash (one hit defeats an NPC)
- Multiplayer: open the GitHub Pages link in another browser/device; players in the same room can see each other move and swing.
- Restart button: restart the game

The game is built with plain HTML, CSS, and JavaScript; no installation is needed.


## Multiplayer
The game connects to a Cloudflare Worker using WebSockets. The Worker uses a SQLite-backed Durable Object room to coordinate player connections:
- Worker health endpoint: https://raven-platforms-multiplayer.joserafaellyjr.workers.dev/health
- Shared room: `main`

The current multiplayer prototype synchronizes player presence, position, facing, and attack animation. NPCs and wave progress are still local to each browser; shared enemy state is a later upgrade.
