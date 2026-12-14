// Сохранение истории чатов в localStorage браузера.
// Формат намеренно отделён от UI: его можно тестировать в Node.

export const STORAGE_KEY = "bank-assistant:state:v1";

const STORAGE_VERSION = 1;
const MAX_STORED_CHATS = 20;
const MAX_STORED_MESSAGES = 40;
const MAX_STORED_CHARS = 1_500_000;
const MAX_RESULTS = 10;

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sanitizeClientData(value) {
  if (!isPlainObject(value)) return {};
  const result = {};
  for (const key of Object.keys(value)) {
    if (typeof value[key] !== "string") continue;
    const trimmed = value[key].trim();
    if (!trimmed) continue;
    result[key] = trimmed.slice(0, 200);
  }
  return result;
}

function sanitizeMeta(value) {
  if (!isPlainObject(value)) return {};
  const result = {};
  for (const [key, raw] of Object.entries(value)) {
    if (
      raw === null ||
      typeof raw === "string" ||
      typeof raw === "number" ||
      typeof raw === "boolean"
    ) {
      result[key] = raw;
    }
  }
  return result;
}

function sanitizeResults(value) {
  if (!Array.isArray(value)) return [];
  const result = [];
  for (const item of value.slice(0, MAX_RESULTS)) {
    if (!isPlainObject(item) || !isPlainObject(item.doc)) continue;
    const doc = item.doc;
    if (typeof doc.id !== "string" || !doc.id) continue;
    const score = Number(item.score);
    result.push({
      doc: {
        id: doc.id.slice(0, 100),
        text: typeof doc.text === "string" ? doc.text : "",
        meta: sanitizeMeta(doc.meta),
      },
      score: Number.isFinite(score) ? score : 0,
    });
  }
  return result;
}

function sanitizeCitations(value) {
  if (!Array.isArray(value)) return [];
  const result = [];
  for (const item of value.slice(0, 50)) {
    if (!isPlainObject(item) || typeof item.id !== "string") continue;
    result.push({
      id: item.id.toUpperCase().slice(0, 100),
      valid: Boolean(item.valid),
    });
  }
  return result;
}

function sanitizeMessage(message) {
  if (!isPlainObject(message)) return null;
  if (message.role !== "user" && message.role !== "assistant") return null;

  const text = typeof message.text === "string" ? message.text : "";
  if (!text.trim()) return null;
  if (message.role === "assistant" && text.trim() === "Формируется ответ…") return null;
  if (message.role === "user") return { role: "user", text };

  return {
    role: "assistant",
    text,
    results: sanitizeResults(message.results),
    prompt: typeof message.prompt === "string" ? message.prompt : "",
    summary: typeof message.summary === "string" ? message.summary : "",
    citations: sanitizeCitations(message.citations),
    llmError: Boolean(message.llmError),
    question: typeof message.question === "string" ? message.question : "",
    clientData: sanitizeClientData(message.clientData),
  };
}

export function sanitizeChat(chat) {
  if (!isPlainObject(chat)) return null;
  const id =
    typeof chat.id === "string" && chat.id.trim()
      ? chat.id.trim().slice(0, 100)
      : `chat-${Date.now()}-${Math.random()}`;
  const messages = Array.isArray(chat.messages)
    ? chat.messages
        .map(sanitizeMessage)
        .filter(Boolean)
        .slice(-MAX_STORED_MESSAGES)
    : [];

  return {
    id,
    title:
      typeof chat.title === "string" && chat.title.trim()
        ? chat.title.trim().slice(0, 200)
        : "Новый запрос",
    clientData: sanitizeClientData(chat.clientData),
    formMode: chat.formMode === "detailed" ? "detailed" : "basic",
    messages,
  };
}

export function buildStoredState({ chats = [], activeChatId = null } = {}) {
  const prepared = [];
  const seen = new Set();
  for (const rawChat of Array.isArray(chats) ? chats : []) {
    const chat = sanitizeChat(rawChat);
    if (!chat || seen.has(chat.id)) continue;
    seen.add(chat.id);
    prepared.push(chat);
  }

  let activeId =
    typeof activeChatId === "string" && seen.has(activeChatId) ? activeChatId : null;
  if (!activeId) activeId = prepared[0] ? prepared[0].id : null;

  let storedChats = prepared.slice(0, MAX_STORED_CHATS);
  if (activeId && !storedChats.some((chat) => chat.id === activeId)) {
    const active = prepared.find((chat) => chat.id === activeId);
    if (active) storedChats = [active, ...storedChats.slice(0, MAX_STORED_CHATS - 1)];
  }

  return { version: STORAGE_VERSION, activeChatId: activeId, chats: storedChats };
}

export function parseState(raw) {
  if (typeof raw !== "string" || !raw) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    !isPlainObject(parsed) ||
    parsed.version !== STORAGE_VERSION ||
    !Array.isArray(parsed.chats)
  ) {
    return null;
  }
  const stored = buildStoredState({
    chats: parsed.chats,
    activeChatId: parsed.activeChatId,
  });
  return { activeChatId: stored.activeChatId, chats: stored.chats };
}

export function loadStoredState(storage) {
  if (!storage) return null;
  try {
    return parseState(storage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

export function saveStoredState(storage, state = {}) {
  if (!storage) return { saved: false, reason: "unavailable" };

  const stored = buildStoredState(state);
  const chats = stored.chats;
  const activeId = stored.activeChatId;
  const serialize = () => JSON.stringify({ ...stored, chats });

  const dropOldestNonActive = () => {
    for (let index = chats.length - 1; index >= 0; index -= 1) {
      if (chats[index].id !== activeId) {
        chats.splice(index, 1);
        return true;
      }
    }
    return false;
  };

  const trimActiveMessages = () => {
    const target = chats.find((chat) => chat.id === activeId) || chats[0];
    if (!target || target.messages.length <= 2) return false;
    const keep = Math.max(2, Math.floor(target.messages.length / 2));
    target.messages = target.messages.slice(-keep);
    return true;
  };

  let serialized = serialize();
  while (serialized.length > MAX_STORED_CHARS && dropOldestNonActive()) {
    serialized = serialize();
  }
  while (serialized.length > MAX_STORED_CHARS && trimActiveMessages()) {
    serialized = serialize();
  }

  const write = () => {
    try {
      storage.setItem(STORAGE_KEY, serialized);
      return { saved: true };
    } catch (error) {
      return { saved: false, error };
    }
  };

  let result = write();
  while (!result.saved && dropOldestNonActive()) {
    serialized = serialize();
    result = write();
  }
  while (!result.saved && trimActiveMessages()) {
    serialized = serialize();
    result = write();
  }

  return result.saved ? { saved: true } : { saved: false, reason: "quota" };
}
