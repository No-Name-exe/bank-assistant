import https from "node:https";
import { randomUUID } from "node:crypto";
import { createSerialQueue } from "./queue.js";

function createError(message, code, status) {
  const error = new Error(message);
  error.code = code;
  if (status) error.status = status;
  return error;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function httpsRequest({ url, method = "GET", headers = {}, body, timeoutMs, ca }) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const options = {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || 443,
      path: target.pathname + target.search,
      method,
      headers,
      timeout: timeoutMs,
    };
    if (ca) options.ca = ca;

    const request = https.request(options, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        resolve({
          status: response.statusCode,
          headers: response.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
      response.on("error", reject);
    });

    request.on("timeout", () => {
      request.destroy(createError("Превышен таймаут запроса к GigaChat API", "llm_timeout"));
    });
    request.on("error", (error) => reject(error));
    if (body) request.write(body);
    request.end();
  });
}

export function createGigachatClient(config) {
  const queue = createSerialQueue();
  let token = null;
  let tokenExpiresAt = 0;
  let tokenPending = null;

  async function fetchToken() {
    const body = new URLSearchParams({ scope: config.scope }).toString();
    let response;
    try {
      response = await httpsRequest({
        url: config.oauthUrl,
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
          RqUID: randomUUID(),
          Authorization: `Basic ${config.authKey}`,
          "Content-Length": Buffer.byteLength(body),
        },
        body,
        timeoutMs: Math.min(config.llmTimeoutMs, 20_000),
        ca: config.ca,
      });
    } catch (error) {
      throw createError(
        `Не удалось получить токен GigaChat API: ${error.code || error.message}`,
        "oauth_network_error"
      );
    }

    if (response.status !== 200) {
      throw createError(
        `GigaChat OAuth вернул HTTP ${response.status}`,
        "oauth_failed",
        response.status
      );
    }

    const parsed = parseJson(response.body);
    if (!parsed || !parsed.access_token) {
      throw createError("GigaChat OAuth вернул некорректный ответ", "oauth_bad_response");
    }

    const now = Date.now();
    let expiresAt = now + 25 * 60 * 1000;
    const rawExpires = Number(parsed.expires_at);
    if (Number.isFinite(rawExpires) && rawExpires > 0) {
      const ms = rawExpires > 1e12 ? rawExpires : rawExpires * 1000;
      if (ms > now) expiresAt = Math.min(ms - 60_000, now + 25 * 60 * 1000);
    }
    return { token: parsed.access_token, expiresAt };
  }

  async function getToken(force = false) {
    if (!force && token && Date.now() < tokenExpiresAt) return token;
    if (!tokenPending) {
      tokenPending = fetchToken()
        .then((result) => {
          token = result.token;
          tokenExpiresAt = result.expiresAt;
          return token;
        })
        .finally(() => {
          tokenPending = null;
        });
    }
    return tokenPending;
  }

  async function sendChat(messages, { maxTokens, temperature }) {
    const payload = JSON.stringify({
      model: config.model,
      messages,
      temperature,
      max_tokens: maxTokens,
      stream: false,
    });

    const send = (accessToken) =>
      httpsRequest({
        url: `${config.apiBase}/v1/chat/completions`,
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "Content-Length": Buffer.byteLength(payload),
        },
        body: payload,
        timeoutMs: config.llmTimeoutMs,
        ca: config.ca,
      });

    let response;
    try {
      response = await send(await getToken());
    } catch (error) {
      if (error.code === "llm_timeout") throw error;
      throw createError(
        `Не удалось связаться с GigaChat API: ${error.code || error.message}`,
        "llm_network_error"
      );
    }

    if (response.status === 401) {
      try {
        response = await send(await getToken(true));
      } catch (error) {
        if (error.code === "llm_timeout") throw error;
        throw createError(
          `Не удалось связаться с GigaChat API: ${error.code || error.message}`,
          "llm_network_error"
        );
      }
    }

    if (response.status === 429) {
      throw createError("GigaChat API ограничил частоту запросов", "llm_rate_limited", 429);
    }

    if (response.status !== 200) {
      const parsed = parseJson(response.body);
      const detail = (parsed && (parsed.message || (parsed.error && parsed.error.message))) || "";
      throw createError(
        `GigaChat API вернул HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
        "llm_http_error",
        response.status
      );
    }

    const parsed = parseJson(response.body);
    if (!parsed) {
      throw createError("GigaChat API вернул некорректный JSON", "llm_bad_response");
    }

    const choice = parsed.choices && parsed.choices[0];
    if (choice && choice.finish_reason === "blacklist") {
      throw createError(
        "GigaChat API отклонил запрос по правилам контента",
        "llm_content_filtered"
      );
    }

    const answer = ((choice && choice.message && choice.message.content) || "").trim();
    if (!answer) {
      throw createError("GigaChat API вернул пустой ответ", "llm_empty_response");
    }
    return { answer, usage: parsed.usage || null };
  }

  return {
    name: "gigachat",
    model: config.model,
    chat(messages, options = {}) {
      const maxTokens = options.maxTokens || config.maxTokens;
      const temperature =
        options.temperature === undefined ? config.temperature : options.temperature;
      return queue.run(() => sendChat(messages, { maxTokens, temperature }));
    },
  };
}
