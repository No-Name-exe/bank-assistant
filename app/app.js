import { askChat, fetchHealth } from "./api.js";
import { openReportWindow } from "./report.js";
import { loadStoredState, saveStoredState } from "./storage.js";

const $chatList = document.getElementById("chat-list");
const $chatTitle = document.getElementById("chat-title");
const $messages = document.getElementById("messages");
const $form = document.getElementById("message-form");
const $messageInput = document.getElementById("message-input");
const $send = document.getElementById("send");
const $newChat = document.getElementById("new-chat");
const $mobileNewChat = document.getElementById("mobile-new-chat");
const $mobileChatToggle = document.getElementById("mobile-chat-toggle");
const $sidebarBackdrop = document.getElementById("sidebar-backdrop");
const $app = document.querySelector(".app");
const $clientPanel = document.getElementById("client-panel");
const formModeButtons = [...document.querySelectorAll("[data-form-mode]")];
const shortLabels = [...document.querySelectorAll("[data-short-label]")];
const compactLayout = window.matchMedia("(max-width: 560px)");
const $status = document.getElementById("status");
const $clientSummary = document.getElementById("client-summary");
const $analyzeClient = document.getElementById("analyze-client");
const clientFields = [...document.querySelectorAll("[data-field]")];
const chats = [];
let activeChat = null;
let isLoading = false;
let isReady = false;
let corpusSize = 0;
let saveTimer = null;
let storageWarningShown = false;

function setStatus(text, isError = false) {
  $status.textContent = text;
  $status.classList.toggle("error", isError);
  // Дублируем в заголовок вкладки: удобно следить за загрузкой модели.
  document.title = text
    ? `${text.slice(0, 50)} — Помощник по удержанию клиентов`
    : "Помощник по удержанию клиентов";
}

function getStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function saveState() {
  const result = saveStoredState(getStorage(), {
    chats,
    activeChatId: activeChat ? activeChat.id : null,
  });
  if (!result.saved && !storageWarningShown) {
    storageWarningShown = true;
    console.warn("История чатов не сохраняется в браузере:", result.reason || "ошибка localStorage");
  }
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveState();
  }, 300);
}

function restoreState() {
  const stored = loadStoredState(getStorage());
  if (!stored || !stored.chats.length) return false;
  chats.push(...stored.chats);
  const restoredActive =
    chats.find((chat) => chat.id === stored.activeChatId) || chats[0];
  selectChat(restoredActive);
  return true;
}

function setReady(ready) {
  isReady = ready;
  $send.disabled = !ready || isLoading;
  $messageInput.disabled = !ready;
  $newChat.disabled = !ready;
  $mobileNewChat.disabled = !ready;
  if ($analyzeClient) $analyzeClient.disabled = !ready || isLoading;
}

function closeChatMenu() {
  $app.classList.remove("chat-menu-open");
  $sidebarBackdrop.hidden = true;
  $mobileChatToggle.setAttribute("aria-expanded", "false");
}

function toggleChatMenu() {
  const isOpen = $app.classList.toggle("chat-menu-open");
  $sidebarBackdrop.hidden = !isOpen;
  $mobileChatToggle.setAttribute("aria-expanded", String(isOpen));
}

