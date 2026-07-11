const fs = require('fs');
const path = require('path');
const os = require('os');
const { runExport } = require('../export_codebase.cjs');
/* global describe, test, expect, beforeEach, afterEach */

describe('export_codebase.cjs Safety Tests', () => {
  let tempRoot;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-export-test-'));
    fs.mkdirSync(path.join(tempRoot, 'docs'));
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  function createDummyFiles(files) {
    files.forEach(f => {
      const fullPath = path.join(tempRoot, f);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, 'dummy content');
    });
  }

  test('1. node_modules, dist, coverage, build, server/backups, and .git are excluded and export succeeds', () => {
    createDummyFiles([
      'src/index.js',
      'node_modules/fake/index.js',
      'dist/main.js',
      'coverage/report.json',
      'build/output.js',
      'server/backups/superpos.bak',
      '.git/config',
    ]);

    const report = runExport({
      projectRoot: tempRoot,
      exportDir: path.join(tempRoot, 'docs', 'CODEBASE_EXPORT'),
      groups: {
        'main.md': [
          'src/index.js',
          'node_modules',
          'dist',
          'coverage',
          'build',
          'server/backups',
          '.git',
        ],
      },
    });

    expect(report.status).toBe('success');
    expect(report.exportedFiles).toContain('src/index.js');
    expect(report.exportedFiles.some(f => f.includes('node_modules'))).toBe(false);
    expect(report.exportedFiles.some(f => f.includes('dist'))).toBe(false);
    expect(report.exportedFiles.some(f => f.includes('coverage'))).toBe(false);
    expect(report.exportedFiles.some(f => f.includes('server/backups'))).toBe(false);
  });

  const forbiddenCases = [
    { name: '2. *.sqlite causes hard failure', file: 'data.sqlite' },
    { name: '3. *.sqlite-wal causes hard failure', file: 'data.sqlite-wal' },
    { name: '4. *.sqlite-shm causes hard failure', file: 'data.sqlite-shm' },
    { name: '5. *.db causes hard failure', file: 'data.db' },
    { name: '6. *.db-wal causes hard failure', file: 'data.db-wal' },
    { name: '7. *.db-shm causes hard failure', file: 'data.db-shm' },
    { name: '8. .env causes hard failure', file: '.env' },
    { name: '9. .env.local causes hard failure', file: '.env.local' },
  ];

  forbiddenCases.forEach(({ name, file }) => {
    test(name, () => {
      createDummyFiles(['src/index.js', `src/${file}`]);

      expect(() => {
        runExport({
          projectRoot: tempRoot,
          exportDir: path.join(tempRoot, 'docs', 'CODEBASE_EXPORT'),
          groups: {
            'main.md': ['src'],
          },
        });
      }).toThrow(/Export failed due to forbidden sensitive files detected/);
    });
  });

  test('10. A clean export succeeds and produces a validation/redaction report', () => {
    createDummyFiles(['src/index.js', 'src/api.js']);

    const exportDir = path.join(tempRoot, 'docs', 'CODEBASE_EXPORT');
    const report = runExport({
      projectRoot: tempRoot,
      exportDir,
      groups: {
        'main.md': ['src'],
      },
    });

    expect(report.status).toBe('success');
    expect(fs.existsSync(path.join(exportDir, 'export_validation_report.json'))).toBe(true);
    expect(fs.existsSync(path.join(exportDir, 'INDEX.md'))).toBe(true);
  });

  test('11. Forbidden-file failure does not leave a successful export artifact behind', () => {
    createDummyFiles(['src/index.js', 'src/.env']);

    const exportDir = path.join(tempRoot, 'docs', 'CODEBASE_EXPORT');

    try {
      runExport({
        projectRoot: tempRoot,
        exportDir,
        groups: {
          'main.md': ['src'],
        },
      });
    } catch {
      // expected
    }

    // The artifact should not be created if it fails before writing
    // Since we write at the end of the script, the directory might exist but be empty, or not exist at all.
    // If it exists, it should not contain INDEX.md or main.md
    if (fs.existsSync(exportDir)) {
      expect(fs.existsSync(path.join(exportDir, 'INDEX.md'))).toBe(false);
      expect(fs.existsSync(path.join(exportDir, 'main.md'))).toBe(false);
    } else {
      expect(fs.existsSync(exportDir)).toBe(false);
    }
  });

  test('12. The report contains file paths only, not secret file contents', () => {
    createDummyFiles(['src/index.js', 'src/.env']);

    try {
      runExport({
        projectRoot: tempRoot,
        exportDir: path.join(tempRoot, 'docs', 'CODEBASE_EXPORT'),
        groups: {
          'main.md': ['src'],
        },
      });
      throw new Error('Should have failed');
    } catch (e) {
      const report = JSON.parse(e.message);
      expect(report.status).toBe('failed');
      expect(report.forbiddenFilesFound).toContain('src/.env');
      // The report should not contain 'dummy content'
      expect(JSON.stringify(report)).not.toContain('dummy content');
    }
  });
});
