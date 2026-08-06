-- H2-U2 baseline marker. Full schema freeze is W3-A0.
CREATE TABLE IF NOT EXISTS _schema_baseline_marker (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  note TEXT NOT NULL
);
INSERT OR IGNORE INTO _schema_baseline_marker (id, note)
VALUES (1, 'h2-u2-0001');
