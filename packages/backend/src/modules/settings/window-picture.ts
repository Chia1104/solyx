import { statSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";

import { PICTURE_TYPE } from "@solyx/api/settings";
import { writeFileAtomic } from "@solyx/utils/server";

/** The one picture the windows lie on, kept in `file`, so the original may move or go. */
export function createWindowPicture(file: string) {
  return {
    /** Another for each picture saved; `null` while there is none. */
    version(): string | null {
      const saved = statSync(file, { throwIfNoEntry: false });

      return saved ? `${saved.mtimeMs}-${saved.size}` : null;
    },

    async read(): Promise<Blob | null> {
      if (!statSync(file, { throwIfNoEntry: false })) return null;

      return new Blob([await readFile(file)], { type: PICTURE_TYPE });
    },

    async save(picture: Blob) {
      await writeFileAtomic(file, await picture.bytes());
    },

    remove: () => rm(file, { force: true }),
  };
}

export type WindowPicture = ReturnType<typeof createWindowPicture>;
