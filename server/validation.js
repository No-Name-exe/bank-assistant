export const CLIENT_FIELDS = {
  age: { label: "Возраст", unit: "лет" },
  gender: { label: "Пол" },
  dependents: { label: "Иждивенцы" },
  education: { label: "Образование" },
  marital: { label: "Семейное положение" },
  income: { label: "Доход" },
  card: { label: "Тип карты" },
  tenure: { label: "С банком", unit: "мес" },
  products: { label: "Количество продуктов банка" },
  inactiveMonths: { label: "Месяцев без активности за год" },
  contacts: { label: "Обращений в поддержку за год" },
  transactionCount: { label: "Количество транзакций" },
  transactionAmount: { label: "Сумма транзакций", format: "currency" },
  amountChange: { label: "Изменение суммы транзакций Q4 к Q1", unit: "%" },
  countChange: { label: "Изменение числа транзакций Q4 к Q1", unit: "%" },
  creditLimit: { label: "Кредитный лимит", format: "currency" },
  revolvingBalance: { label: "Использованный кредитный лимит", format: "currency" },
  availableCredit: { label: "Доступно по кредитному лимиту", format: "currency" },
  utilization: { label: "Доля использованного кредитного лимита", unit: "%" },
};

export function formatFieldValue(key, value) {
  const field = CLIENT_FIELDS[key];
  if (!field) return String(value);

  if (field.format === "currency") {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? `$${numeric.toLocaleString("en-US")}` : String(value);
  }
  if (field.unit === "%") return `${value}%`;
  return field.unit ? `${value} ${field.unit}` : String(value);
}

export function hasClientInformation(clientData, message) {
  if (Object.values(clientData).some(Boolean)) return true;

  const customerAttribute =
    /(?:\d{2}\s*(?:лет|года|год|years?\s*old)|возраст.{0,12}\d{2})|(?:blue|silver|gold|platinum)\b|(?:доход|заработок|income).{0,30}\d|(?:женщина|мужчина|в браке|в разводе|колледж|докторская степень)/i;
  const numericFeature =
    /\d.{0,25}(?:транзакц|покуп|обращен|контакт|месяц|иждивен|продукт|кредитн.{0,12}лимит)|(?:транзакц|покуп|обращен|контакт|месяц|иждивен|продукт|кредитн.{0,12}лимит).{0,25}\d/i;
  const percentageFeature = /(?:транзакц|покуп|сумм).{0,30}\d+\s*%/i;

  return (
    customerAttribute.test(message) ||
    numericFeature.test(message) ||
    percentageFeature.test(message)
  );
}

const HISTORY_MESSAGE_LIMIT = 16;
const HISTORY_CHAR_LIMIT = 16_000;
const HISTORY_MESSAGE_CHAR_LIMIT = 4000;

export function normalizeHistory(rawHistory) {
  if (!Array.isArray(rawHistory)) return [];

  const selected = [];
  let totalChars = 0;

  // Берём самые свежие сообщения и ограничиваем объём контекста.
  for (let index = rawHistory.length - 1; index >= 0; index -= 1) {
    if (selected.length >= HISTORY_MESSAGE_LIMIT) break;
    const entry = rawHistory[index];
    if (!entry || typeof entry !== "object") continue;
    if (entry.role !== "user" && entry.role !== "assistant") continue;
    if (typeof entry.content !== "string") continue;
    let content = entry.content.trim();
    if (!content) continue;
    if (content.length > HISTORY_MESSAGE_CHAR_LIMIT) {
      content = content.slice(0, HISTORY_MESSAGE_CHAR_LIMIT);
    }
    if (totalChars + content.length > HISTORY_CHAR_LIMIT) break;
    selected.push({ role: entry.role, content });
    totalChars += content.length;
  }

  return selected.reverse();
}

function fail(code, message) {
  return { ok: false, error: { code, message } };
}

export function validateChatRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return fail("invalid_request", "Некорректный формат запроса.");
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) return fail("empty_message", "Введите вопрос.");
  if (message.length > 2000) {
    return fail("message_too_long", "Вопрос слишком длинный. Сократите его до 2000 символов.");
  }

  const history = normalizeHistory(body.history);

  const rawData =
    body.clientData && typeof body.clientData === "object" && !Array.isArray(body.clientData)
      ? body.clientData
      : {};
  const clientData = {};

  for (const key of Object.keys(CLIENT_FIELDS)) {
    const rawValue = rawData[key];
    if (rawValue === undefined || rawValue === null) continue;
    const value = typeof rawValue === "number" ? String(rawValue) : rawValue;
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (!trimmed) continue;
    if (trimmed.length > 100) {
      return fail("invalid_client_data", "Слишком длинное значение в данных клиента.");
    }
    clientData[key] = trimmed;
  }

  const hasClientData =
    hasClientInformation(clientData, message)
    || history.some((entry) => hasClientInformation({}, entry.content));

  return { ok: true, value: { message, clientData, history, hasClientData } };
}
