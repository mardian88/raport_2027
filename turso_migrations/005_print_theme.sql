-- Tambah kolom tema warna cetak default di settings_lembaga
ALTER TABLE settings_lembaga ADD COLUMN print_theme TEXT DEFAULT 'black';
