import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { loadCatalog } from "../../common/catalog.js";
import type { Db } from "../../common/db.js";
import { json, run } from "../../common/result.js";

export function registerListSchemas(server: McpServer, db: Db): void {
  server.registerTool(
    "list_schemas",
    {
      description:
        "List the namespaces inside a database: the backend's databases for a MySQL/ClickHouse connection, its " +
        "schemas for a PostgreSQL one, the schemas of 'local'. A table is named <database>.<namespace>.<table>.",
      inputSchema: z.object({ database: z.string().describe("Database name from list_databases") }),
    },
    ({ database }) =>
      run(async () => {
        const catalog = await loadCatalog(db);
        if (!catalog.databases.some((d) => d.name === database)) throw new Error(`database '${database}' not found`);
        const schemas = new Set(
          catalog.tables.filter((t) => t.database === database && t.qualifier.length > 0).map((t) => t.qualifier.join(".")),
        );
        return json({ database, schemas: [...schemas].sort() });
      }),
  );
}
