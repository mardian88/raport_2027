-- ============================================================
-- Migration 003: Per-Halaqah Curriculum Config & Missing Columns
-- ============================================================

-- Tambah toggle UAS Lisan di settings_lembaga (hilang dari 001_init.sql)
ALTER TABLE settings_lembaga ADD COLUMN show_uas_lisan INTEGER NOT NULL DEFAULT 1 CHECK(show_uas_lisan IN (0,1));

-- Tambah konfigurasi komponen kognitif per halaqah (JSON)
-- Format: {"tahfidz":true,"tahsin":true,"uas_tulis":true,"uas_lisan":"inherit"}
ALTER TABLE halaqah ADD COLUMN kognitif_config TEXT;

-- Tambah kolom surah_master yang dipakai aplikasi
ALTER TABLE surah_master ADD COLUMN nomor_surah INTEGER;
ALTER TABLE surah_master ADD COLUMN nama_arab TEXT;
ALTER TABLE surah_master ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1));
