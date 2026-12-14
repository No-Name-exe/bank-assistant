// Генерация отчёта: HTML-страница с печатными стилями.
// В окне печати браузера пользователь выбирает «Сохранить как PDF» —
// это не требует внешних библиотек и корректно печатает кириллицу.

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

function formatProbability(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? `${Math.round(numeric * 100)}%` : "—";
}

function formatScore(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric.toFixed(2) : "—";
}

export function buildReportHtml({
  createdAt = new Date().toLocaleString("ru-RU"),
  clientFacts = [],
  question = "",
  answer = "",
  summary = "",
  results = [],
} = {}) {
  const facts = clientFacts.length
    ? `<ul class="facts">${clientFacts
        .map((fact) => `<li>${escapeHtml(fact)}</li>`)
        .join("")}</ul>`
    : `<p class="muted">Данные клиента не указаны.</p>`;

  const sourceRows = results
    .map(({ doc, score }) => {
      const meta = doc.meta || {};
      return `<tr>
        <td class="source-id">${escapeHtml(doc.id)}</td>
        <td>${escapeHtml(meta.status || "—")}</td>
        <td>${formatProbability(meta.churnProbability)}</td>
        <td>${formatScore(score)}</td>
        <td>${escapeHtml(doc.text || "")}</td>
      </tr>`;
    })
    .join("");

  const sources = results.length
    ? `<table>
        <thead>
          <tr><th>ID</th><th>Статус</th><th>Оценка оттока</th><th>BM25</th><th>Описание</th></tr>
        </thead>
        <tbody>${sourceRows}</tbody>
      </table>`
    : `<p class="muted">Источники не найдены.</p>`;

  const block = (title, text) =>
    text
      ? `<h2>${escapeHtml(title)}</h2><div class="block">${escapeHtml(text)}</div>`
      : "";

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Отчёт по клиенту — Помощник по удержанию клиентов</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px;
      background: #f5f6f8;
      color: #20242c;
      font-family: "Segoe UI", Arial, sans-serif;
      font-size: 13px;
      line-height: 1.5;
    }
    .page {
      max-width: 900px;
      margin: 0 auto;
      padding: 32px;
      background: #fff;
      border-radius: 12px;
    }
    h1 { margin: 0 0 4px; font-size: 22px; }
    h2 { margin: 22px 0 8px; font-size: 14px; }
    .meta { margin: 0 0 18px; color: #717985; font-size: 12px; }
    .muted { color: #717985; }
    .toolbar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
      margin-bottom: 18px;
      padding: 10px 12px;
      border: 1px solid #c9d9ff;
      border-radius: 8px;
      background: #eef4ff;
    }
    .toolbar button {
      padding: 8px 12px;
      border: 0;
      border-radius: 8px;
      background: #2357d6;
      color: #fff;
      font: inherit;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .toolbar button:hover { background: #1747be; }
    .hint {
      font-size: 12px;
    }
    .facts { margin: 0; padding-left: 20px; }
    .block {
      padding: 11px 13px;
      border: 1px solid #e5e8ed;
      border-radius: 8px;
      background: #fbfcfe;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
    th, td {
      padding: 6px 7px;
      border: 1px solid #e5e8ed;
      text-align: left;
      vertical-align: top;
    }
    th { background: #f1f4f8; }
    .source-id { font-weight: 700; white-space: nowrap; }
    .note { margin-top: 20px; color: #717985; font-size: 11px; }
    @media print {
      @page { size: A4; margin: 14mm; }
      body { padding: 0; background: #fff; font-size: 11px; }
      .page { max-width: none; padding: 0; }
      .toolbar { display: none; }
      h1 { font-size: 19px; }
      h2 { font-size: 12px; }
      table { font-size: 9px; }
      tr, .block { page-break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="page">
    <h1>Отчёт по клиенту</h1>
    <p class="meta">Помощник по удержанию клиентов · ${escapeHtml(createdAt)}</p>
    <div class="toolbar">
      <button id="print-report" type="button">Печать / Сохранить в PDF</button>
      <span class="hint">
        В окне печати выберите «Сохранить как PDF» или принтер «Microsoft Print to PDF».
        Также можно нажать Ctrl+P.
      </span>
    </div>
    <h2>Данные клиента</h2>
    ${facts}
    ${block("Вопрос", question)}
    ${block("Ответ", answer)}
    ${summary ? `<h2>Сводка по данным</h2><div class="block">${escapeHtml(summary)}</div>` : ""}
    <h2>Источники BM25</h2>
    ${sources}
    <p class="note">
      Ответ сформирован моделью GigaChat на основе найденных случаев и требует проверки менеджером.
      Источники — описания клиентов из датасета Credit Card Customers.
    </p>
  </div>
</body>
</html>`;
}

export function openReportWindow(report) {
  const reportWindow = window.open("", "_blank");
  if (!reportWindow) return false;

  reportWindow.document.open();
  reportWindow.document.write(buildReportHtml(report));
  reportWindow.document.close();
  reportWindow.focus();

  const printButton = reportWindow.document.getElementById("print-report");
  if (printButton) {
    printButton.addEventListener("click", () => {
      try {
        reportWindow.print();
      } catch {
        // Пользователь сможет нажать Ctrl+P в окне отчёта.
      }
    });
  }
  return true;
}
