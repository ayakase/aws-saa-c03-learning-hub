const DEFAULT_PROGRESS = {
  completed: {},
  positions: {},
  notes: {},
  quizResults: {},
  lastWatched: null,
  playbackRate: 1.0,
  autoAdvance: true,
  subtitleLanguage: "vi",
};

const ALLOWED_KEYS = [
  "completed",
  "positions",
  "notes",
  "quizResults",
  "lastWatched",
  "playbackRate",
  "autoAdvance",
  "subtitleLanguage",
];

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Auth-Code",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function jsonResponse(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders(request),
    },
  });
}

function isAuthorized(request, env) {
  const expected = env.AUTH_CODE;
  if (!expected) return true;

  const authHeader = request.headers.get("Authorization") || "";
  if (authHeader.startsWith("Bearer ") && authHeader.slice(7).trim() === expected) {
    return true;
  }

  const xAuth = request.headers.get("X-Auth-Code");
  if (xAuth && xAuth.trim() === expected) {
    return true;
  }

  const url = new URL(request.url);
  const queryAuth = url.searchParams.get("auth");
  if (queryAuth && queryAuth === expected) {
    return true;
  }

  return false;
}

async function loadProgress(env) {
  const row = await env.DB.prepare("SELECT data FROM progress WHERE id = ?")
    .bind("default")
    .first();
  if (row && row.data) {
    try {
      return { ...DEFAULT_PROGRESS, ...JSON.parse(row.data) };
    } catch (e) {
      console.error("Failed to parse stored progress:", e);
    }
  }
  return { ...DEFAULT_PROGRESS };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    if (url.pathname !== "/" && url.pathname !== "/api/progress") {
      return jsonResponse(request, { error: "Not found" }, 404);
    }

    if (!isAuthorized(request, env)) {
      return jsonResponse(request, { error: "Unauthorized" }, 401);
    }

    if (request.method === "GET") {
      const data = await loadProgress(env);
      return jsonResponse(request, data);
    }

    if (request.method === "POST") {
      let payload;
      try {
        payload = await request.json();
      } catch {
        return jsonResponse(request, { error: "Invalid JSON payload" }, 400);
      }

      const current = await loadProgress(env);
      for (const key of ALLOWED_KEYS) {
        if (key in payload) {
          current[key] = payload[key];
        }
      }

      const now = new Date().toISOString();
      await env.DB.prepare(
        "INSERT INTO progress (id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at"
      )
        .bind("default", JSON.stringify(current), now)
        .run();

      return jsonResponse(request, { status: "ok", progress: current });
    }

    return jsonResponse(request, { error: "Method not allowed" }, 405);
  },
};
