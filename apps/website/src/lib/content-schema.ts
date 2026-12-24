import { pageSchema } from "fumadocs-core/source/schema";
import * as z from "zod";

/** A docs page's frontmatter. */
export const docsPageSchema = pageSchema.extend({ title: z.string() });

/** A legal page's frontmatter: its title, its lede and the day it last changed. */
export const legalPageSchema = docsPageSchema.extend({
  description: z.string(),
  updated: z.iso.date(),
});
