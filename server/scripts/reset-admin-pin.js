const path = require('path');
const readline = require('readline');
const Database = require('better-sqlite3');
const argon2 = require('argon2');
try {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
} catch {
  /* optional dotenv load */
}
const { validateNewPin } = require('../services/pinPolicy');

function parseArgs(argv) {
  const args = { userId: null, dbPath: null, help: false, error: null };
  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      args.help = true;
    } else if (token === '--user-id') {
      const next = argv[i + 1];
      if (!next || !/^\d+$/.test(next.trim())) {
        args.error = 'INVALID_USER_ID';
      } else {
        args.userId = parseInt(next.trim(), 10);
      }
      i++;
    } else if (token === '--db') {
      const next = argv[i + 1];
      if (!next) {
        args.error = 'INVALID_DB_PATH';
      } else {
        args.dbPath = next;
      }
      i++;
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

function validatePin(pin) {
  const res = validateNewPin(pin);
  return res.ok;
}

async function resetAdminPin({ dbPath, userId, newPin, hostname }) {
  const hash = await argon2.hash(newPin);

  const db = new Database(dbPath, { fileMustExist: true });
  db.pragma('busy_timeout = 5000');

  try {
    const transaction = db.transaction(() => {
      // update pin and must_change_credentials
      const updateRes = db
        .prepare(
          `
        UPDATE users 
        SET pin_hash = ?, must_change_credentials = 1 
        WHERE id = ?
      `
        )
        .run(hash, userId);

      if (updateRes.changes === 0) {
        throw new Error('USER_NOT_FOUND');
      }

      // revoke sessions
      const now = new Date().toISOString();
      const sessionsRes = db
        .prepare(
          `
        UPDATE sessions 
        SET revoked_at = ? 
        WHERE user_id = ? AND revoked_at IS NULL
      `
        )
        .run(now, userId);

      // delete settings
      db.prepare(`DELETE FROM settings WHERE key = 'admin_recovery_key'`).run();

      // clear all login throttles (user and IP locks)
      db.prepare(`DELETE FROM login_attempts`).run();

      // audit log
      db.prepare(
        `
        INSERT INTO audit_logs(actor, action, entity_type, entity_id, details, ip_address) 
        VALUES(?, ?, ?, ?, ?, ?)
      `
      ).run(
        'cli:reset-admin-pin',
        'ADMIN_PIN_RESET',
        'user',
        String(userId),
        JSON.stringify({ revokedSessions: sessionsRes.changes, host: hostname }),
        null
      );

      return sessionsRes.changes;
    });

    return transaction();
  } finally {
    db.close();
  }
}

async function promptSecret(promptText) {
  return new Promise((resolve, reject) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    const stdin = process.stdin;
    const cleanup = () => {
      stdin.removeListener('data', onData);
      rl.removeListener('SIGINT', onSigint);
    };

    const onData = chunk => {
      const str = String(chunk);
      if (str === '\n' || str === '\r' || str === '\u0004') {
        stdin.removeListener('data', onData);
      } else {
        process.stdout.write('\x1B[2K\x1B[200D' + promptText);
      }
    };

    const onSigint = () => {
      cleanup();
      rl.close();
      reject(Object.assign(new Error('ABORTED'), { code: 'ABORTED' }));
    };

    stdin.on('data', onData);
    rl.once('SIGINT', onSigint);

    rl.question(promptText, ans => {
      cleanup();
      rl.close();
      resolve(ans.trim());
    });
  });
}

async function defaultReadSecret(isTty) {
  if (process.env.SUPERPOS_NEW_PIN) {
    return process.env.SUPERPOS_NEW_PIN;
  }
  if (!isTty) {
    // Read two lines from stdin
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: false,
    });
    const lines = [];
    for await (const line of rl) {
      lines.push(line.trim());
      if (lines.length === 2) break;
    }
    if (lines.length < 2 || !lines[0]) {
      throw Object.assign(new Error('PIN_MISMATCH'), { code: 'PIN_MISMATCH' });
    }
    if (lines[0] !== lines[1]) {
      throw Object.assign(new Error('PIN_MISMATCH'), { code: 'PIN_MISMATCH' });
    }
    return lines[0];
  }

  const pin1 = await promptSecret('Enter new temporary PIN (6 to 12 digits): ');
  process.stdout.write('\n');
  const pin2 = await promptSecret('Confirm new temporary PIN: ');
  process.stdout.write('\n');

  if (pin1 !== pin2) {
    throw Object.assign(new Error('PIN_MISMATCH'), { code: 'PIN_MISMATCH' });
  }
  return pin1;
}

