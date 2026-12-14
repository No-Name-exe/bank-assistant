const BRACKET_PATTERN = /\[([^\]]+)\]/g;
const ID_PATTERN = /^C\d+$/i;

export function extractCitationIds(text) {
  const ids = [];
  if (typeof text !== "string") return ids;

  for (const match of text.matchAll(BRACKET_PATTERN)) {
    const parts = match[1].split(/[\s,;]+/).filter(Boolean);
    if (!parts.length || !parts.every((part) => ID_PATTERN.test(part))) continue;
    for (const part of parts) {
      const normalized = part.toUpperCase();
      if (!ids.includes(normalized)) ids.push(normalized);
    }
  }
  return ids;
}

export function buildCitations(answer, sources) {
  const sourceIds = new Set(sources.map(({ doc }) => doc.id));
  return extractCitationIds(answer).map((id) => ({
    id,
    valid: sourceIds.has(id),
  }));
}
