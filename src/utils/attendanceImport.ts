import * as XLSX from 'xlsx';
import type { ReportCard, Student } from '../types';
import {
    calculateAttendanceScore,
    calculateAverage,
    filterKedisiplinanByShift,
} from './grading';

export interface AttendanceExcelRowInput {
    rowNumber: number;
    nis?: string;
    nama?: string;
    halaqah?: string;
    jumlah_hari_efektif: unknown;
    sakit: unknown;
    izin: unknown;
    alpa: unknown;
}

export interface ParsedAttendanceRow {
    rowNumber: number;
    rawNis: string;
    rawNama: string;
    rawHalaqah: string;
    student: Student | null;
    existingReport: ReportCard | null;
    jumlahHariEfektif: number;
    sakit: number;
    izin: number;
    alpa: number;
    attendanceScore: number;
    status: 'update' | 'create' | 'error';
    errorReason?: string;
}

const normalizeHeaderKey = (key: string): string =>
    key
        .toLowerCase()
        .replace(/[_/\-()]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

const normalizeText = (value: unknown): string =>
    String(value ?? '')
        .replace(/\s+/g, ' ')
        .trim();

const pickField = (row: Record<string, unknown>, aliases: string[]): unknown => {
    const normalizedEntries = Object.entries(row).map(([k, v]) => [normalizeHeaderKey(k), v] as const);
    for (const alias of aliases) {
        const found = normalizedEntries.find(([normKey]) => normKey === alias);
        if (found !== undefined) return found[1];
    }
    return undefined;
};

/** Parse non-negative integer value from Excel cell. Empty string/null/undefined maps to fallback if provided. */
export const parseNonNegativeInt = (
    raw: unknown,
    options: { fallback?: number; min?: number; fieldLabel: string }
): { value: number; error?: string } => {
    if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
        if (options.fallback !== undefined) {
            return { value: options.fallback };
        }
        return { value: 0, error: `${options.fieldLabel} kosong` };
    }

    const num = typeof raw === 'number' ? raw : Number(String(raw).trim().replace(',', '.'));
    if (!Number.isFinite(num)) {
        return { value: 0, error: `${options.fieldLabel} bukan angka valid ("${String(raw)}")` };
    }

    const rounded = Math.round(num);
    const min = options.min ?? 0;
    if (rounded < min) {
        return { value: rounded, error: `${options.fieldLabel} minimal ${min}` };
    }

    return { value: rounded };
};

/**
 * Konversi baris-baris mentah sheet Excel ke row terstruktur dengan alias header yang fleksibel.
 */
export const normalizeRawExcelRows = (rawRows: Record<string, unknown>[]): AttendanceExcelRowInput[] => {
    return rawRows.map((row, idx) => ({
        rowNumber: idx + 2, // Baris 1 = header Excel
        nis: normalizeText(pickField(row, ['nis', 'no induk', 'nomor induk', 'no induk santri'])),
        nama: normalizeText(pickField(row, ['nama santri', 'nama', 'santri', 'nama lengkap'])),
        halaqah: normalizeText(pickField(row, ['halaqah', 'kelompok', 'kelas'])),
        jumlah_hari_efektif: pickField(row, [
            'jumlah hari efektif',
            'hari efektif',
            'jumlah efektif',
            'efektif',
            'jumlah_hari_efektif',
        ]),
        sakit: pickField(row, ['sakit', 's']),
        izin: pickField(row, ['izin', 'ijin', 'i']),
        alpa: pickField(row, ['alpa', 'alpha', 'tanpa keterangan', 'alpa tanpa keterangan', 'a']),
    }));
};

/**
 * Validasi dan cocokkan baris Excel ke daftar santri aktif & report card yang sudah ada.
 */
