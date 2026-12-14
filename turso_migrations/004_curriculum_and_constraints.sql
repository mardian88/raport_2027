CREATE TABLE IF NOT EXISTS halaqah_tahsin_items (
  id TEXT PRIMARY KEY,
  halaqah_id TEXT NOT NULL,
  tahsin_id TEXT NOT NULL,
  urutan INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (halaqah_id) REFERENCES halaqah(id) ON DELETE CASCADE,
  FOREIGN KEY (tahsin_id) REFERENCES tahsin_master(id) ON DELETE CASCADE,
  UNIQUE(halaqah_id, tahsin_id)
);

CREATE INDEX IF NOT EXISTS idx_hti_halaqah ON halaqah_tahsin_items(halaqah_id);

CREATE INDEX IF NOT EXISTS idx_hti_tahsin ON halaqah_tahsin_items(tahsin_id);

ALTER TABLE halaqah ADD COLUMN tahsin_mode TEXT NOT NULL DEFAULT 'inherit';

ALTER TABLE halaqah ADD COLUMN enable_tahfidz INTEGER NOT NULL DEFAULT 1;

ALTER TABLE halaqah ADD COLUMN enable_tahsin INTEGER NOT NULL DEFAULT 1;

ALTER TABLE halaqah ADD COLUMN enable_uas_tulis INTEGER NOT NULL DEFAULT 1;

ALTER TABLE halaqah ADD COLUMN enable_uas_lisan INTEGER DEFAULT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tahfidz_unique_report_surah
  ON tahfidz_progress(report_card_id, surah_id);
