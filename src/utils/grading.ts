import type { Halaqah, HalaqahKognitifConfig, SettingsLembaga, TahfidzProgress, TahsinMaster } from '../types';

export const DEFAULT_KOGNITIF_CONFIG: HalaqahKognitifConfig = {
    tahfidz: true,
    tahsin: true,
    uas_tulis: true,
    uas_lisan: 'inherit',
};

export interface ResolvedKognitifConfig {
    tahfidz: boolean;
    tahsin: boolean;
    uasTulis: boolean;
    uasLisan: boolean;
}

/**
 * Resolusi komponen Kognitif yang aktif untuk suatu Halaqah.
 * Menggabungkan konfigurasi khusus halaqah dengan pengaturan default lembaga (show_uas_lisan).
 */
export const resolveHalaqahKognitifConfig = (
    halaqah?: Partial<Halaqah> | null,
    settings?: Partial<SettingsLembaga> | null
): ResolvedKognitifConfig => {
    const cfg = halaqah?.kognitif_config;
    const globalUasLisan = settings?.show_uas_lisan !== false;
    const tahsinDisabledByMode = halaqah?.tahsin_mode === 'none';

    if (!cfg) {
        return {
            tahfidz: true,
            tahsin: !tahsinDisabledByMode,
            uasTulis: true,
            uasLisan: globalUasLisan,
        };
    }

    const uasLisan =
        cfg.uas_lisan === 'inherit' || cfg.uas_lisan === undefined || cfg.uas_lisan === null
            ? globalUasLisan
            : Boolean(cfg.uas_lisan);

    return {
        tahfidz: cfg.tahfidz !== false,
        tahsin: cfg.tahsin !== false && !tahsinDisabledByMode,
        uasTulis: cfg.uas_tulis !== false,
        uasLisan,
    };
};

/**
 * Resolusi daftar item Tahsin aktif untuk suatu Halaqah secara konsisten
 * antara Admin (RaportInput), Guru (GuruInput), dan Cetak (RaportTemplate).
 *
 * Prioritas:
 * 1. Mode 'none' atau kognitif_config.tahsin === false -> []
 * 2. Relasi ID-based (`halaqah_tahsin_items`) saat mode 'custom' (atau ada relasi aktif)
 *    -> tahan perubahan nama & penghapusan master
 * 3. Legacy array `halaqah.tahsin_items` (divalidasi terhadap master bila master sudah dimuat)
 * 4. Fallback mode 'inherit' -> semua item global aktif di Bank Materi, urut sesuai `urutan`
 */
