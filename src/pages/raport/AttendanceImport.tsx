import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as XLSX from 'xlsx';
import {
    AlertTriangle,
    CheckCircle2,
    Download,
    FileSpreadsheet,
    Loader2,
    RotateCcw,
    ShieldAlert,
    Upload,
} from 'lucide-react';
import { tursoClient as db } from '../../lib/turso-client';
import { useAuth } from '../../hooks/useAuth';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '../../components/ui/table';
import { useToast } from '../../components/ui/use-toast';
import type { AcademicYear, Halaqah, ReportCard, Semester, Student } from '../../types';
import {
    buildAttendanceReportPayload,
    downloadAttendanceTemplateExcel,
    normalizeRawExcelRows,
    parseAndValidateAttendanceRows,
    type AttendanceExcelRowInput,
    type ParsedAttendanceRow,
} from '../../utils/attendanceImport';

type PreviewFilter = 'all' | 'valid' | 'error';

export default function AttendanceImport() {
    const { session } = useAuth();
    const { toast } = useToast();
    const queryClient = useQueryClient();
    const fileInputRef = useRef<HTMLInputElement>(null);

    const [selectedSemesterId, setSelectedSemesterId] = useState<string>('');
    const [selectedHalaqahId, setSelectedHalaqahId] = useState<string>('all');
    const [defaultEffectiveDays, setDefaultEffectiveDays] = useState<number>(120);
    const [uploadedFileName, setUploadedFileName] = useState<string>('');
    const [rawExcelRows, setRawExcelRows] = useState<AttendanceExcelRowInput[] | null>(null);
    const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('all');
    const [isImporting, setIsImporting] = useState(false);
    const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);
    const [lastSummary, setLastSummary] = useState<{
        updated: number;
        created: number;
        failed: { label: string; reason: string }[];
    } | null>(null);

    // Cek role user (wajib Admin)
    const { data: userRole, isLoading: isLoadingRole } = useQuery({
        queryKey: ['user_role', session?.user?.id],
        enabled: !!session?.user?.id,
        queryFn: async () => {
            if (session?.user?.id === 'bypass-admin-local') {
                return 'admin' as const;
            }
            const { data } = await db
                .from('users')
                .select('role')
                .eq('id', session!.user!.id)
                .single();
            return data?.role as 'admin' | 'guru' | 'viewer' | 'pembimbing' | undefined;
        },
    });

    const isAdmin = userRole === 'admin';

    // Data Semester + Tahun Ajaran
    const { data: semesters } = useQuery({
        queryKey: ['attendance_import_semesters'],
        enabled: isAdmin,
        queryFn: async () => {
            const [{ data: semList, error: semErr }, { data: yearList, error: yearErr }] = await Promise.all([
                db.from('semesters').select('*'),
                db.from('academic_years').select('*'),
            ]);
            if (semErr) throw semErr;
            if (yearErr) throw yearErr;

            const yearMap = new Map<string, AcademicYear>();
            (yearList || []).forEach((y: AcademicYear) => yearMap.set(y.id, y));

            return ((semList || []) as Semester[])
                .map((sem) => ({
                    ...sem,
                    academic_year: yearMap.get(sem.academic_year_id),
                }))
                .sort((a, b) => {
                    if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
                    const yrA = a.academic_year?.tahun_ajaran || '';
                    const yrB = b.academic_year?.tahun_ajaran || '';
                    if (yrA !== yrB) return yrB.localeCompare(yrA, 'id');
                    return a.nama.localeCompare(b.nama, 'id');
                });
        },
    });

    // Pilih semester aktif secara default
    useEffect(() => {
        if (semesters && semesters.length > 0 && !selectedSemesterId) {
            const active = semesters.find((s) => s.is_active) || semesters[0];
            setSelectedSemesterId(active.id);
            setDefaultEffectiveDays(active.jumlah_hari_efektif || 120);
        }
    }, [semesters, selectedSemesterId]);

    const selectedSemester = useMemo(
        () => semesters?.find((s) => s.id === selectedSemesterId) || null,
        [semesters, selectedSemesterId]
    );

    // Data Halaqah
    const { data: halaqahList } = useQuery({
        queryKey: ['attendance_import_halaqah'],
        enabled: isAdmin,
        queryFn: async () => {
            const { data, error } = await db.from('halaqah').select('*').order('nama');
            if (error) throw error;
            return (data || []) as Halaqah[];
        },
    });

    // Data Santri Aktif + relasi Halaqah
    const { data: students, isLoading: isLoadingStudents } = useQuery({
        queryKey: ['attendance_import_students', halaqahList],
        enabled: isAdmin && !!halaqahList,
        queryFn: async () => {
            const { data, error } = await db
                .from('students')
                .select('*')
                .eq('is_active', true)
                .order('nama');
            if (error) throw error;

            const halaqahMap = new Map<string, Halaqah>();
            (halaqahList || []).forEach((h) => halaqahMap.set(h.id, h));

            return ((data || []) as Student[]).map((s) => ({
                ...s,
                halaqah_data: s.halaqah_id ? halaqahMap.get(s.halaqah_id) : undefined,
            }));
        },
    });

    // Report card yang sudah ada untuk semester terpilih
    const { data: existingReports, isLoading: isLoadingReports } = useQuery({
        queryKey: ['attendance_import_reports', selectedSemesterId],
        enabled: isAdmin && !!selectedSemesterId,
        queryFn: async () => {
            const { data, error } = await db
                .from('report_cards')
                .select('*')
                .eq('semester_id', selectedSemesterId);
            if (error) throw error;
            return (data || []) as ReportCard[];
        },
    });

    const templateStudents = useMemo(() => {
        if (!students) return [];
        if (selectedHalaqahId === 'all') return students;
        return students.filter((s) => s.halaqah_id === selectedHalaqahId);
    }, [students, selectedHalaqahId]);

    // Hasil validasi & pencocokan baris Excel
    const parsedRows = useMemo<ParsedAttendanceRow[]>(() => {
        if (!rawExcelRows || !students || !existingReports) return [];
        return parseAndValidateAttendanceRows({
            rows: rawExcelRows,
            students,
            existingReports,
            defaultEffectiveDays,
        });
    }, [rawExcelRows, students, existingReports, defaultEffectiveDays]);

    const summaryStats = useMemo(() => {
        const updateCount = parsedRows.filter((r) => r.status === 'update').length;
        const createCount = parsedRows.filter((r) => r.status === 'create').length;
        const errorCount = parsedRows.filter((r) => r.status === 'error').length;
        return {
            total: parsedRows.length,
            valid: updateCount + createCount,
            updateCount,
            createCount,
            errorCount,
        };
    }, [parsedRows]);

    const visiblePreviewRows = useMemo(() => {
        if (previewFilter === 'valid') return parsedRows.filter((r) => r.status !== 'error');
        if (previewFilter === 'error') return parsedRows.filter((r) => r.status === 'error');
        return parsedRows;
    }, [parsedRows, previewFilter]);

    const handleSemesterChange = (nextId: string) => {
        setSelectedSemesterId(nextId);
        const found = semesters?.find((s) => s.id === nextId);
        if (found) {
            setDefaultEffectiveDays(found.jumlah_hari_efektif || 120);
        }
        setLastSummary(null);
    };

    const handleDownloadTemplate = () => {
        if (!students || !selectedSemester) {
            toast({
                variant: 'destructive',
                title: 'Data Belum Siap',
                description: 'Pilih semester dan tunggu daftar santri selesai dimuat.',
            });
            return;
        }

        const halaqahName =
            selectedHalaqahId === 'all'
                ? 'semua_halaqah'
                : halaqahList?.find((h) => h.id === selectedHalaqahId)?.nama || 'halaqah';
        const semesterLabel = `${selectedSemester.academic_year?.tahun_ajaran || ''} - ${selectedSemester.nama}`.trim();

        downloadAttendanceTemplateExcel({
            students: templateStudents,
            existingReports: existingReports || [],
            defaultEffectiveDays: defaultEffectiveDays > 0 ? defaultEffectiveDays : 120,
            semesterLabel,
            halaqahLabel: halaqahName,
        });

        toast({
            title: 'Template Diunduh',
            description: `Template Excel berisi ${templateStudents.length} santri aktif berhasil dibuat.`,
        });
    };

    const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            try {
                const buffer = new Uint8Array(event.target?.result as ArrayBuffer);
                const workbook = XLSX.read(buffer, { type: 'array' });
                const firstSheetName = workbook.SheetNames[0];
                if (!firstSheetName) {
                    throw new Error('Workbook Excel tidak memiliki sheet.');
                }

                const worksheet = workbook.Sheets[firstSheetName];
                const rawJson = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, {
                    defval: '',
                });

                if (!rawJson || rawJson.length === 0) {
                    toast({
                        variant: 'destructive',
                        title: 'File Kosong',
                        description: 'Tidak ditemukan baris data pada sheet pertama Excel.',
                    });
                    return;
                }

                setUploadedFileName(file.name);
                setRawExcelRows(normalizeRawExcelRows(rawJson));
                setPreviewFilter('all');
                setLastSummary(null);
            } catch (err: unknown) {
                const message = err instanceof Error ? err.message : 'Gagal membaca file Excel';
                toast({
                    variant: 'destructive',
                    title: 'Format File Tidak Valid',
                    description: message,
                });
            } finally {
                if (e.target) e.target.value = '';
            }
        };
        reader.readAsArrayBuffer(file);
    };

    const handleResetUpload = () => {
        setRawExcelRows(null);
        setUploadedFileName('');
        setPreviewFilter('all');
        setLastSummary(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const handleApplyImport = async () => {
        if (!selectedSemesterId || isImporting) return;
        const validRows = parsedRows.filter((r) => r.status !== 'error' && r.student);
        if (validRows.length === 0) {
            toast({
                variant: 'destructive',
                title: 'Tidak Ada Data Valid',
                description: 'Perbaiki baris yang bermasalah terlebih dahulu sebelum menerapkan.',
            });
            return;
        }

        setIsImporting(true);
        setImportProgress({ done: 0, total: validRows.length });
        setLastSummary(null);

        let updated = 0;
        let created = 0;
        const failed: { label: string; reason: string }[] = [];
        const CHUNK_SIZE = 8;

        for (let i = 0; i < validRows.length; i += CHUNK_SIZE) {
            const chunk = validRows.slice(i, i + CHUNK_SIZE);
            await Promise.all(
                chunk.map(async (row) => {
                    const student = row.student!;
                    const built = buildAttendanceReportPayload({
                        student,
                        semesterId: selectedSemesterId,
                        existingReport: row.existingReport,
                        jumlahHariEfektif: row.jumlahHariEfektif,
                        sakit: row.sakit,
                        izin: row.izin,
                        alpa: row.alpa,
                    });

                    try {
                        if (built.mode === 'update' && built.reportId) {
                            const { error } = await db
                                .from('report_cards')
                                .update(built.payload)
                                .eq('id', built.reportId);
                            if (error) throw new Error(error.message || 'Gagal memperbarui raport');
                            updated += 1;
                        } else {
                            const { error } = await db
                                .from('report_cards')
                                .insert([built.payload]);

                            if (error) {
                                // Antisipasi jika raport baru saja dibuat di tab lain (UNIQUE student_id, semester_id)
                                const { data: latestRow } = await db
                                    .from('report_cards')
                                    .select('*')
                                    .eq('student_id', student.id)
                                    .eq('semester_id', selectedSemesterId)
                                    .maybeSingle();

                                if (latestRow?.id) {
                                    const fallbackBuilt = buildAttendanceReportPayload({
                                        student,
                                        semesterId: selectedSemesterId,
                                        existingReport: latestRow as ReportCard,
                                        jumlahHariEfektif: row.jumlahHariEfektif,
                                        sakit: row.sakit,
                                        izin: row.izin,
                                        alpa: row.alpa,
                                    });
                                    const { error: fallbackErr } = await db
                                        .from('report_cards')
                                        .update(fallbackBuilt.payload)
                                        .eq('id', latestRow.id);
                                    if (fallbackErr) {
                                        throw new Error(fallbackErr.message || 'Gagal sinkron update raport');
                                    }
                                    updated += 1;
                                } else {
                                    throw new Error(error.message || 'Gagal menyimpan raport baru');
                                }
                            } else {
                                created += 1;
                            }
                        }
                    } catch (err: unknown) {
                        failed.push({
                            label: `${student.nama} (${student.nis || `Baris ${row.rowNumber}`})`,
                            reason: err instanceof Error ? err.message : 'Terjadi kesalahan sistem',
                        });
                    }
                })
            );

            setImportProgress({
                done: Math.min(i + chunk.length, validRows.length),
                total: validRows.length,
            });
        }

        await Promise.all([
            queryClient.invalidateQueries({ queryKey: ['attendance_import_reports', selectedSemesterId] }),
            queryClient.invalidateQueries({ queryKey: ['report_card'] }),
            queryClient.invalidateQueries({ queryKey: ['leger'] }),
            queryClient.invalidateQueries({ queryKey: ['peringkat'] }),
            queryClient.invalidateQueries({ queryKey: ['report_print'] }),
        ]);

        setIsImporting(false);
        setLastSummary({ updated, created, failed });

        if (failed.length === 0) {
            toast({
                title: 'Import Kehadiran Berhasil',
                description: `${updated} raport diperbarui dan ${created} raport baru dibuat.`,
            });
        } else {
            toast({
                variant: 'destructive',
                title: 'Import Selesai dengan Catatan',
                description: `Berhasil ${updated + created}, gagal ${failed.length} santri.`,
            });
        }
    };

    if (isLoadingRole) {
        return (
            <div className="flex items-center justify-center p-12 text-slate-500">
                <Loader2 className="mr-2 h-5 w-5 animate-spin text-emerald-600" />
                Memeriksa hak akses...
            </div>
        );
    }

    if (!isAdmin) {
        return (
            <Card className="mx-auto max-w-lg border-amber-200 bg-amber-50/50">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-amber-900">
                        <ShieldAlert className="h-5 w-5 text-amber-600" />
                        Akses Terbatas (Khusus Admin)
                    </CardTitle>
                    <p className="text-sm text-amber-800">
                        Fitur Import Kehadiran Excel hanya dapat diakses oleh pengguna dengan peran Administrator.
                    </p>
                </CardHeader>
                <CardContent>
                    <Button asChild variant="outline">
                        <Link to="/">Kembali ke Dashboard</Link>
                    </Button>
                </CardContent>
            </Card>
        );
    }

    const isLoadingData = isLoadingStudents || isLoadingReports;

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
                        <FileSpreadsheet className="h-6 w-6 text-emerald-600" />
                        Import Kehadiran dari Excel
                    </h1>
                    <p className="text-sm text-slate-600 mt-1">
                        Fitur khusus Admin untuk mengisi massal Jumlah Hari Efektif, Sakit, Izin, dan Alpa seluruh santri.
                    </p>
                </div>
                <span className="inline-flex w-fit items-center rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-medium text-emerald-800">
                    Nilai Akhlak, Tahfidz, Tahsin & UAS tidak diubah
                </span>
            </div>

            {/* Langkah 1: Pengaturan Semester & Download Template */}
            <Card>
                <CardHeader>
                    <CardTitle className="text-base">1. Pilih Semester & Download Template Excel</CardTitle>
                    <p className="text-sm text-slate-500">
                        Template otomatis berisi seluruh santri aktif beserta data kehadiran terakhir (jika sudah ada), sehingga Admin tinggal melengkapi angka kehadiran di Excel.
                    </p>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="grid gap-4 md:grid-cols-3">
                        <div className="space-y-1.5">
                            <Label htmlFor="semester-select">Semester Target</Label>
                            <select
                                id="semester-select"
                                value={selectedSemesterId}
                                onChange={(e) => handleSemesterChange(e.target.value)}
                                className="flex h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                            >
                                {(semesters || []).map((sem) => (
                                    <option key={sem.id} value={sem.id}>
                                        {sem.academic_year?.tahun_ajaran || '-'} — {sem.nama}
                                        {sem.is_active ? ' (Aktif)' : ''}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="space-y-1.5">
                            <Label htmlFor="default-effective-days">Default Hari Efektif</Label>
                            <Input
                                id="default-effective-days"
                                type="number"
                                min={1}
                                value={defaultEffectiveDays}
                                onChange={(e) => setDefaultEffectiveDays(Math.max(1, Number(e.target.value) || 1))}
                            />
                            <p className="text-[11px] text-slate-500">
                                Dipakai jika kolom Hari Efektif di Excel dikosongkan.
                            </p>
                        </div>

                        <div className="space-y-1.5">
                            <Label htmlFor="halaqah-template-filter">Isi Template Untuk</Label>
                            <select
                                id="halaqah-template-filter"
                                value={selectedHalaqahId}
                                onChange={(e) => setSelectedHalaqahId(e.target.value)}
                                className="flex h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                            >
                                <option value="all">Semua Halaqah ({students?.length || 0} Santri Aktif)</option>
                                {(halaqahList || []).map((h) => (
                                    <option key={h.id} value={h.id}>
                                        {h.nama} ({h.shift || 'Sore'})
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                        <div className="text-xs text-slate-600">
                            Kolom Excel: <strong>NIS</strong>, <strong>Nama Santri</strong>, <strong>Halaqah</strong>,{' '}
                            <strong>Shift</strong>, <strong>Jumlah Hari Efektif</strong>, <strong>Sakit</strong>,{' '}
                            <strong>Izin</strong>, <strong>Alpa</strong>.
                        </div>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={handleDownloadTemplate}
                            disabled={isLoadingData || !selectedSemester}
                        >
                            <Download className="mr-2 h-4 w-4 text-emerald-600" />
                            Download Template Excel ({templateStudents.length} Santri)
                        </Button>
                    </div>
                </CardContent>
            </Card>

            {/* Langkah 2: Upload Excel */}
            <Card>
                <CardHeader>
                    <CardTitle className="text-base">2. Upload File Excel & Pratinjau</CardTitle>
                    <p className="text-sm text-slate-500">
                        Upload file `.xlsx`, `.xls`, atau `.csv`. Data akan divalidasi terlebih dahulu dan ditampilkan sebagai pratinjau sebelum disimpan ke database.
                    </p>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                        <Input
                            ref={fileInputRef}
                            type="file"
                            accept=".xlsx,.xls,.csv"
                            onChange={handleFileUpload}
                            disabled={isImporting || isLoadingData}
                            className="max-w-md cursor-pointer"
                        />
                        {uploadedFileName && (
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={handleResetUpload}
                                disabled={isImporting}
                            >
                                <RotateCcw className="mr-1.5 h-4 w-4" />
                                Reset File
                            </Button>
                        )}
                    </div>

                    {isLoadingData && (
                        <div className="flex items-center gap-2 text-sm text-slate-500">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Memuat data santri & raport semester terpilih...
                        </div>
                    )}

                    {/* Ringkasan Hasil Eksekusi Terakhir */}
                    {lastSummary && (
                        <div
                            className={`rounded-lg border p-4 text-sm ${
                                lastSummary.failed.length === 0
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                                    : 'border-amber-200 bg-amber-50 text-amber-900'
                            }`}
                        >
                            <div className="flex items-center gap-2 font-semibold">
                                <CheckCircle2 className="h-4 w-4 shrink-0" />
                                Proses Import Selesai: {lastSummary.updated} raport diperbarui, {lastSummary.created} raport baru dibuat
                                {lastSummary.failed.length > 0 ? `, ${lastSummary.failed.length} gagal` : ''}.
                            </div>
                            {lastSummary.failed.length > 0 && (
                                <ul className="mt-2 list-disc pl-5 text-xs space-y-0.5">
                                    {lastSummary.failed.map((f, idx) => (
                                        <li key={idx}>
                                            <strong>{f.label}:</strong> {f.reason}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    )}

                    {/* Preview Table */}
                    {rawExcelRows && (
                        <div className="space-y-4 pt-2 border-t border-slate-200">
                            {/* Stat cards */}
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                                <div className="rounded-lg border bg-white p-3">
                                    <p className="text-xs text-slate-500">Total Baris Excel</p>
                                    <p className="text-xl font-bold text-slate-900">{summaryStats.total}</p>
                                </div>
                                <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3">
                                    <p className="text-xs text-blue-700">Update Raport Ada</p>
                                    <p className="text-xl font-bold text-blue-900">{summaryStats.updateCount}</p>
                                </div>
                                <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
                                    <p className="text-xs text-emerald-700">Buat Raport Baru</p>
                                    <p className="text-xl font-bold text-emerald-900">{summaryStats.createCount}</p>
                                </div>
                                <div className="rounded-lg border border-rose-200 bg-rose-50/60 p-3">
                                    <p className="text-xs text-rose-700">Bermasalah / Dilewati</p>
                                    <p className="text-xl font-bold text-rose-900">{summaryStats.errorCount}</p>
                                </div>
                            </div>

                            {/* Filter & Tombol Terapkan */}
                            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex flex-wrap items-center gap-2">
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant={previewFilter === 'all' ? 'default' : 'outline'}
                                        onClick={() => setPreviewFilter('all')}
                                    >
                                        Semua ({summaryStats.total})
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant={previewFilter === 'valid' ? 'default' : 'outline'}
                                        onClick={() => setPreviewFilter('valid')}
                                    >
                                        Siap Diproses ({summaryStats.valid})
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant={previewFilter === 'error' ? 'destructive' : 'outline'}
                                        onClick={() => setPreviewFilter('error')}
                                    >
                                        Bermasalah ({summaryStats.errorCount})
                                    </Button>
                                </div>

                                <Button
                                    type="button"
                                    onClick={handleApplyImport}
                                    disabled={isImporting || summaryStats.valid === 0 || !selectedSemesterId}
                                >
                                    {isImporting ? (
                                        <>
                                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                            Menyimpan {importProgress?.done || 0}/{importProgress?.total || 0}...
                                        </>
                                    ) : (
                                        <>
                                            <Upload className="mr-2 h-4 w-4" />
                                            Terapkan ke Database ({summaryStats.valid} Santri)
                                        </>
                                    )}
                                </Button>
                            </div>

                            {summaryStats.errorCount > 0 && (
                                <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                                    <span>
                                        Terdapat <strong>{summaryStats.errorCount}</strong> baris bermasalah. Baris tersebut tidak akan disimpan dan dapat dilihat keterangannya di kolom Status.
                                    </span>
                                </div>
                            )}

                            <div className="max-h-[460px] overflow-auto rounded-md border">
                                <Table>
                                    <TableHeader className="bg-slate-50 sticky top-0 z-10">
                                        <TableRow>
                                            <TableHead className="w-16 text-center">Baris</TableHead>
                                            <TableHead>NIS</TableHead>
                                            <TableHead>Nama Santri</TableHead>
                                            <TableHead>Halaqah</TableHead>
                                            <TableHead className="text-center">Hari Efektif</TableHead>
                                            <TableHead className="text-center">Sakit</TableHead>
                                            <TableHead className="text-center">Izin</TableHead>
                                            <TableHead className="text-center">Alpa</TableHead>
                                            <TableHead className="text-center">Nilai Kehadiran</TableHead>
                                            <TableHead>Status</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {visiblePreviewRows.length === 0 ? (
                                            <TableRow>
                                                <TableCell colSpan={10} className="text-center py-8 text-slate-500">
                                                    Tidak ada baris untuk filter ini.
                                                </TableCell>
                                            </TableRow>
                                        ) : (
                                            visiblePreviewRows.map((row) => (
                                                <TableRow
                                                    key={`${row.rowNumber}-${row.rawNis}-${row.rawNama}`}
                                                    className={row.status === 'error' ? 'bg-rose-50/50' : ''}
                                                >
                                                    <TableCell className="text-center text-xs text-slate-500">
                                                        {row.rowNumber}
                                                    </TableCell>
                                                    <TableCell className="font-mono text-xs">
                                                        {row.student?.nis || row.rawNis || '-'}
                                                    </TableCell>
                                                    <TableCell className="font-medium">
                                                        {row.student?.nama || row.rawNama || '-'}
                                                    </TableCell>
                                                    <TableCell className="text-xs text-slate-600">
                                                        {row.student?.halaqah_data?.nama || row.rawHalaqah || '-'}
                                                    </TableCell>
                                                    <TableCell className="text-center tabular-nums">
                                                        {row.jumlahHariEfektif}
                                                    </TableCell>
                                                    <TableCell className="text-center tabular-nums">
                                                        {row.sakit}
                                                    </TableCell>
                                                    <TableCell className="text-center tabular-nums">
                                                        {row.izin}
                                                    </TableCell>
                                                    <TableCell className="text-center tabular-nums">
                                                        {row.alpa}
                                                    </TableCell>
                                                    <TableCell className="text-center font-bold tabular-nums text-emerald-700">
                                                        {row.status === 'error' ? '-' : row.attendanceScore}
                                                    </TableCell>
                                                    <TableCell>
                                                        {row.status === 'update' && (
                                                            <span className="inline-flex items-center rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-800">
                                                                Update Raport
                                                            </span>
                                                        )}
                                                        {row.status === 'create' && (
                                                            <span className="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800">
                                                                Buat Baru
                                                            </span>
                                                        )}
                                                        {row.status === 'error' && (
                                                            <span className="inline-flex items-center rounded-md bg-rose-100 px-2 py-0.5 text-xs font-medium text-rose-800">
                                                                {row.errorReason}
                                                            </span>
                                                        )}
                                                    </TableCell>
                                                </TableRow>
                                            ))
                                        )}
                                    </TableBody>
                                </Table>
                            </div>
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
