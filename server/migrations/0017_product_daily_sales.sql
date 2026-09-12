PRAGMA user_version = 17;

CREATE TABLE IF NOT EXISTS product_daily_sales (
  productId INTEGER NOT NULL REFERENCES products(id),
  date TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (productId, date)
);

CREATE INDEX IF NOT EXISTS idx_daily_sales_date ON product_daily_sales(date);
