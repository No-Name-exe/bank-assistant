import test from "node:test";
import assert from "node:assert/strict";

import { buildReportHtml } from "../app/report.js";

test("отчёт содержит данные клиента, ответ, сводку и источники", () => {
  const html = buildReportHtml({
    clientFacts: ["Возраст: 45 лет", "Тип карты: Platinum"],
    question: "Почему клиент может уйти?",
    answer: "Причина — обращения в поддержку [C1].",
    summary: "Похожих клиентов: 2; ушли: 1; остались: 1.",
    results: [
      {
        doc: {
          id: "C1",
          text: "Клиент 45 лет, статус: ушёл.",
          meta: { status: "ушёл", churnProbability: 0.9 },
        },
        score: 12.34,
      },
    ],
  });

  assert.match(html, /Отчёт по клиенту/);
  assert.match(html, /Возраст: 45 лет/);
  assert.match(html, /Почему клиент может уйти\?/);
  assert.match(html, /Причина — обращения в поддержку \[C1\]/);
  assert.match(html, /Похожих клиентов: 2; ушли: 1; остались: 1\./);
  assert.match(html, /C1/);
  assert.match(html, /12\.34/);
  assert.match(html, /@media print/);
  assert.match(html, /id="print-report"/);
});

test("отчёт экранирует HTML в пользовательских данных", () => {
  const html = buildReportHtml({
    clientFacts: ["<b>поле</b>"],
    question: "<script>alert(1)</script>",
    answer: "Ответ <img src=x onerror=alert(1)>",
    summary: "",
    results: [],
  });
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /&lt;b&gt;поле&lt;\/b&gt;/);
});
