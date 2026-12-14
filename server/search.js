import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildIndex, search as bm25Search } from "../lib/bm25.js";

function makeService(stats) {
  return {
    corpusSize: stats.docCount,
    terms: stats.terms,
    search(query, k) {
      return bm25Search(query, k);
    },
  };
}

export function createSearchService({ root, corpusPath } = {}) {
  const path = corpusPath || join(root, "data", "corpus.json");
  const corpus = JSON.parse(readFileSync(path, "utf8"));
  return makeService(buildIndex(corpus));
}

export function createSearchServiceFromDocs(docs) {
  return makeService(buildIndex(docs));
}
