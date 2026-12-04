/** Quoting for names the API puts into SQL. Names are always checked against the catalog first; values are parameters. */
export const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** A plain lower-case SQL name (functions, tables, columns as the migrations write them). */
export const isName = (s: string) => /^[a-z_][a-z0-9_]{0,62}$/.test(s);
