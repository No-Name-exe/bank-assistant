import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

import { createSearchServiceFromDocs } from "../server/search.js";
import { createApp } from "../server/app.js";
import { loadConfig } from "../server/config.js";

const DOCS = [
  {
    id: "C1",
    text: "Клиент 45 лет, муж. Доход $60K - $80K. Карта Platinum. С банком 36 месяцев. Транзакций за год: 45. Обращений в поддержку: 3. Статус: ушёл.",
    meta: { status: "ушёл", card: "Platinum", churnProbability: 0.9 },
  },
  {
    id: "C2",
    text: "Клиент 44 года, жен. Доход $60K - $80K. Карта Platinum. С банком 34 месяца. Транзакций за год: 52. Обращений в поддержку: 2. Статус: остался.",
    meta: { status: "остался", card: "Platinum", churnProbability: 0.6 },
  },
];

const searchService = createSearchServiceFromDocs(DOCS);

function makeConfig() {
  return loadConfig({
    provider: "test",
    authKey: "",
    rateLimitPerMin: 1000,
    dailyLlmLimit: 1000,
    cacheTtlMs: 60_000,
  });
}

function startServer(provider) {
  const app = createApp({ config: makeConfig(), provider, searchService });
  const server = createServer(app.handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

async function postChat(base, body) {
  const response = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}

let providerCalls = 0;
let lastMessages = null;
const okProvider = {
  name: "test",
  model: "test-model",
  async chat(messages) {
    providerCalls += 1;
    lastMessages = messages;
    return { answer: "Тестовый ответ по документам [C1].", usage: { total_tokens: 10 } };
  },
};

const ok = await startServer(okProvider);
after(() => ok.server.close());

test("GET /api/health сообщает о корпусе и провайдере", async () => {
  const response = await fetch(`${ok.base}/api/health`);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.status, "ok");
  assert.equal(data.corpus, 2);
  assert.equal(data.provider, "test");
  assert.equal(data.indexReady, true);
});

test("POST /api/chat без данных клиента отвечает без поиска и помечает needsClientData", async () => {
  const before = providerCalls;
  const { status, data } = await postChat(ok.base, { message: "Привет, как дела?" });
  assert.equal(status, 200);
  assert.equal(data.needsClientData, true);
  assert.equal(data.answer, "Тестовый ответ по документам [C1].");
  assert.deepEqual(data.sources, []);
  assert.equal(data.summary, "");
  assert.equal(data.cohort, null);
  assert.deepEqual(data.citations, [{ id: "C1", valid: false }]);
  assert.equal(data.llm.ok, true);
  assert.ok(providerCalls > before);
  assert.equal(lastMessages.length, 2);
  assert.match(lastMessages[1].content, /Текущий вопрос: Привет, как дела\?/);
  assert.doesNotMatch(lastMessages[1].content, /Документы:/);
});

test("POST /api/chat возвращает ответ, источники, сводку и цитаты", async () => {
  const { status, data } = await postChat(ok.base, {
    message: "Почему клиент может уйти?",
    clientData: { age: "45", card: "Platinum" },
  });
  assert.equal(status, 200);
  assert.equal(data.answer, "Тестовый ответ по документам [C1].");
  assert.equal(data.llm.ok, true);
  assert.equal(data.llm.provider, "test");
  assert.ok(data.sources.length > 0);
  assert.equal(data.sources[0].doc.id, "C1");
  assert.match(data.prompt, /Данные клиента: Возраст: 45 лет\. Тип карты: Platinum\./);
  assert.match(data.summary, /Похожих клиентов: 2; ушли: 1; остались: 1\./);
  assert.deepEqual(data.cohort, {
    total: 2,
    churned: 1,
    stayed: 1,
    averageChurnProbability: 75,
    topCard: "Platinum",
  });
  assert.deepEqual(data.citations, [{ id: "C1", valid: true }]);
  assert.equal(data.needsClientData, false);
  assert.equal(data.cached, false);

  assert.equal(lastMessages[0].role, "system");
  assert.equal(lastMessages[lastMessages.length - 1].role, "user");
  assert.match(lastMessages[lastMessages.length - 1].content, /1\. \[C1\] Клиент 45 лет/);
});

test("повторный запрос берётся из кеша", async () => {
  const before = providerCalls;
  const { status, data } = await postChat(ok.base, {
    message: "Почему клиент может уйти?",
    clientData: { age: "45", card: "Platinum" },
  });
  assert.equal(status, 200);
  assert.equal(data.cached, true);
  assert.equal(providerCalls, before);
});

test("история передаётся в LLM и позволяет задать follow-up без формы", async () => {
  const before = providerCalls;
  const history = [
    { role: "user", content: "Клиент 45 лет, карта Platinum." },
    { role: "assistant", content: "Похожие клиенты уходят из-за обращений в поддержку." },
  ];
  const { status, data } = await postChat(ok.base, {
    message: "А что ещё?",
    history,
  });
  assert.equal(status, 200);
  assert.ok(providerCalls > before);
  assert.equal(lastMessages.length, 2);
  assert.equal(lastMessages[0].role, "system");
  assert.equal(lastMessages[1].role, "user");
  assert.match(lastMessages[1].content, /Контекст предыдущей беседы:/);
  assert.match(lastMessages[1].content, /Пользователь: Клиент 45 лет, карта Platinum\./);
  assert.match(lastMessages[1].content, /Ассистент: Похожие клиенты уходят/);
  assert.match(lastMessages[1].content, /Документы:/);
  assert.match(lastMessages[1].content, /Текущий вопрос: А что ещё\?/);
  assert.doesNotMatch(lastMessages[1].content, /Текущий вопрос: Текущий вопрос/);
  assert.ok(data.sources.length > 0);
});

test("POST /api/chat без результатов возвращает notice и не вызывает LLM", async () => {
  const before = providerCalls;
  const { status, data } = await postChat(ok.base, {
    message: "Клиент 99 лет",
    clientData: { age: "99" },
  });
  assert.equal(status, 200);
  assert.equal(data.notice.code, "no_results");
  assert.deepEqual(data.sources, []);
  assert.equal(data.answer, null);
  assert.equal(data.summary, "");
  assert.equal(data.cohort, null);
  assert.deepEqual(data.citations, []);
  assert.equal(data.needsClientData, false);
  assert.equal(providerCalls, before);
});

test("ошибка LLM не скрывает источники и возвращает сводку", async () => {
  const failingProvider = {
    name: "test",
    model: "test-model",
    async chat() {
      const error = new Error("LLM недоступна");
      error.code = "llm_network_error";
      throw error;
    },
  };
  const failed = await startServer(failingProvider);
  try {
    const { status, data } = await postChat(failed.base, {
      message: "Кто из похожих клиентов ушёл?",
      clientData: { age: "45", card: "Platinum" },
    });
    assert.equal(status, 200);
    assert.equal(data.llm.ok, false);
    assert.equal(data.llm.error.code, "llm_network_error");
    assert.ok(data.sources.length > 0);
    assert.match(data.summary, /Похожих клиентов: 2; ушли: 1; остались: 1\./);
    assert.equal(data.cohort.total, 2);
    assert.deepEqual(data.citations, []);
    assert.equal(data.needsClientData, false);
    assert.equal(data.answer, null);
  } finally {
    failed.server.close();
  }
});

test("статика отдаётся, а служебные файлы недоступны", async () => {
  const index = await fetch(`${ok.base}/`);
  assert.equal(index.status, 200);
  assert.match(await index.text(), /Помощник по удержанию клиентов/);

  const appPage = await fetch(`${ok.base}/app/`);
  assert.equal(appPage.status, 200);

  const script = await fetch(`${ok.base}/app.js`);
  assert.equal(script.status, 200);
  assert.match(script.headers.get("content-type") || "", /javascript/);

  const report = await fetch(`${ok.base}/report.js`);
  assert.equal(report.status, 200);

  const secret = await fetch(`${ok.base}/%2e%2e/.env`);
  assert.equal(secret.status, 404);
});
