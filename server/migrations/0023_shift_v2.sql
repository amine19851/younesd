DROP TABLE IF EXISTS shifts;

CREATE TABLE shifts (
  id TEXT PRIMARY KEY,
  cashier_user_id INTEGER NOT NULL REFERENCES users(id),
  opening_float_cents INTEGER NOT NULL,
  expected_cash_cents INTEGER,
  actual_cash_cents INTEGER,
  difference_cents INTEGER,
  status TEXT NOT NULL DEFAULT 'open',
  opened_at TEXT NOT NULL,
  closed_at TEXT
);

CREATE TABLE shift_cash_events (
  id TEXT PRIMARY KEY,
  shift_id TEXT NOT NULL REFERENCES shifts(id),
  type TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_shift_cash_events_shift_id ON shift_cash_events(shift_id);
