import type { Halaqah, SettingsLembaga, Student, TahsinMaster } from '../types';
import {
    calculateAverage,
    calculateFinalScore,
    calculateKognitifScore,
    calculateTahfidzAverage,
    DEFAULT_WEIGHTS,
    filterKedisiplinanByShift,
    getPredikat,
    resolveActiveTahsinItems,
    resolveHalaqahKognitifConfig,
} from './grading';

export interface LegerRow {
    student_id: string;
    student_name: string;
    nis: string;
    halaqah_name: string;
    halaqah_id: string;
    nilai_akhir_akhlak: number;
    nilai_akhir_kedisiplinan: number;
    nilai_akhir_kognitif: number;
    nilai_akhir_total: number;
}

export type LegerSortConfig = {
    key: keyof LegerRow;
    direction: 'asc' | 'desc';
} | null;

export interface LegerStats {
    total: number;
    avgTotal: number;
    avgAkh: number;
    avgKed: number;
    avgKog: number;
    distribution: Record<string, number>;
}

/**
 * Hitung daftar baris Leger Nilai dari data report_cards, students, halaqah, dan konfigurasi lembaga.
 * Dipakai bersama oleh LegerNilai dan LegerPrint agar hasil selalu identik.
 */
export const computeLegerRows = (options: {
    reportCards: any[];
    students: Student[];
    halaqahs: Halaqah[];
    settings?: Partial<SettingsLembaga> | null;
    tahsinMasterList?: TahsinMaster[];
    selectedHalaqahId?: string;
    assignedHalaqahIds?: string[];
}): LegerRow[] => {
    const {
        reportCards,
        students,
        halaqahs,
        settings,
        tahsinMasterList,
        selectedHalaqahId = '',
        assignedHalaqahIds = [],
    } = options;

    const weights = settings
        ? {
              bobot_akhlak: settings.bobot_akhlak ?? DEFAULT_WEIGHTS.bobot_akhlak,
              bobot_kedisiplinan: settings.bobot_kedisiplinan ?? DEFAULT_WEIGHTS.bobot_kedisiplinan,
              bobot_kognitif: settings.bobot_kognitif ?? DEFAULT_WEIGHTS.bobot_kognitif,
          }
        : DEFAULT_WEIGHTS;

    const studentMap = new Map<string, Student>();
    students.forEach((s) => studentMap.set(s.id, s));

    const halaqahMap = new Map<string, Halaqah>();
    halaqahs.forEach((h) => halaqahMap.set(h.id, h));

    return (reportCards || [])
        .map((row: any) => {
            const student = studentMap.get(row.student_id);
            if (!student) return null;
            const halaqah = student.halaqah_id ? halaqahMap.get(student.halaqah_id) : undefined;
            return { row, student, halaqah };
        })
        .filter((entry): entry is { row: any; student: Student; halaqah: Halaqah | undefined } => {
            if (!entry) return false;
            const { student } = entry;
            if (!student.is_active) return false;
            if (selectedHalaqahId) return student.halaqah_id === selectedHalaqahId;
            if (assignedHalaqahIds.length > 0) {
                return Boolean(student.halaqah_id && assignedHalaqahIds.includes(student.halaqah_id));
            }
            return true;
        })
        .map(({ row, student, halaqah }): LegerRow => {
            const shift = halaqah?.shift || student.shift;
            const kognitifConfig = resolveHalaqahKognitifConfig(halaqah, settings);

            const nilaiAkhlak =
                Object.keys(row.akhlak || {}).length > 0
                    ? calculateAverage(row.akhlak)
                    : (row.nilai_akhir_akhlak || 0);

            const cleanKed = filterKedisiplinanByShift(row.kedisiplinan || {}, shift);
            const nilaiKed =
                Object.keys(cleanKed).length > 0
                    ? calculateAverage(cleanKed)
                    : (row.nilai_akhir_kedisiplinan || 0);

            const tp = row.tahfidz_progress || [];
            const tahfidzAvg =
                tp.length > 0
                    ? calculateTahfidzAverage(tp)
                    : row.kognitif?.Tahfidz
                    ? calculateAverage(row.kognitif.Tahfidz)
                    : 0;

            const tahsinScores = row.kognitif?.Tahsin || {};
            const activeTahsinItems = resolveActiveTahsinItems(halaqah, tahsinMasterList);
            const filteredTahsin: Record<string, number> = {};
            activeTahsinItems.forEach((item) => {
                if (tahsinScores[item] !== undefined) {
                    filteredTahsin[item] = tahsinScores[item];
                }
            });
            const tahsinAvg =
                Object.keys(filteredTahsin).length > 0
                    ? calculateAverage(filteredTahsin)
                    : calculateAverage(tahsinScores);

            const hasRawKog =
                tp.length > 0 ||
                Object.keys(tahsinScores).length > 0 ||
                (row.uas_tulis || 0) > 0 ||
                (row.uas_lisan || 0) > 0;

            const nilaiKognitif = hasRawKog
                ? calculateKognitifScore(
                      {
                          tahfidzScore: tahfidzAvg,
                          tahsinAvg,
                          uasTulis: row.uas_tulis || 0,
                          uasLisan: row.uas_lisan || 0,
                      },
                      { activeComponents: kognitifConfig }
                  )
                : (row.nilai_akhir_kognitif || 0);

            return {
                student_id: row.student_id,
                student_name: student.nama || '-',
                nis: student.nis || '-',
                halaqah_id: student.halaqah_id || '',
                halaqah_name: halaqah?.nama || '-',
                nilai_akhir_akhlak: nilaiAkhlak,
                nilai_akhir_kedisiplinan: nilaiKed,
                nilai_akhir_kognitif: nilaiKognitif,
                nilai_akhir_total: calculateFinalScore(nilaiAkhlak, nilaiKed, nilaiKognitif, weights),
            };
        });
};

export const sortLegerRows = (rows: LegerRow[], sortConfig: LegerSortConfig): LegerRow[] => {
    if (!rows || rows.length === 0) return [];
    if (!sortConfig) return rows;

    return [...rows].sort((a, b) => {
        const aValue = a[sortConfig.key];
        const bValue = b[sortConfig.key];

        if (typeof aValue === 'string' && typeof bValue === 'string') {
            return sortConfig.direction === 'asc'
                ? aValue.localeCompare(bValue)
                : bValue.localeCompare(aValue);
        }

        const numA = Number(aValue);
        const numB = Number(bValue);
        if (numA < numB) return sortConfig.direction === 'asc' ? -1 : 1;
        if (numA > numB) return sortConfig.direction === 'asc' ? 1 : -1;
        return 0;
    });
};

export const computeLegerStats = (
    rows: LegerRow[],
    skalaPenilaian?: Record<string, number>
): LegerStats | null => {
    if (!rows || rows.length === 0) return null;
    const n = rows.length;
    const avgTotal = rows.reduce((acc, r) => acc + r.nilai_akhir_total, 0) / n;
    const avgAkh = rows.reduce((acc, r) => acc + r.nilai_akhir_akhlak, 0) / n;
    const avgKed = rows.reduce((acc, r) => acc + r.nilai_akhir_kedisiplinan, 0) / n;
    const avgKog = rows.reduce((acc, r) => acc + r.nilai_akhir_kognitif, 0) / n;

    const distribution = rows.reduce((acc: Record<string, number>, r) => {
        const grade = getPredikat(r.nilai_akhir_total, skalaPenilaian);
        acc[grade] = (acc[grade] || 0) + 1;
        return acc;
    }, {});

    return {
        total: n,
        avgTotal,
        avgAkh,
        avgKed,
        avgKog,
        distribution,
    };
};
