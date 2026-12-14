import { readFileSync, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { gzipSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { validateChatRequest } from "./validation.js";
import {
  buildCohortStats,
  buildDataSummary,
  buildMessages,
  buildNoDataMessages,
  buildQuery,
  buildSearchQuery,
} from "./prompt.js";
import { buildCitations } from "./citations.js";
import { createCache } from "./cache.js";
import { createRateLimiter } from "./rate-limit.js";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

const TEXT_EXTENSIONS = new Set([".html", ".css", ".js", ".json", ".svg", ".txt", ".map"]);

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  response.end(body);
}

function sendText(response, status, text) {
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(text),
  });
  response.end(text);
}

function readJsonBody(request, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;

    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });

    request.on("end", () => {
      if (tooLarge) {
        const error = new Error("Слишком большое тело запроса");
        error.status = 413;
        reject(error);
        return;
      }
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text.trim()) {
        const error = new Error("Пустое тело запроса");
        error.status = 400;
        reject(error);
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        const error = new Error("Некорректный JSON");
        error.status = 400;
        reject(error);
      }
    });

    request.on("error", reject);
  });
}

function serveStatic(request, response, pathname, appDir) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("Allow", "GET, HEAD");
    sendText(response, 405, "Метод не поддерживается");
    return;
  }

  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    sendText(response, 400, "Некорректный путь");
    return;
  }

  if (decoded === "/" || decoded === "/app" || decoded === "/app/") {
    decoded = "/index.html";
  } else if (decoded.startsWith("/app/")) {
    decoded = decoded.slice(4);
  }

  const relative = decoded.replace(/^\/+/, "");
  if (!relative) {
    sendText(response, 404, "Не найдено");
    return;
  }

  const fullPath = resolve(appDir, relative);
  if (fullPath !== appDir && !fullPath.startsWith(appDir + sep)) {
    sendText(response, 404, "Не найдено");
    return;
  }

  let stats;
  try {
    stats = statSync(fullPath);
  } catch {
    sendText(response, 404, "Не найдено");
    return;
  }
  if (!stats.isFile()) {
    sendText(response, 404, "Не найдено");
    return;
  }

  const extension = extname(fullPath).toLowerCase();
  const headers = {
    ...SECURITY_HEADERS,
    "Content-Type": MIME[extension] || "application/octet-stream",
    "Cache-Control": "no-cache",
  };

  let body;
  try {
    body = readFileSync(fullPath);
  } catch {
    sendText(response, 500, "Не удалось прочитать файл");
    return;
  }

  const acceptsGzip = /\bgzip\b/i.test(request.headers["accept-encoding"] || "");
  if (acceptsGzip && TEXT_EXTENSIONS.has(extension) && body.length > 1024) {
    body = gzipSync(body);
    headers["Content-Encoding"] = "gzip";
    headers["Vary"] = "Accept-Encoding";
  }

  headers["Content-Length"] = body.length;
  response.writeHead(200, headers);
  if (request.method === "HEAD") response.end();
  else response.end(body);
}