export const resolveActiveTahsinItems = (
    halaqah?: Partial<Halaqah> | null,
    masterItems?: TahsinMaster[] | null
): string[] => {
    const obsolete = new Set(['Panjang Pendek', 'Panjang-Pendek']);
    const list = masterItems || [];

    if (halaqah?.tahsin_mode === 'none' || halaqah?.kognitif_config?.tahsin === false) {
        return [];
    }

    // Jika Bank Materi sudah dimuat tapi kosong, tidak boleh memunculkan ghost items
    if (masterItems !== undefined && masterItems !== null && list.length === 0) {
        return [];
    }

    const masterById = new Map(list.map(m => [m.id, m]));
    const relItems = halaqah?.halaqah_tahsin_items || [];

    // 1. Mode Custom dengan relasi berbasis ID (sumber kebenaran utama)
    if (halaqah?.tahsin_mode === 'custom' || relItems.length > 0) {
        if (relItems.length > 0) {
            const resolved = relItems
                .map(rel => {
                    const m = masterById.get(rel.tahsin_id);
                    if (!m || !m.is_active || obsolete.has(m.nama_item)) return null;
                    return { nama: m.nama_item, urutan: m.urutan ?? rel.urutan ?? 0 };
                })
                .filter((x): x is { nama: string; urutan: number } => x !== null)
                .sort((a, b) => a.urutan - b.urutan);
            return Array.from(new Set(resolved.map(x => x.nama)));
        }
        // Jika mode 'custom' tapi belum ada relasi ID, cek legacy tahsin_items yang masih valid di master
        if (halaqah?.tahsin_mode === 'custom') {
            const legacyNames = (halaqah?.tahsin_items || []).filter(item => !obsolete.has(item));
            if (legacyNames.length === 0) return [];
            if (list.length === 0) return legacyNames;
            const activeMatched = list
                .filter(m => m.is_active && legacyNames.includes(m.nama_item))
                .sort((a, b) => a.urutan - b.urutan)
                .map(m => m.nama_item);
            return Array.from(new Set(activeMatched));
        }
    }

    // 2. Kompatibilitas data lama jika tahsin_mode belum pernah diset ke 'custom' tapi masih ada tahsin_items valid
    const legacyItems = (halaqah?.tahsin_items || []).filter(item => !obsolete.has(item));
    if (legacyItems.length > 0 && (!halaqah?.tahsin_mode || halaqah.tahsin_mode === 'inherit')) {
        if (list.length === 0) return legacyItems;
        const matched = list
            .filter(m => m.is_active && (!m.halaqah_id || m.halaqah_id === halaqah?.id) && legacyItems.includes(m.nama_item))
            .sort((a, b) => a.urutan - b.urutan)
            .map(m => m.nama_item);
        if (matched.length > 0) {
            return Array.from(new Set(matched));
        }
    }

    // 3. Mode 'inherit' (default global): ambil semua item Bank Materi yang aktif (global atau tanpa halaqah_id)
    return list
        .filter(m => m.is_active && !m.halaqah_id && !obsolete.has(m.nama_item))
        .sort((a, b) => a.urutan - b.urutan)
        .map(m => m.nama_item);
};

export const calculateAverage = (scores: Record<string, number>): number => {
    const values = Object.values(scores).filter(v => typeof v === 'number' && !isNaN(v));
    if (values.length === 0) return 0;
    const sum = values.reduce((a, b) => a + b, 0);
    return sum / values.length;
};

/**
 * Deduplikasi tahfidz_progress per surah_id (pertahankan entri terbaru)
 */
export const deduplicateTahfidzProgress = <T extends Pick<TahfidzProgress, 'surah_id' | 'kb' | 'kh'> & { updated_at?: string; created_at?: string }>(
    items?: T[] | null
): T[] => {
    if (!items || items.length === 0) return [];
    const map = new Map<string, T>();
    for (const item of items) {
        const existing = map.get(item.surah_id);
        if (!existing) {
            map.set(item.surah_id, item);
        } else {
            const newTime = item.updated_at || item.created_at || '';
            const oldTime = existing.updated_at || existing.created_at || '';
            if (newTime >= oldTime) {
                map.set(item.surah_id, item);
            }
        }
    }
    return Array.from(map.values());
};

/**
 * Rumus tunggal rata-rata Tahfidz:
 * Setiap surah yang sudah dinilai (kb > 0 || kh > 0) dihitung (kb + kh) / 2,
 * lalu dirata-rata di semua surah yang dinilai.
 */
export const calculateTahfidzAverage = (
    input:
        | Array<{ surah_id?: string; kb: number; kh: number; updated_at?: string; created_at?: string }>
        | Record<string, { kb: number; kh: number }>
        | null
        | undefined
): number => {
    if (!input) return 0;
    const list = Array.isArray(input)
        ? deduplicateTahfidzProgress(input as any)
        : Object.values(input);
    const scored = list.filter(item => (item.kb || 0) > 0 || (item.kh || 0) > 0);
    if (scored.length === 0) return 0;
    const total = scored.reduce((sum, item) => sum + ((item.kb || 0) + (item.kh || 0)) / 2, 0);
    return total / scored.length;
};

/**
 * Rumus Kehadiran berbasis rasio berbobot terhadap jumlah hari efektif:
 * Sakit = 0.25, Izin = 0.5, Alpa = 1.5 hari efektif.
 */
