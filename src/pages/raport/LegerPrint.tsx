import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';
import { tursoClient as db } from '../../lib/turso-client';
import { useAuth } from '../../hooks/useAuth';
import type {
    Halaqah,
    Semester,
    SettingsLembaga,
    Student,
    TahsinMaster,
    TeacherAssignment,
    User,
} from '../../types';
import { PrintSettings } from '../../components/raport/PrintSettings';
import { Button } from '../../components/ui/button';
import { DEFAULT_WEIGHTS, formatScore, getPredikat } from '../../utils/grading';
import {
    computeLegerRows,
    computeLegerStats,
    sortLegerRows,
    type LegerRow,
    type LegerSortConfig,
} from '../../utils/leger';
import {
    buildPrintCopyrightText,
    buildPrintPageCss,
    getPrintThemeStyles,
    getStoredPrintTheme,
    resolveInitialPrintTheme,
    saveStoredPrintTheme,
} from '../../utils/printTheme';

const VALID_SORT_KEYS: (keyof LegerRow)[] = [
    'student_name',
    'halaqah_name',
    'nilai_akhir_total',
];

export default function LegerPrint() {
    const [searchParams, setSearchParams] = useSearchParams();
    const { session } = useAuth();

    const initialHalaqah = searchParams.get('halaqah') || '';
    const initialSortKey = searchParams.get('sortKey') as keyof LegerRow | null;
    const initialSortDir = searchParams.get('sortDir');

    const [selectedHalaqahId, setSelectedHalaqahId] = useState<string>(initialHalaqah);
    const [sortConfig] = useState<LegerSortConfig>(
        initialSortKey &&
            VALID_SORT_KEYS.includes(initialSortKey) &&
            (initialSortDir === 'asc' || initialSortDir === 'desc')
            ? { key: initialSortKey, direction: initialSortDir }
            : null
    );

    const [theme, setTheme] = useState<string>(() => getStoredPrintTheme() ?? 'black');
    const lastSyncedSettingsThemeRef = useRef<string | undefined>(undefined);
    const [size, setSize] = useState<'A4' | 'F4'>('A4');
    const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');
    const [fitOnePage, setFitOnePage] = useState(true);
    const [autoScale, setAutoScale] = useState(1);
    const [overflowsMinScale, setOverflowsMinScale] = useState(false);
    const sheetRef = useRef<HTMLDivElement>(null);
    const [isInitialized, setIsInitialized] = useState(false);

    // Fetch teacher assignments (jika login sebagai guru/pembimbing)
    const { data: teacherAssignments } = useQuery({
        queryKey: ['teacher_assignments', session?.user?.id],
        enabled: !!session?.user?.id,
        queryFn: async () => {
            const { data, error } = await db
                .from('teacher_assignments')
                .select('*')
                .eq('teacher_id', session!.user!.id)
                .eq('is_active', true);
            if (error) throw error;
            return (data || []) as TeacherAssignment[];
        },
    });

    const assignedHalaqahIds = useMemo(
        () => teacherAssignments?.map((a) => a.halaqah_id) || [],
        [teacherAssignments]
    );

    const { data: semesterData } = useQuery({
        queryKey: ['active_semester'],
        queryFn: async () => {
            const { data } = await db
                .from('semesters')
                .select('*, academic_year:academic_years(*)')
                .eq('is_active', true)
                .single();
            return data as Semester & { academic_year: any };
        },
    });

    const { data: halaqahList } = useQuery({
        queryKey: ['halaqah', assignedHalaqahIds],
        queryFn: async () => {
            let query = db.from('halaqah').select('*, guru:users(*)').eq('is_active', true);
            if (teacherAssignments && teacherAssignments.length > 0 && assignedHalaqahIds.length > 0) {
                query = query.in('id', assignedHalaqahIds);
            }
            const { data } = await query.order('nama');
            return (data || []) as Halaqah[];
        },
    });

    // Pastikan guru yang belum memilih filter tetap terkunci pada halaqah tugasnya
    useEffect(() => {
        if (!isInitialized && halaqahList && teacherAssignments) {
            if (teacherAssignments.length > 0 && !selectedHalaqahId && halaqahList.length > 0) {
                setSelectedHalaqahId(halaqahList[0].id);
            }
            setIsInitialized(true);
        }
    }, [halaqahList, teacherAssignments, selectedHalaqahId, isInitialized]);

    const { data: settings, refetch: refetchSettings } = useQuery({
        queryKey: ['settings'],
        queryFn: async () => {
            const { data } = await db.from('settings_lembaga').select('*').maybeSingle();
            return data as SettingsLembaga | null;
        },
    });

    useEffect(() => {
        const incoming = settings?.print_theme;
        if (incoming && incoming !== lastSyncedSettingsThemeRef.current) {
            lastSyncedSettingsThemeRef.current = incoming;
            const normalized = resolveInitialPrintTheme(incoming);
            setTheme(normalized);
            saveStoredPrintTheme(normalized);
        }
    }, [settings?.print_theme]);

    const { data: tahsinMasterList } = useQuery({
        queryKey: ['tahsin_master_all'],
        queryFn: async () => {
            const { data } = await db.from('tahsin_master').select('*').order('urutan');
            return (data || []) as TahsinMaster[];
        },
    });

    const { data: pembimbingAssignment } = useQuery({
        queryKey: ['pembimbing_assignment_leger', selectedHalaqahId],
        enabled: !!selectedHalaqahId,
        queryFn: async () => {
            const { data } = await db
                .from('teacher_assignments')
                .select('*, teacher:users(*)')
                .eq('halaqah_id', selectedHalaqahId)
                .in('role', ['pembimbing', 'keduanya'])
                .eq('is_active', true)
                .maybeSingle();
            return data as (TeacherAssignment & { teacher?: User | null }) | null;
        },
    });

    const { data: legerData, isLoading, error } = useQuery({
        queryKey: [
            'leger_print',
            selectedHalaqahId,
            semesterData?.id,
            assignedHalaqahIds,
            settings,
            tahsinMasterList,
        ],
        enabled: !!semesterData?.id && settings !== undefined,
        queryFn: async () => {
            const { data: rc, error: rcErr } = await db
                .from('report_cards')
                .select('*')
                .eq('semester_id', semesterData!.id);
            if (rcErr) throw rcErr;
            if (!rc || rc.length === 0) return [];

            const studentIds = rc.map((r: any) => r.student_id);
            const { data: students } = await db.from('students').select('*').in('id', studentIds);
            const halaqahIds = (students || []).map((s: any) => s.halaqah_id).filter(Boolean);
            const { data: halaqahs } =
                halaqahIds.length > 0
                    ? await db.from('halaqah').select('*').in('id', halaqahIds)
                    : { data: [] };

            return computeLegerRows({
                reportCards: rc,
                students: (students || []) as Student[],
                halaqahs: (halaqahs || []) as Halaqah[],
                settings,
                tahsinMasterList,
                selectedHalaqahId,
                assignedHalaqahIds,
            });
        },
    });

    const sortedData = useMemo(
        () => sortLegerRows(legerData || [], sortConfig),
        [legerData, sortConfig]
    );
    const stats = useMemo(
        () => computeLegerStats(sortedData, settings?.skala_penilaian),
        [sortedData, settings?.skala_penilaian]
    );

    const selectedHalaqah = halaqahList?.find((h) => h.id === selectedHalaqahId);
    const activeTeacher: User | null | undefined = selectedHalaqahId
        ? pembimbingAssignment?.teacher || selectedHalaqah?.guru
        : null;

    useEffect(() => {
        const halLabel = selectedHalaqah?.nama || 'Semua Halaqah';
        document.title = `Leger Nilai - ${halLabel}`;
    }, [selectedHalaqah?.nama]);

    const pageHeightMm =
        orientation === 'landscape'
            ? size === 'F4'
                ? 215
                : 210
            : size === 'F4'
            ? 330
            : 297;
    // Margin atas 8mm + margin bawah 10mm + buffer 8mm agar tidak tumpah ke lembar ke-2
    const safePrintableHeightPx = (pageHeightMm - 26) * (96 / 25.4);

    useLayoutEffect(() => {
        const el = sheetRef.current;
        if (!el) return;

        const measure = () => {
            if (!fitOnePage) {
                setAutoScale(1);
                setOverflowsMinScale(false);
                return;
            }
            const contentHeight = el.scrollHeight;
            if (contentHeight <= 0 || contentHeight <= safePrintableHeightPx) {
                setAutoScale(1);
                setOverflowsMinScale(false);
                return;
            }
            const rawScale = Math.floor((safePrintableHeightPx / contentHeight) * 100) / 100;
            const clamped = Math.max(0.62, Math.min(1, rawScale));
            setAutoScale(clamped);
            setOverflowsMinScale(rawScale < 0.62);
        };

        measure();
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
        observer?.observe(el);
        return () => observer?.disconnect();
    }, [fitOnePage, safePrintableHeightPx, sortedData, settings, activeTeacher, size, orientation]);

    const handleHalaqahChange = (nextId: string) => {
        setSelectedHalaqahId(nextId);
        const nextParams = new URLSearchParams(searchParams);
        if (nextId) {
            nextParams.set('halaqah', nextId);
        } else {
            nextParams.delete('halaqah');
        }
        setSearchParams(nextParams, { replace: true });
    };

    if (!semesterData || !settings || isLoading) {
        return <div className="p-10 text-sm text-gray-600">Memuat data leger untuk dicetak...</div>;
    }

    if (error) {
        return <div className="p-10 text-red-600">Error: {(error as Error).message}</div>;
    }

    const themeStyles = getPrintThemeStyles(theme);
    const headerStyle = { borderColor: themeStyles.borderColor };
    const copyrightText = buildPrintCopyrightText(settings.nama_lembaga);
    const effectivePrintScale = fitOnePage ? autoScale : 1;
    const printPageCss = buildPrintPageCss({
        namaLembaga: settings.nama_lembaga,
        size,
        orientation,
        margin: '8mm 10mm 10mm 10mm',
        extraPrintCss: `
            .leger-print-sheet {
                zoom: ${effectivePrintScale};
            }
        `,
    });

    const maxWidthClass =
        orientation === 'landscape'
            ? size === 'A4'
                ? 'max-w-[297mm]'
                : 'max-w-[330mm]'
            : size === 'A4'
            ? 'max-w-[210mm]'
            : 'max-w-[215mm]';

    const bobotAkhlak = settings.bobot_akhlak ?? DEFAULT_WEIGHTS.bobot_akhlak;
    const bobotKedisiplinan = settings.bobot_kedisiplinan ?? DEFAULT_WEIGHTS.bobot_kedisiplinan;
    const bobotKognitif = settings.bobot_kognitif ?? DEFAULT_WEIGHTS.bobot_kognitif;

    return (
        <div className={`bg-white text-black font-sans mx-auto p-6 min-h-screen print:min-h-0 print:p-0 ${maxWidthClass}`}>
            <style>{printPageCss}</style>

            {/* Panel Kontrol Atas (Hanya tampil di layar, disembunyikan saat print) */}
            <div className="no-print mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 pr-36">
                <div className="flex flex-wrap items-center gap-3">
                    <Button asChild variant="outline" size="sm">
                        <Link to="/raport/leger">
                            <ArrowLeft className="mr-1.5 h-4 w-4" />
                            Kembali ke Leger
                        </Link>
                    </Button>

                    <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-slate-600">Halaqah:</span>
                        <select
                            value={selectedHalaqahId}
                            onChange={(e) => handleHalaqahChange(e.target.value)}
                            className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs"
                        >
                            {!(teacherAssignments && teacherAssignments.length > 0) && (
                                <option value="">Semua Halaqah</option>
                            )}
                            {(halaqahList || []).map((h) => (
                                <option key={h.id} value={h.id}>
                                    {h.nama}
                                </option>
                            ))}
                        </select>
                    </div>

                    <label className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs cursor-pointer">
                        <input
                            type="checkbox"
                            checked={fitOnePage}
                            onChange={(e) => setFitOnePage(e.target.checked)}
                            className="h-3.5 w-3.5 rounded border-slate-300"
                        />
                        <span className="font-medium text-slate-700">Pas 1 Halaman</span>
                        {fitOnePage && (
                            <span
                                className={`ml-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                    overflowsMinScale
                                        ? 'bg-amber-100 text-amber-800'
                                        : 'bg-emerald-100 text-emerald-800'
                                }`}
                            >
                                {overflowsMinScale
                                    ? 'Multi-hal'
                                    : `${Math.round(effectivePrintScale * 100)}%`}
                            </span>
                        )}
                    </label>
                </div>

                <Button size="sm" onClick={() => window.print()} disabled={sortedData.length === 0}>
                    <Printer className="mr-2 h-4 w-4" />
                    Cetak / Simpan PDF
                </Button>
            </div>

            {/* Pengaturan Kustomisasi (sama seperti Cetak Raport) */}
            <PrintSettings
                settings={settings}
                teacher={activeTeacher}
                theme={theme}
                onSettingsChange={() => refetchSettings()}
                onThemeChange={setTheme}
                onSizeChange={setSize}
                orientation={orientation}
                onOrientationChange={setOrientation}
                showPageBreaks={false}
                showKopAndAssets={false}
            />

            <div ref={sheetRef} className="leger-print-sheet">
            {/* JUDUL & IDENTITAS DOKUMEN */}
            <div className="text-center border-b-2 pb-2 mb-3" style={headerStyle}>
                <h1
                    className="text-lg font-bold uppercase underline"
                    style={{ color: themeStyles.kopTitleColor, textDecorationColor: themeStyles.underlineColor }}
                >
                    Leger Nilai Hasil Belajar Santri
                </h1>
                <p className="text-xs text-gray-700 mt-0.5">
                    {settings.nama_lembaga} · Tahun Ajaran {semesterData.academic_year?.tahun_ajaran || '-'} — Semester {semesterData.nama}
                </p>
            </div>

            <div className="grid grid-cols-2 gap-x-6 gap-y-0.5 mb-3 text-[11px]">
                <div className="flex">
                    <span className="w-28 font-semibold">Kelompok Halaqah</span>
                    <span className="w-3">:</span>
                    <span>{selectedHalaqah?.nama || 'Semua Halaqah'}</span>
                </div>
                <div className="flex">
                    <span className="w-28 font-semibold">Jumlah Santri</span>
                    <span className="w-3">:</span>
                    <span>{sortedData.length} Santri</span>
                </div>
                {activeTeacher && (
                    <div className="flex">
                        <span className="w-28 font-semibold">Pembimbing</span>
                        <span className="w-3">:</span>
                        <span>{activeTeacher.full_name}</span>
                    </div>
                )}
                <div className="flex">
                    <span className="w-28 font-semibold">Bobot Nilai</span>
                    <span className="w-3">:</span>
                    <span>
                        Akhlak {bobotAkhlak}% · Kedisiplinan {bobotKedisiplinan}% · Kognitif {bobotKognitif}%
                    </span>
                </div>
            </div>

            {/* TABEL LEGER NILAI */}
            {sortedData.length === 0 ? (
                <div className="border border-dashed border-gray-300 rounded p-8 text-center text-sm text-gray-500">
                    Belum ada data nilai raport untuk filter yang dipilih.
                </div>
            ) : (
                <>
                    <table className="w-full border border-gray-300 text-[11px] leading-tight">
                        <thead className="border-b border-gray-300 print:table-header-group" style={themeStyles.tableHeaderStyle}>
                            <tr>
                                <th className="py-1 px-1.5 border-r border-gray-300 w-8 text-center">No</th>
                                <th className="py-1 px-1.5 border-r border-gray-300 w-24 text-left">NIS</th>
                                <th className="py-1 px-1.5 border-r border-gray-300 text-left">Nama Santri</th>
                                <th className="py-1 px-1.5 border-r border-gray-300 text-left">Halaqah</th>
                                <th className="py-1 px-1.5 border-r border-gray-300 w-16 text-center">Akhlak</th>
                                <th className="py-1 px-1.5 border-r border-gray-300 w-20 text-center">Kedisiplinan</th>
                                <th className="py-1 px-1.5 border-r border-gray-300 w-16 text-center">Kognitif</th>
                                <th className="py-1 px-1.5 border-r border-gray-300 w-20 text-center">Nilai Akhir</th>
                                <th className="py-1 px-1.5 w-16 text-center">Predikat</th>
                            </tr>
                        </thead>
                        <tbody>
                            {sortedData.map((row, idx) => (
                                <tr key={row.student_id} className="border-b border-gray-300 break-inside-avoid">
                                    <td className="py-1 px-1.5 border-r border-gray-300 text-center tabular-nums">
                                        {idx + 1}
                                    </td>
                                    <td className="py-1 px-1.5 border-r border-gray-300 font-mono text-[10px]">
                                        {row.nis || '-'}
                                    </td>
                                    <td className="py-1 px-1.5 border-r border-gray-300 font-medium">
                                        {row.student_name}
                                    </td>
                                    <td className="py-1 px-1.5 border-r border-gray-300">
                                        {row.halaqah_name || '-'}
                                    </td>
                                    <td className="py-1 px-1.5 border-r border-gray-300 text-center tabular-nums">
                                        {formatScore(row.nilai_akhir_akhlak)}
                                    </td>
                                    <td className="py-1 px-1.5 border-r border-gray-300 text-center tabular-nums">
                                        {formatScore(row.nilai_akhir_kedisiplinan)}
                                    </td>
                                    <td className="py-1 px-1.5 border-r border-gray-300 text-center tabular-nums">
                                        {formatScore(row.nilai_akhir_kognitif)}
                                    </td>
                                    <td className="py-1 px-1.5 border-r border-gray-300 text-center font-bold tabular-nums">
                                        {formatScore(row.nilai_akhir_total)}
                                    </td>
                                    <td className="py-1 px-1.5 text-center font-bold">
                                        {getPredikat(row.nilai_akhir_total, settings.skala_penilaian)}
                                    </td>
                                </tr>
                            ))}

                            {stats && (
                                <tr className="bg-gray-50 font-bold border-t-2 border-gray-400 break-inside-avoid">
                                    <td colSpan={4} className="py-1 px-1.5 border-r border-gray-300 text-right">
                                        Rata-rata ({stats.total} Santri)
                                    </td>
                                    <td className="py-1 px-1.5 border-r border-gray-300 text-center tabular-nums">
                                        {formatScore(stats.avgAkh)}
                                    </td>
                                    <td className="py-1 px-1.5 border-r border-gray-300 text-center tabular-nums">
                                        {formatScore(stats.avgKed)}
                                    </td>
                                    <td className="py-1 px-1.5 border-r border-gray-300 text-center tabular-nums">
                                        {formatScore(stats.avgKog)}
                                    </td>
                                    <td className="py-1 px-1.5 border-r border-gray-300 text-center tabular-nums">
                                        {formatScore(stats.avgTotal)}
                                    </td>
                                    <td className="py-1 px-1.5 text-center">
                                        {getPredikat(stats.avgTotal, settings.skala_penilaian)}
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>

                    {/* REKAPITULASI PREDIKAT */}
                    {stats && (
                        <div className="mt-2.5 border px-3 py-2 bg-gray-50 print:bg-transparent break-inside-avoid text-[11px]" style={headerStyle}>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-bold uppercase">Sebaran Predikat:</span>
                                <div className="flex flex-wrap gap-4">
                                    {Object.entries(stats.distribution)
                                        .sort(([a], [b]) => a.localeCompare(b))
                                        .map(([grade, count]) => (
                                            <span key={grade}>
                                                Predikat <strong>{grade}</strong>: <strong>{count}</strong> santri
                                            </span>
                                        ))}
                                </div>
                            </div>
                        </div>
                    )}
                </>
            )}
            </div>

            {/* FOOTER LAYAR */}
            <div className="mt-8 pt-3 border-t border-gray-200 text-center text-xs text-gray-500 print:hidden">
                {settings.footer_raport || copyrightText}
            </div>
        </div>
    );
}
