// Проверка ключа и модели GigaChat без запуска сервера.
// Запуск: npm run check:provider
import { loadConfig } from "../server/config.js";
import { createLlm } from "../server/llm/index.js";

const config = loadConfig();
const provider = createLlm(config);

if (provider.name !== "gigachat") {
  console.error("GIGACHAT_AUTH_KEY не задан — проверка невозможна.");
  process.exit(1);
}

console.log(`Провайдер: ${provider.name}, модель: ${provider.model}`);
console.log(`Сертификаты НУЦ Минцифры: ${config.ca ? "загружены из certs/" : "не найдены"}`);

try {
  const result = await provider.chat(
    [{ role: "user", content: "Ответь одним словом: работает?" }],
    { maxTokens: 20, temperature: 0.1 }
  );
  console.log("Ответ GigaChat:", result.answer);
  console.log("Usage:", JSON.stringify(result.usage));
} catch (error) {
  console.error("Ошибка GigaChat:", error.code || "", error.message);
  process.exit(1);
}