export const calculateAttendanceScore = (
    effectiveDays: number,
    sakit: number,
    izin: number,
    alpa: number
): number => {
    const effDays = effectiveDays > 0 ? effectiveDays : 120;
    const s = Math.max(0, sakit || 0);
    const i = Math.max(0, izin || 0);
    const a = Math.max(0, alpa || 0);
    const weightedAbsence = s * 0.25 + i * 0.5 + a * 1.5;
    const rawScore = ((effDays - weightedAbsence) / effDays) * 100;
    return Math.round(Math.max(10, Math.min(100, rawScore)));
};

/**
 * Normalisasi item kedisiplinan sesuai shift halaqah/santri.
 * - Shift Siang tidak menilai Shalat Berjamaah (termasuk typo lama "Sholat Berjamaah").
 * - Item lama "Ketepatan Waktu" disaring keluar agar rata-rata Kedisiplinan selalu menyesuaikan item aktif.
 */
export const filterKedisiplinanByShift = (
    scores: Record<string, number>,
    shift?: 'Siang' | 'Sore' | 'Malam' | string | null
): Record<string, number> => {
    const result: Record<string, number> = {};
    for (const [k, v] of Object.entries(scores || {})) {
        if (k === 'Ketepatan Waktu') {
            continue;
        }
        if (k === 'Sholat Berjamaah') {
            if (shift !== 'Siang') {
                result['Shalat Berjamaah'] = v;
            }
            continue;
        }
        if (k === 'Shalat Berjamaah' && shift === 'Siang') {
            continue;
        }
        if (k === 'Tilawah Mandiri') {
            result['Tilawah & Hafalan Mandiri'] = v;
            continue;
        }
        result[k] = v;
    }
    return result;
};

/**
 * Kalkulasi nilai akhir raport.
 *
 * - Kalau settings diberikan, pakai weighted formula dengan bobot dari settings.
 *   Ini konsisten dengan UI Pengaturan Lembaga yang menampilkan input bobot
 *   (akhlak / kedisiplinan / kognitif) dan konsisten dengan raport yang dicetak.
 * - Tanpa settings, fallback ke simple average (untuk backward compat).
 *
 * DEFAULT_WEIGHTS digunakan hanya sebagai fallback kalau settings belum ada
 * atau nilainya tidak masuk akal (mis. 0, negatif, atau tidak berjumlah 100).
 */
export const DEFAULT_WEIGHTS = {
    bobot_akhlak: 30,
    bobot_kedisiplinan: 30,
    bobot_kognitif: 40,
} as const;

export interface ScoreWeights {
    bobot_akhlak: number;
    bobot_kedisiplinan: number;
    bobot_kognitif: number;
}

export const isWeightsValid = (w: ScoreWeights): boolean => {
    if (!w) return false;
    const { bobot_akhlak, bobot_kedisiplinan, bobot_kognitif } = w;
    if (
        typeof bobot_akhlak !== 'number' ||
        typeof bobot_kedisiplinan !== 'number' ||
        typeof bobot_kognitif !== 'number'
    ) return false;
    if (bobot_akhlak <= 0 || bobot_kedisiplinan <= 0 || bobot_kognitif <= 0) return false;
    // Toleransi pembulatan 0.5
    return Math.abs(bobot_akhlak + bobot_kedisiplinan + bobot_kognitif - 100) < 0.5;
};

export const calculateFinalScore = (
    akhlakAvg: number,
    kedisiplinanAvg: number,
    kognitifAvg: number,
    weights?: ScoreWeights | null
): number => {
    // Weighted (preferred) — pakai bobot yang ditentukan lembaga
    if (weights && isWeightsValid(weights)) {
        return (
            akhlakAvg * weights.bobot_akhlak +
            kedisiplinanAvg * weights.bobot_kedisiplinan +
            kognitifAvg * weights.bobot_kognitif
        ) / 100;
    }

    // Fallback ke simple average kalau settings tidak valid
    return (akhlakAvg + kedisiplinanAvg + kognitifAvg) / 3;
};

