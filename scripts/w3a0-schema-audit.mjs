#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] || process.cwd());
const requiredSourcePaths = [
  "server/db.js",
  "server/index.js",
  "server/migrate.js",
  "PROJECT_REFERENCE/11_DECISIONS.md",
];

function readRequired(relativePath) {
  const absolutePath = path.join(root, relativePath);
  if (!fs.existsSync(absolutePath)) {
    throw new Error(`Required path is missing: ${relativePath}`);
  }
  return fs.readFileSync(absolutePath, "utf8");
}

function sha256(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

function findSqlObjects(relativePath, source) {
  const patterns = [
    {
      kind: "table",
      regex:
        /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?([A-Za-z_][\w]*)/gi,
    },
    {
      kind: "index",
      regex:
        /\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?([A-Za-z_][\w]*)/gi,
    },
    {
      kind: "trigger",
      regex:
        /\bCREATE\s+TRIGGER\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?([A-Za-z_][\w]*)/gi,
    },
    {
      kind: "alter_table",
      regex: /\bALTER\s+TABLE\s+["`[]?([A-Za-z_][\w]*)/gi,
    },
  ];

  const objects = [];
  for (const { kind, regex } of patterns) {
    for (const match of source.matchAll(regex)) {
      const line = source.slice(0, match.index).split(/\r?\n/).length;
      objects.push({ kind, name: match[1], file: relativePath, line });
    }
  }
  return objects;
}

function findRealDeclarations(relativePath, source) {
  return source
    .split(/\r?\n/)
    .map((line, index) => ({
      file: relativePath,
      line: index + 1,
      text: line.trim(),
    }))
    .filter(
      (entry) => /\bREAL\b/i.test(entry.text) && !entry.text.startsWith("//"),
    );
}

function findMoneyMirrors(dbSource) {
  const mirrors = [];
  const pattern =
    /\{\s*table:\s*'([^']+)'\s*,\s*source:\s*'([^']+)'\s*,\s*target:\s*'([^']+)'\s*\}/g;
  for (const match of dbSource.matchAll(pattern)) {
    mirrors.push({ table: match[1], source: match[2], target: match[3] });
  }
  return mirrors;
}

function findDuplicates(objects) {
  const groups = new Map();
  for (const object of objects.filter((item) => item.kind !== "alter_table")) {
    const key = `${object.kind}:${object.name}`;
    const entries = groups.get(key) || [];
    entries.push(object);
    groups.set(key, entries);
  }

  return [...groups.entries()]
    .filter(
      ([, entries]) => new Set(entries.map((entry) => entry.file)).size > 1,
    )
    .map(([key, entries]) => ({ key, declarations: entries }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

function run() {
  const sourceFiles = requiredSourcePaths.map((relativePath) => ({
    relativePath,
    text: readRequired(relativePath),
  }));

  const migrationsDir = path.join(root, "server", "migrations");
  if (!fs.existsSync(migrationsDir)) {
    throw new Error("Required path is missing: server/migrations");
  }

  const migrationFiles = fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => {
      const relativePath = path.posix.join("server/migrations", name);
      return { relativePath, text: readRequired(relativePath) };
    });

  const sqlSources = [
    ...sourceFiles.filter((file) => file.relativePath.endsWith(".js")),
    ...migrationFiles,
  ];
  const schemaObjects = sqlSources
    .flatMap((file) => findSqlObjects(file.relativePath, file.text))
    .sort(
      (a, b) =>
        a.kind.localeCompare(b.kind) ||
        a.name.localeCompare(b.name) ||
        a.file.localeCompare(b.file) ||
        a.line - b.line,
    );

  const baselineText = migrationFiles[0]?.text || "";
  const baselineKind = /_schema_baseline_marker/.test(baselineText)
    ? "marker_only"
    : /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?products\b/i.test(
          baselineText,
        )
      ? "full_schema"
      : "unknown";

  const dbSource = sourceFiles.find(
    (file) => file.relativePath === "server/db.js",
  ).text;
  const decisionSource = sourceFiles.find(
    (file) => file.relativePath === "PROJECT_REFERENCE/11_DECISIONS.md",
  ).text;

  const result = {
    schemaVersion: 1,
    mode: "read_only_static_audit",
    root,
    sourceFiles: [...sourceFiles, ...migrationFiles].map((file) => ({
      path: file.relativePath,
      sha256: sha256(file.text),
    })),
    migrations: migrationFiles.map((file) => file.relativePath),
    baselineKind,
    schemaObjects,
    duplicateSchemaObjects: findDuplicates(schemaObjects),
    realDeclarations: sqlSources.flatMap((file) =>
      findRealDeclarations(file.relativePath, file.text),
    ),
    moneyMirrors: findMoneyMirrors(dbSource),
    adr: {
      storageKeepsMinor100: decisionSource.includes(
        "Storage and computation keep `MINOR = 100`",
      ),
      integerDinarsRejected: decisionSource.includes(
        "Integer dinars (`MINOR = 1`) was rejected",
      ),
      wholeDinarBoundary: decisionSource.includes(
        "The dinar has no centimes at the boundary",
      ),
    },
  };

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

try {
  run();
} catch (error) {
  process.stderr.write(`W3A0_SCHEMA_AUDIT_FAILED: ${error.message}\n`);
  process.exitCode = 1;
}
