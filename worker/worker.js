import { DurableObject } from "cloudflare:workers";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};
const MAX_PLAYERS = 10;
const TEAM_SIZE = 5;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === "/health") {
      return Response.json({ ok: true, service: "raven-platforms-multiplayer", mode: "5v5-queen-workers", maxPlayers: MAX_PLAYERS, teamSize: TEAM_SIZE }, { headers: CORS });
    }
    if (url.pathname !== "/room") return new Response("Raven Platforms multiplayer");
    if (request.headers.get("Upgrade") !== "websocket") return new Response("WebSocket upgrade required", { status: 426 });
    const room = (url.searchParams.get("room") || "main").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "main";
    return env.ROOMS.getByName(room).fetch(request);
  }
};

export class RavenRoom extends DurableObject {
  getPlayers() {
    return this.ctx.getWebSockets()
      .filter(socket => socket.readyState !== WebSocket.CLOSED)
      .map(socket => {
        try { return { socket, player: socket.deserializeAttachment() }; }
        catch { return null; }
      })
      .filter(entry => entry && entry.player?.id)
      .sort((a, b) => a.player.joinedAt - b.player.joinedAt);
  }

  teamCount(team, exceptId = null) {
    return this.getPlayers().filter(entry => entry.player.team === team && entry.player.id !== exceptId).length;
  }

  syncRoster() {
    const entries = this.getPlayers();
    const queenAssigned = { ravens: false, falcons: false };
    const players = entries.map(({ socket, player }) => {
      const role = queenAssigned[player.team] ? "worker" : "queen";
      queenAssigned[player.team] = true;
      const updated = { ...player, role };
      socket.serializeAttachment(updated);
      return updated;
    });
    for (const entry of entries) {
      try {
        entry.socket.send(JSON.stringify({
          type: "roster",
          id: entry.player.id,
          players,
          playerCount: players.length,
          maxPlayers: MAX_PLAYERS,
          serverTime: Date.now()
        }));
      } catch {}
    }
    return players;
  }

  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("WebSocket upgrade required", { status: 426 });
    const active = this.getPlayers();
    if (active.length >= MAX_PLAYERS) return new Response("Server full: maximum 10 players.", { status: 503, headers: CORS });

    const counts = {
      ravens: active.filter(entry => entry.player.team === "ravens").length,
      falcons: active.filter(entry => entry.player.team === "falcons").length
    };
    const team = counts.ravens <= counts.falcons ? "ravens" : "falcons";
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const id = crypto.randomUUID();
    const player = {
      id,
      name: team === "ravens" ? "Raven" : "Falcon",
      team,
      role: counts[team] === 0 ? "queen" : "worker",
      x: team === "ravens" ? 90 : 1155,
      y: 590,
      face: team === "ravens" ? 1 : -1,
      attack: false,
      crouch: false,
      blocking: false,
      alive: true,
      joinedAt: Date.now() * 100 + active.length,
      updatedAt: Date.now()
    };
    server.serializeAttachment(player);
    this.ctx.acceptWebSocket(server);
    const priorPlayers = active.map(entry => entry.player);
    server.send(JSON.stringify({ type: "welcome", id, player, players: priorPlayers, playerCount: priorPlayers.length + 1, maxPlayers: MAX_PLAYERS, serverTime: Date.now() }));
    this.syncRoster();
    this.broadcast({ type: "join", player: this.getPlayers().find(entry => entry.player.id === id)?.player || player, playerCount: active.length + 1, maxPlayers: MAX_PLAYERS, serverTime: Date.now() }, server);
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, message) {
    if (typeof message !== "string" || message.length > 1024) {
      ws.close(1009, "Message too large");
      return;
    }
    let packet;
    try { packet = JSON.parse(message); } catch { return; }
    if (!packet || typeof packet !== "object") return;
    if (packet.type === "ping") {
      ws.send(JSON.stringify({ type: "pong", serverTime: Date.now() }));
      return;
    }
    if (packet.type !== "state") return;

    const old = ws.deserializeAttachment();
    if (!old?.id) return;
    const requestedTeam = packet.team === "falcons" ? "falcons" : "ravens";
    let team = old.team;
    if (requestedTeam !== old.team && this.teamCount(requestedTeam, old.id) < TEAM_SIZE) team = requestedTeam;
    const bounded = (value, fallback, min, max) => Number.isFinite(Number(value)) ? Math.max(min, Math.min(max, Number(value))) : fallback;
    const player = {
      ...old,
      name: team === "ravens" ? "Raven" : "Falcon",
      team,
      x: bounded(packet.x, old.x, 0, 1246),
      y: bounded(packet.y, old.y, 0, 666),
      face: Number(packet.face) < 0 ? -1 : 1,
      attack: packet.attack === true,
      crouch: packet.crouch === true,
      blocking: packet.blocking === true,
      alive: packet.alive !== false,
      updatedAt: Date.now()
    };
    ws.serializeAttachment(player);
    if (team !== old.team) this.syncRoster();
    const role = ws.deserializeAttachment()?.role || player.role;
    this.broadcast({ type: "state", player: { ...player, role }, serverTime: Date.now() }, ws);
  }

  webSocketClose(ws) {
    const player = ws.deserializeAttachment();
    if (player?.id) {
      this.broadcast({ type: "leave", id: player.id, serverTime: Date.now() });
      this.syncRoster();
    }
  }

  webSocketError(ws) {
    const player = ws.deserializeAttachment();
    if (player?.id) {
      this.broadcast({ type: "leave", id: player.id, serverTime: Date.now() });
      this.syncRoster();
    }
  }

  broadcast(packet, except = null) {
    const data = JSON.stringify(packet);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket !== except && socket.readyState === WebSocket.OPEN) {
        try { socket.send(data); } catch {}
      }
    }
  }
}