/**
 * Kalkulasi skor kognitif dengan pembagian yang aman dan dinamis.
 * Mencegah skor anjlok saat penilaian bertahap (guru tahsin menginput sebelum tahfidz/UAS).
 */
export const calculateKognitifScore = (
    components: {
        tahfidzScore?: number;
        tahsinAvg?: number;
        uasTulis?: number;
        uasLisan?: number;
    },
    options?: {
        showUasLisan?: boolean;
        dynamicDivisor?: boolean;
        activeComponents?: ResolvedKognitifConfig;
    }
): number => {
    const {
        tahfidzScore = 0,
        tahsinAvg = 0,
        uasTulis = 0,
        uasLisan = 0,
    } = components;

    const scores: number[] = [];
    if (options?.activeComponents) {
        const cfg = options.activeComponents;
        if (cfg.tahfidz) scores.push(tahfidzScore);
        if (cfg.tahsin) scores.push(tahsinAvg);
        if (cfg.uasTulis) scores.push(uasTulis);
        if (cfg.uasLisan) scores.push(uasLisan);
    } else {
        const includeLisan = options?.showUasLisan !== false;
        scores.push(tahfidzScore, tahsinAvg, uasTulis);
        if (includeLisan) scores.push(uasLisan);
    }

    if (scores.length === 0) return 0;

    // Jika mode dinamis diaktifkan dan ada komponen yang bernilai 0 (belum diinput),
    // hanya bagi dengan komponen yang sudah memiliki nilai.
    if (options?.dynamicDivisor) {
        const activeScores = scores.filter(s => s > 0);
        if (activeScores.length === 0) return 0;
        return activeScores.reduce((a, b) => a + b, 0) / activeScores.length;
    }

    const sum = scores.reduce((a, b) => a + b, 0);
    return sum / scores.length;
};

/**
 * Menghasilkan rincian komponen aktif Kognitif untuk ditampilkan ke guru/admin
 * agar pembagi dan asal nilai Kognitif langsung transparan.
 */
export const getKognitifBreakdown = (
    components: {
        tahfidzScore?: number;
        tahsinAvg?: number;
        uasTulis?: number;
        uasLisan?: number;
    },
    activeComponents: ResolvedKognitifConfig
): { parts: { label: string; value: number }[]; average: number } => {
    const parts: { label: string; value: number }[] = [];
    if (activeComponents.tahfidz) {
        parts.push({ label: 'Tahfidz', value: components.tahfidzScore ?? 0 });
    }
    if (activeComponents.tahsin) {
        parts.push({ label: 'Tahsin', value: components.tahsinAvg ?? 0 });
    }
    if (activeComponents.uasTulis) {
        parts.push({ label: 'UAS Tulis', value: components.uasTulis ?? 0 });
    }
    if (activeComponents.uasLisan) {
        parts.push({
            label: !activeComponents.tahsin ? 'UAS Lisan (Tahsin)' : 'UAS Lisan',
            value: components.uasLisan ?? 0,
        });
    }
    const average = parts.length > 0
        ? parts.reduce((sum, p) => sum + p.value, 0) / parts.length
        : 0;
    return { parts, average };
};

/**
 * Resolusi skor Tahsin untuk Peringkat:
 * - Bila rincian Tahsin aktif -> rata-rata item aktif halaqah.
 * - Bila rincian Tahsin nonaktif tetapi UAS Lisan aktif -> gunakan nilai uas_lisan.
 */
