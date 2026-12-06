import { describe, expect, it } from "vitest";
import { buildCatalog, type CatalogRows, findTable, quotedName } from "../../src/common/catalog.js";
import { likePatternToRegex } from "../../src/tools/metadata/search-objects.js";

// rows as the quick_start OtterStax answers them: two connections (MySQL `sales`
// in database `def`, PostgreSQL `pgshop`), the local database with a schema of
// OIDs below 16384, the engine's `main` and OtterStax's `federation`
const rows: CatalogRows = {
  databases: [
    { oid: 1, datname: "main", datconnection: "" },
    { oid: 16384, datname: "federation", datconnection: "" },
    { oid: 16446, datname: "local", datconnection: "" },
    { oid: 16519, datname: "def", datconnection: "sales" },
    { oid: 16529, datname: "shop", datconnection: "pgshop" },
  ],
  namespaces: [
    { oid: 11, nspname: "pg_catalog", nspdatabase: 1 },
    { oid: 2200, nspname: "public", nspdatabase: 1 },
    { oid: 16385, nspname: "public", nspdatabase: 16384 },
    { oid: 16556, nspname: "kafka", nspdatabase: 16384 },
    { oid: 100, nspname: "public", nspdatabase: 16446 },
    { oid: 16448, nspname: "information_schema", nspdatabase: 16446 },
    { oid: 16557, nspname: "kafka", nspdatabase: 16446 },
    { oid: 16520, nspname: "ops", nspdatabase: 16519 },
    { oid: 16530, nspname: "shop", nspdatabase: 16529 },
  ],
  classes: [
    { oid: 10, relname: "pg_namespace", relnamespace: 11, relkind: "r" },
    { oid: 16390, relname: "remote_names", relnamespace: 16385, relkind: "r" },
    { oid: 16560, relname: "__sources", relnamespace: 16556, relkind: "r" },
    { oid: 16449, relname: "columns", relnamespace: 16448, relkind: "v" },
    { oid: 16387, relname: "orders", relnamespace: 16520, relkind: "r" },
    { oid: 16396, relname: "customers", relnamespace: 16530, relkind: "r" },
    { oid: 16438, relname: "regions", relnamespace: 100, relkind: "r" },
    { oid: 16442, relname: "regions_name", relnamespace: 100, relkind: "i" },
    { oid: 16503, relname: "orders", relnamespace: 16557, relkind: "r" },
    { oid: 16504, relname: "orders_paid", relnamespace: 16557, relkind: "v" },
  ],
  attributes: [
    { attoid: 1, attrelid: 16387, attname: "status", atttypid: 33, attnum: 2, attnotnull: false, attisdropped: false, atttypspec: "" },
    { attoid: 2, attrelid: 16387, attname: "order_id", atttypid: 27, attnum: 1, attnotnull: true, attisdropped: false, atttypspec: "" },
    { attoid: 3, attrelid: 16387, attname: "gone", atttypid: 33, attnum: 3, attnotnull: false, attisdropped: true, atttypspec: "" },
    { attoid: 4, attrelid: 16387, attname: "amount", atttypid: 41, attnum: 4, attnotnull: false, attisdropped: false, atttypspec: "decimal(10,2)" },
    { attoid: 16440, attrelid: 16438, attname: "name", atttypid: 33, attnum: 1, attnotnull: false, attisdropped: false, atttypspec: null },
  ],
  types: [
    { oid: 27, typname: "int8" },
    { oid: 27, typname: "bigint" },
    { oid: 33, typname: "string" },
    { oid: 33, typname: "text" },
    { oid: 33, typname: "varchar" },
    { oid: 41, typname: "numeric" },
  ],
  indexes: [{ indexrelid: 16442, indrelid: 16438, indkey: "16440" }],
};

const catalog = buildCatalog(rows);

describe("buildCatalog", () => {
  it("lists the connections and local, not main or federation", () => {
    expect(catalog.databases).toEqual([
      { name: "local", kind: "local" },
      { name: "pgshop", kind: "connection" },
      { name: "sales", kind: "connection" },
    ]);
  });

  it("names tables <first part>.<namespace>.<table> and hides system schemas", () => {
    expect(catalog.tables.map((t) => [t.name, t.type])).toEqual([
      ["local.kafka.orders", "table"],
      ["local.kafka.orders_paid", "view"],
      ["local.public.regions", "table"],
      ["pgshop.shop.customers", "table"],
      ["sales.ops.orders", "table"],
    ]);
  });

  it("lists live columns in attnum order with SQL-standard type names", () => {
    expect(catalog.columns(findTable(catalog, "sales.ops.orders"))).toEqual([
      { name: "order_id", type: "bigint", nullable: false },
      { name: "status", type: "text", nullable: true },
      { name: "amount", type: "decimal(10,2)", nullable: true },
    ]);
  });

  it("resolves index keys (attoids) to column names", () => {
    expect(catalog.indexes(findTable(catalog, "local.public.regions"))).toEqual([{ name: "regions_name", columns: ["name"] }]);
  });

  it("quotes every part of a table name", () => {
    expect(quotedName(findTable(catalog, "pgshop.shop.customers"))).toBe('"pgshop"."shop"."customers"');
  });

  it("refuses an unknown table", () => {
    expect(() => findTable(catalog, "sales.ops.nope")).toThrow(/not found/);
  });
});

describe("likePatternToRegex", () => {
  it("translates % and _ and is case-insensitive", () => {
    expect(likePatternToRegex("%cust%").test("Customers")).toBe(true);
    expect(likePatternToRegex("ord_rs").test("orders")).toBe(true);
    expect(likePatternToRegex("a.b").test("axb")).toBe(false);
  });
});
