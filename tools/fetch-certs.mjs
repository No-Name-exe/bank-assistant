// Скачивает публичные сертификаты НУЦ Минцифры в certs/.
// Это только публичные CA-сертификаты; в систему они не устанавливаются.
// Запуск: npm run certs
import https from "node:https";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CERTS_DIR = join(ROOT, "certs");

const FILES = [
  {
    name: "russian_trusted_root_ca_pem.crt",
    url: "https://gu-st.ru/content/lending/russian_trusted_root_ca_pem.crt",
  },
  {
    name: "russian_trusted_sub_ca_pem.crt",
    url: "https://gu-st.ru/content/lending/russian_trusted_sub_ca_pem.crt",
  },
  {
    name: "russian_trusted_sub_ca_2024_pem.crt",
    url: "https://gu-st.ru/content/lending/russian_trusted_sub_ca_2024_pem.crt",
  },
];

function download(url) {
  return new Promise((resolve, reject) => {
    // rejectUnauthorized: false используется только для загрузки публичного
    // сертификата с gu-st.ru, пока в системе нет доверия этому ЦС.
    const request = https.get(url, { rejectUnauthorized: false, timeout: 20_000 }, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`HTTP ${response.statusCode}`));
        return;
      }
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      response.on("error", reject);
    });
    request.on("timeout", () => request.destroy(new Error("timeout")));
    request.on("error", reject);
  });
}

mkdirSync(CERTS_DIR, { recursive: true });

let failed = false;
for (const file of FILES) {
  try {
    const text = await download(file.url);
    if (!text.includes("-----BEGIN CERTIFICATE-----")) {
      throw new Error("ответ не похож на PEM-сертификат");
    }
    writeFileSync(join(CERTS_DIR, file.name), text, "utf8");
    console.log(`Скачан: ${file.name}`);
  } catch (error) {
    failed = true;
    console.error(`Не удалось скачать ${file.name}: ${error.message}`);
  }
}

if (failed) process.exit(1);
console.log(`Готово. Сертификаты лежат в ${CERTS_DIR}`);
