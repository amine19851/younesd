import fs from 'node:fs';

const logFilePath = process.argv[2];
if (!logFilePath) {
  console.error('Usage: node check-no-backup-verify-failed.mjs <log-file-path>');
  process.exit(1);
}

if (!fs.existsSync(logFilePath)) {
  console.error(`Log file not found: ${logFilePath}`);
  process.exit(1);
}

const content = fs.readFileSync(logFilePath, 'utf-8');
if (content.includes('BACKUP_VERIFY_FAILED')) {
  console.error('CRITICAL: BACKUP_VERIFY_FAILED found in logs!');
  process.exit(1);
}

console.log('OK: No BACKUP_VERIFY_FAILED found in logs.');
process.exit(0);
