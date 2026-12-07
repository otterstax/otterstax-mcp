// The engine catalog (pg_catalog) turned into what an agent needs: databases,
// tables under the SQL names that resolve, and their columns. The naming rules
// mirror otterstax/frontend/spark_connect_server/catalog_relations.cpp.
import type { Db } from "./db.js";
import { renderTypeSpec, STANDARD_NAMES } from "./type-spec.js";

// engine databases no SQL name reaches: the engine's own and OtterStax's
const HIDDEN_DATABASES = new Set(["main", "federation"]);
const HIDDEN_SCHEMAS = new Set(["pg_catalog", "information_schema"]);

export type DatabaseRow = { oid: number; datname: string; datconnection: string };
export type NamespaceRow = { oid: number; nspname: string; nspdatabase: number };
export type ClassRow = { oid: number; relname: string; relnamespace: number; relkind: string };
export type AttributeRow = {
  attoid: number;
  attrelid: number;
  attname: string;
  atttypid: number;
  attnum: number;
  attnotnull: boolean;
  attisdropped: boolean;
  atttypspec: string | null;
};
export type TypeRow = { oid: number; typname: string };
export type IndexRow = { indexrelid: number; indrelid: number; indkey: string };

export type CatalogRows = {
  databases: DatabaseRow[];
  namespaces: NamespaceRow[];
  classes: ClassRow[];
  attributes: AttributeRow[];
  types: TypeRow[];
  indexes: IndexRow[];
};

export type Database = { name: string; kind: "connection" | "local" };
export type Column = { name: string; type: string; nullable: boolean };
export type Index = { name: string; columns: string[] };
export type Table = {
  oid: number;
  database: string;
  // path below the database: [namespace]
  qualifier: string[];
  table: string;
  name: string; // the SQL name, e.g. sales.ops.orders
  type: "table" | "view";
};

export type Catalog = {
  databases: Database[];
  tables: Table[];
  columns(table: Table): Column[];
  indexes(table: Table): Index[];
};

export async function loadCatalog(db: Db): Promise<Catalog> {
  const q = async <T>(sql: string) => (await db.query(sql)).rows as T[];
  // pg_class before pg_namespace, as the Spark frontend reads them: a table whose
  // namespace vanished in between was dropped with it
  const classes = await q<ClassRow>("SELECT oid, relname, relnamespace, relkind FROM pg_catalog.pg_class");
  const namespaces = await q<NamespaceRow>("SELECT oid, nspname, nspdatabase FROM pg_catalog.pg_namespace");
  const databases = await q<DatabaseRow>("SELECT oid, datname, datconnection FROM pg_catalog.pg_database");
  const attributes = await q<AttributeRow>(
    "SELECT attoid, attrelid, attname, atttypid, attnum, attnotnull, attisdropped, atttypspec FROM pg_catalog.pg_attribute",
  );
  const types = await q<TypeRow>("SELECT oid, typname FROM pg_catalog.pg_type");
  const indexes = await q<IndexRow>("SELECT indexrelid, indrelid, indkey FROM pg_catalog.pg_index");
  return buildCatalog({ databases, namespaces, classes, attributes, types, indexes });
}

export function buildCatalog(rows: CatalogRows): Catalog {
  // a name's first part: the connection alias, or the engine database (`local`)
  const firstParts = new Map<number, Database>();
  for (const d of rows.databases) {
    if (d.datconnection) firstParts.set(Number(d.oid), { name: d.datconnection, kind: "connection" });
    else if (!HIDDEN_DATABASES.has(d.datname)) firstParts.set(Number(d.oid), { name: d.datname, kind: "local" });
  }
  // listed namespaces: oid -> [first part, namespace]
  const namespaces = new Map<number, [Database, string]>();
  for (const n of rows.namespaces) {
    const first = firstParts.get(Number(n.nspdatabase));
    if (first && !HIDDEN_SCHEMAS.has(n.nspname)) namespaces.set(Number(n.oid), [first, n.nspname]);
  }

  const databases = [...new Map([...firstParts.values()].map((d) => [d.name, d])).values()];
  databases.sort((a, b) => a.name.localeCompare(b.name));

  const tables: Table[] = [];
  for (const c of rows.classes) {
    const type = c.relkind === "r" || c.relkind === "g" ? "table" : c.relkind === "v" || c.relkind === "m" ? "view" : null;
    const ns = namespaces.get(Number(c.relnamespace));
    if (type === null || ns === undefined) continue;
    const [first, nspname] = ns;
    tables.push({
      oid: Number(c.oid),
      database: first.name,
      qualifier: [nspname],
      table: c.relname,
      name: `${first.name}.${nspname}.${c.relname}`,
      type,
    });
  }
  tables.sort((a, b) => a.name.localeCompare(b.name));

  const typeNames = sqlTypeNames(rows.types);
  const attributesOf = (oid: number) =>
    rows.attributes
      .filter((a) => Number(a.attrelid) === oid && !a.attisdropped)
      .sort((a, b) => Number(a.attnum) - Number(b.attnum));

  return {
    databases,
    tables,
    columns: (t) =>
      attributesOf(t.oid).map((a) => ({
        name: a.attname,
        // ARRAY / DECIMAL / STRUCT / ENUM carry their full type in atttypspec
        type: a.atttypspec ? renderTypeSpec(a.atttypspec) : (typeNames.get(Number(a.atttypid)) ?? String(a.atttypid)),
        nullable: !a.attnotnull,
      })),
    indexes: (t) => {
      const byAttoid = new Map(attributesOf(t.oid).map((a) => [String(a.attoid), a.attname]));
      const relnames = new Map(rows.classes.map((c) => [Number(c.oid), c.relname]));
      return rows.indexes
        .filter((i) => Number(i.indrelid) === t.oid)
        .map((i) => ({
          name: relnames.get(Number(i.indexrelid)) ?? String(i.indexrelid),
          columns: String(i.indkey)
            .split(/[ ,]+/)
            .filter(Boolean)
            .map((k) => byAttoid.get(k) ?? k),
        }));
    },
  };
}

// pg_type lists several names per oid (33 = string, text, varchar, bpchar, name);
// show the SQL-standard one
export function sqlTypeNames(types: TypeRow[]): Map<number, string> {
  const names = new Map<number, string>();
  for (const t of types) {
    const oid = Number(t.oid);
    if (!names.has(oid)) names.set(oid, STANDARD_NAMES.get(t.typname) ?? t.typname);
  }
  return names;
}

export function findTable(catalog: Catalog, name: string): Table {
  const table = catalog.tables.find((t) => t.name === name);
  if (!table) throw new Error(`table '${name}' not found; list_tables shows the available names`);
  return table;
}

// every part double-quoted, as the Spark frontend builds its probes
export function quotedName(t: Table): string {
  return [t.database, ...t.qualifier, t.table].map(quoteIdent).join(".");
}

export function quoteIdent(s: string): string {
  return `"${s.replaceAll('"', '""')}"`;
}