export const resolveRankingTahsinScore = (
    report: { kognitif?: { Tahsin?: Record<string, number> }; uas_lisan?: number },
    halaqah?: Partial<Halaqah> | null,
    settings?: Partial<SettingsLembaga> | null,
    masterItems?: TahsinMaster[] | null
): { score: number; source: 'items' | 'uas_lisan' | 'none' } => {
    const cfg = resolveHalaqahKognitifConfig(halaqah, settings);

    if (cfg.tahsin && report.kognitif?.Tahsin) {
        const activeItems = resolveActiveTahsinItems(halaqah, masterItems);
        const filtered: Record<string, number> = {};
        activeItems.forEach(name => {
            if (report.kognitif!.Tahsin![name] !== undefined) {
                filtered[name] = report.kognitif!.Tahsin![name];
            }
        });
        const score = Object.keys(filtered).length > 0
            ? calculateAverage(filtered)
            : calculateAverage(report.kognitif.Tahsin);
        return { score, source: 'items' };
    }

    if (!cfg.tahsin && cfg.uasLisan) {
        return { score: report.uas_lisan || 0, source: 'uas_lisan' };
    }

    return { score: 0, source: 'none' };
};

/**
 * Skala penilaian. Kalau settings.skala_penilaian ada, pakai itu.
 * Tidak ada fallback hardcoded — konsisten dengan database default.
 */
export const getPredikat = (score: number, scale?: Record<string, number> | null): string => {
    if (scale) {
        const sortedScale = Object.entries(scale).sort(([, a], [, b]) => b - a);
        for (const [grade, minScore] of sortedScale) {
            if (score >= minScore) return grade;
        }
        // Di bawah grade terendah → ambil grade terakhir
        return sortedScale[sortedScale.length - 1]?.[0] || 'D';
    }
    // Hardcoded fallback hanya untuk development/demo tanpa settings
    if (score >= 90) return 'A';
    if (score >= 80) return 'B';
    if (score >= 70) return 'C';
    return 'D';
};

// Generate motivational message based on grade
export const getMotivationalMessage = (studentName: string, grade: string, finalScore: number): string => {
    const boldItalicName = `<strong><em>${studentName}</em></strong>`;

    const messages = {
        'A': [
            `"Maa syaa Allah, Ananda ${boldItalicName} telah menunjukkan prestasi yang sangat luar biasa! Pertahankan semangat belajar dan terus tingkatkan kualitas hafalan serta pemahaman Al-Qur'an."`,
            `"Alhamdulillah, Ananda ${boldItalicName} telah mencapai prestasi yang membanggakan. Semoga Allah senantiasa memberikan keberkahan ilmu dan menjadikan Al-Qur'an sebagai cahaya dalam hidupnya."`,
            `"Subhanallah, pencapaian Ananda ${boldItalicName} sangat membanggakan! Teruslah istiqomah dalam menghafal dan memahami Al-Qur'an, semoga menjadi generasi Qur'ani yang terbaik."`
        ],
        'B': [
            `"Alhamdulillah, Ananda ${boldItalicName} telah menunjukkan prestasi yang baik. Tingkatkan lagi semangat dan konsistensi dalam belajar agar mencapai hasil yang lebih optimal."`,
            `"Maa syaa Allah, Ananda ${boldItalicName} sudah menunjukkan kemajuan yang baik. Terus tingkatkan kualitas bacaan dan hafalan agar semakin sempurna."`,
            `"Barakallahu fiik, prestasi Ananda ${boldItalicName} sudah baik. Dengan sedikit peningkatan fokus dan latihan, insya Allah akan mencapai hasil yang lebih gemilang."`
        ],
        'C': [
            `"Ananda ${boldItalicName} sudah menunjukkan usaha yang cukup baik. Tingkatkan lagi kedisiplinan dan fokus dalam belajar agar prestasi semakin meningkat."`,
            `"Semangat Ananda ${boldItalicName}! Terus berusaha dan jangan menyerah. Dengan latihan yang lebih konsisten, insya Allah prestasi akan semakin membaik."`,
            `"Ananda ${boldItalicName} perlu meningkatkan usaha dan konsistensi belajar. Jangan ragu untuk bertanya kepada ustadz/ustadzah jika ada kesulitan."`
        ],
        'D': [
            `"Ananda ${boldItalicName} perlu meningkatkan usaha dan kedisiplinan dalam belajar. Konsultasikan dengan ustadz/ustadzah untuk mendapatkan bimbingan yang lebih intensif."`,
            `"Semangat Ananda ${boldItalicName}! Masih banyak kesempatan untuk memperbaiki prestasi. Tingkatkan kedisiplinan, fokus, dan jangan ragu meminta bantuan."`,
            `"Ananda ${boldItalicName} memerlukan perhatian dan bimbingan lebih. Mari bersama-sama berusaha lebih keras agar prestasi semakin meningkat."`
        ],
        'E': [
            `"Ananda ${boldItalicName} memerlukan perhatian khusus dan bimbingan intensif. Mari kita bersama-sama berusaha lebih keras dan konsisten dalam belajar."`,
            `"Ananda ${boldItalicName} perlu meningkatkan usaha secara signifikan. Orang tua dan ustadz/ustadzah akan memberikan pendampingan lebih intensif agar prestasi dapat meningkat."`,
            `"Semangat Ananda ${boldItalicName}! Jangan berkecil hati. Dengan bimbingan yang tepat dan usaha yang sungguh-sungguh, insya Allah prestasi akan membaik."`
        ]
    };

    const gradeMessages = messages[grade as keyof typeof messages] || messages['E'];
    const index = Math.floor(finalScore) % gradeMessages.length;
    return gradeMessages[index];
};

