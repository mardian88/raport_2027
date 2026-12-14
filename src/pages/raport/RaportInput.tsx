import { useState, useEffect, useRef, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { tursoClient as db } from '../../lib/turso-client';
import type { Student, SettingsLembaga, ReportCard, Semester, TeacherAssignment, TahsinMaster } from '../../types';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Label } from '../../components/ui/label';
import { EmptyState } from '../../components/raport/EmptyState';
import { showAlert } from '../../utils/sweetAlert';
import { ScoreInput } from '../../components/raport/ScoreInput';
import { TahfidzInput } from '../../components/raport/TahfidzInput';
import {
    calculateAverage,
    calculateFinalScore,
    calculateKognitifScore,
    calculateTahfidzAverage,
    getKognitifBreakdown,
    calculateAttendanceScore,
    filterKedisiplinanByShift,
    resolveActiveTahsinItems,
    resolveHalaqahKognitifConfig,
    formatScore,
    getPredikat,
} from '../../utils/grading';
import { Save, Printer, Plus, ArrowUp, ArrowDown, RotateCcw, Clock } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { useUnsavedChangesWarning } from '../../hooks/useUnsavedChangesWarning';
import { useAuth } from '../../hooks/useAuth';

// Default structure for new report card (skala standar 85 untuk menghindari floor-value bias)
const defaultAkhlak: Record<string, number> = {
    "Adab Kepada Guru": 85,
    "Adab Kepada Teman": 85,
    "Adab Terhadap Lingkungan": 85
};

// Helper function to create kedisiplinan based on shift
const createKedisiplinan = (shift?: 'Siang' | 'Sore' | 'Malam' | 'Malam' | null): Record<string, number> => {
    const base: Record<string, number> = {
        "Kehadiran": 100, // Default 100, will be calculated based on attendance
        "Ketepatan Waktu": 100, // Manual input, default 100
        "Tilawah & Hafalan Mandiri": 85,
        "Kebersihan": 85,
        "Kerapian": 85
    };

    // Only add Shalat Berjamaah if NOT Siang shift
    if (shift !== 'Siang') {
        base["Shalat Berjamaah"] = 85;
    }

    return base;
};

const defaultKognitif = {
    "Tahfidz": { "Juz 30": 85, "Juz 29": 85 }, // Default score standard
    "Tahsin": {},
};

