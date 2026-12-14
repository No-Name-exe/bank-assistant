import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function loadDotEnv() {
  const file = join(ROOT, ".env");
  if (!existsSync(file)) return;

  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return;
  }

  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("export ")) line = line.slice(7).trim();
    const separator = line.indexOf("=");
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadDotEnv();

function readCertificates() {
  const dir = join(ROOT, "certs");
  if (!existsSync(dir)) return "";
  let files = [];
  try {
    files = readdirSync(dir)
      .filter((name) => /\.(crt|pem|cer)$/i.test(name))
      .sort();
  } catch {
    return "";
  }

  const parts = [];
  for (const name of files) {
    try {
      const text = readFileSync(join(dir, name), "utf8");
      if (text.includes("-----BEGIN CERTIFICATE-----")) parts.push(text);
    } catch {
      // повреждённый или недоступный файл пропускаем
    }
  }
  return parts.join("\n");
}

function numberFromEnv(name, fallback) {
  if (!(name in process.env) || process.env[name] === "") return fallback;
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function loadConfig(overrides = {}) {
  const env = process.env;
  const authKey = (env.GIGACHAT_AUTH_KEY || "").trim();
  let provider = (env.LLM_PROVIDER || (authKey ? "gigachat" : "mock")).toLowerCase();
  if (provider === "gigachat" && !authKey) provider = "mock";

  return {
    root: ROOT,
    port: numberFromEnv("PORT", 8000),
    host: env.HOST || "0.0.0.0",
    topK: numberFromEnv("TOP_K", 5),
    maxDocuments: numberFromEnv("MAX_DOCUMENTS", 5),
    provider,
    model: (env.GIGACHAT_MODEL || "GigaChat-2").trim(),
    scope: (env.GIGACHAT_SCOPE || "GIGACHAT_API_PERS").trim(),
    authKey,
    oauthUrl: env.GIGACHAT_OAUTH_URL || "https://ngw.devices.sberbank.ru:9443/api/v2/oauth",
    apiBase: (env.GIGACHAT_BASE_URL || "https://api.giga.chat").replace(/\/+$/, ""),
    ca: readCertificates(),
    llmTimeoutMs: numberFromEnv("LLM_TIMEOUT_MS", 45000),
    maxTokens: numberFromEnv("LLM_MAX_TOKENS", 600),
    temperature: env.LLM_TEMPERATURE === undefined || env.LLM_TEMPERATURE === ""
      ? 0.3
      : Number(env.LLM_TEMPERATURE),
    cacheTtlMs: numberFromEnv("CACHE_TTL_MS", 24 * 60 * 60 * 1000),
    rateLimitPerMin: numberFromEnv("RATE_LIMIT_PER_MIN", 30),
    dailyLlmLimit: numberFromEnv("DAILY_LLM_LIMIT", 500),
    maxBodyBytes: numberFromEnv("MAX_BODY_BYTES", 64 * 1024),
    ...overrides,
  };
}