export const parseAndValidateAttendanceRows = (options: {
    rows: AttendanceExcelRowInput[];
    students: Student[];
    existingReports: ReportCard[];
    defaultEffectiveDays: number;
}): ParsedAttendanceRow[] => {
    const { rows, students, existingReports, defaultEffectiveDays } = options;
    const safeDefaultEffDays = defaultEffectiveDays > 0 ? Math.round(defaultEffectiveDays) : 120;

    const activeStudents = students.filter(s => s.is_active !== false);
    const reportByStudentId = new Map<string, ReportCard>();
    existingReports.forEach(rc => reportByStudentId.set(rc.student_id, rc));

    const studentsByNis = new Map<string, Student[]>();
    const studentsByName = new Map<string, Student[]>();

    for (const s of activeStudents) {
        const nisKey = normalizeText(s.nis).toLowerCase();
        if (nisKey) {
            const list = studentsByNis.get(nisKey) || [];
            list.push(s);
            studentsByNis.set(nisKey, list);
        }
        const nameKey = normalizeText(s.nama).toLowerCase();
        if (nameKey) {
            const list = studentsByName.get(nameKey) || [];
            list.push(s);
            studentsByName.set(nameKey, list);
        }
    }

    const firstPass = rows
        // Lewati baris kosong total (tidak ada NIS, Nama, maupun angka absensi)
        .filter(r => {
            const hasIdentifier = Boolean(r.nis || r.nama);
            const hasAnyNumber = [r.jumlah_hari_efektif, r.sakit, r.izin, r.alpa].some(
                v => v !== undefined && v !== null && String(v).trim() !== ''
            );
            return hasIdentifier || hasAnyNumber;
        })
        .map((row): ParsedAttendanceRow => {
            const rawNis = normalizeText(row.nis);
            const rawNama = normalizeText(row.nama);
            const rawHalaqah = normalizeText(row.halaqah);

            let matchedStudent: Student | null = null;
            let matchError: string | undefined;

            if (rawNis) {
                const byNis = studentsByNis.get(rawNis.toLowerCase()) || [];
                if (byNis.length === 1) {
                    matchedStudent = byNis[0];
                } else if (byNis.length > 1) {
                    matchError = `NIS "${rawNis}" tercatat ganda di data santri`;
                }
            }

            if (!matchedStudent && !matchError && rawNama) {
                const byName = studentsByName.get(rawNama.toLowerCase()) || [];
                if (byName.length === 1) {
                    matchedStudent = byName[0];
                } else if (byName.length > 1) {
                    if (rawHalaqah) {
                        const narrow = byName.filter(
                            s => normalizeText(s.halaqah_data?.nama).toLowerCase() === rawHalaqah.toLowerCase()
                        );
                        if (narrow.length === 1) {
                            matchedStudent = narrow[0];
                        } else {
                            matchError = `Nama "${rawNama}" ganda (${byName.length} santri) — isi kolom NIS agar akurat`;
                        }
                    } else {
                        matchError = `Nama "${rawNama}" ganda (${byName.length} santri) — isi kolom NIS agar akurat`;
                    }
                }
            }

            if (!matchedStudent && !matchError) {
                matchError = rawNis || rawNama
                    ? `Santri tidak ditemukan (${rawNis ? `NIS: ${rawNis}` : `Nama: ${rawNama}`})`
                    : 'Kolom NIS dan Nama Santri kosong';
            }

            const effParsed = parseNonNegativeInt(row.jumlah_hari_efektif, {
                fallback: safeDefaultEffDays,
                min: 1,
                fieldLabel: 'Jumlah Hari Efektif',
            });
            const sakitParsed = parseNonNegativeInt(row.sakit, { fallback: 0, min: 0, fieldLabel: 'Sakit' });
            const izinParsed = parseNonNegativeInt(row.izin, { fallback: 0, min: 0, fieldLabel: 'Izin' });
            const alpaParsed = parseNonNegativeInt(row.alpa, { fallback: 0, min: 0, fieldLabel: 'Alpa' });

            const firstNumericError =
                effParsed.error || sakitParsed.error || izinParsed.error || alpaParsed.error;

            const attendanceScore = firstNumericError
                ? 0
                : calculateAttendanceScore(effParsed.value, sakitParsed.value, izinParsed.value, alpaParsed.value);

            const errorReason = matchError || firstNumericError;
            const existingReport = matchedStudent ? reportByStudentId.get(matchedStudent.id) || null : null;

            return {
                rowNumber: row.rowNumber,
                rawNis,
                rawNama,
                rawHalaqah,
                student: matchedStudent,
                existingReport,
                jumlahHariEfektif: effParsed.value,
                sakit: sakitParsed.value,
                izin: izinParsed.value,
                alpa: alpaParsed.value,
                attendanceScore,
                status: errorReason ? 'error' : existingReport ? 'update' : 'create',
                errorReason,
            };
        });

    // Deteksi duplikasi santri dalam file Excel agar tidak saling menimpa diam-diam
    const studentRowCounts = new Map<string, number[]>();
    for (const item of firstPass) {
        if (item.student && !item.errorReason) {
            const arr = studentRowCounts.get(item.student.id) || [];
            arr.push(item.rowNumber);
            studentRowCounts.set(item.student.id, arr);
        }
    }

    return firstPass.map((item) => {
        if (item.student && !item.errorReason) {
            const rowsForStudent = studentRowCounts.get(item.student.id) || [];
            if (rowsForStudent.length > 1) {
                return {
                    ...item,
                    status: 'error',
                    errorReason: `Santri ganda di file Excel (baris ${rowsForStudent.join(', ')})`,
                };
            }
        }
        return item;
    });
};

/**
 * Bangun payload aman untuk insert/update report_cards tanpa menghapus nilai Akhlak, Kognitif, maupun Catatan.
 */
