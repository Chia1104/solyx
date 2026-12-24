import { glob, readFile } from "node:fs/promises";
import { join } from "node:path";

import { frontmatter } from "fumadocs-core/content/md/frontmatter";
import { metaSchema } from "fumadocs-core/source/schema";
import type * as z from "zod";

import { docsPageSchema, legalPageSchema } from "./content-schema.ts";

async function filesIn(dir: string, pattern: string) {
  const paths: string[] = [];

  for await (const path of glob(pattern, { cwd: dir })) paths.push(path);

  return paths.sort();
}

/** Every page in `dir` with its frontmatter, by path. */
async function readPages<Schema extends z.ZodType>(
  dir: string,
  schema: Schema
) {
  const paths = await filesIn(dir, "**/*.mdx");

  return Promise.all(
    paths.map(async (path) => ({
      path,
      data: schema.parse(
        frontmatter(await readFile(join(dir, path), "utf8")).data
      ),
    }))
  );
}

/** Every folder's order in `dir`, each locale's `meta.<locale>.json` beside the English. */
async function readMetas(dir: string) {
  const paths = await filesIn(dir, "**/meta*.json");

  return Promise.all(
    paths.map(async (path) => ({
      path,
      data: metaSchema.parse(
        JSON.parse(await readFile(join(dir, path), "utf8"))
      ),
    }))
  );
}

/** What the site's MDX says of itself: its frontmatter and its order, without its text. */
export async function readContent(dir: string) {
  const [docs, metas, legal] = await Promise.all([
    readPages(join(dir, "docs"), docsPageSchema),
    readMetas(join(dir, "docs")),
    readPages(join(dir, "legal"), legalPageSchema),
  ]);

  return { docs, metas, legal };
}

export type Content = Awaited<ReturnType<typeof readContent>>;
