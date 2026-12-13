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
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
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

async function handleProgress(request, env) {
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
}

async function handleQuizzes(request, env, url) {
  const path = url.pathname;
  const pathId = path.startsWith("/api/quizzes/")
    ? decodeURIComponent(path.slice("/api/quizzes/".length))
    : null;
  const quizId = pathId || url.searchParams.get("id");

  if (request.method === "GET") {
    if (quizId) {
      const row = await env.DB.prepare(
        "SELECT id, title, source, difficulty, scope_type, scope_label, question_count, data, created_at, updated_at FROM quizzes WHERE id = ?"
      )
        .bind(quizId)
        .first();
      if (!row) {
        return jsonResponse(request, { error: "Quiz not found" }, 404);
      }
      try {
        const parsed = JSON.parse(row.data);
        return jsonResponse(request, {
          ...parsed,
          lessonId: parsed.lessonId || row.id,
          source: row.source,
          difficulty: row.difficulty,
          scopeType: row.scope_type,
          scopeLabel: row.scope_label,
          createdAt: row.created_at,
        });
      } catch {
        return jsonResponse(request, { error: "Corrupted quiz data" }, 500);
      }
    }

    const sourceFilter = url.searchParams.get("source");
    const stmt = sourceFilter
      ? env.DB.prepare(
          "SELECT id, title, source, difficulty, scope_type, scope_label, question_count, created_at, updated_at FROM quizzes WHERE source = ? ORDER BY created_at DESC"
        ).bind(sourceFilter)
      : env.DB.prepare(
          "SELECT id, title, source, difficulty, scope_type, scope_label, question_count, created_at, updated_at FROM quizzes ORDER BY created_at DESC"
        );
    const { results } = await stmt.all();
    const quizzes = (results || []).map((r) => ({
      id: r.id,
      title: r.title,
      source: r.source,
      difficulty: r.difficulty,
      scopeType: r.scope_type,
      scopeLabel: r.scope_label,
      questionCount: r.question_count,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
    return jsonResponse(request, { quizzes });
  }

  if (request.method === "POST") {
    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse(request, { error: "Invalid JSON payload" }, 400);
    }

    const quizObj = payload.quiz || payload;
    const id = String(payload.id || quizObj.lessonId || "").trim();
    const title = String(payload.title || quizObj.title || "").trim();
    const questions = Array.isArray(quizObj.questions) ? quizObj.questions : [];
    if (!id || !title || questions.length === 0) {
      return jsonResponse(request, { error: "Missing id, title, or questions" }, 400);
    }

    const source = String(payload.source || "ai");
    const difficulty = payload.difficulty ? String(payload.difficulty) : null;
    const scopeType = payload.scopeType ? String(payload.scopeType) : null;
    const scopeLabel = payload.scopeLabel ? String(payload.scopeLabel) : null;
    const now = new Date().toISOString();

    const storedPayload = {
      lessonId: id,
      quizId: quizObj.quizId ?? null,
      title,
      description: quizObj.description || "",
      passPercent: typeof quizObj.passPercent === "number" ? quizObj.passPercent : 70,
      questions,
    };

    await env.DB.prepare(
      `INSERT INTO quizzes (id, title, source, difficulty, scope_type, scope_label, question_count, data, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         source = excluded.source,
         difficulty = excluded.difficulty,
         scope_type = excluded.scope_type,
         scope_label = excluded.scope_label,
         question_count = excluded.question_count,
         data = excluded.data,
         updated_at = excluded.updated_at`
    )
      .bind(
        id,
        title,
        source,
        difficulty,
        scopeType,
        scopeLabel,
        questions.length,
        JSON.stringify(storedPayload),
        now,
        now
      )
      .run();

    return jsonResponse(request, {
      status: "ok",
      quiz: {
        id,
        title,
        source,
        difficulty,
        scopeType,
        scopeLabel,
        questionCount: questions.length,
        createdAt: now,
        updatedAt: now,
      },
      data: storedPayload,
    });
  }

  if (request.method === "DELETE") {
    if (!quizId) {
      return jsonResponse(request, { error: "Missing quiz id" }, 400);
    }
    await env.DB.prepare("DELETE FROM quizzes WHERE id = ?").bind(quizId).run();
    return jsonResponse(request, { status: "ok", deletedId: quizId });
  }

  return jsonResponse(request, { error: "Method not allowed" }, 405);
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    if (
      path !== "/" &&
      path !== "/api/progress" &&
      path !== "/api/quizzes" &&
      !path.startsWith("/api/quizzes/")
    ) {
      return jsonResponse(request, { error: "Not found" }, 404);
    }

    if (!isAuthorized(request, env)) {
      return jsonResponse(request, { error: "Unauthorized" }, 401);
    }

    if (path === "/" || path === "/api/progress") {
      return handleProgress(request, env);
    }

    if (path === "/api/quizzes" || path.startsWith("/api/quizzes/")) {
      return handleQuizzes(request, env, url);
    }

    return jsonResponse(request, { error: "Not found" }, 404);
  },
};
