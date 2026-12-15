import * as XLSX from 'xlsx';
import type { Halaqah, Student } from '../types';

export interface StudentExportRow {
    No: number;
    NIS: string;
    Nama: string;
    Halaqah: string;
    Shift: string;
    'Nama Orang Tua': string;
    'Jenis Kelamin': string;
    'Tanggal Lahir': string;
    Status: string;
}

const formatGenderLabel = (jk?: string | null): string => {
    if (!jk) return '';
    const upper = jk.trim().toUpperCase();
    if (upper === 'L') return 'Laki-laki';
    if (upper === 'P') return 'Perempuan';
    return jk;
};

/**
 * Susun array baris siap-export untuk seluruh data santri dengan nama halaqah tersinkron.
 */
export const buildStudentExportRows = (
    students: Student[],
    halaqahList?: Halaqah[] | null
): StudentExportRow[] => {
    const halaqahMap = new Map<string, Halaqah>();
    (halaqahList || []).forEach((h) => halaqahMap.set(h.id, h));

    const sorted = [...students].sort((a, b) => {
        const halA = (a.halaqah_id ? halaqahMap.get(a.halaqah_id)?.nama : undefined) || a.halaqah_data?.nama || a.halaqah || 'zzz';
        const halB = (b.halaqah_id ? halaqahMap.get(b.halaqah_id)?.nama : undefined) || b.halaqah_data?.nama || b.halaqah || 'zzz';
        const halCompare = halA.localeCompare(halB, 'id');
        if (halCompare !== 0) return halCompare;
        return (a.nama || '').localeCompare(b.nama || '', 'id');
    });

    return sorted.map((student, idx) => {
        const halaqahObj = student.halaqah_id ? halaqahMap.get(student.halaqah_id) : undefined;
        const halaqahName = halaqahObj?.nama || student.halaqah_data?.nama || student.halaqah || '';
        const shift = student.shift || halaqahObj?.shift || student.halaqah_data?.shift || 'Sore';

        return {
            No: idx + 1,
            NIS: student.nis || '',
            Nama: student.nama || '',
            Halaqah: halaqahName,
            Shift: shift,
            'Nama Orang Tua': student.nama_orang_tua || '',
            'Jenis Kelamin': formatGenderLabel(student.jenis_kelamin),
            'Tanggal Lahir': student.tanggal_lahir || '',
            Status: student.is_active === false ? 'Nonaktif' : 'Aktif',
        };
    });
};

/**
 * Bangun workbook Excel (.xlsx) berisi semua data santri.
 */
export const createStudentsExportWorkbook = (
    students: Student[],
    halaqahList?: Halaqah[] | null
): XLSX.WorkBook => {
    const rows = buildStudentExportRows(students, halaqahList);
    const worksheet = XLSX.utils.json_to_sheet(rows);
    worksheet['!cols'] = [
        { wch: 6 },  // No
        { wch: 16 }, // NIS
        { wch: 30 }, // Nama
        { wch: 20 }, // Halaqah
        { wch: 10 }, // Shift
        { wch: 28 }, // Nama Orang Tua
        { wch: 14 }, // Jenis Kelamin
        { wch: 15 }, // Tanggal Lahir
        { wch: 12 }, // Status
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Data Santri');
    return workbook;
};

/**
 * Download semua data santri sebagai file .xlsx.
 */
export const exportStudentsToExcel = (
    students: Student[],
    halaqahList?: Halaqah[] | null,
    date: Date = new Date()
): number => {
    const workbook = createStudentsExportWorkbook(students, halaqahList);
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    XLSX.writeFile(workbook, `data_semua_santri_${yyyy}-${mm}-${dd}.xlsx`);
    return students.length;
};
