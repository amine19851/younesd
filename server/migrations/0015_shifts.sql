-- 0015_shifts.sql: Cash shift / Z-Report system
PRAGMA user_version = 15;

CREATE TABLE IF NOT EXISTS shifts (
  id            TEXT    PRIMARY KEY,
  cashier       TEXT    NOT NULL,
  openedAt      TEXT    NOT NULL,
  closedAt      TEXT,
  openingCash   INTEGER NOT NULL DEFAULT 0,
  closingCash   INTEGER,
  expectedCash  INTEGER,
  cashDiff      INTEGER,
  status        TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  salesCount    INTEGER,
  totalSalesCents INTEGER,
  zReportJson   TEXT
);

CREATE INDEX IF NOT EXISTS idx_shifts_status   ON shifts(status);
CREATE INDEX IF NOT EXISTS idx_shifts_cashier  ON shifts(cashier);
CREATE INDEX IF NOT EXISTS idx_shifts_openedAt ON shifts(openedAt);
