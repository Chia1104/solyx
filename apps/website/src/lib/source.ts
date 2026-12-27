import { loader } from "fumadocs-core/source";
import type { StaticSource } from "fumadocs-core/source";
import { defineCollections, defineDocs } from "fumadocs-mdx/macro";
import content from "virtual:content";

import { docsPageSchema, legalPageSchema } from "./content-schema.ts";
import { i18n } from "./i18n.ts";

export const DOCS_URL = "/docs";

/** The docs with their text. In the browser it holds no frontmatter, which `source` has. */
export const docs = defineDocs({
  dir: "content/docs",
  docs: { async: true, schema: docsPageSchema },
});

/** The docs' text, for a page to load and draw in the browser as in the prerender. */
export const docsText = docs.client();

/**
 * The docs' pages and their tree, without their text. Built from the frontmatter the build read, so
 * a loader that runs in the browser finds every page there too. A page translated into a locale is
 * `name.<locale>.mdx` beside its English `name.mdx`.
 */
export const source = loader({
  i18n,
  source: {
    files: [
      ...content.docs.map((page) => ({ type: "page" as const, ...page })),
      ...content.metas.map((meta) => ({ type: "meta" as const, ...meta })),
    ],
  } satisfies StaticSource,
  baseUrl: DOCS_URL,
});

const legal = defineCollections({
  type: "doc",
  dir: "content/legal",
  async: true,
  schema: legalPageSchema,
});

/** The text of the terms of use and the privacy policy, by file. */
export const legalText = legal.client();