async function runResetCli(argv, io = console, deps = {}) {
  const args = parseArgs(argv);
  if (args.help) {
    io.log('Usage: node server/scripts/reset-admin-pin.js [--db <path>] [--user-id <id>]');
    io.log('Resets the admin PIN to a temporary PIN (6–12 digits, non-sequential, non-repeating).');
    return { exitCode: 0, code: 'HELP' };
  }
  if (args.error) {
    io.error(args.error);
    return { exitCode: 1, code: args.error };
  }
  const readSecret = deps.readSecret || (() => defaultReadSecret(process.stdin.isTTY));

  let db;
  try {
    db = new Database(args.dbPath, { fileMustExist: true });
    db.pragma('busy_timeout = 5000');
  } catch (err) {
    io.error('DB_NOT_FOUND', err.message);
    return { exitCode: 1, code: 'DB_NOT_FOUND' };
  }

  let selectedAdmin = null;

  try {
    if (args.userId) {
      const user = db
        .prepare(
          `
        SELECT u.id, u.full_name, u.is_active, r.name as role_name 
        FROM users u 
        JOIN roles r ON u.role_id = r.id 
        WHERE u.id = ?
      `
        )
        .get(args.userId);

      if (!user) {
        io.error('USER_NOT_FOUND');
        return { exitCode: 1, code: 'USER_NOT_FOUND' };
      }
      if (user.role_name !== 'admin') {
        io.error('NOT_ADMIN');
        return { exitCode: 1, code: 'NOT_ADMIN' };
      }
      selectedAdmin = user;
    } else {
      const admins = db
        .prepare(
          `
        SELECT u.id, u.full_name, u.is_active 
        FROM users u 
        JOIN roles r ON u.role_id = r.id 
        WHERE r.name = 'admin'
      `
        )
        .all();

      if (admins.length === 0) {
        io.error('NO_ADMIN');
        return { exitCode: 1, code: 'NO_ADMIN' };
      }
      if (admins.length > 1) {
        io.error('MULTIPLE_ADMINS');
        for (const a of admins) {
          io.error(`${a.id}: ${a.full_name}`);
        }
        return { exitCode: 1, code: 'MULTIPLE_ADMINS' };
      }
      selectedAdmin = admins[0];
    }
  } finally {
    db.close();
  }

  if (!selectedAdmin.is_active) {
    io.log('WARNING: The selected admin user is inactive.');
  }

  let newPin;
  try {
    newPin = await readSecret();
  } catch (err) {
    if (err.code === 'PIN_MISMATCH') {
      io.error('PIN_MISMATCH');
      return { exitCode: 1, code: 'PIN_MISMATCH' };
    }
    io.error('RESET_FAILED');
    return { exitCode: 1, code: 'RESET_FAILED' };
  }

  if (!validatePin(newPin)) {
    io.error('WEAK_PIN');
    return { exitCode: 1, code: 'WEAK_PIN' };
  }

  try {
    const revoked = await resetAdminPin({
      dbPath: args.dbPath,
      userId: selectedAdmin.id,
      newPin,
      hostname: require('os').hostname(),
    });

    io.log(`Admin ${selectedAdmin.id} (${selectedAdmin.full_name}) PIN reset successfully.`);
    io.log(`Revoked sessions: ${revoked}`);
    io.log('Log in NOW with the temporary PIN; you will be forced to choose your own PIN.');
    return { exitCode: 0, code: 'OK' };
  } catch (err) {
    io.error('RESET_FAILED', err.message);
    return { exitCode: 1, code: 'RESET_FAILED' };
  }
}

if (require.main === module) {
  runResetCli(process.argv, console).then(result => {
    process.exit(result.exitCode);
  });
}

module.exports = {
  parseArgs,
  validatePin,
  resetAdminPin,
  runResetCli,
};
