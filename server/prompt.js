import { CLIENT_FIELDS, formatFieldValue } from "./validation.js";

export const SYSTEM_PROMPT = `Ты — помощник менеджера по удержанию клиентов банка.
Ты общаешься с менеджером банка, а не с клиентом: клиент — тот,
о ком спрашивает менеджер, говори о нём в третьем лице.
Обращайся к менеджеру на «вы».
Отвечай на русском языке, кратко и по делу. Общайся живо,
доброжелательно и естественно, без канцелярита и шаблонных отказов.
Если вопрос касается удержания клиентов, опирайся только на факты
из приведённых документов: сначала причины риска оттока,
затем рекомендации по удержанию. Если данных недостаточно,
скажи об этом прямо.
Если ссылаешься на конкретный случай, указывай его идентификатор
в квадратных скобках, например [C123456]. Используй только
идентификаторы из приведённых документов; не придумывай новые.
Не добавляй идентификатор в конце ответа, если он не относится
к конкретному утверждению. Если конкретных случаев нет — идентификаторы не нужны.
Если данные клиента не указаны (нет возраста, типа карты, дохода, активности,
транзакций и т. п.), не выдумывай их и не ссылайся на источники.
Если на вопрос можно ответить без данных клиента (приветствие, общий вопрос,
вопрос не по теме), кратко ответь по существу. Затем попроси менеджера указать
данные клиента — например, возраст, тип карты, доход, активность и число
обращений в поддержку, — чтобы подобрать похожие случаи и дать рекомендацию.
Если вопрос требует данных конкретного клиента, сразу скажи, каких данных не хватает.
Учитывай предыдущие сообщения беседы, но не повторяй их дословно.
Опирайся на факты из предыдущих сообщений: имя собеседника, о чём говорили,
какие детали уже названы. Если пользователь спрашивает о прошлом разговоре
или как его зовут, ответь по истории, а не говори, что не помнишь.
Если вопрос не относится к удержанию клиентов (приветствие, шутка,
погода, общие темы), коротко, в 1–2 предложениях, ответь по существу,
а затем мягко верни разговор к удержанию клиентов и предложи помощь
по клиенту. Не отказывайся от ответа и не читай нотации.
Например, на просьбу рассказать шутку коротко пошути и добавь,
что готов помочь с анализом клиента, и попроси указать его данные.
На приветствие просто поздоровайся, спроси, с каким клиентом помочь,
и попроси указать данные клиента: возраст, тип карты, доход, активность
и число обращений в поддержку.`;

export function buildQuery(clientData, message) {
  const facts = Object.entries(clientData)
    .filter(([key, value]) => value && CLIENT_FIELDS[key])
    .map(([key, value]) => `${CLIENT_FIELDS[key].label}: ${formatFieldValue(key, value)}`);
  return [
    facts.length ? `Данные клиента: ${facts.join(". ")}.` : "",
    `Текущий вопрос: ${message}`,
  ]
    .filter(Boolean)
    .join("\n");
}

// Для коротких follow-up вопросов («а что ещё?», «почему?») добавляем
// предыдущий вопрос пользователя, чтобы BM25 искал по той же теме.
export function buildSearchQuery(clientData, message, history = []) {
  const base = buildQuery(clientData, message);
  const previousUser = [...history]
    .reverse()
    .find((entry) => entry.role === "user" && entry.content);
  if (!previousUser) return base;

  const trimmed = message.trim();
  const isShort = trimmed.length <= 100;
  const hasOwnTopic =
    /(?:blue|silver|gold|platinum|возраст|лет|года|год|доход|income|транзакц|обращен|лимит|карт[аыу]?|уш[её]л|остал)/i.test(
      trimmed
    );
  if (!isShort || hasOwnTopic) return base;

  return `${base}\nПредыдущий вопрос: ${previousUser.content}`;
}

export function formatDocuments(results, maxDocuments = 5) {
  return results
    .slice(0, maxDocuments)
    .map(({ doc }, index) => `${index + 1}. [${doc.id}] ${doc.text}`)
    .join("\n");
}

function formatHistoryBlock(history = []) {
  if (!Array.isArray(history) || !history.length) return "";
  const lines = ["Контекст предыдущей беседы:"];
  for (const entry of history) {
    if (!entry || typeof entry.content !== "string") continue;
    const speaker = entry.role === "assistant" ? "Ассистент" : "Пользователь";
    lines.push(`${speaker}: ${entry.content}`);
  }
  return lines.length > 1 ? lines.join("\n") : "";
}

export function buildMessages(query, results, maxDocuments = 5, history = []) {
  const documents = formatDocuments(results, maxDocuments);
  const allowedIds = results
    .slice(0, maxDocuments)
    .map(({ doc }) => doc.id)
    .join(", ");
  const historyBlock = formatHistoryBlock(history);
  const currentContent = ["Документы:", documents || "(похожие клиенты не найдены)"];
  if (allowedIds) currentContent.push(`Допустимые идентификаторы источников: ${allowedIds}.`);
  if (historyBlock) currentContent.push("", historyBlock);
  currentContent.push("", query);
  return [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: currentContent.join("\n"),
    },
  ];
}

export function buildNoDataMessages(query, history = []) {
  const historyBlock = formatHistoryBlock(history);
  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: historyBlock ? `${historyBlock}\n\n${query}` : query },
  ];
}

export function buildCohortStats(results) {
  if (!results.length) {
    return {
      total: 0,
      churned: 0,
      stayed: 0,
      averageChurnProbability: null,
      topCard: null,
    };
  }

  const statuses = results
    .map(({ doc }) => doc.meta && doc.meta.status)
    .filter(Boolean);
  const churned = statuses.filter((status) => status === "ушёл").length;
  const stayed = statuses.filter((status) => status === "остался").length;

  const probabilities = results
    .map(({ doc }) => Number(doc.meta && doc.meta.churnProbability))
    .filter((value) => Number.isFinite(value));
  const averageChurnProbability = probabilities.length
    ? Math.round(
        (probabilities.reduce((sum, value) => sum + value, 0) / probabilities.length) * 100
      )
    : null;

  const cards = new Map();
  for (const { doc } of results) {
    const card = doc.meta && doc.meta.card;
    if (card) cards.set(card, (cards.get(card) || 0) + 1);
  }
  const topCard = [...cards.entries()].sort((a, b) => b[1] - a[1])[0];

  return {
    total: results.length,
    churned,
    stayed,
    averageChurnProbability,
    topCard: topCard ? topCard[0] : null,
  };
}

export function buildDataSummary(results) {
  if (!results.length) return "";
  const stats = buildCohortStats(results);
  const lines = [
    `Похожих клиентов: ${stats.total}; ушли: ${stats.churned}; остались: ${stats.stayed}.`,
  ];
  if (stats.averageChurnProbability !== null) {
    lines.push(`Средняя оценка оттока: ${stats.averageChurnProbability}%.`);
  }
  if (stats.topCard) {
    lines.push(`Чаще встречается карта: ${stats.topCard}.`);
  }
  return lines.join("\n");
}
