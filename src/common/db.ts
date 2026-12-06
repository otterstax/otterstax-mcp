import pg from "pg";

export const DEFAULT_URL = "postgresql://localhost:8817/local";

// Temporal values stay the server's text, as psql shows them: pg's defaults turn
// date and timestamp into a Date in this process's time zone, shifting them.
const TEXT_TYPES = new Set([1082, 1114, 1184, 1186]); // date, timestamp, timestamptz, interval

const types: pg.CustomTypesConfig = {
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    TEXT_TYPES.has(oid) ? (value: string) => value : pg.types.getTypeParser(oid, format)) as pg.CustomTypesConfig["getTypeParser"],
};

// The pool replaces a dead connection with a fresh one on the next checkout,
// so a restarted engine is picked up without restarting the MCP server.
export function createPool(url: string): pg.Pool {
  const pool = new pg.Pool({ connectionString: url, max: 10, types });
  // an idle client losing its socket must not crash the process
  pool.on("error", () => {});
  return pool;
}

export type Db = Pick<pg.Pool, "query">;
