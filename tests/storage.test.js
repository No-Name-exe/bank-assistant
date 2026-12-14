import test from "node:test";
import assert from "node:assert/strict";

import {
  STORAGE_KEY,
  buildStoredState,
  loadStoredState,
  parseState,
  saveStoredState,
  sanitizeChat,
} from "../app/storage.js";

const CHAT = {
  id: "chat-1",
  title: "Клиент 45 лет",
  clientData: { age: "45", card: "Platinum" },
  formMode: "detailed",
  messages: [
    { role: "user", text: "Почему клиент может уйти?" },
    {
      role: "assistant",
      text: "Причина — обращения в поддержку [C1].",
      results: [
        {
          doc: {
            id: "C1",
            text: "Клиент 45 лет, статус: ушёл.",
            meta: { status: "ушёл", churnProbability: 0.9, card: "Platinum" },
          },
          score: 8.5,
        },
      ],
      prompt: "Данные клиента: Возраст: 45 лет.",
      summary: "Похожих клиентов: 1; ушли: 1; остались: 0.",
      citations: [{ id: "C1", valid: true }],
      question: "Почему клиент может уйти?",
      clientData: { age: "45", card: "Platinum" },
    },
  ],
};

function createStorage(limit = Infinity) {
  const data = new Map();
  return {
    data,
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      if (value.length > limit) {
        const error = new Error("quota exceeded");
        error.name = "QuotaExceededError";
        throw error;
      }
      data.set(key, value);
    },
  };
}

test("состояние чатов сохраняется и полностью восстанавливается", () => {
  const storage = createStorage();
  const saved = saveStoredState(storage, { chats: [CHAT], activeChatId: "chat-1" });
  assert.equal(saved.saved, true);

  const loaded = loadStoredState(storage);
  assert.equal(loaded.activeChatId, "chat-1");
  assert.equal(loaded.chats.length, 1);
  assert.equal(loaded.chats[0].formMode, "detailed");
  assert.deepEqual(loaded.chats[0].clientData, { age: "45", card: "Platinum" });
  assert.equal(loaded.chats[0].messages.length, 2);
  assert.equal(loaded.chats[0].messages[1].summary, CHAT.messages[1].summary);
  assert.deepEqual(loaded.chats[0].messages[1].results, CHAT.messages[1].results);
  assert.deepEqual(loaded.chats[0].messages[1].citations, CHAT.messages[1].citations);
  assert.equal(loaded.chats[0].messages[1].question, CHAT.messages[1].question);
});

test("заглушка «Формируется ответ…» не попадает в хранилище", () => {
  const state = buildStoredState({
    chats: [
      {
        ...CHAT,
        messages: [
          { role: "user", text: "Вопрос" },
          { role: "assistant", text: "Формируется ответ…" },
        ],
      },
    ],
    activeChatId: "chat-1",
  });
  assert.equal(state.chats[0].messages.length, 1);
  assert.equal(state.chats[0].messages[0].text, "Вопрос");
});

test("при переполнении хранилища активный чат сохраняется", () => {
  const chats = Array.from({ length: 10 }, (_, index) => ({
    id: `chat-${index}`,
    title: `Чат ${index}`,
    clientData: {},
    messages: [{ role: "user", text: `Сообщение ${index} ${"данные ".repeat(80)}` }],
  }));
  const storage = createStorage(2200);
  const saved = saveStoredState(storage, { chats, activeChatId: "chat-0" });
  assert.equal(saved.saved, true);

  const loaded = loadStoredState(storage);
  assert.ok(loaded.chats.some((chat) => chat.id === "chat-0"));
  assert.ok(loaded.chats.length < chats.length);
  const serialized = storage.getItem(STORAGE_KEY);
  assert.ok(serialized.length <= 2200);
});

test("битое или чужое состояние не ломает загрузку", () => {
  assert.equal(parseState("not json"), null);
  assert.equal(parseState(JSON.stringify({ version: 2, chats: [] })), null);
  assert.equal(parseState(""), null);

  const storage = createStorage();
  storage.setItem(STORAGE_KEY, "{}");
  assert.equal(loadStoredState(storage), null);
  assert.equal(loadStoredState(null), null);
});

test("безопасно обрабатывает некорректные сообщения и данные", () => {
  const chat = sanitizeChat({
    id: "chat-x",
    title: "",
    clientData: { age: "45", bad: { nested: true }, empty: "  " },
    messages: [
      { role: "system", text: "нельзя" },
      { role: "user", text: "" },
      { role: "assistant", text: "Ответ", results: [{ doc: { id: 123 } }, null] },
    ],
  });
  assert.equal(chat.title, "Новый запрос");
  assert.deepEqual(chat.clientData, { age: "45" });
  assert.equal(chat.messages.length, 1);
  assert.equal(chat.messages[0].role, "assistant");
  assert.deepEqual(chat.messages[0].results, []);
});