export default function RaportInput() {
    const queryClient = useQueryClient();
    const { session } = useAuth();
    const [selectedStudentId, setSelectedStudentId] = useState<string>('');
    const [activeSemester, setActiveSemester] = useState<Semester | null>(null);
    const [selectedHalaqahFilter, setSelectedHalaqahFilter] = useState<string>('');
    const [selectedSubjectFilter, setSelectedSubjectFilter] = useState<'Tahfidz' | 'Tahsin' | 'Keduanya' | ''>('');

    // Form State
    const [akhlak, setAkhlak] = useState<Record<string, number>>(defaultAkhlak);
    const [kedisiplinan, setKedisiplinan] = useState<Record<string, number>>({});

    // Tahfidz State
    const [tahfidzScore, setTahfidzScore] = useState(0);
    const [tahfidzProgress, setTahfidzProgress] = useState<Record<string, { kb: number; kh: number }>>({});

    const [tahsin, setTahsin] = useState<Record<string, number>>(defaultKognitif.Tahsin);
    const [uasTulis, setUasTulis] = useState(85);
    const [uasLisan, setUasLisan] = useState(85);
    const [catatan, setCatatan] = useState('');

    // Attendance State
    const [sakit, setSakit] = useState<number | string>(0);
    const [izin, setIzin] = useState<number | string>(0);
    const [alpa, setAlpa] = useState<number | string>(0);
    const [effectiveDays, setEffectiveDays] = useState<number | string>(120); // Default 120 days

    // Track unsaved changes & draft hydration
    const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
    const [initialFormState, setInitialFormState] = useState<string>('');
    const [hydratedKey, setHydratedKey] = useState<string>('');
    const [restoredDraftTime, setRestoredDraftTime] = useState<string | null>(null);
    const [restoredTahfidz, setRestoredTahfidz] = useState<{ version: number; data: Record<string, { kb: number; kh: number }> } | null>(null);
    const [discardTick, setDiscardTick] = useState(0);
    const [tahfidzHydrated, setTahfidzHydrated] = useState(true);
    const draftVersionRef = useRef(0);
    const latestDraftPayloadRef = useRef<{ key: string; payload: any } | null>(null);
    const initialTahfidzSnapshotRef = useRef<string | null>(null);

    // Scroll State
    const [showScrollTop, setShowScrollTop] = useState(false);
    const [showScrollBottom, setShowScrollBottom] = useState(true);

    useEffect(() => {
        const handleScroll = () => {
            const container = document.getElementById('main-content');
            if (!container) return; // Should fallback to window if not found? But layout is fixed.

            const position = container.scrollTop;
            const windowHeight = container.clientHeight;
            const fullHeight = container.scrollHeight;

            // Show Top arrow if scrolled down > 300px
            setShowScrollTop(position > 300);
            // Show Bottom arrow if not yet at bottom (buffer 100px)
            if (fullHeight > windowHeight) {
                setShowScrollBottom(position < fullHeight - windowHeight - 100);
            } else {
                setShowScrollBottom(false);
            }
        };

        const container = document.getElementById('main-content');
        if (container) {
            container.addEventListener('scroll', handleScroll);
            handleScroll(); // Init check
            return () => container.removeEventListener('scroll', handleScroll);
        } else {
            // Fallback to window just in case
            window.addEventListener('scroll', handleScroll);
            return () => window.removeEventListener('scroll', handleScroll);
        }
    }, []);


    // Get URL parameters
    const [searchParams] = useSearchParams();

    // Initialize unsaved changes hook
    useUnsavedChangesWarning(hasUnsavedChanges);

    // Fetch Data
    const { data: students } = useQuery({
        queryKey: ['students'],
        queryFn: async () => {
            const { data } = await db
                .from('students')
                .select('*, halaqah_data:halaqah(*, shift)')
                .eq('is_active', true)
                .order('nama');
            return data as Student[];
        }
    });

    // Fetch All Tahsin Master Items (Global + per-Halaqah)
    const { data: tahsinMasterList } = useQuery({
        queryKey: ['tahsin_master_all'],
        queryFn: async () => {
            const { data } = await db
                .from('tahsin_master')
                .select('*')
                .order('urutan');
            return (data || []) as TahsinMaster[];
        }
    });

    const { data: activeSemesterData } = useQuery({
        queryKey: ['active_semester'],
        queryFn: async () => {
            const { data } = await db.from('semesters').select('*, academic_year:academic_years(*)').eq('is_active', true).maybeSingle();
            return data as (Semester & { academic_year: any }) | null;
        }
    });

    // Fetch teacher assignments for current user (if guru role)
    const { data: teacherAssignments } = useQuery({
        queryKey: ['teacher_assignments', session?.user?.id],
        enabled: !!session?.user?.id,
        queryFn: async () => {
            const { data, error } = await db
                .from('teacher_assignments')
                .select(`
                    *,
                    halaqah:halaqah!halaqah_id(id, nama, shift)
                `)
                .eq('teacher_id', session!.user!.id)
                .eq('is_active', true);
            if (error) throw error;
            return data as (TeacherAssignment & { halaqah: { id: string; nama: string; shift?: 'Siang' | 'Sore' | 'Malam' } })[];
        }
    });

    // Fetch all halaqahs for filter (Admin/Global usage)
    const { data: allHalaqahs } = useQuery({
        queryKey: ['all_halaqahs_filter'],
        queryFn: async () => {
            const { data } = await db.from('halaqah').select('*').eq('is_active', true).order('nama');
            return data as { id: string; nama: string }[];
        }
    });

    // Get unique halaqahs and subjects from assignments
    const assignedHalaqahs = teacherAssignments?.map(a => a.halaqah).filter((v, i, a) => a.findIndex(t => t.id === v.id) === i) || [];
    const assignedSubjects = teacherAssignments?.map(a => a.subject).filter((v, i, a) => a.indexOf(v) === i) || [];

    useEffect(() => {
        if (activeSemesterData) setActiveSemester(activeSemesterData);
    }, [activeSemesterData]);

    // Auto-select student from URL parameter
    useEffect(() => {
        const studentIdFromUrl = searchParams.get('student');
        if (studentIdFromUrl && students) {
            const student = students.find(s => s.id === studentIdFromUrl);
            if (student && selectedStudentId !== studentIdFromUrl) {
                setSelectedStudentId(studentIdFromUrl);
            }
        }
    }, [searchParams, students, selectedStudentId]);

    const { data: settings } = useQuery({
        queryKey: ['settings'],
        queryFn: async () => {
            const { data } = await db.from('settings_lembaga').select('*').maybeSingle();
            return data as SettingsLembaga | null;
        }
    });

    // Fetch existing report
    const { data: existingReport, isLoading: isLoadingReport } = useQuery({
        queryKey: ['report_card', selectedStudentId, activeSemester?.id],
        enabled: !!selectedStudentId && !!activeSemester?.id,
        queryFn: async () => {
            const { data } = await db
                .from('report_cards')
                .select('*')
                .eq('student_id', selectedStudentId)
                .eq('semester_id', activeSemester!.id)
                .maybeSingle();
            return data as ReportCard | null;
        }
    });

    const currentStudentKey = selectedStudentId && activeSemester ? `${selectedStudentId}::${activeSemester.id}` : '';

    // Reset hydration lock immediately when switching students
    useEffect(() => {
        setHydratedKey('');
        setInitialFormState('');
        setHasUnsavedChanges(false);
        setRestoredDraftTime(null);
        setRestoredTahfidz(null);
        latestDraftPayloadRef.current = null;
        initialTahfidzSnapshotRef.current = null;
    }, [currentStudentKey]);

    // Load existing DB data and restore newer local draft (meski baru terisi setengah)
    useEffect(() => {
        if (!selectedStudentId || !activeSemester || !students || isLoadingReport || tahsinMasterList === undefined) {
            return;
        }

        const draftKey = `draft_raport_${selectedStudentId}_${activeSemester.id}`;
        const student = students.find(s => s.id === selectedStudentId);
        const activeTahsinItems = resolveActiveTahsinItems(student?.halaqah_data, tahsinMasterList);
        const shiftToCheck = student?.halaqah_data?.shift || student?.shift;

        // 1. Siapkan baseline dari DB (jika sudah pernah disimpan) atau default kosong
        let baseAkhlak = { ...defaultAkhlak };
        let baseKedisiplinan = createKedisiplinan(shiftToCheck);
        const baseTahsin: Record<string, number> = {};
        activeTahsinItems.forEach(item => {
            baseTahsin[item] = existingReport ? (existingReport.kognitif?.Tahsin?.[item] ?? 85) : 85;
        });
        let baseUasTulis = existingReport ? (existingReport.uas_tulis ?? 85) : 85;
        let baseUasLisan = existingReport ? (existingReport.uas_lisan ?? 85) : 85;
        let baseCatatan = existingReport ? (existingReport.catatan || '') : '';
        let baseSakit: number | string = existingReport ? (existingReport.sakit || 0) : 0;
        let baseIzin: number | string = existingReport ? (existingReport.izin || 0) : 0;
        let baseAlpa: number | string = existingReport ? (existingReport.alpa || 0) : 0;
        let baseEffectiveDays: number | string = existingReport?.jumlah_hari_efektif || activeSemester.jumlah_hari_efektif || 120;

        if (existingReport) {
            const savedAkhlak = existingReport.akhlak || {};
            Object.keys(savedAkhlak).forEach(k => {
                if (k === 'Adab Kepada Allah & Rasul' || k === 'Adab Kepada Orang Tua') return;
                let normalizedKey = k;
                if (k === 'Adab Terhadap Guru') normalizedKey = 'Adab Kepada Guru';
                if (k === 'Adab Terhadap Teman') normalizedKey = 'Adab Kepada Teman';
                if (normalizedKey in baseAkhlak) {
                    baseAkhlak[normalizedKey] = savedAkhlak[k];
                }
            });

            const normalizedSavedKed = filterKedisiplinanByShift(existingReport.kedisiplinan || {}, shiftToCheck);
            Object.keys(normalizedSavedKed).forEach(k => {
                if (k in baseKedisiplinan) {
                    baseKedisiplinan[k] = normalizedSavedKed[k];
                }
            });
        }

        // 2. Cek apakah ada draft lokal yang belum disimpan ke DB (atau lebih baru dari DB)
        let restoredFromDraft = false;
        const savedDraftRaw = localStorage.getItem(draftKey);
        if (savedDraftRaw) {
            try {
                const draft = JSON.parse(savedDraftRaw);
                const draftTime = draft.timestamp ? new Date(draft.timestamp).getTime() : 0;
                const dbTime = (existingReport as any)?.updated_at ? new Date((existingReport as any).updated_at).getTime() : 0;

                if (draft.isDirty && (!existingReport || draftTime >= dbTime)) {
                    restoredFromDraft = true;
                    if (draft.akhlak) baseAkhlak = draft.akhlak;
                    if (draft.kedisiplinan) {
                        baseKedisiplinan = filterKedisiplinanByShift(draft.kedisiplinan, shiftToCheck);
                    }
                    const draftTahsin = draft.tahsin || {};
                    activeTahsinItems.forEach(item => {
                        if (draftTahsin[item] !== undefined) {
                            baseTahsin[item] = draftTahsin[item];
                        }
                    });
                    if (draft.uasTulis !== undefined) baseUasTulis = draft.uasTulis;
                    if (draft.uasLisan !== undefined) baseUasLisan = draft.uasLisan;
                    if (draft.catatan !== undefined) baseCatatan = draft.catatan;
                    if (draft.sakit !== undefined) baseSakit = draft.sakit;
                    if (draft.izin !== undefined) baseIzin = draft.izin;
                    if (draft.alpa !== undefined) baseAlpa = draft.alpa;
                    if (draft.effectiveDays !== undefined) baseEffectiveDays = draft.effectiveDays;

                    if (draft.tahfidzProgress) {
                        draftVersionRef.current += 1;
                        setRestoredTahfidz({ version: draftVersionRef.current, data: draft.tahfidzProgress });
                        setTahfidzProgress(draft.tahfidzProgress);
                        setTahfidzScore(calculateTahfidzAverage(draft.tahfidzProgress));
                        initialTahfidzSnapshotRef.current = '__RESTORED__';
                    } else {
                        setRestoredTahfidz(null);
                    }

                    const formattedTime = draft.timestamp
                        ? new Date(draft.timestamp).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
                        : 'sebelumnya';
                    setRestoredDraftTime(formattedTime);
                } else {
                    localStorage.removeItem(draftKey);
                }
            } catch {
                localStorage.removeItem(draftKey);
            }
        }

        if (!restoredFromDraft) {
            setRestoredTahfidz(null);
            setRestoredDraftTime(null);
            if (!existingReport) {
                setTahfidzScore(0);
                setTahfidzProgress({});
            }
        }

        setAkhlak(baseAkhlak);
        setKedisiplinan(baseKedisiplinan);
        setTahsin(baseTahsin);
        setUasTulis(baseUasTulis);
        setUasLisan(baseUasLisan);
        setCatatan(baseCatatan);
        setSakit(baseSakit);
        setIzin(baseIzin);
        setAlpa(baseAlpa);
        setEffectiveDays(baseEffectiveDays);

        const baseSnapshot = JSON.stringify({
            akhlak: baseAkhlak,
            kedisiplinan: baseKedisiplinan,
            tahsin: baseTahsin,
            uasTulis: baseUasTulis,
            uasLisan: baseUasLisan,
            catatan: baseCatatan,
            sakit: baseSakit,
            izin: baseIzin,
            alpa: baseAlpa,
            effectiveDays: baseEffectiveDays,
        });
        setInitialFormState(restoredFromDraft ? '__RESTORED_DRAFT__' : baseSnapshot);
        setHasUnsavedChanges(restoredFromDraft);
        setHydratedKey(`${selectedStudentId}::${activeSemester.id}`);
    }, [existingReport, isLoadingReport, selectedStudentId, activeSemester, students, tahsinMasterList, discardTick]);

    const handleDiscardDraft = useCallback(() => {
        if (!selectedStudentId || !activeSemester) return;
        const draftKey = `draft_raport_${selectedStudentId}_${activeSemester.id}`;
        localStorage.removeItem(draftKey);
        latestDraftPayloadRef.current = null;
        setRestoredDraftTime(null);
        setRestoredTahfidz(null);
        initialTahfidzSnapshotRef.current = null;
        setDiscardTick(t => t + 1);
    }, [selectedStudentId, activeSemester]);

    // Track form changes (hanya setelah form selesai load agar tidak menimpa draft)
    useEffect(() => {
        if (!currentStudentKey || hydratedKey !== currentStudentKey || !initialFormState) return;
        if (initialFormState === '__RESTORED_DRAFT__') {
            setHasUnsavedChanges(true);
            return;
        }
        const currentState = JSON.stringify({
            akhlak,
            kedisiplinan,
            tahsin,
            uasTulis,
            uasLisan,
            catatan,
            sakit,
            izin,
            alpa,
            effectiveDays
        });
        setHasUnsavedChanges(currentState !== initialFormState);
    }, [akhlak, kedisiplinan, tahsin, uasTulis, uasLisan, catatan, sakit, izin, alpa, effectiveDays, initialFormState, currentStudentKey, hydratedKey]);

    // Calculate Kehadiran Score automatically (hanya saat sudah terhidrasi)
    useEffect(() => {
        if (!currentStudentKey || hydratedKey !== currentStudentKey) return;
        const rawEff = typeof effectiveDays === 'string' ? parseInt(effectiveDays) || 0 : effectiveDays;
        const effDays = rawEff > 0 ? rawEff : 120;
        const s = typeof sakit === 'string' ? parseInt(sakit) || 0 : sakit;
        const i = typeof izin === 'string' ? parseInt(izin) || 0 : izin;
        const a = typeof alpa === 'string' ? parseInt(alpa) || 0 : alpa;

        const score = calculateAttendanceScore(effDays, s, i, a);

        if (kedisiplinan["Kehadiran"] !== score) {
            setKedisiplinan(prev => ({ ...prev, "Kehadiran": score }));
        }
    }, [sakit, izin, alpa, effectiveDays, currentStudentKey, hydratedKey]);

    // Auto-save to localStorage (termasuk tahfidzProgress, dengan guard hydration + flush saat tutup tab)
    useEffect(() => {
        if (!currentStudentKey || hydratedKey !== currentStudentKey || !selectedStudentId || !activeSemester) {
            return;
        }
        if (!hasUnsavedChanges && !restoredDraftTime) {
            return;
        }

        const draftKey = `draft_raport_${selectedStudentId}_${activeSemester.id}`;
        const draft = {
            isDirty: true,
            akhlak,
            kedisiplinan,
            tahsin,
            tahfidzProgress,
            uasTulis,
            uasLisan,
            catatan,
            sakit,
            izin,
            alpa,
            effectiveDays,
            timestamp: new Date().toISOString()
        };
        latestDraftPayloadRef.current = { key: draftKey, payload: draft };
        localStorage.setItem(draftKey, JSON.stringify(draft));
    }, [akhlak, kedisiplinan, tahsin, tahfidzProgress, uasTulis, uasLisan, catatan, sakit, izin, alpa, effectiveDays, selectedStudentId, activeSemester, currentStudentKey, hydratedKey, hasUnsavedChanges, restoredDraftTime]);

    // Flush draft terakhir langsung sebelum tab ditutup / refresh
    useEffect(() => {
        const flushDraft = () => {
            if (latestDraftPayloadRef.current) {
                localStorage.setItem(
                    latestDraftPayloadRef.current.key,
                    JSON.stringify(latestDraftPayloadRef.current.payload)
                );
            }
        };
        window.addEventListener('beforeunload', flushDraft);
        return () => {
            flushDraft();
            window.removeEventListener('beforeunload', flushDraft);
        };
    }, []);

    const selectedStudent = students?.find(s => s.id === selectedStudentId);
    // Priority: Halaqah Shift > Student Shift
    const shiftToCheck = selectedStudent?.halaqah_data?.shift || selectedStudent?.shift;
    const isShiftSiang = shiftToCheck === 'Siang';

    // Update kedisiplinan when student changes to ensure correct shift-based items
    useEffect(() => {
        if (selectedStudent && Object.keys(kedisiplinan).length > 0) {
            const shiftToCheck = selectedStudent.halaqah_data?.shift || selectedStudent.shift;
            const shouldHaveShalatBerjamaah = shiftToCheck !== 'Siang';
            const currentlyHasShalatBerjamaah = 'Shalat Berjamaah' in kedisiplinan;

            // Only update if there's a mismatch
            if (shouldHaveShalatBerjamaah !== currentlyHasShalatBerjamaah) {
                setKedisiplinan(prev => {
                    const next = { ...prev };
                    if (shouldHaveShalatBerjamaah) {
                        next['Shalat Berjamaah'] = 85;
                    } else {
                        delete next['Shalat Berjamaah'];
                        delete next['Sholat Berjamaah'];
                    }
                    return next;
                });
            }
        }
    }, [selectedStudent?.id, selectedStudent?.halaqah_data?.shift, selectedStudent?.shift]);

    // Calculations
    const akhlakAvg = calculateAverage(akhlak);

    const kedisiplinanForCalc = filterKedisiplinanByShift(kedisiplinan, shiftToCheck);
    const kedisiplinanAvg = calculateAverage(kedisiplinanForCalc);

    const tahsinAvg = calculateAverage(tahsin);
    const kognitifConfig = resolveHalaqahKognitifConfig(selectedStudent?.halaqah_data, settings);

    // Calculate Kognitif Score sesuai komponen yang aktif di Halaqah
    const kognitifBreakdown = getKognitifBreakdown(
        { tahfidzScore, tahsinAvg, uasTulis, uasLisan },
        kognitifConfig
    );
    const kognitifScore = calculateKognitifScore(
        { tahfidzScore, tahsinAvg, uasTulis, uasLisan },
        { activeComponents: kognitifConfig }
    );

    const finalScore = calculateFinalScore(
        akhlakAvg,
        kedisiplinanAvg,
        kognitifScore,
        settings ? {
            bobot_akhlak: settings.bobot_akhlak,
            bobot_kedisiplinan: settings.bobot_kedisiplinan,
            bobot_kognitif: settings.bobot_kognitif,
        } : null
    );
    const predikat = settings ? getPredikat(finalScore, settings.skala_penilaian) : getPredikat(finalScore);

    // Cleanup obsolete items from tahsin state (e.g., "Panjang Pendek")
    useEffect(() => {
        if ('Panjang Pendek' in tahsin || 'Panjang-Pendek' in tahsin) {
            setTahsin(prev => {
                const cleaned = { ...prev };
                delete cleaned['Panjang Pendek'];
                delete cleaned['Panjang-Pendek'];
                return cleaned;
            });
        }
    }, [tahsin]);

    // Track Tahfidz changes into hasUnsavedChanges & draft (abaikan pemuatan awal dari DB)
    const handleTahfidzProgressChange = useCallback((nextProgress: Record<string, { kb: number; kh: number }>) => {
        setTahfidzProgress(nextProgress);
        const serialized = JSON.stringify(nextProgress);
        if (initialTahfidzSnapshotRef.current === null) {
            initialTahfidzSnapshotRef.current = serialized;
            return;
        }
        if (hydratedKey && hydratedKey === currentStudentKey && serialized !== initialTahfidzSnapshotRef.current) {
            setHasUnsavedChanges(true);
        }
    }, [hydratedKey, currentStudentKey]);

    const saveMutation = useMutation({
        mutationFn: async () => {
            if (!selectedStudentId || !activeSemester) return;
            if (kognitifConfig.tahfidz && !tahfidzHydrated) {
                throw new Error('Data Tahfidz masih dimuat, silakan tunggu sebentar.');
            }

            const payload = {
                student_id: selectedStudentId,
                semester_id: activeSemester.id,
                akhlak,
                kedisiplinan: kedisiplinanForCalc,
                kognitif: kognitifConfig.tahsin ? { Tahsin: tahsin } : (existingReport?.kognitif || {}),
                uas_tulis: kognitifConfig.uasTulis ? uasTulis : (existingReport?.uas_tulis || 0),
                uas_lisan: kognitifConfig.uasLisan ? uasLisan : (existingReport?.uas_lisan || 0),
                nilai_akhir_akhlak: akhlakAvg,
                nilai_akhir_kedisiplinan: kedisiplinanAvg,
                nilai_akhir_kognitif: kognitifScore,
                catatan,
                sakit: Number(sakit) || 0,
                izin: Number(izin) || 0,
                alpa: Number(alpa) || 0,
                jumlah_hari_efektif: Number(effectiveDays) || 120
            };

            let reportId = existingReport?.id;

            if (reportId) {
                await db.from('report_cards').update(payload).eq('id', reportId);
            } else {
                const { data, error } = await db.from('report_cards').insert([payload]).select().single();
                if (error) throw error;
                reportId = data.id;
            }

            // Save & sinkronkan Tahfidz Progress bila Tahfidz aktif di halaqah
            if (reportId && kognitifConfig.tahfidz) {
                const activeSurahIds = Object.keys(tahfidzProgress);
                const { data: existingRows } = await db
                    .from('tahfidz_progress')
                    .select('id, surah_id')
                    .eq('report_card_id', reportId);

                const idsToDelete = (existingRows || [])
                    .filter((r: any) => !activeSurahIds.includes(r.surah_id))
                    .map((r: any) => r.id);

                if (idsToDelete.length > 0) {
                    await db.from('tahfidz_progress').delete().in('id', idsToDelete);
                }

                if (activeSurahIds.length > 0) {
                    const progressRecords = Object.entries(tahfidzProgress).map(([surahId, scores]) => ({
                        report_card_id: reportId,
                        student_id: selectedStudentId,
                        semester_id: activeSemester.id,
                        surah_id: surahId,
                        kb: scores.kb,
                        kh: scores.kh
                    }));

                    const { error: progressError } = await db
                        .from('tahfidz_progress')
                        .upsert(progressRecords, { onConflict: 'report_card_id,surah_id' });

                    if (progressError) throw progressError;
                }
            }
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['report_card'] });
            queryClient.invalidateQueries({ queryKey: ['tahfidz_progress'] });
            if (selectedStudentId && activeSemester) {
                localStorage.removeItem(`draft_raport_${selectedStudentId}_${activeSemester.id}`);
            }
            latestDraftPayloadRef.current = null;
            setRestoredDraftTime(null);
            setRestoredTahfidz(null);
            initialTahfidzSnapshotRef.current = JSON.stringify(tahfidzProgress);

            // Reset unsaved changes tracking
            setHasUnsavedChanges(false);
            const newState = JSON.stringify({
                akhlak,
                kedisiplinan,
                tahsin,
                uasTulis,
                uasLisan,
                catatan,
                sakit,
                izin,
                alpa,
                effectiveDays
            });
            setInitialFormState(newState);

            showAlert.success('Berhasil', 'Raport berhasil disimpan');
        },
        onError: (error: any) => {
            showAlert.error('Gagal', 'Gagal menyimpan raport: ' + error.message);
        }
    });

    if (!activeSemester) return <div>Belum ada tahun ajaran aktif. Silakan set di menu Tahun Ajaran.</div>;

    if (!settings || !settings.bobot_akhlak) {
        return (
            <div className="p-6 bg-yellow-50 border border-yellow-200 rounded-md">
                <h2 className="text-lg font-bold text-yellow-800 mb-2">Pengaturan Belum Lengkap</h2>
                <p className="text-yellow-700">
                    Silakan lengkapi <strong>Bobot Penilaian</strong> di menu <Link to="/settings" className="underline font-semibold">Pengaturan</Link> terlebih dahulu.
                </p>
            </div>
        );
    }

    // Determine which halaqah options to show
    const halaqahOptions = (teacherAssignments && teacherAssignments.length > 0)
        ? assignedHalaqahs
        : allHalaqahs;

    return (
        <div className="space-y-6 pb-20">
            {/* ... Header ... */}
            <div className="flex justify-between items-center">
                <div>
                    <h1 className="text-2xl font-bold">Input Raport</h1>
                    <p className="text-gray-500">
                        {activeSemester?.academic_year?.tahun_ajaran} - Semester {activeSemester?.nama}
                    </p>
                </div>
                {existingReport && (
                    <Link to={`/print/${existingReport.id}`} target="_blank">
                        <Button variant="outline">
                            <Printer className="mr-2 h-4 w-4" /> Cetak Raport
                        </Button>
                    </Link>
                )}
            </div>

            <Card>
                <CardContent className="pt-6 space-y-4">
                    {/* Filters: Show if there are options available */}
                    {halaqahOptions && halaqahOptions.length > 0 && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pb-4 border-b">
                            <div className="space-y-2">
                                <Label>Filter Halaqah</Label>
                                <select
                                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                    value={selectedHalaqahFilter}
                                    onChange={(e) => setSelectedHalaqahFilter(e.target.value)}
                                >
                                    <option value="">-- Semua Halaqah --</option>
                                    {halaqahOptions.map((h) => (
                                        <option key={h.id} value={h.id}>
                                            {h.nama}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            {/* Subject filter only relevant for teachers */}
                            {teacherAssignments && teacherAssignments.length > 0 && (
                                <div className="space-y-2">
                                    <Label>Filter Materi</Label>
                                    <select
                                        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                        value={selectedSubjectFilter}
                                        onChange={(e) => setSelectedSubjectFilter(e.target.value as 'Tahfidz' | 'Tahsin' | 'Keduanya' | '')}
                                    >
                                        <option value="">-- Semua Materi --</option>
                                        {assignedSubjects.map((subject) => (
                                            <option key={subject} value={subject}>{subject === 'Keduanya' ? 'Keduanya (Tahfidz & Tahsin)' : subject}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}
                        </div>
                    )}

                    <div className="space-y-2">
                        <Label>Pilih Santri</Label>
                        <select
                            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                            value={selectedStudentId}
                            onChange={(e) => setSelectedStudentId(e.target.value)}
                        >
                            <option value="">-- Pilih Santri --</option>
                            {students
                                ?.filter(s => {
                                    // Filter by selected halaqah
                                    if (selectedHalaqahFilter) {
                                        return s.halaqah_id === selectedHalaqahFilter;
                                    }
                                    // If teacher login but NO halaqah selected (e.g. "Semua Halaqah"), 
                                    // implicitly filter to ONLY assigned halaqahs validation?
                                    // Current logic: If admin, show all. If teacher, show assigned.
                                    // If teacherAssignments exist, we should restrict students to assignedHalaqahs list if no filter selected?
                                    if (teacherAssignments && teacherAssignments.length > 0 && !selectedHalaqahFilter) {
                                        return assignedHalaqahs.some(h => h.id === s.halaqah_id);
                                    }
                                    return true;
                                })
                                .map(s => (
                                    <option key={s.id} value={s.id}>{s.nama} ({s.nis}) - Shift {s.halaqah_data?.shift || s.shift || 'Sore'}</option>
                                ))
                            }
                        </select>
                    </div>
                    {selectedStudent && isShiftSiang && (
                        <p className="text-sm text-emerald-700 font-medium mt-2">
                            ℹ️ Santri shift Siang - Nilai Shalat Berjamaah tidak diinput
                        </p>
                    )}
                </CardContent>
            </Card>

            {selectedStudentId && restoredDraftTime && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                    <div className="flex items-center gap-2">
                        <Clock className="h-4 w-4 shrink-0 text-amber-600" />
                        <span>
                            <strong>Draft pengisian dipulihkan</strong> (tersimpan otomatis pukul {restoredDraftTime}). Nilai terakhir Anda tetap terjaga—lanjutkan pengisian lalu klik <strong>Simpan Raport</strong>.
                        </span>
                    </div>
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleDiscardDraft}
                        className="border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
                    >
                        <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                        Buang Draft
                    </Button>
                </div>
            )}

            {selectedStudentId && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* AKHLAK */}
                    <Card>
                        <CardHeader>
                            <CardTitle className="flex justify-between items-center">
                                Akhlak (10-100)
                                <span className="text-emerald-700 font-bold font-display">{formatScore(akhlakAvg)}</span>
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-6">
                            {/* Bulk Input Akhlak */}
                            <Card className="bg-emerald-50/70 border-emerald-200/80">
                                <CardHeader className="pb-2">
                                    <CardTitle className="text-sm flex items-center gap-2">
                                        <Plus className="h-4 w-4 text-emerald-600" />
                                        Input Nilai Massal
                                    </CardTitle>
                                </CardHeader>
                                <CardContent>
                                    <div className="flex flex-col md:flex-row gap-4 items-end">
                                        <div className="space-y-2 flex-1 w-full">
                                            <label className="text-xs font-medium">Nilai (10-100)</label>
                                            <input
                                                type="number"
                                                min="10"
                                                max="100"
                                                className="w-full rounded-md border border-input bg-white px-3 py-2 text-sm"
                                                placeholder="Contoh: 85"
                                                id="bulk-akhlak-input"
                                            />
                                        </div>
                                        <Button
                                            onClick={() => {
                                                const input = document.getElementById('bulk-akhlak-input') as HTMLInputElement;
                                                const value = parseInt(input.value);

                                                if (!value) {
                                                    showAlert.warning('Peringatan', 'Mohon isi nilai terlebih dahulu');
                                                    return;
                                                }
                                                if (value < 10 || value > 100) {
                                                    showAlert.warning('Peringatan', 'Nilai harus antara 10-100');
                                                    return;
                                                }

                                                const updated: Record<string, number> = {};
                                                Object.keys(akhlak).forEach(key => {
                                                    updated[key] = value;
                                                });
                                                setAkhlak(updated);
                                                input.value = ''; // Clear input
                                            }}
                                            className="w-full md:w-auto bg-emerald-600 hover:bg-emerald-700 text-white"
                                        >
                                            Terapkan ke Semua
                                        </Button>
                                    </div>
                                    <p className="text-xs text-gray-600 mt-2">
                                        * Nilai akan diterapkan ke semua aspek akhlak
                                    </p>
                                </CardContent>
                            </Card>

                            <div className="space-y-4">
                                {Object.entries(akhlak).map(([key, val]) => (
                                    <ScoreInput
                                        key={key}
                                        label={key}
                                        value={val}
                                        onChange={(v) => setAkhlak(prev => ({ ...prev, [key]: v }))}
                                    />
                                ))}
                            </div>
                        </CardContent>
                    </Card>

                    {/* KEDISIPLINAN */}
                    <Card>
                        <CardHeader>
                            <CardTitle className="flex justify-between items-center">
                                Kedisiplinan (10-100)
                                <span className="text-emerald-700 font-bold font-display">{formatScore(kedisiplinanAvg)}</span>
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-6">
                            {/* Bulk Input Kedisiplinan */}
                            <Card className="bg-emerald-50/70 border-emerald-200/80">
                                <CardHeader className="pb-2">
                                    <CardTitle className="text-sm flex items-center gap-2">
                                        <Plus className="h-4 w-4 text-emerald-600" />
                                        Input Nilai Massal
                                    </CardTitle>
                                </CardHeader>
                                <CardContent>
                                    <div className="flex flex-col md:flex-row gap-4 items-end">
                                        <div className="space-y-2 flex-1 w-full">
                                            <label className="text-xs font-medium">Nilai (10-100)</label>
                                            <input
                                                type="number"
                                                min="10"
                                                max="100"
                                                className="w-full rounded-md border border-input bg-white px-3 py-2 text-sm"
                                                placeholder="Contoh: 85"
                                                id="bulk-kedisiplinan-input"
                                            />
                                        </div>
                                        <Button
                                            onClick={() => {
                                                const input = document.getElementById('bulk-kedisiplinan-input') as HTMLInputElement;
                                                const value = parseInt(input.value);

                                                if (!value) {
                                                    showAlert.warning('Peringatan', 'Mohon isi nilai terlebih dahulu');
                                                    return;
                                                }
                                                if (value < 10 || value > 100) {
                                                    showAlert.warning('Peringatan', 'Nilai harus antara 10-100');
                                                    return;
                                                }

                                                const updated: Record<string, number> = {};
                                                Object.keys(kedisiplinan).forEach(key => {
                                                    if (isShiftSiang && (key === "Shalat Berjamaah" || key === "Sholat Berjamaah")) {
                                                        return;
                                                    }
                                                    updated[key] = value;
                                                });
                                                setKedisiplinan(updated);
                                                input.value = ''; // Clear input
                                            }}
                                            className="w-full md:w-auto bg-emerald-600 hover:bg-emerald-700 text-white"
                                        >
                                            Terapkan ke Semua
                                        </Button>
                                    </div>
                                    <p className="text-xs text-gray-600 mt-2">
                                        * Nilai akan diterapkan ke semua aspek kedisiplinan
                                    </p>
                                </CardContent>
                            </Card>

                            <div className="space-y-4">
                                {Object.entries(kedisiplinan).map(([key, val]) => {
                                    const isKehadiran = key === "Kehadiran";
                                    const isShalatItem = key === "Shalat Berjamaah" || key === "Sholat Berjamaah";
                                    const isDisabled = (isShiftSiang && isShalatItem) || isKehadiran;
                                    return (
                                        <div key={key} className={isDisabled ? 'opacity-50' : ''}>
                                            <ScoreInput
                                                label={key + ((isShiftSiang && isShalatItem) ? ' (Tidak dinilai - Shift Siang)' : isKehadiran ? ' (Otomatis)' : '')}
                                                value={(isShiftSiang && isShalatItem) ? 0 : val}
                                                disabled={isDisabled}
                                                onChange={(v) => !isDisabled && setKedisiplinan(prev => ({ ...prev, [key]: v }))}
                                            />
                                        </div>
                                    );
                                })}
                            </div>
                        </CardContent>
                    </Card>

                    {/* KOGNITIF */}
                    <Card className="lg:col-span-2">
                        <CardHeader>
                            <CardTitle className="flex justify-between items-center">
                                Kognitif Qur'ani
                                <span className="text-emerald-700 font-bold font-display">{formatScore(kognitifScore)}</span>
                            </CardTitle>
                            {kognitifBreakdown.parts.length > 0 && (
                                <p className="text-xs text-slate-500 font-normal mt-1">
                                    Rumus aktif: (
                                    {kognitifBreakdown.parts
                                        .map(p => `${p.label} ${formatScore(p.value)}`)
                                        .join(' + ')}
                                    ) ÷ {kognitifBreakdown.parts.length} ={' '}
                                    <span className="font-semibold text-slate-700">{formatScore(kognitifScore)}</span>
                                </p>
                            )}
                        </CardHeader>
                        <CardContent className="grid md:grid-cols-2 gap-8">
                            {kognitifConfig.tahfidz ? (
                                <div className="space-y-4">
                                    <h4 className="font-semibold text-slate-800">Tahfidz (10-100)</h4>
                                    <TahfidzInput
                                        studentId={selectedStudent?.id}
                                        reportCardId={existingReport?.id}
                                        restoredProgress={restoredTahfidz}
                                        onScoreChange={setTahfidzScore}
                                        onProgressChange={handleTahfidzProgressChange}
                                        onHydratedChange={setTahfidzHydrated}
                                    />
                                </div>
                            ) : (
                                <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 p-4 text-sm text-slate-500">
                                    Penilaian <strong>Tahfidz</strong> dinonaktifkan untuk halaqah ini.
                                </div>
                            )}
                            {kognitifConfig.tahsin ? (
                                <div className="space-y-6">
                                    <h4 className="font-semibold text-slate-800">Tahsin (10-100)</h4>

                                    {/* Bulk Input Tahsin */}
                                    <Card className="bg-emerald-50/70 border-emerald-200/80">
                                        <CardHeader className="pb-2">
                                            <CardTitle className="text-sm flex items-center gap-2">
                                                <Plus className="h-4 w-4 text-emerald-600" />
                                                Input Nilai Massal
                                            </CardTitle>
                                        </CardHeader>
                                        <CardContent>
                                            <div className="flex flex-col md:flex-row gap-4 items-end">
                                                <div className="space-y-2 flex-1 w-full">
                                                    <label className="text-xs font-medium">Nilai (10-100)</label>
                                                    <input
                                                        type="number"
                                                        min="10"
                                                        max="100"
                                                        className="w-full rounded-md border border-input bg-white px-3 py-2 text-sm"
                                                        placeholder="Contoh: 85"
                                                        id="bulk-tahsin-input"
                                                    />
                                                </div>
                                                <Button
                                                    onClick={() => {
                                                        const input = document.getElementById('bulk-tahsin-input') as HTMLInputElement;
                                                        const value = parseInt(input.value);

                                                        if (!value) {
                                                            showAlert.warning('Peringatan', 'Mohon isi nilai terlebih dahulu');
                                                            return;
                                                        }
                                                        if (value < 10 || value > 100) {
                                                            showAlert.warning('Peringatan', 'Nilai harus antara 10-100');
                                                            return;
                                                        }

                                                        const updated: Record<string, number> = {};
                                                        Object.keys(tahsin).forEach(key => {
                                                            updated[key] = value;
                                                        });
                                                        setTahsin(updated);
                                                        input.value = ''; // Clear input
                                                    }}
                                                    className="w-full md:w-auto bg-emerald-600 hover:bg-emerald-700 text-white"
                                                >
                                                    Terapkan ke Semua
                                                </Button>
                                            </div>
                                            <p className="text-xs text-gray-600 mt-2">
                                                * Nilai akan diterapkan ke semua aspek tahsin
                                            </p>
                                        </CardContent>
                                    </Card>

                                    <div className="space-y-4">
                                        {Object.keys(tahsin).length > 0 ? (
                                            Object.entries(tahsin).map(([key, val]) => (
                                                <ScoreInput
                                                    key={key}
                                                    label={key}
                                                    value={val}
                                                    onChange={(v) => setTahsin(prev => ({ ...prev, [key]: v }))}
                                                />
                                            ))
                                        ) : (
                                            <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50/70 p-4 text-sm text-amber-800">
                                                Belum ada materi Tahsin aktif untuk halaqah ini. Silakan tambahkan/atur di menu{' '}
                                                <Link to="/tahsin" className="underline font-semibold">Data Tahsin</Link>.
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ) : (
                                <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 p-4 text-sm text-slate-500">
                                    Penilaian <strong>Tahsin</strong> dinonaktifkan untuk halaqah ini.
                                </div>
                            )}
                            {(kognitifConfig.uasTulis || kognitifConfig.uasLisan) && (
                                <div className="space-y-4 md:col-span-2 border-t pt-4">
                                    <h4 className="font-semibold">Ujian Akhir Semester (10-100)</h4>
                                    <div className="grid md:grid-cols-2 gap-4">
                                        {kognitifConfig.uasTulis && (
                                            <ScoreInput label="UAS Tulis" value={uasTulis} onChange={setUasTulis} max={100} />
                                        )}
                                        {kognitifConfig.uasLisan && (
                                            <ScoreInput
                                                label={!kognitifConfig.tahsin ? 'UAS Lisan (Tahsin Keseluruhan)' : 'UAS Lisan'}
                                                value={uasLisan}
                                                onChange={setUasLisan}
                                                max={100}
                                            />
                                        )}
                                    </div>
                                </div>
                            )}
                        </CardContent>
                    </Card>

                    {/* ATTENDANCE INPUT */}
                    <Card className="lg:col-span-2">
                        <CardHeader>
                            <CardTitle>Kehadiran</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <Label>Jumlah Hari Efektif</Label>
                                    <input
                                        type="number"
                                        min="1"
                                        className="w-full rounded-md border border-input bg-white px-3 py-2 text-sm"
                                        value={effectiveDays}
                                        onChange={(e) => setEffectiveDays(e.target.value === '' ? '' : parseInt(e.target.value))}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>Sakit</Label>
                                    <input
                                        type="number"
                                        min="0"
                                        className="w-full rounded-md border border-input bg-white px-3 py-2 text-sm"
                                        value={sakit}
                                        onChange={(e) => setSakit(e.target.value === '' ? '' : parseInt(e.target.value))}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>Izin</Label>
                                    <input
                                        type="number"
                                        min="0"
                                        className="w-full rounded-md border border-input bg-white px-3 py-2 text-sm"
                                        value={izin}
                                        onChange={(e) => setIzin(e.target.value === '' ? '' : parseInt(e.target.value))}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>Alpa / Tanpa Keterangan</Label>
                                    <input
                                        type="number"
                                        min="0"
                                        className="w-full rounded-md border border-input bg-white px-3 py-2 text-sm"
                                        value={alpa}
                                        onChange={(e) => setAlpa(e.target.value === '' ? '' : parseInt(e.target.value))}
                                    />
                                </div>
                            </div>
                            <p className="text-sm text-gray-500">
                                * Nilai Kedisiplinan "Kehadiran" akan otomatis dihitung berdasarkan data ini.
                            </p>
                        </CardContent>
                    </Card>

                    {/* SUMMARY */}
                    <Card className="lg:col-span-2 bg-blue-50 border-blue-200">
                        <CardHeader>
                            <CardTitle>Ringkasan Nilai Akhir</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-center">
                                <div>
                                    <p className="text-sm text-gray-500">Akhlak ({settings?.bobot_akhlak}%)</p>
                                    <p className="text-xl font-bold">{formatScore(akhlakAvg)}</p>
                                </div>
                                <div>
                                    <p className="text-sm text-gray-500">Kedisiplinan ({settings?.bobot_kedisiplinan}%)</p>
                                    <p className="text-xl font-bold">{formatScore(kedisiplinanAvg)}</p>
                                </div>
                                <div>
                                    <p className="text-sm text-gray-500">Kognitif ({settings?.bobot_kognitif}%)</p>
                                    <p className="text-xl font-bold">{formatScore(kognitifScore)}</p>
                                </div>
                                <div>
                                    <p className="text-sm text-gray-500">Total / Predikat</p>
                                    <p className="text-2xl font-bold text-blue-700">{formatScore(finalScore)} / {predikat}</p>
                                </div>
                            </div>

                            <div className="mt-6">
                                <Label>Catatan Ustadz/Ustadzah</Label>
                                <textarea
                                    className="flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                                    value={catatan}
                                    onChange={(e) => setCatatan(e.target.value)}
                                    placeholder="Berikan catatan perkembangan santri..."
                                />
                            </div>

                            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                                <span className="text-xs text-slate-500">
                                    Auto-save draft aktif · Anda bisa klik <strong>Simpan Raport</strong> kapan saja meski nilai belum terisi penuh.
                                </span>
                                <Button size="lg" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
                                    <Save className="mr-2 h-4 w-4" /> Simpan Raport
                                </Button>
                            </div>
                        </CardContent>
                    </Card>
                </div>
            )}

            {/* Scroll Helpers */}
            <div className="fixed bottom-8 right-8 flex flex-col gap-2 z-50 print:hidden">
                <Button
                    onClick={() => {
                        const container = document.getElementById('main-content');
                        container?.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    size="icon"
                    variant="secondary"
                    className={`rounded-full shadow-lg opacity-80 hover:opacity-100 transition-all duration-300 ${showScrollTop ? 'translate-y-0 opacity-100' : 'translate-y-10 opacity-0 pointer-events-none absolute'
                        }`}
                    title="Ke Atas"
                >
                    <ArrowUp className="h-6 w-6" />
                </Button>
                <Button
                    onClick={() => {
                        const container = document.getElementById('main-content');
                        container?.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
                    }}
                    size="icon"
                    variant="secondary"
                    className={`rounded-full shadow-lg opacity-80 hover:opacity-100 transition-all duration-300 ${showScrollBottom ? 'translate-y-0 opacity-100' : 'translate-y-10 opacity-0 pointer-events-none absolute'
                        }`}
                    title="Ke Bawah"
                >
                    <ArrowDown className="h-6 w-6" />
                </Button>
            </div>
        </div>
    );
}