// Generate summary note for a category
export const getCategoryNote = (
    studentName: string,
    scores: Record<string, number>,
    category: 'akhlak' | 'kedisiplinan',
    scale?: Record<string, number> | null
): string => {
    const boldItalicName = `<strong><em>${studentName}</em></strong>`;
    const average = calculateAverage(scores);
    const values = Object.values(scores);
    if (values.length === 0) return '';
    const lowest = Math.min(...values);
    const lowestItems = Object.entries(scores).filter(([, v]) => v === lowest).map(([k]) => k);

    const thresholdA = scale?.A ?? 85;
    const thresholdB = scale?.B ?? 75;
    const thresholdC = scale?.C ?? 65;

    if (average >= thresholdA) {
        return category === 'akhlak'
            ? `Ananda ${boldItalicName} menunjukkan akhlak yang sangat baik secara keseluruhan. Alhamdulillah, terus pertahankan dan jadilah teladan bagi teman-teman.`
            : `Ananda ${boldItalicName} menunjukkan kedisiplinan yang sangat baik. Maa syaa Allah, konsistensi ini patut dipertahankan dan ditingkatkan.`;
    } else if (average >= thresholdB) {
        return category === 'akhlak'
            ? `Ananda ${boldItalicName} sudah menunjukkan akhlak yang baik. Tingkatkan lagi terutama dalam aspek ${lowestItems[0].toLowerCase()} agar lebih sempurna.`
            : `Ananda ${boldItalicName} sudah cukup disiplin. Perlu peningkatan terutama dalam ${lowestItems[0].toLowerCase()} agar lebih konsisten.`;
    } else if (average >= thresholdC) {
        return category === 'akhlak'
            ? `Ananda ${boldItalicName} perlu meningkatkan akhlak, terutama dalam ${lowestItems.slice(0, 2).map(i => i.toLowerCase()).join(' dan ')}. Mari kita perbaiki bersama dengan bimbingan ustadz/ustadzah.`
            : `Ananda ${boldItalicName} perlu meningkatkan kedisiplinan, khususnya ${lowestItems.slice(0, 2).map(i => i.toLowerCase()).join(' dan ')}. Buat jadwal yang lebih teratur dan konsisten.`;
    } else {
        return category === 'akhlak'
            ? `Ananda ${boldItalicName} memerlukan bimbingan intensif dalam pembinaan akhlak. Orang tua dan ustadz/ustadzah akan bekerja sama memberikan pendampingan khusus.`
            : `Ananda ${boldItalicName} memerlukan perhatian serius dalam kedisiplinan. Diperlukan kerja sama orang tua dan lembaga untuk perbaikan yang signifikan.`;
    }
};

export const formatScore = (num: number) => num.toFixed(2);