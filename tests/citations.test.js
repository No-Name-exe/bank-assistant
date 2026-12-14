import test from "node:test";
import assert from "node:assert/strict";

import { buildCitations, extractCitationIds } from "../server/citations.js";

test("извлекает идентификаторы из квадратных скобок", () => {
  assert.deepEqual(
    extractCitationIds("Подтверждается случаями [C1] и [c2, C3]."),
    ["C1", "C2", "C3"]
  );
  assert.deepEqual(extractCitationIds("Обычный текст [примечание]."), []);
  assert.deepEqual(extractCitationIds("ID без скобок C1 не считается."), []);
});

test("проверяет цитаты по списку найденных источников", () => {
  const sources = [{ doc: { id: "C1" } }, { doc: { id: "C2" } }];
  assert.deepEqual(buildCitations("Случаи [C1], [C9] и [C2].", sources), [
    { id: "C1", valid: true },
    { id: "C9", valid: false },
    { id: "C2", valid: true },
  ]);
});
