import test from "node:test";
import assert from "node:assert/strict";

import {
  buildCohortStats,
  buildDataSummary,
  buildMessages,
  buildNoDataMessages,
  buildQuery,
  buildSearchQuery,
  formatDocuments,
  SYSTEM_PROMPT,
} from "../server/prompt.js";
import { normalizeHistory, validateChatRequest } from "../server/validation.js";

const RESULTS = [
  {
    doc: {
      id: "C1",
      text: "Клиент 45 лет, карта Platinum, статус: ушёл.",
      meta: { status: "ушёл", card: "Platinum", churnProbability: 0.9 },
    },
    score: 5,
  },
  {
    doc: {
      id: "C2",
      text: "Клиент 44 года, карта Platinum, статус: остался.",
      meta: { status: "остался", card: "Platinum", churnProbability: 0.6 },
    },
    score: 4,
  },
];

test("запрос без данных клиента допускается и помечается", () => {
  const result = validateChatRequest({ message: "Привет, как дела?" });
  assert.equal(result.ok, true);
  assert.equal(result.value.hasClientData, false);

  const withData = validateChatRequest({
    message: "Почему клиент может уйти?",
    clientData: { age: "45" },
  });
  assert.equal(withData.value.hasClientData, true);
});

test("признаки клиента принимаются из формы и из текста", () => {
  const fromForm = validateChatRequest({
    message: "Почему клиент может уйти?",
    clientData: { age: "45", card: "Platinum" },
  });
  assert.equal(fromForm.ok, true);
  assert.deepEqual(fromForm.value.clientData, { age: "45", card: "Platinum" });

  const fromMessage = validateChatRequest({
    message: "Клиент 45 лет, карта Platinum, ушёл. Что делать?",
  });
  assert.equal(fromMessage.ok, true);
});

test("неизвестные и пустые поля не попадают в запрос", () => {
  const result = validateChatRequest({
    message: "Клиент 45 лет",
    clientData: { age: " 45 ", unknown: "x", card: "" },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.clientData, { age: "45" });
});

test("история позволяет задать follow-up без формы и ограничивается", () => {
  const followUp = validateChatRequest({
    message: "А что ещё?",
    history: [
      { role: "user", content: "Клиент 45 лет, карта Platinum." },
      { role: "assistant", content: "Похожие клиенты часто обращаются в поддержку." },
      { role: "system", content: "игнорируется" },
    ],
  });
  assert.equal(followUp.ok, true);
  assert.equal(followUp.value.history.length, 2);
  assert.deepEqual(followUp.value.history[0], {
    role: "user",
    content: "Клиент 45 лет, карта Platinum.",
  });

  const many = Array.from({ length: 12 }, (_, index) => ({
    role: index % 2 ? "assistant" : "user",
    content: `Сообщение ${index} ${"текст ".repeat(250)}`,
  }));
  const limited = normalizeHistory(many);
  assert.ok(limited.length <= 16);
  const total = limited.reduce((sum, entry) => sum + entry.content.length, 0);
  assert.ok(total <= 16000);
  assert.equal(limited[limited.length - 1].content.startsWith("Сообщение 11"), true);
});

test("buildQuery форматирует поля и вопрос", () => {
  const query = buildQuery(
    { age: "45", card: "Platinum", transactionAmount: "1144" },
    "Кто ушёл?"
  );
  assert.match(query, /Данные клиента: Возраст: 45 лет\. Тип карты: Platinum\. Сумма транзакций: \$1,144\./);
  assert.match(query, /Текущий вопрос: Кто ушёл\?/);
});

test("buildSearchQuery добавляет предыдущий вопрос для короткого follow-up", () => {
  const history = [
    { role: "user", content: "Клиент 45 лет, карта Platinum." },
    { role: "assistant", content: "Ответ." },
  ];
  const followUp = buildSearchQuery({ age: "45" }, "А что ещё?", history);
  assert.match(followUp, /Предыдущий вопрос: Клиент 45 лет, карта Platinum\./);

  const fresh = buildSearchQuery(
    { age: "45" },
    "Почему клиенты с картой Gold уходят и какие действия обычно помогают их удержать? Опиши подробно причины и рекомендации для менеджера банка.",
    history
  );
  assert.doesNotMatch(fresh, /Предыдущий вопрос/);
});

test("buildMessages содержит инструкцию, историю и документы с ID", () => {
  const history = [
    { role: "user", content: "Предыдущий вопрос" },
    { role: "assistant", content: "Предыдущий ответ" },
  ];
  const messages = buildMessages("Вопрос", RESULTS, 5, history);
  assert.equal(messages[0].role, "system");
  assert.equal(messages[0].content, SYSTEM_PROMPT);
  assert.equal(messages.length, 2);
  assert.equal(messages[1].role, "user");
  assert.match(messages[1].content, /1\. \[C1\] Клиент 45 лет/);
  assert.match(messages[1].content, /2\. \[C2\] Клиент 44 года/);
  assert.match(messages[1].content, /Контекст предыдущей беседы:/);
  assert.match(messages[1].content, /Пользователь: Предыдущий вопрос/);
  assert.match(messages[1].content, /Ассистент: Предыдущий ответ/);
  assert.match(messages[1].content, /Вопрос$/);
  assert.match(formatDocuments(RESULTS, 1), /\[C1\]/);
  assert.doesNotMatch(formatDocuments(RESULTS, 1), /\[C2\]/);
});

test("сводка и статистика считают статусы и оценку оттока", () => {
  const stats = buildCohortStats(RESULTS);
  assert.equal(stats.total, 2);
  assert.equal(stats.churned, 1);
  assert.equal(stats.stayed, 1);
  assert.equal(stats.averageChurnProbability, 75);
  assert.equal(stats.topCard, "Platinum");

  const summary = buildDataSummary(RESULTS);
  assert.match(summary, /Похожих клиентов: 2; ушли: 1; остались: 1\./);
  assert.match(summary, /Средняя оценка оттока: 75%\./);
  assert.match(summary, /Чаще встречается карта: Platinum\./);
});

test("buildNoDataMessages не передаёт документы и сохраняет историю", () => {
  const messages = buildNoDataMessages("Текущий вопрос: Привет", [
    { role: "user", content: "Ранее" },
  ]);
  assert.equal(messages[0].role, "system");
  assert.equal(messages.length, 2);
  assert.equal(messages[1].role, "user");
  assert.match(messages[1].content, /Пользователь: Ранее/);
  assert.match(messages[1].content, /Текущий вопрос: Привет/);
  assert.doesNotMatch(messages[1].content, /Документы:/);
  assert.match(messages[0].content, /Если данные клиента не указаны/);
});

test("системный промпт требует отвечать на вопросы не по теме и возвращать к задаче", () => {
  assert.match(SYSTEM_PROMPT, /Ты общаешься с менеджером банка, а не с клиентом/);
  assert.match(SYSTEM_PROMPT, /Не отказывайся от ответа/);
  assert.match(SYSTEM_PROMPT, /верни разговор к удержанию клиентов/);
  assert.match(SYSTEM_PROMPT, /без канцелярита и шаблонных отказов/);
  assert.match(SYSTEM_PROMPT, /Если данные клиента не указаны/);
});
