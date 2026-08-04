import { MatchRoom, type Env } from "./MatchRoom.js";

export { MatchRoom };

/**
 * Routing:
 *   POST /api/match/:id/start   -> start (or restart) playback in that room
 *   GET  /api/match/:id/ws      -> spectator WebSocket
 *   everything else             -> static assets (the client)
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/api\/match\/([A-Za-z0-9_-]+)\/(start|ws)$/);

    if (m) {
      const matchId = m[1]!;
      const action = m[2]!;
      const stub = env.MATCH_ROOM.getByName(matchId);

      if (action === "start") {
        // Inject the matchId so the DO can rebuild the deterministic setup.
        const body = await request.json().catch(() => ({}));
        const seed = typeof (body as any).seed === "number" ? (body as any).seed : Math.floor(Math.random() * 1e9);
        const forward = new Request(new URL("/start", url).toString(), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ matchId, seed }),
        });
        return stub.fetch(forward);
      }

      // WebSocket upgrade: pass the request straight through.
      return stub.fetch(request);
    }

    // Static client.
    return env.ASSETS.fetch(request);
  },
};
