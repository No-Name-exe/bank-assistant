// Клиент API сервера. Ключи и адреса LLM здесь отсутствуют.

export async function fetchHealth() {
  let response;
  try {
    response = await fetch("/api/health", { headers: { Accept: "application/json" } });
  } catch {
    const error = new Error("Не удалось связаться с сервером. Проверьте соединение и повторите.");
    error.code = "network_error";
    throw error;
  }

  if (!response.ok) {
    const error = new Error(`Сервер недоступен (${response.status}). Попробуйте позже.`);
    error.code = "server_unavailable";
    error.status = response.status;
    throw error;
  }
  return response.json();
}

export async function askChat({ message, clientData = {}, history = [] }) {
  let response;
  try {
    response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ message, clientData, history }),
    });
  } catch {
    const error = new Error("Не удалось связаться с сервером. Проверьте соединение и повторите.");
    error.code = "network_error";
    throw error;
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    let message = "Не удалось сформировать ответ, попробуйте позже.";
    if (response.status === 429) {
      message =
        (data && data.error && data.error.message) ||
        "Слишком много запросов. Попробуйте через минуту.";
    } else if (response.status === 422) {
      message =
        (data && data.error && data.error.message) ||
        "Не удалось определить данные клиента.";
    } else if (response.status === 413) {
      message = "Запрос слишком большой.";
    } else if (data && data.error && data.error.message) {
      message = data.error.message;
    }
    const error = new Error(message);
    error.code = data && data.error ? data.error.code : "server_error";
    error.status = response.status;
    error.data = data;
    throw error;
  }

  if (!data) throw new Error("Некорректный ответ сервера.");
  return data;
}
