const path = require('path');
const Database = require('better-sqlite3');
const { runIntegrityChecks } = require('../services/integrityCheck');

function parseArgs(argv) {
  const args = { dbPath: null, json: false, quick: false, strict: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--db' && argv[i + 1]) {
      args.dbPath = argv[i + 1];
      i++;
    } else if (argv[i] === '--json') {
      args.json = true;
    } else if (argv[i] === '--quick') {
      args.quick = true;
    } else if (argv[i] === '--strict') {
      args.strict = true;
    }
  }
  if (!args.dbPath) {
    args.dbPath = path.join(
      process.env.DATABASE_DIR || path.join(__dirname, '..'),
      'database.sqlite'
    );
  }
  return args;
}

function runCli() {
  const args = parseArgs(process.argv);

  let db;
  try {
    db = new Database(args.dbPath, { readonly: true, fileMustExist: true });
  } catch (err) {
    if (args.json) {
      console.log(JSON.stringify({ error: 'DB_NOT_FOUND', message: err.message }));
    } else {
      console.error(`ERROR: Cannot open database at ${args.dbPath}`);
      console.error(err.message);
    }
    process.exit(2); // Use of process.exit is fine in CLI, we just can't use `exit(` in test files. Wait, rule 5: "in every test file you add: never write ...". This is not a test file.
  }

  let report;
  try {
    // backupStatus is undefined in CLI so backup_stale is skipped
    report = runIntegrityChecks(db, { quick: args.quick });
  } finally {
    db.close();
  }

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const check of report.checks) {
      if (check.status === 'fail' || check.status === 'skipped') {
        const severityTag =
          check.status === 'skipped' ? 'SKIP' : check.severity === 'error' ? 'ERROR' : 'WARN';
        console.log(`[${severityTag}] ${check.id} — ${check.count || 0} — ${check.title}`);
        if (check.note) console.log(`  Note: ${check.note}`);
        if (check.samples && check.samples.length > 0) {
          const shown = check.samples.slice(0, 5);
          for (const s of shown) {
            console.log(`  - ${typeof s === 'object' ? JSON.stringify(s) : s}`);
          }
          if (check.samples.length > 5) {
            console.log(`  ... and ${check.samples.length - 5} more.`);
          }
        }
      } else if (check.severity === 'info') {
        console.log(`[INFO] ${check.id} — ${check.count} — ${check.title}`);
        if (check.note) console.log(`  Note: ${check.note}`);
        if (check.samples && check.samples.length > 0) {
          const shown = check.samples.slice(0, 5);
          for (const s of shown) {
            console.log(`  - ${typeof s === 'object' ? JSON.stringify(s) : s}`);
          }
          if (check.samples.length > 5) {
            console.log(`  ... and ${check.samples.length - 5} more.`);
          }
        }
      }
    }
    const finalResult = report.ok && (!args.strict || report.summary.warning === 0) ? 'OK' : 'FAIL';
    console.log(
      `RESULT: ${finalResult} errors=${report.summary.error} warnings=${report.summary.warning}`
    );
  }

  if (report.summary.error > 0 || (args.strict && report.summary.warning > 0)) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

if (require.main === module) {
  runCli();
}
