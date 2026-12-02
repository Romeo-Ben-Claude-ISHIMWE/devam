// Writes a full SQL dump of the database (schema + data) so it can be inspected or
// imported into another SQLite tool.  Usage:  node tools/export-sql.js [output.sql]
const fs = require('fs');
const path = require('path');
process.emitWarning = () => {};
const { DatabaseSync } = require('node:sqlite');
const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const db = new DatabaseSync(path.join(dataDir, 'hospital.db'));
const out = process.argv[2] || path.join(dataDir, 'database.sql');
const q = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' || typeof v === 'bigint' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const lines = [`-- Deva Medical Center database export — ${new Date().toISOString()}`, 'PRAGMA foreign_keys=OFF;', 'BEGIN TRANSACTION;'];
const objs = db.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name").all();
for (const o of objs.filter((x) => x.type === 'table')) {
  lines.push('', `-- ${o.name}`, `${o.sql};`);
  if (o.name === 'sessions') continue; // never export login sessions
  for (const row of db.prepare(`SELECT * FROM "${o.name}"`).all()) {
    const cols = Object.keys(row);
    lines.push(`INSERT INTO "${o.name}" (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map((c) => q(row[c])).join(',')});`);
  }
}
for (const o of objs.filter((x) => x.type !== 'table')) lines.push(`${o.sql};`);
lines.push('COMMIT;', 'PRAGMA foreign_keys=ON;', '');
fs.writeFileSync(out, lines.join('\n'));
console.log('SQL export written to', out);
