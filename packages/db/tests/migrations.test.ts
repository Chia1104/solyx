import { fileURLToPath } from "node:url";

import { is } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { expect, test } from "vite-plus/test";

import * as cache from "../src/cache-schema.ts";
import { connect } from "../src/connection.ts";
import * as external from "../src/external-schema.ts";
import * as memory from "../src/memory-schema.ts";
import * as news from "../src/news-schema.ts";
import * as research from "../src/research-schema.ts";
import * as user from "../src/user-schema.ts";

// A schema change committed without `db:generate` fails here.
test.each(Object.entries({ cache, external, memory, news, research, user }))(
  "the %s migrations build the tables the schema describes",
  (name, schema) => {
    const { client } = connect(
      ":memory:",
      fileURLToPath(new URL(`../migrations/${name}`, import.meta.url))
    );

    const tables = Object.values(schema)
      .filter((value) => is(value, SQLiteTable))
      .map(getTableConfig);

    const built = tables.map((table) => [
      table.name,
      client
        .prepare(`SELECT name, type, "notnull" FROM pragma_table_info(?)`)
        .all(table.name)
        .map((column) => [
          column.name,
          String(column.type).toLowerCase(),
          column.notnull === 1,
        ]),
    ]);

    client.close();

    expect(built).toEqual(
      tables.map((table) => [
        table.name,
        table.columns.map((column) => [
          column.name,
          column.getSQLType(),
          column.notNull && !column.primary,
        ]),
      ])
    );
  }
);
