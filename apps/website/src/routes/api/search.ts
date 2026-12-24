import { createFileRoute } from "@tanstack/react-router";
import { createFromSource } from "fumadocs-core/search/server";
import { loader } from "fumadocs-core/source";

import { i18n } from "../../lib/i18n.ts";
import { DOCS_URL, docs } from "../../lib/source.ts";

// Fumadocs' default tokenizer segments every language, Chinese included, so no locale needs options.
const server = createFromSource(
  loader({ i18n, source: docs.toFumadocsSource(), baseUrl: DOCS_URL })
);

// Prerendered into a file at build time; the browser downloads it and searches it locally.
export const Route = createFileRoute("/api/search")({
  server: { handlers: { GET: () => server.staticGET() } },
});
