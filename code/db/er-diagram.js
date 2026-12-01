'use strict';

// Generates docs/er-diagram.md (Mermaid) from the LIVE database schema, so the ER diagram
// always matches the migrations. Run after changing the schema:  npm run docs:er

const fs = require('fs');
const path = require('path');
const { run } = require('./cli');

// Which tables are drawn together. Tables not listed fall into "Other".
const MODULES = [
  ['Users and access control', ['roles', 'permissions', 'role_permissions', 'users', 'student_profiles', 'refresh_tokens', 'sports', 'coach_sports']],
  ['Teams and selection', ['users', 'sports', 'teams', 'team_members', 'selection_events', 'team_applications', 'team_invitations']],
  ['Equipment', ['users', 'sports', 'teams', 'equipment', 'equipment_stock_adjustments', 'equipment_requests', 'equipment_issues', 'equipment_returns', 'fines']],
  ['Facilities and bookings', ['users', 'sports', 'teams', 'facilities', 'facility_blocks', 'bookings']],
  ['Maintenance, feedback, notifications, audit', ['users', 'equipment', 'facilities', 'equipment_returns', 'maintenance_requests', 'maintenance_history', 'feedback', 'notifications', 'notification_recipients', 'audit_logs', 'system_settings']],
];
const SKIP = ['schema_migrations'];

const TYPE = (t) => ({
  'character varying': 'varchar', character: 'char', 'timestamp with time zone': 'timestamptz',
  'time without time zone': 'time', 'double precision': 'float', ARRAY: 'array',
}[t] || t);

async function loadSchema(db) {
  const { rows: cols } = await db.query(
    `SELECT c.table_name, c.column_name, c.data_type, c.udt_name, c.is_nullable, c.ordinal_position
     FROM information_schema.columns c JOIN information_schema.tables t
       ON t.table_name = c.table_name AND t.table_schema = c.table_schema AND t.table_type = 'BASE TABLE'
     WHERE c.table_schema = 'public' ORDER BY c.table_name, c.ordinal_position`,
  );
  const { rows: keys } = await db.query(
    `SELECT tc.table_name, kcu.column_name, tc.constraint_type, ccu.table_name AS ref_table
     FROM information_schema.table_constraints tc
     JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
     LEFT JOIN information_schema.constraint_column_usage ccu
       ON ccu.constraint_name = tc.constraint_name AND tc.constraint_type = 'FOREIGN KEY'
     WHERE tc.table_schema = 'public' AND tc.constraint_type IN ('PRIMARY KEY','FOREIGN KEY','UNIQUE')`,
  );
  const { rows: uniqueIdx } = await db.query(
    `SELECT t.relname AS table_name, a.attname AS column_name
     FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid JOIN pg_class ix ON ix.oid = i.indexrelid
     JOIN pg_namespace n ON n.oid = t.relnamespace JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(i.indkey)
     WHERE n.nspname = 'public' AND i.indisunique AND NOT i.indisprimary AND i.indnatts = 1 AND i.indpred IS NULL`,
  );

  const tables = {};
  for (const c of cols) {
    if (SKIP.includes(c.table_name)) continue;
    (tables[c.table_name] ||= { columns: [], fks: [] }).columns.push({
      name: c.column_name, type: TYPE(c.data_type === 'ARRAY' ? `${c.udt_name.replace(/^_/, '')}_array` : c.data_type),
      nullable: c.is_nullable === 'YES', marks: new Set(),
    });
  }
  const col = (t, n) => tables[t] && tables[t].columns.find((c) => c.name === n);
  for (const k of keys) {
    const c = col(k.table_name, k.column_name);
    if (!c) continue;
    if (k.constraint_type === 'PRIMARY KEY') c.marks.add('PK');
    if (k.constraint_type === 'UNIQUE') c.marks.add('UK');
    if (k.constraint_type === 'FOREIGN KEY') {
      c.marks.add('FK');
      tables[k.table_name].fks.push({ column: k.column_name, ref: k.ref_table, nullable: c.nullable });
    }
  }
  for (const u of uniqueIdx) { const c = col(u.table_name, u.column_name); if (c && !c.marks.has('PK')) c.marks.add('UK'); }
  return tables;
}

const entity = (name) => name.toUpperCase();

function relationLines(tables, names) {
  const lines = [];
  for (const t of names) {
    for (const fk of tables[t].fks) {
      if (!names.includes(fk.ref)) continue;
      const card = fk.nullable ? '|o--o{' : '||--o{';
      lines.push(`  ${entity(fk.ref)} ${card} ${entity(t)} : "${fk.column}"`);
    }
  }
  return [...new Set(lines)];
}

function diagram(tables, names, { full, shared = [] }) {
  const out = ['```mermaid', 'erDiagram'];
  for (const t of names) {
    if (!full || shared.includes(t)) {
      const pk = tables[t].columns.filter((c) => c.marks.has('PK'));
      out.push(`  ${entity(t)} {`, ...pk.map((c) => `    ${c.type} ${c.name} PK`), '  }');
      continue;
    }
    out.push(`  ${entity(t)} {`);
    for (const c of tables[t].columns) {
      const marks = [...c.marks].sort((a, b) => ['PK', 'FK', 'UK'].indexOf(a) - ['PK', 'FK', 'UK'].indexOf(b));
      out.push(`    ${c.type.replace(/\s+/g, '_')} ${c.name}${marks.length ? ` ${marks.join(', ')}` : ''}${c.nullable ? ' "nullable"' : ''}`);
    }
    out.push('  }');
  }
  out.push(...relationLines(tables, names), '```');
  return out.join('\n');
}

async function main() {
  const db = require('../src/config/db');
  const tables = await loadSchema(db);
  const all = Object.keys(tables).sort();
  const listed = new Set(MODULES.flatMap(([, ts]) => ts));
  const modules = [...MODULES];
  const other = all.filter((t) => !listed.has(t));
  if (other.length) modules.push(['Other', other]);

  const parts = [
    '# ER Diagram',
    '',
    `Generated from the live PostgreSQL schema by \`npm run docs:er\` (${all.length} tables). Do not edit by hand.`,
    '',
    'Notation: `PK` primary key, `FK` foreign key, `UK` unique. `||--o{` means one-to-many (required parent);',
    '`|o--o{` means the parent is optional (nullable foreign key). Relationship labels name the foreign-key column.',
    'In each module diagram, tables owned by another module are shown with their key only.',
    '',
    '## Overview (keys and relationships)',
    '',
    diagram(tables, all, { full: false }),
  ];
  // A table belongs to the first module that lists it; elsewhere it is drawn as a key-only reference.
  const home = (t) => (modules.find(([, n]) => n.includes(t)) || [])[0];
  for (const [title, names] of modules) {
    const present = names.filter((t) => tables[t]);
    parts.push('', `## ${title}`, '', diagram(tables, present, { full: true, shared: present.filter((t) => home(t) !== title) }));
  }
  const file = path.join(__dirname, '..', 'docs', 'er-diagram.md');
  fs.writeFileSync(file, `${parts.join('\n')}\n`);
  console.log(`✔ wrote docs/er-diagram.md (${all.length} tables, ${modules.length} module diagrams)`);
}

if (require.main === module) run(main);
module.exports = { loadSchema };