export function createApp({ config, provider, searchService }) {
  const appDir = resolve(config.root, "app");
  const cache = createCache({ ttlMs: config.cacheTtlMs });
  const rateLimiter = createRateLimiter({
    perMinute: config.rateLimitPerMin,
    dailyLimit: config.dailyLlmLimit,
  });

  async function handleChat(request, response, requestId) {
    let body;
    try {
      body = await readJsonBody(request, config.maxBodyBytes);
    } catch (error) {
      if (error.status === 413) {
        sendJson(response, 413, {
          requestId,
          error: { code: "payload_too_large", message: "Запрос слишком большой." },
        });
      } else {
        sendJson(response, 400, {
          requestId,
          error: { code: "invalid_request", message: "Некорректный JSON в теле запроса." },
        });
      }
      return;
    }

    const validation = validateChatRequest(body);
    if (!validation.ok) {
      sendJson(response, 400, { requestId, error: validation.error });
      return;
    }

    const { message, clientData, history, hasClientData } = validation.value;
    const ip = request.socket.remoteAddress || "unknown";
    const perIp = rateLimiter.allow(ip);
    if (!perIp.ok) {
      sendJson(response, 429, {
        requestId,
        error: { code: perIp.code, message: perIp.message },
      });
      return;
    }

    const query = buildQuery(clientData, message);
    const llmInfo = { provider: provider.name, model: provider.model || null };
    let results = [];

    if (hasClientData) {
      const searchQuery = buildSearchQuery(clientData, message, history);
      results = searchService.search(searchQuery, config.topK);
      if (!results.length) {
        sendJson(response, 200, {
          requestId,
          answer: null,
          sources: [],
          prompt: query,
          notice: {
            code: "no_results",
            message: "Похожих клиентов не найдено. Попробуйте изменить формулировку.",
          },
          summary: "",
          cohort: null,
          citations: [],
          needsClientData: false,
          llm: { ok: true, ...llmInfo },
          cached: false,
        });
        return;
      }
    }

    const summary = results.length ? buildDataSummary(results) : "";
    const cohort = results.length ? buildCohortStats(results) : null;
    const cacheKey = results.length
      ? cache.key([query, history, provider.name, provider.model || ""])
      : null;
    if (cacheKey) {
      const cached = cache.get(cacheKey);
      if (cached) {
        sendJson(response, 200, { ...cached, requestId, cached: true });
        return;
      }
    }

    const daily = rateLimiter.takeDaily();
    if (!daily.ok) {
      sendJson(response, 429, {
        requestId,
        error: { code: daily.code, message: daily.message },
      });
      return;
    }

    const messages = results.length
      ? buildMessages(query, results, config.maxDocuments, history)
      : buildNoDataMessages(query, history);
    try {
      const result = await provider.chat(messages, {
        maxTokens: config.maxTokens,
        temperature: config.temperature,
      });
      const citations = buildCitations(result.answer, results);
      const payload = {
        requestId,
        answer: result.answer,
        sources: results,
        prompt: query,
        summary,
        cohort,
        citations,
        needsClientData: !hasClientData,
        llm: { ok: true, ...llmInfo },
        cached: false,
      };
      if (cacheKey) {
        cache.set(cacheKey, {
          answer: payload.answer,
          sources: payload.sources,
          prompt: payload.prompt,
          summary: payload.summary,
          cohort: payload.cohort,
          citations: payload.citations,
          needsClientData: payload.needsClientData,
          llm: payload.llm,
        });
      }
      sendJson(response, 200, payload);
    } catch (error) {
      console.error(`[${requestId}] Ошибка LLM: ${error.code || "unknown"} — ${error.message}`);
      sendJson(response, 200, {
        requestId,
        answer: null,
        sources: results,
        prompt: query,
        summary,
        cohort,
        citations: [],
        needsClientData: !hasClientData,
        llm: {
          ok: false,
          ...llmInfo,
          error: {
            code: error.code || "llm_error",
            message: "Не удалось сформировать ответ, попробуйте позже.",
          },
        },
        cached: false,
      });
    }
  }

  function handler(request, response) {
    const startedAt = Date.now();
    const requestId = randomUUID();
    let pathname = "/";
    try {
      pathname = new URL(request.url, `http://${request.headers.host || "localhost"}`).pathname;
    } catch {
      pathname = "/";
    }

    response.setHeader("X-Request-Id", requestId);
    response.on("finish", () => {
      console.log(
        JSON.stringify({
          time: new Date().toISOString(),
          requestId,
          method: request.method,
          path: pathname,
          status: response.statusCode,
          durationMs: Date.now() - startedAt,
        })
      );
    });

    if (pathname === "/api/health") {
      if (request.method !== "GET") {
        response.setHeader("Allow", "GET");
        sendJson(response, 405, {
          requestId,
          error: { code: "method_not_allowed", message: "Метод не поддерживается." },
        });
        return;
      }
      sendJson(response, 200, {
        status: "ok",
        corpus: searchService.corpusSize,
        indexReady: true,
        provider: provider.name,
        model: provider.model || null,
        uptimeSec: Math.round(process.uptime()),
      });
      return;
    }

    if (pathname === "/api/chat") {
      if (request.method !== "POST") {
        response.setHeader("Allow", "POST");
        sendJson(response, 405, {
          requestId,
          error: { code: "method_not_allowed", message: "Метод не поддерживается." },
        });
        return;
      }
      handleChat(request, response, requestId).catch((error) => {
        console.error(`[${requestId}] ${error.stack || error.message}`);
        if (!response.headersSent) {
          sendJson(response, 500, {
            requestId,
            error: { code: "server_error", message: "Внутренняя ошибка сервера." },
          });
        } else {
          response.end();
        }
      });
      return;
    }

    if (pathname.startsWith("/api/")) {
      sendJson(response, 404, {
        requestId,
        error: { code: "not_found", message: "Не найдено." },
      });
      return;
    }

    serveStatic(request, response, pathname, appDir);
  }

  return { handler, cache, rateLimiter };
}
