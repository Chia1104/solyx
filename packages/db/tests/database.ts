import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach } from "vite-plus/test";

/** Gives each test of a file a folder of its own, where `open` opens the database `name`. */
export function testDatabase<Database extends { close: () => void }>(
  name: string,
  openAt: (path: string) => Database
) {
  let directory: string;

  const opened: Database[] = [];

  // A database closed twice throws, so each leaves the list as it is closed.
  const close = () => {
    for (const database of opened.splice(0)) database.close();
  };

  const pathOf = (file = `${name}.sqlite`) => join(directory, file);

  const open = () => {
    const database = openAt(pathOf());

    opened.push(database);

    return database;
  };

  const reopen = () => {
    close();

    return open();
  };

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), `solyx-${name}-`));
  });

  afterEach(async () => {
    close();
    await rm(directory, { recursive: true, force: true });
  });

  return { pathOf, open, close, reopen };
}
