import sqlite3InitModule from "@sqlite.org/sqlite-wasm";

const sqlite3 = await sqlite3InitModule({ print() {}, printErr() {} });
const db = new sqlite3.oo1.DB(":memory:", "c");
db.exec("create virtual table t using fts5(body); insert into t(body) values ('hello world');");
const rows = [];
db.exec({
  sql: "select rowid, bm25(t) as score from t where t match 'hello'",
  rowMode: "object",
  callback: (r) => rows.push(r),
});
console.log(JSON.stringify(rows));
db.close();
