// The part of node:sqlite's DatabaseSync API that the query modules (src/) use, on top of sql.js
// (SQLite compiled to WebAssembly), so the web copy runs the same queries as the PC app.
//
//   db.exec(sql)
//   db.prepare(sql).all(...params) / .get(...params) / .run(...params)
//
// Parameters are positional (`?`) or one object of named ones: { q: 'x' } binds :q, $q and @q, and
// names the statement does not use are ignored, as the PC app allows (see openDb in src/db.js).

const MAX_CACHED = 400;

export function wrapSqlJs(sqlDb) {
  // node:sqlite statements are prepared once and reused; here one sql.js statement per SQL text
  // is kept, since the query modules prepare the same SQL on every request.
  const cache = new Map();
  const compiled = sql => {
    let st = cache.get(sql);
    if (st) {
      cache.delete(sql);
      cache.set(sql, st);
      return st;
    }
    st = sqlDb.prepare(sql);
    cache.set(sql, st);
    if (cache.size > MAX_CACHED) {
      const [oldest, old] = cache.entries().next().value;
      cache.delete(oldest);
      old.free();
    }
    return st;
  };

  const bound = (sql, args) => {
    const st = compiled(sql);
    st.reset();
    if (args.length === 1 && isNamed(args[0])) {
      const named = {};
      for (const [k, v] of Object.entries(args[0])) {
        const value = toSql(v);
        named[`:${k}`] = value;
        named[`$${k}`] = value;
        named[`@${k}`] = value;
      }
      st.bind(named);
    } else if (args.length) {
      st.bind(args.map(toSql));
    }
    return st;
  };

  return {
    exec(sql) {
      sqlDb.exec(sql);
    },
    prepare(sql) {
      return {
        all(...args) {
          const st = bound(sql, args);
          const rows = [];
          try {
            while (st.step()) rows.push(st.getAsObject());
          } finally {
            st.reset();
          }
          return rows;
        },
        get(...args) {
          const st = bound(sql, args);
          try {
            return st.step() ? st.getAsObject() : undefined;
          } finally {
            st.reset();
          }
        },
        run(...args) {
          const st = bound(sql, args);
          try {
            while (st.step());
          } finally {
            st.reset();
          }
          const changes = sqlDb.getRowsModified();
          const lastInsertRowid = sqlDb.exec('SELECT last_insert_rowid()')[0]?.values[0][0] ?? 0;
          return { changes, lastInsertRowid };
        },
        setAllowUnknownNamedParameters() {},
      };
    },
    close() {
      for (const st of cache.values()) st.free();
      cache.clear();
      sqlDb.close();
    },
  };
}

function isNamed(v) {
  return v !== null && typeof v === 'object' && !ArrayBuffer.isView(v) && !Array.isArray(v);
}

function toSql(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'bigint') return Number(v);
  return v;
}