export const buildAttendanceReportPayload = (options: {
    student: Student;
    semesterId: string;
    existingReport: ReportCard | null;
    jumlahHariEfektif: number;
    sakit: number;
    izin: number;
    alpa: number;
    nowIso?: string;
}) => {
    const {
        student,
        semesterId,
        existingReport,
        jumlahHariEfektif,
        sakit,
        izin,
        alpa,
        nowIso = new Date().toISOString(),
    } = options;

    const shift = student.halaqah_data?.shift || student.shift || 'Sore';
    const attendanceScore = calculateAttendanceScore(jumlahHariEfektif, sakit, izin, alpa);

    if (existingReport) {
        const mergedKedisiplinan = filterKedisiplinanByShift(
            { ...(existingReport.kedisiplinan || {}), Kehadiran: attendanceScore },
            shift
        );
        return {
            mode: 'update' as const,
            reportId: existingReport.id,
            payload: {
                jumlah_hari_efektif: jumlahHariEfektif,
                sakit,
                izin,
                alpa,
                kedisiplinan: mergedKedisiplinan,
                nilai_akhir_kedisiplinan: calculateAverage(mergedKedisiplinan),
                updated_at: nowIso,
            },
        };
    }

    const newKedisiplinan = { Kehadiran: attendanceScore };
    return {
        mode: 'create' as const,
        reportId: null,
        payload: {
            student_id: student.id,
            semester_id: semesterId,
            akhlak: {},
            kedisiplinan: newKedisiplinan,
            kognitif: {},
            uas_tulis: 0,
            uas_lisan: 0,
            nilai_akhir_akhlak: 0,
            nilai_akhir_kedisiplinan: attendanceScore,
            nilai_akhir_kognitif: 0,
            catatan: '',
            sakit,
            izin,
            alpa,
            jumlah_hari_efektif: jumlahHariEfektif,
            updated_at: nowIso,
        },
    };
};

/**
 * Generate & download file Excel template berisi daftar santri aktif beserta nilai kehadiran saat ini.
 */
export const downloadAttendanceTemplateExcel = (options: {
    students: Student[];
    existingReports: ReportCard[];
    defaultEffectiveDays: number;
    semesterLabel: string;
    halaqahLabel?: string;
}) => {
    const { students, existingReports, defaultEffectiveDays, semesterLabel, halaqahLabel } = options;
    const reportByStudentId = new Map<string, ReportCard>();
    existingReports.forEach(rc => reportByStudentId.set(rc.student_id, rc));

    const sortedStudents = [...students].sort((a, b) => {
        const halA = a.halaqah_data?.nama || 'zzz';
        const halB = b.halaqah_data?.nama || 'zzz';
        if (halA !== halB) return halA.localeCompare(halB, 'id');
        return a.nama.localeCompare(b.nama, 'id');
    });

    const dataRows = sortedStudents.map((s) => {
        const existing = reportByStudentId.get(s.id);
        return {
            NIS: s.nis || '',
            'Nama Santri': s.nama,
            Halaqah: s.halaqah_data?.nama || s.halaqah || '-',
            Shift: s.halaqah_data?.shift || s.shift || 'Sore',
            'Jumlah Hari Efektif': existing?.jumlah_hari_efektif || defaultEffectiveDays || 120,
            Sakit: existing?.sakit ?? 0,
            Izin: existing?.izin ?? 0,
            Alpa: existing?.alpa ?? 0,
        };
    });

    const sheetData = XLSX.utils.json_to_sheet(
        dataRows.length > 0
            ? dataRows
            : [
                  {
                      NIS: '2024001',
                      'Nama Santri': 'Contoh Santri',
                      Halaqah: 'Halaqah 1',
                      Shift: 'Sore',
                      'Jumlah Hari Efektif': defaultEffectiveDays || 120,
                      Sakit: 0,
                      Izin: 0,
                      Alpa: 0,
                  },
              ]
    );
    sheetData['!cols'] = [
        { wch: 16 },
        { wch: 28 },
        { wch: 20 },
        { wch: 10 },
        { wch: 20 },
        { wch: 10 },
        { wch: 10 },
        { wch: 10 },
    ];

    const guideRows = [
        { Keterangan: 'Panduan Pengisian Template Kehadiran Santri', Detail: semesterLabel },
        {
            Keterangan: 'Kolom Wajib Diisi',
            Detail: 'Isi angka bulat >= 0 pada kolom Sakit, Izin, Alpa, dan angka >= 1 pada Jumlah Hari Efektif.',
        },
        {
            Keterangan: 'Pencocokan Santri',
            Detail: 'Sistem mencocokkan berdasarkan NIS terlebih dahulu. Jika NIS kosong, dicocokkan lewat Nama Santri (+ Halaqah).',
        },
        {
            Keterangan: 'Rumus Nilai Kehadiran',
            Detail: 'Nilai Kehadiran = ((Hari Efektif - (0.25*Sakit + 0.5*Izin + 1.5*Alpa)) / Hari Efektif) * 100 (rentang 10-100).',
        },
        {
            Keterangan: 'Keamanan Data Nilai Lain',
            Detail: 'Import ini hanya mengisi Jumlah Hari Efektif, Sakit, Izin, Alpa, dan Nilai Kehadiran. Nilai Akhlak, Tahfidz, Tahsin, UAS, dan Catatan tidak terhapus.',
        },
    ];
    const sheetGuide = XLSX.utils.json_to_sheet(guideRows);
    sheetGuide['!cols'] = [{ wch: 26 }, { wch: 80 }];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheetData, 'Data Kehadiran');
    XLSX.utils.book_append_sheet(workbook, sheetGuide, 'Panduan');

    const safeSlug = (halaqahLabel || semesterLabel || 'semua')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');
    XLSX.writeFile(workbook, `template_kehadiran_${safeSlug}.xlsx`);
};
