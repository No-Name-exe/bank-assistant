import { createServer } from "node:http";
import { loadConfig } from "./config.js";
import { createSearchService } from "./search.js";
import { createLlm } from "./llm/index.js";
import { createApp } from "./app.js";

const config = loadConfig();

let searchService;
try {
  searchService = createSearchService({ root: config.root });
} catch (error) {
  console.error("Не удалось загрузить корпус:", error.message);
  console.error("Проверьте data/corpus.json (пересоберите командой node corpus.js).");
  process.exit(1);
}

const provider = createLlm(config);
const app = createApp({ config, provider, searchService });
const server = createServer(app.handler);

server.on("error", (error) => {
  console.error("Ошибка сервера:", error.message);
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  console.log(`Сервер запущен: http://localhost:${config.port}/app/`);
  console.log(`Корпус: ${searchService.corpusSize} документов, ${searchService.terms} терминов`);
  console.log(`LLM: ${provider.name}${provider.model ? ` (${provider.model})` : ""}`);
  if (provider.name === "mock") {
    console.log("GIGACHAT_AUTH_KEY не задан — используется краткая сводка без вызова LLM.");
  } else if (!config.ca) {
    console.warn(
      "Сертификаты НУЦ Минцифры не найдены в certs/ — запросы к GigaChat API могут не пройти проверку TLS."
    );
  }
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