function setFormMode(mode) {
  const isDetailed = mode === "detailed" && !compactLayout.matches;
  $clientPanel.classList.toggle("show-advanced", isDetailed);
  for (const button of formModeButtons) {
    const isActive = button.dataset.formMode === (isDetailed ? "detailed" : "basic");
    button.classList.toggle("active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  }
  if (activeChat) {
    activeChat.formMode = isDetailed ? "detailed" : "basic";
    saveState();
  }
}

function updateFieldLabels() {
  for (const label of shortLabels) {
    const fullLabel = label.dataset.fullLabel;
    label.textContent = compactLayout.matches ? label.dataset.shortLabel : fullLabel;
    label.title = compactLayout.matches ? fullLabel : "";
  }
  if (compactLayout.matches) setFormMode("basic");
}

function readClientData() {
  return Object.fromEntries(clientFields.map((field) => [
    field.dataset.field,
    field.value.trim(),
  ]));
}

function formatFieldValue(field, value) {
  if (field.dataset.format === "currency") {
    return `$${Number(value).toLocaleString("en-US")}`;
  }
  if (field.dataset.unit === "%") return `${value}%`;
  return `${value}${field.dataset.unit ? ` ${field.dataset.unit}` : ""}`;
}

function updateClientSummary() {
  const filledFields = clientFields.filter((field) => field.value.trim());
  const preferredSummaryFields = ["age", "income", "card", "transactionCount", "contacts"];
  const orderedFields = [...filledFields].sort((left, right) => {
    const leftPriority = preferredSummaryFields.indexOf(left.dataset.field);
    const rightPriority = preferredSummaryFields.indexOf(right.dataset.field);
    return (leftPriority < 0 ? preferredSummaryFields.length : leftPriority)
      - (rightPriority < 0 ? preferredSummaryFields.length : rightPriority);
  });
  const previewFields = orderedFields.slice(0, 4).map((field) => (
    `${field.dataset.summaryLabel}: ${formatFieldValue(field, field.value.trim())}`
  ));
  const remainingCount = filledFields.length - previewFields.length;
  if (remainingCount > 0) previewFields.push(`+${remainingCount}`);
  $clientSummary.textContent = previewFields.join(" · ") || "Данные не указаны";
  $clientSummary.title = filledFields.length
    ? filledFields.map((field) => `${field.dataset.promptLabel}: ${formatFieldValue(field, field.value.trim())}`).join(" · ")
    : "Данные не указаны";
}

function renderChatList() {
  $chatList.replaceChildren();
  for (const chat of chats) {
    const entry = document.createElement("div");
    entry.className = "chat-entry";
    const button = document.createElement("button");
    button.type = "button";
    button.className = `chat-item${chat === activeChat ? " active" : ""}`;
    button.textContent = chat.title;
    button.title = chat.title;
    button.disabled = isLoading;
    button.addEventListener("click", () => selectChat(chat));

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "delete-chat";
    deleteButton.textContent = "×";
    deleteButton.setAttribute("aria-label", `Удалить чат: ${chat.title}`);
    deleteButton.title = "Удалить чат";
    deleteButton.disabled = isLoading;
    deleteButton.addEventListener("click", () => deleteChat(chat));

    entry.append(button, deleteButton);
    $chatList.appendChild(entry);
  }
}

function deleteChat(chat) {
  if (isLoading) return;
  const index = chats.indexOf(chat);
  if (index === -1) return;

  chats.splice(index, 1);
  if (chat === activeChat) {
    const nextChat = chats[index] || chats[index - 1];
    if (nextChat) {
      selectChat(nextChat);
    } else {
      createChat();
    }
  } else {
    renderChatList();
  }
  saveState();
}

function resizeMessageInput() {
  $messageInput.style.height = "auto";
  const maxHeight = Number.parseFloat(getComputedStyle($messageInput).maxHeight);
  $messageInput.style.height = `${Math.min($messageInput.scrollHeight, maxHeight)}px`;
  $messageInput.style.overflowY = $messageInput.scrollHeight > maxHeight ? "auto" : "hidden";
  $form.classList.toggle("compact-send", $messageInput.scrollHeight > 80);
}

function buildHistory(messages) {
  return messages
    .filter((message) => (
      (message.role === "user" || message.role === "assistant")
      && typeof message.text === "string"
      && message.text.trim()
      && message.text !== "Формируется ответ…"
      && !message.llmError
    ))
    .slice(-16)
    .map(({ role, text }) => ({ role, content: text }));
}

function buildClientFacts(clientData) {
  const facts = [];
  for (const field of clientFields) {
    const value = clientData[field.dataset.field];
    if (!value) continue;
    facts.push(`${field.dataset.promptLabel}: ${formatFieldValue(field, value)}`);
  }
  return facts;
}

function openReportForMessage(message, question) {
  const opened = openReportWindow({
    clientFacts: buildClientFacts(message.clientData || {}),
    question,
    answer: message.text || "",
    summary: message.summary || "",
    results: message.results || [],
  });
  if (!opened) {
    setStatus("Не удалось открыть отчёт. Разрешите всплывающие окна и повторите.", true);
  }
}

function renderBubbleContent(bubble, role, text, citations = [], results = [], wrapper = null) {
  if (role !== "assistant") {
    bubble.textContent = text;
    return;
  }

  const validity = new Map();
  for (const { doc } of results) validity.set(doc.id, true);
  for (const citation of citations) validity.set(citation.id, citation.valid);

  const citationPattern = /\[([^\]]+)\]/g;
  let lastIndex = 0;
  let match;

  while ((match = citationPattern.exec(text))) {
    const parts = match[1].split(/[\s,;]+/).filter(Boolean);
    if (!parts.length || !parts.every((part) => /^C\d+$/i.test(part))) continue;

    bubble.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    parts.forEach((part, index) => {
      const id = part.toUpperCase();
      const valid = validity.get(id) === true;
      if (index > 0) bubble.appendChild(document.createTextNode(", "));
      const element = document.createElement(valid ? "button" : "span");
      element.className = `citation${valid ? "" : " invalid"}`;
      element.textContent = id;
      if (valid) {
        element.type = "button";
        element.title = "Перейти к источнику";
        element.addEventListener("click", () => {
          const source = wrapper && wrapper.querySelector(`[data-source-id="${id}"]`);
          if (!source) return;
          source.scrollIntoView({ behavior: "smooth", block: "nearest" });
          source.classList.add("source-highlight");
          window.setTimeout(() => source.classList.remove("source-highlight"), 1600);
        });
      } else {
        element.title = "Источник не найден среди документов";
        element.setAttribute("aria-label", "Неизвестный источник");
      }
      bubble.appendChild(element);
    });
    lastIndex = citationPattern.lastIndex;
  }

  if (lastIndex < text.length) {
    bubble.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

function appendMessage(
  role,
  text,
  results = [],
  prompt = "",
  summary = "",
  citations = [],
  report = null
) {
  const wrapper = document.createElement("article");
  wrapper.className = `message ${role}`;

  const label = document.createElement("p");
  label.className = "message-label";
  label.textContent = role === "user" ? "Вы" : "Помощник";

  const bubble = document.createElement("div");
  bubble.className = "bubble";
  renderBubbleContent(bubble, role, text, citations, results, wrapper);
  wrapper.append(label, bubble);

  if (role === "assistant" && summary) {
    const summaryBlock = document.createElement("section");
    summaryBlock.className = "data-summary";
    const summaryTitle = document.createElement("strong");
    summaryTitle.className = "data-summary-title";
    summaryTitle.textContent = "Сводка по данным";
    const summaryText = document.createElement("div");
    summaryText.className = "data-summary-text";
    summaryText.textContent = summary;
    summaryBlock.append(summaryTitle, summaryText);
    wrapper.appendChild(summaryBlock);
  }

  if (role === "assistant" && report && report.message) {
    const reportButton = document.createElement("button");
    reportButton.type = "button";
    reportButton.className = "report-link";
    reportButton.textContent = "Отчёт PDF";
    reportButton.title = "Открыть отчёт для печати и сохранения в PDF";
    reportButton.addEventListener("click", () => {
      openReportForMessage(report.message, report.question);
    });
    wrapper.appendChild(reportButton);
  }

  if (role === "assistant" && prompt) {
    const details = document.createElement("details");
    const summaryLabel = document.createElement("summary");
    summaryLabel.textContent = "Показать сформированный запрос";
    const preview = document.createElement("pre");
    preview.textContent = prompt;
    details.append(summaryLabel, preview);
    wrapper.appendChild(details);
  }

  if (role === "assistant" && results.length) {
    const sources = document.createElement("div");
    sources.className = "sources";
    for (const { doc, score } of results) {
      const meta = doc.meta || {};
      const source = document.createElement("article");
      source.className = "source";
      source.dataset.sourceId = doc.id;
      const top = document.createElement("div");
      top.className = "source-top";
      const id = document.createElement("strong");
      id.textContent = doc.id;
      const scoreLabel = document.createElement("span");
      scoreLabel.className = "source-score";
      const risk = meta.churnProbability != null
        ? ` · оценка оттока: ${(meta.churnProbability * 100).toFixed(0)}%`
        : "";
      scoreLabel.textContent = `BM25: ${Number(score).toFixed(2)} · ${meta.status}${risk}`;
      const textContent = document.createElement("div");
      textContent.className = "source-text";
      textContent.textContent = doc.text;
      top.append(id, scoreLabel);
      source.append(top, textContent);
      sources.appendChild(source);
    }
    wrapper.appendChild(sources);
  }

  $messages.appendChild(wrapper);
  $messages.scrollTop = $messages.scrollHeight;
}

function renderChat() {
  $messages.replaceChildren();
  $chatTitle.textContent = activeChat.title;
  let lastQuestion = "";
  for (const message of activeChat.messages) {
    if (message.role === "user") lastQuestion = message.text;
    const question = message.question || (message.role === "assistant" ? lastQuestion : "");
    const hasReportData = message.role === "assistant" && question
      && ((message.results && message.results.length) || message.summary);
    const report = hasReportData ? { message, question } : null;
    appendMessage(
      message.role,
      message.text,
      message.results,
      message.prompt,
      message.summary,
      message.citations,
      report
    );
  }
  if (activeChat.messages.length === 0) {
    const welcome = document.createElement("div");
    welcome.className = "welcome";
    const heading = document.createElement("strong");
    heading.textContent = "Чем помочь по клиенту?";
    const text = document.createElement("span");
    text.textContent = "Опишите ситуацию в сообщении или заполните признаки клиента и нажмите «Проанализировать клиента». Поля формы необязательны.";
    welcome.append(heading, text);
    $messages.appendChild(welcome);
  }
  renderChatList();
}

function selectChat(chat) {
  if (isLoading) return;
  activeChat = chat;
  for (const field of clientFields) {
    field.value = chat.clientData[field.dataset.field] || "";
  }
  setFormMode(chat.formMode || "basic");
  updateClientSummary();
  setStatus("");
  closeChatMenu();
  renderChat();
  saveState();
}

function createChat() {
  const chat = {
    id: `${Date.now()}-${Math.random()}`,
    title: "Новый запрос",
    clientData: {},
    messages: [],
  };
  chats.unshift(chat);
  selectChat(chat);
  $messageInput.focus();
}

async function sendQuery(rawMessage, { clearInput = true } = {}) {
  const message = rawMessage.trim();
  if (!message || isLoading || !isReady || !activeChat) return;

  const chat = activeChat;
  const clientData = readClientData();
  const history = buildHistory(chat.messages);
  const title = message.length > 34 ? `${message.slice(0, 34)}…` : message;
  chat.clientData = clientData;
  chat.title = chat.messages.length === 0 ? title : chat.title;
  chat.messages.push({ role: "user", text: message });

  const assistantMessage = {
    role: "assistant",
    text: "Формируется ответ…",
    results: [],
    prompt: "",
    summary: "",
    citations: [],
    question: message,
    clientData: { ...clientData },
  };
  chat.messages.push(assistantMessage);

  if (clearInput) {
    $messageInput.value = "";
    resizeMessageInput();
  }
  isLoading = true;
  $send.disabled = true;
  $newChat.disabled = true;
  $mobileNewChat.disabled = true;
  if ($analyzeClient) $analyzeClient.disabled = true;
  saveState();
  renderChat();
  setStatus("Формируется ответ…");

  try {
    const data = await askChat({ message, clientData, history });
    assistantMessage.prompt = data.prompt || "";
    assistantMessage.results = data.sources || [];
    assistantMessage.summary = data.summary || "";
    assistantMessage.citations = data.citations || [];

    if (data.notice && data.notice.code === "no_results") {
      assistantMessage.text =
        data.notice.message ||
        "Похожих клиентов не найдено. Попробуйте изменить формулировку.";
      setStatus("Похожих клиентов не найдено.");
    } else if (data.llm && data.llm.ok === false) {
      assistantMessage.text = "Не удалось сформировать ответ, попробуйте позже.";
      assistantMessage.llmError = true;
      setStatus("Не удалось сформировать ответ, попробуйте позже", true);
    } else if (data.needsClientData) {
      assistantMessage.text =
        data.answer || "Чтобы подобрать похожие случаи, укажите данные клиента.";
      setStatus("Данные клиента не указаны — ответ дан без поиска по базе.");
    } else {
      assistantMessage.text =
        data.answer || "Не удалось сформировать ответ, попробуйте позже.";
      setStatus(`Найдено похожих клиентов: ${assistantMessage.results.length}.`);
    }
  } catch (error) {
    console.error(error);
    assistantMessage.text =
      error.message || "Не удалось сформировать ответ, попробуйте позже.";
    assistantMessage.llmError = true;
    setStatus(error.message || "Ошибка запроса", true);
  }

  saveState();
  renderChat();
  finishLoading();
}

async function handleSubmit(event) {
  event.preventDefault();
  const message = $messageInput.value.trim();
  if (!message) return;
  await sendQuery(message);
}

function finishLoading() {
  isLoading = false;
  setReady(isReady);
  // После завершения запроса возвращаем активность кнопкам списка чатов.
  renderChatList();
}

async function init() {
  setReady(false);
  setStatus("Проверяется сервер…");
  try {
    const health = await fetchHealth();
    corpusSize = health.corpus || 0;
    setReady(true);
    const note =
      health.provider === "mock"
        ? " LLM не настроена — доступна краткая сводка по найденным случаям."
        : "";
    setStatus(`Готово. В базе ${corpusSize} клиентов.${note}`);
  } catch (error) {
    console.error(error);
    setStatus("Сервер недоступен. Обновите страницу позже.", true);
  }
}

$newChat.addEventListener("click", createChat);
$mobileNewChat.addEventListener("click", createChat);
$mobileChatToggle.addEventListener("click", toggleChatMenu);
$sidebarBackdrop.addEventListener("click", closeChatMenu);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeChatMenu();
});
$form.addEventListener("submit", handleSubmit);
if ($analyzeClient) {
  $analyzeClient.addEventListener("click", () => {
    sendQuery("Проанализируй клиента.", { clearInput: false });
  });
}
$messageInput.addEventListener("input", resizeMessageInput);
for (const button of formModeButtons) {
  button.addEventListener("click", () => setFormMode(button.dataset.formMode));
}
for (const label of shortLabels) {
  label.dataset.fullLabel = label.textContent.trim();
}
compactLayout.addEventListener("change", updateFieldLabels);
updateFieldLabels();
clientFields.forEach((field) => {
  field.addEventListener("input", () => {
    activeChat.clientData[field.dataset.field] = field.value.trim();
    updateClientSummary();
    scheduleSave();
  });
  field.addEventListener("change", () => {
    activeChat.clientData[field.dataset.field] = field.value.trim();
    updateClientSummary();
    scheduleSave();
  });
});
$messageInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    $form.requestSubmit();
  }
});

window.addEventListener("pagehide", () => {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  saveState();
});

if (!restoreState()) createChat();
init();
