const path = require("path");
const { execFileSync } = require("child_process");

describe("W3-A0 effective schema audit", () => {
  test("measures the isolated fresh-database schema produced by the server entry point", () => {
    const scriptPath = path.join(
      process.cwd(),
      "scripts",
      "w3a0-effective-schema-audit.mjs",
    );
    const output = execFileSync(process.execPath, [scriptPath, process.cwd()], {
      cwd: process.cwd(),
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    });
    const parsed = JSON.parse(output);

    expect(parsed.mode).toBe("isolated_fresh_database_audit");
    expect(parsed.source).toBe("server/index.js");
    expect(parsed.baselineKind).toBe("marker_plus_legacy_bootstrap");
    expect(parsed.cleanup.temporaryDatabaseRemoved).toBe(true);
    expect(parsed.pragmas.integrityCheck).toBe("ok");
    expect(parsed.pragmas.foreignKeyViolations).toEqual([]);
    expect(parsed.migrations.map((migration) => migration.name)).toEqual([
      "0001_baseline.sql",
    ]);

    expect(parsed.tables.map((table) => table.name)).toEqual([
      "_migrations",
      "_schema_baseline_marker",
      "app_users",
      "customers",
      "documents",
      "expense_templates",
      "expenses",
      "fixed_assets",
      "idempotency_keys",
      "inventory_adjustments",
      "item_aliases",
      "ledger",
      "loan_payments",
      "loans",
      "processed_ops",
      "products",
      "settings",
      "stock_ledger",
      "transactions",
    ]);
    expect(parsed.objectCounts).toEqual({
      table: 19,
      index: 12,
      trigger: 34,
      view: 0,
    });
    expect(parsed.money.centsColumns).toHaveLength(16);
    expect(parsed.money.moneyTriggerNames).toHaveLength(32);
    expect(parsed.money.realColumns).toHaveLength(17);
    expect(parsed.schemaSha256).toMatch(/^[a-f0-9]{64}$/);
  });
});
