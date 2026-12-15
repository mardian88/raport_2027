import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { tursoClient as db } from '../../lib/turso-client';
import type { Student, ReportCard, Semester, TeacherAssignment, TahsinMaster } from '../../types';
import { Button } from '../../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Label } from '../../components/ui/label';
import { ScoreInput } from '../../components/raport/ScoreInput';
import { TahfidzInput } from '../../components/raport/TahfidzInput';
import {
    calculateAttendanceScore,
    calculateAverage,
    calculateFinalScore,
    calculateKognitifScore,
    calculateTahfidzAverage,
    getKognitifBreakdown,
    getPredikat,
    filterKedisiplinanByShift,
    resolveActiveTahsinItems,
    resolveHalaqahKognitifConfig,
    formatScore,
} from '../../utils/grading';
import { Save, Clock, RotateCcw, Lock } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../components/ui/use-toast';
import { useSearchParams } from 'react-router-dom';
import { useUnsavedChangesWarning } from '../../hooks/useUnsavedChangesWarning';

export default function GuruInput() {
    const queryClient = useQueryClient();
    const { session } = useAuth();
    const { toast } = useToast();
    const [searchParams] = useSearchParams();

    const [selectedHalaqahId, setSelectedHalaqahId] = useState<string>('');
    const [selectedSubject, setSelectedSubject] = useState<'Tahfidz' | 'Tahsin' | 'Keduanya' | ''>('');
    const [selectedStudentId, setSelectedStudentId] = useState<string>('');
    const [activeSemester, setActiveSemester] = useState<Semester | null>(null);

    const isTahfidz = selectedSubject === 'Tahfidz' || selectedSubject === 'Keduanya';
    const isTahsin = selectedSubject === 'Tahsin' || selectedSubject === 'Keduanya';

    // Tahfidz State
    const [tahfidzScore, setTahfidzScore] = useState(0);
    const [tahfidzProgress, setTahfidzProgress] = useState<Record<string, { kb: number; kh: number }>>({});

    // Tahsin State
    const [tahsin, setTahsin] = useState<Record<string, number>>({});
    const [uasTulis, setUasTulis] = useState(0);
    const [uasLisan, setUasLisan] = useState(0);

    // Draft & hydration tracking
    const [hydratedKey, setHydratedKey] = useState<string>('');
    const [initialFormState, setInitialFormState] = useState<string>('');
    const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
    const [restoredDraftTime, setRestoredDraftTime] = useState<string | null>(null);
    const [restoredTahfidz, setRestoredTahfidz] = useState<{ version: number; data: Record<string, { kb: number; kh: number }> } | null>(null);
    const [discardTick, setDiscardTick] = useState(0);
    const [tahfidzHydrated, setTahfidzHydrated] = useState(true);
    const draftVersionRef = useRef(0);
    const latestDraftPayloadRef = useRef<{ key: string; payload: any } | null>(null);
    const initialTahfidzSnapshotRef = useRef<string | null>(null);

    useUnsavedChangesWarning(hasUnsavedChanges);

    // Fetch active semester
    const { data: activeSemesterData } = useQuery({
        queryKey: ['active_semester'],
        queryFn: async () => {
            const { data } = await db
                .from('semesters')
                .select('*, academic_year:academic_years(*)')
                .eq('is_active', true)
                .maybeSingle();
            return data as (Semester & { academic_year: any }) | null;
        }
    });

    useEffect(() => {
        if (activeSemesterData) setActiveSemester(activeSemesterData);
    }, [activeSemesterData]);

    // Fetch teacher assignments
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

    // Get unique halaqahs and subjects
    const assignedHalaqahs = useMemo(() => (teacherAssignments
        ?.map(a => a.halaqah)
        .filter(v => v !== null && v !== undefined) || [])
        .filter((v, i, a) => a.findIndex(t => t?.id === v?.id) === i), [teacherAssignments]);

    const availableSubjects = useMemo(() => selectedHalaqahId
        ? teacherAssignments?.filter(a => a.halaqah_id === selectedHalaqahId).map(a => a.subject) || []
        : [], [teacherAssignments, selectedHalaqahId]);

    // Fetch students filtered by halaqah
    const { data: students } = useQuery({
        queryKey: ['students', selectedHalaqahId],
        enabled: !!selectedHalaqahId,
        queryFn: async () => {
            const { data } = await db
                .from('students')
                .select('*, halaqah_data:halaqah(*)')
                .eq('halaqah_id', selectedHalaqahId)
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

    // Fetch settings
    const { data: settings } = useQuery({
        queryKey: ['settings'],
        queryFn: async () => {
            const { data } = await db.from('settings_lembaga').select('*').maybeSingle();
            return data;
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

    // Fetch existing Tahfidz Score (rumus konsisten dengan TahfidzInput & RaportTemplate)
    const { data: existingTahfidzAvg = 0 } = useQuery({
        queryKey: ['tahfidz_avg', existingReport?.id],
        enabled: !!existingReport?.id,
        queryFn: async () => {
            const { data } = await db
                .from('tahfidz_progress')
                .select('*')
                .eq('report_card_id', existingReport!.id);

            return calculateTahfidzAverage(data || []);
        }
    });

    const selectedStudent = students?.find(s => s.id === selectedStudentId);
    const currentHalaqah = assignedHalaqahs.find(h => h.id === selectedHalaqahId);
    const kognitifConfig = resolveHalaqahKognitifConfig(
        selectedStudent?.halaqah_data || currentHalaqah,
        settings
    );

    // Get current assignment details for selected halaqah
    const currentAssignment = teacherAssignments?.find(a => a.halaqah_id === selectedHalaqahId);
    const isPembimbing = currentAssignment?.role === 'pembimbing' || currentAssignment?.role === 'keduanya';
    const canInputUas = isTahsin || (!kognitifConfig.tahsin && isPembimbing);

    // Auto-select from URL
    useEffect(() => {
        const studentIdFromUrl = searchParams.get('student');
        if (studentIdFromUrl && students && teacherAssignments) {
            const student = students.find(s => s.id === studentIdFromUrl);
            if (student) {
                // Find which halaqah this student belongs to that the teacher is assigned to
                // We need to match student.halaqah_id with one of the assigned halaqahs
                // But `students` query is filtered by `selectedHalaqahId`.
                // Actually, the `students` query depends on `selectedHalaqahId`.
                // So we can't find the student in `students` list if we haven't selected the halaqah yet.

                // Strategy: Find the halaqah ID first from the student data (which we need to fetch or deduce)
                // However, we only have `students` when a halaqah is selected.
                // We need to iterate through assigned halaqahs to find where this student might be?
                // Or easier: If we have the ID, we assume the user clicked from Leger, so we know the context?
                // No, Leger just gives ID.

                // Alternative: We temporarily select the first halaqah that matches?
                // Or better: Use a separate query or logic to set halaqah.
            }
        }
    }, [searchParams, students, teacherAssignments]);

    // Better approach: When mounting, if URL param exists, find the halaqah for that student.
    // Since we don't have all students loaded, maybe we need to fetch the student's details first if ID is present?
    const { data: targetStudent } = useQuery({
        queryKey: ['student_target', searchParams.get('student')],
        enabled: !!searchParams.get('student'),
        queryFn: async () => {
            const id = searchParams.get('student');
            const { data } = await db.from('students').select('halaqah_id').eq('id', id!).single();
            return data;
        }
    });

    useEffect(() => {
        if (targetStudent && targetStudent.halaqah_id && assignedHalaqahs.length > 0) {
            // Check if teacher is assigned to this halaqah
            const assignment = assignedHalaqahs.find(h => h.id === targetStudent.halaqah_id);
            if (assignment) {
                if (selectedHalaqahId !== targetStudent.halaqah_id) {
                    setSelectedHalaqahId(targetStudent.halaqah_id);
                }
                const studentId = searchParams.get('student');
                if (studentId && selectedStudentId !== studentId) {
                    setSelectedStudentId(studentId);
                    // Default subject if not set
                    if (!selectedSubject) setSelectedSubject('Tahsin');
                }
            }
        }
    }, [targetStudent, assignedHalaqahs, selectedHalaqahId, selectedStudentId, selectedSubject, searchParams]);

    // Akhlak & Kedisiplinan State (only for Pembimbing)
    const defaultAkhlak: Record<string, number> = {
        'Adab Kepada Guru': 85,
        'Adab Kepada Teman': 85,
        'Adab Terhadap Lingkungan': 85
    };

    // Helper function to create kedisiplinan based on shift (no Kehadiran/Ketepatan Waktu for teachers)
    const createKedisiplinan = (shift?: 'Siang' | 'Sore' | 'Malam' | 'Malam' | null): Record<string, number> => {
        const base: Record<string, number> = {
            'Tilawah & Hafalan Mandiri': 85,
            'Kebersihan': 85,
            'Kerapian': 85
        };

        // Only add Shalat Berjamaah if NOT Siang shift
        if (shift !== 'Siang') {
            base['Shalat Berjamaah'] = 85;
        }

        return base;
    };

    // Note: Kehadiran & Ketepatan Waktu are loaded from DB but hidden from Teacher input to prevent overwrite of Admin data
    const [akhlak, setAkhlak] = useState<Record<string, number>>(defaultAkhlak);
    const [kedisiplinan, setKedisiplinan] = useState<Record<string, number>>({});

    // Initialize kedisiplinan when student/halaqah changes
    useEffect(() => {
        if (selectedStudent && selectedHalaqahId) {
            const currentHalaqah = assignedHalaqahs.find(h => h.id === selectedHalaqahId);
            const shiftToCheck = currentHalaqah?.shift || selectedStudent?.shift;

            // Only reset if kedisiplinan is empty
            if (Object.keys(kedisiplinan).length === 0) {
                setKedisiplinan(createKedisiplinan(shiftToCheck));
            } else {
                // Check if we need to add/remove Shalat Berjamaah
                const shouldHaveShalatBerjamaah = shiftToCheck !== 'Siang';
                const currentlyHasShalatBerjamaah = 'Shalat Berjamaah' in kedisiplinan;

                if (shouldHaveShalatBerjamaah !== currentlyHasShalatBerjamaah) {
                    setKedisiplinan(prev => {
                        const next = { ...prev };
                        if (shouldHaveShalatBerjamaah) {
                            // Add Shalat Berjamaah if missing
                            next['Shalat Berjamaah'] = 85;
                        } else {
                            // Remove Shalat Berjamaah if present
                            delete next['Shalat Berjamaah'];
                            delete next['Sholat Berjamaah']; // Legacy
                        }
                        return next;
                    });
                }
            }
        }
    }, [selectedStudent?.id, selectedHalaqahId, selectedStudent?.shift, assignedHalaqahs]);

    // Autosave Logic
    const autosaveKey = `autosave_${selectedStudentId}_${selectedSubject}_${activeSemester?.id}`;
    const currentGuruKey =
        selectedStudentId && selectedSubject && activeSemester
            ? `${selectedStudentId}::${selectedSubject}::${activeSemester.id}`
            : '';

    // Reset hydration lock when changing student/subject
    useEffect(() => {
        setHydratedKey('');
        setInitialFormState('');
        setHasUnsavedChanges(false);
        setRestoredDraftTime(null);
        setRestoredTahfidz(null);
        latestDraftPayloadRef.current = null;
        initialTahfidzSnapshotRef.current = null;
    }, [currentGuruKey]);

    // Load DB data and restore newer local autosave draft (meski baru terisi setengah)
    useEffect(() => {
        if (
            !selectedStudentId ||
            !selectedSubject ||
            !activeSemester ||
            !selectedStudent ||
            isLoadingReport ||
            tahsinMasterList === undefined
        ) {
            return;
        }

        const activeTahsinItems = resolveActiveTahsinItems(
            selectedStudent?.halaqah_data || currentHalaqah,
            tahsinMasterList
        );
        const shiftToCheck = currentHalaqah?.shift || selectedStudent?.shift;

        // 1. Baseline dari DB (atau default kosong)
        const baseTahsin: Record<string, number> = {};
        activeTahsinItems.forEach(item => {
            baseTahsin[item] = existingReport ? (existingReport.kognitif?.Tahsin?.[item] ?? 0) : 0;
        });
        let baseUasTulis = existingReport ? (existingReport.uas_tulis ?? 0) : 0;
        let baseUasLisan = existingReport ? (existingReport.uas_lisan ?? 0) : 0;
        let baseAkhlak = { ...defaultAkhlak };
        let baseKedisiplinan = createKedisiplinan(shiftToCheck);

        if (isPembimbing) {
            if (existingReport) {
                const savedAkhlak = existingReport.akhlak || {};
                Object.keys(savedAkhlak).forEach(k => {
                    if (k === 'Adab Kepada Allah & Rasul' || k === 'Adab Kepada Orang Tua') return;
                    if (k in baseAkhlak) {
                        baseAkhlak[k] = savedAkhlak[k];
                    }
                });

                const normalizedSavedKed = filterKedisiplinanByShift(existingReport.kedisiplinan || {}, shiftToCheck);
                baseKedisiplinan['Kehadiran'] = normalizedSavedKed['Kehadiran'] ?? 100;
                baseKedisiplinan['Ketepatan Waktu'] = normalizedSavedKed['Ketepatan Waktu'] ?? 100;
                Object.keys(normalizedSavedKed).forEach(k => {
                    if (k in baseKedisiplinan) {
                        baseKedisiplinan[k] = normalizedSavedKed[k];
                    }
                });
            }
        }

        // 2. Pulihkan draft lokal bila ada & belum tersimpan ke DB
        let restoredFromDraft = false;
        const savedRaw = localStorage.getItem(autosaveKey);
        if (savedRaw) {
            try {
                const data = JSON.parse(savedRaw);
                const draftTime = typeof data.timestamp === 'number' ? data.timestamp : new Date(data.timestamp || 0).getTime();
                const dbTime = (existingReport as any)?.updated_at ? new Date((existingReport as any).updated_at).getTime() : 0;
                const isExplicitDirty = data.isDirty !== false;

                if (isExplicitDirty && (!existingReport || draftTime >= dbTime)) {
                    restoredFromDraft = true;
                    if (isTahfidz && data.tahfidzProgress) {
                        draftVersionRef.current += 1;
                        setRestoredTahfidz({ version: draftVersionRef.current, data: data.tahfidzProgress });
                        setTahfidzProgress(data.tahfidzProgress);
                        setTahfidzScore(calculateTahfidzAverage(data.tahfidzProgress));
                        initialTahfidzSnapshotRef.current = '__RESTORED__';
                    }
                    if (canInputUas) {
                        if (data.tahsin && isTahsin) {
                            activeTahsinItems.forEach(item => {
                                if (data.tahsin[item] !== undefined) {
                                    baseTahsin[item] = data.tahsin[item];
                                }
                            });
                        }
                        if (data.uasTulis !== undefined) baseUasTulis = data.uasTulis;
                        if (data.uasLisan !== undefined) baseUasLisan = data.uasLisan;
                    }
                    if (isPembimbing) {
                        if (data.akhlak) {
                            Object.keys(data.akhlak).forEach(k => {
                                if (k === 'Adab Kepada Allah & Rasul' || k === 'Adab Kepada Orang Tua') return;
                                if (k in baseAkhlak) baseAkhlak[k] = data.akhlak[k];
                            });
                        }
                        if (data.kedisiplinan) {
                            const normalizedDraftKed = filterKedisiplinanByShift(data.kedisiplinan, shiftToCheck);
                            if (normalizedDraftKed['Kehadiran'] !== undefined) baseKedisiplinan['Kehadiran'] = normalizedDraftKed['Kehadiran'];
                            if (normalizedDraftKed['Ketepatan Waktu'] !== undefined) baseKedisiplinan['Ketepatan Waktu'] = normalizedDraftKed['Ketepatan Waktu'];
                            Object.keys(normalizedDraftKed).forEach(k => {
                                if (k in baseKedisiplinan) baseKedisiplinan[k] = normalizedDraftKed[k];
                            });
                        }
                    }

                    const formattedTime = data.timestamp
                        ? new Date(data.timestamp).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
                        : 'sebelumnya';
                    setRestoredDraftTime(formattedTime);
                } else {
                    localStorage.removeItem(autosaveKey);
                }
            } catch {
                localStorage.removeItem(autosaveKey);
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

        setTahsin(baseTahsin);
        setUasTulis(baseUasTulis);
        setUasLisan(baseUasLisan);
        if (isPembimbing) {
            setAkhlak(baseAkhlak);
            setKedisiplinan(baseKedisiplinan);
        }

        const baseSnapshot = JSON.stringify({
            tahsin: baseTahsin,
            uasTulis: baseUasTulis,
            uasLisan: baseUasLisan,
            akhlak: isPembimbing ? baseAkhlak : null,
            kedisiplinan: isPembimbing ? baseKedisiplinan : null,
        });
        setInitialFormState(restoredFromDraft ? '__RESTORED_DRAFT__' : baseSnapshot);
        setHasUnsavedChanges(restoredFromDraft);
        setHydratedKey(currentGuruKey);
    }, [
        existingReport,
        isLoadingReport,
        selectedStudentId,
        selectedSubject,
        activeSemester,
        selectedStudent,
        tahsinMasterList,
        isPembimbing,
        isTahfidz,
        isTahsin,
        canInputUas,
        currentHalaqah,
        autosaveKey,
        currentGuruKey,
        discardTick,
    ]);

    const handleDiscardDraft = useCallback(() => {
        localStorage.removeItem(autosaveKey);
        latestDraftPayloadRef.current = null;
        setRestoredDraftTime(null);
        setRestoredTahfidz(null);
        initialTahfidzSnapshotRef.current = null;
        setDiscardTick(t => t + 1);
    }, [autosaveKey]);

    const handleTahfidzProgressChange = useCallback((nextProgress: Record<string, { kb: number; kh: number }>) => {
        setTahfidzProgress(nextProgress);
        const serialized = JSON.stringify(nextProgress);
        if (initialTahfidzSnapshotRef.current === null) {
            initialTahfidzSnapshotRef.current = serialized;
            return;
        }
        if (hydratedKey && hydratedKey === currentGuruKey && serialized !== initialTahfidzSnapshotRef.current) {
            setHasUnsavedChanges(true);
        }
    }, [hydratedKey, currentGuruKey]);

    // Track edits on Tahsin / UAS / Akhlak / Kedisiplinan
    useEffect(() => {
        if (!currentGuruKey || hydratedKey !== currentGuruKey || !initialFormState) return;
        if (initialFormState === '__RESTORED_DRAFT__') {
            setHasUnsavedChanges(true);
            return;
        }
        const currentState = JSON.stringify({
            tahsin,
            uasTulis,
            uasLisan,
            akhlak: isPembimbing ? akhlak : null,
            kedisiplinan: isPembimbing ? kedisiplinan : null,
        });
        setHasUnsavedChanges(currentState !== initialFormState);
    }, [tahsin, uasTulis, uasLisan, akhlak, kedisiplinan, isPembimbing, initialFormState, currentGuruKey, hydratedKey]);

    // Auto-save to localStorage (hanya setelah terhidrasi & ada perubahan + flush saat tutup tab)
    useEffect(() => {
        if (!currentGuruKey || hydratedKey !== currentGuruKey || !selectedStudentId || !selectedSubject || !activeSemester) {
            return;
        }
        if (!hasUnsavedChanges && !restoredDraftTime) {
            return;
        }

        const dataToSave = {
            isDirty: true,
            timestamp: Date.now(),
            tahfidzScore: isTahfidz ? tahfidzScore : undefined,
            tahfidzProgress: isTahfidz ? tahfidzProgress : undefined,
            tahsin: isTahsin ? tahsin : undefined,
            uasTulis: canInputUas ? uasTulis : undefined,
            uasLisan: canInputUas ? uasLisan : undefined,
            akhlak: isPembimbing ? akhlak : undefined,
            kedisiplinan: isPembimbing ? kedisiplinan : undefined
        };
        latestDraftPayloadRef.current = { key: autosaveKey, payload: dataToSave };
        localStorage.setItem(autosaveKey, JSON.stringify(dataToSave));
    }, [tahfidzScore, tahfidzProgress, tahsin, uasTulis, uasLisan, akhlak, kedisiplinan, selectedStudentId, selectedSubject, activeSemester, isPembimbing, isTahfidz, isTahsin, canInputUas, autosaveKey, currentGuruKey, hydratedKey, hasUnsavedChanges, restoredDraftTime]);

    // Flush autosave terakhir sebelum tab ditutup / refresh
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

    // Save mutation
    const saveMutation = useMutation({
        mutationFn: async () => {
            if (!selectedStudentId || !activeSemester || !selectedSubject) return;
            if (isTahfidz && kognitifConfig.tahfidz && !tahfidzHydrated) {
                throw new Error('Data Tahfidz masih dimuat, silakan tunggu sebentar.');
            }

            // Fetch existing report to preserve other fields
            const { data: currentReport } = await db
                .from('report_cards')
                .select('*')
                .eq('student_id', selectedStudentId)
                .eq('semester_id', activeSemester.id)
                .maybeSingle();

            let payload: any = {
                student_id: selectedStudentId,
                semester_id: activeSemester.id,
            };

            const effectiveKognitifConfig = resolveHalaqahKognitifConfig(
                selectedStudent?.halaqah_data || currentHalaqah,
                settings
            );

            // Tentukan komponen terbaru (gabungkan input form + nilai DB yang tidak sedang diedit)
            const latestTahfidzAvg =
                isTahfidz && effectiveKognitifConfig.tahfidz
                    ? calculateTahfidzAverage(tahfidzProgress)
                    : (currentReport?.tahfidz_progress
                        ? calculateTahfidzAverage(currentReport.tahfidz_progress)
                        : existingTahfidzAvg || 0);

            const latestTahsinAvg =
                isTahsin && effectiveKognitifConfig.tahsin
                    ? calculateAverage(tahsin)
                    : (currentReport?.kognitif?.Tahsin ? calculateAverage(currentReport.kognitif.Tahsin) : 0);

            const latestUasTulis =
                canInputUas && effectiveKognitifConfig.uasTulis
                    ? uasTulis
                    : (currentReport?.uas_tulis || 0);

            const latestUasLisan =
                canInputUas && effectiveKognitifConfig.uasLisan
                    ? uasLisan
                    : (currentReport?.uas_lisan || 0);

            if (isTahsin || canInputUas) {
                payload.kognitif = {
                    ...currentReport?.kognitif,
                    Tahsin: isTahsin && effectiveKognitifConfig.tahsin ? tahsin : (currentReport?.kognitif?.Tahsin || {}),
                };
                payload.uas_tulis = canInputUas && effectiveKognitifConfig.uasTulis ? uasTulis : (currentReport?.uas_tulis || 0);
                payload.uas_lisan = canInputUas && effectiveKognitifConfig.uasLisan ? uasLisan : (currentReport?.uas_lisan || 0);
            } else if (currentReport) {
                payload.kognitif = currentReport.kognitif;
                payload.uas_tulis = currentReport.uas_tulis;
                payload.uas_lisan = currentReport.uas_lisan;
            }

            // Hitung nilai_akhir_kognitif SEKALI memakai rumus tunggal sesuai komponen aktif halaqah
            payload.nilai_akhir_kognitif = calculateKognitifScore(
                {
                    tahfidzScore: latestTahfidzAvg,
                    tahsinAvg: latestTahsinAvg,
                    uasTulis: latestUasTulis,
                    uasLisan: latestUasLisan,
                },
                { activeComponents: effectiveKognitifConfig }
            );

            // If Pembimbing, save Akhlak & Kedisiplinan (filter sesuai shift halaqah)
            if (isPembimbing) {
                const shiftToCheck = currentHalaqah?.shift || selectedStudent?.shift;
                const cleanKedisiplinan = filterKedisiplinanByShift(kedisiplinan, shiftToCheck);
                payload.akhlak = akhlak;
                payload.kedisiplinan = cleanKedisiplinan;
                payload.nilai_akhir_akhlak = calculateAverage(akhlak);
                payload.nilai_akhir_kedisiplinan = calculateAverage(cleanKedisiplinan);
            } else if (currentReport) {
                payload.akhlak = currentReport.akhlak;
                payload.kedisiplinan = currentReport.kedisiplinan;
                payload.nilai_akhir_akhlak = currentReport.nilai_akhir_akhlak;
                payload.nilai_akhir_kedisiplinan = currentReport.nilai_akhir_kedisiplinan;
            }

            // Preserve totals if not updated here
            if (currentReport) {
                payload.catatan = currentReport.catatan;
                payload.sakit = currentReport.sakit;
                payload.izin = currentReport.izin;
                payload.alpa = currentReport.alpa;
                payload.jumlah_hari_efektif = currentReport.jumlah_hari_efektif;
            }

            let reportId = currentReport?.id || existingReport?.id;

            if (reportId) {
                await db.from('report_cards').update(payload).eq('id', reportId);
            } else {
                const { data, error } = await db.from('report_cards').insert([payload]).select().single();
                if (error) throw error;
                reportId = data.id;
            }

            // Save & sinkronkan Tahfidz Progress jika Tahfidz aktif
            if (isTahfidz && effectiveKognitifConfig.tahfidz && reportId) {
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
            localStorage.removeItem(autosaveKey);
            latestDraftPayloadRef.current = null;
            setRestoredDraftTime(null);
            setRestoredTahfidz(null);
            setHasUnsavedChanges(false);
            initialTahfidzSnapshotRef.current = JSON.stringify(tahfidzProgress);
            setInitialFormState(
                JSON.stringify({
                    tahsin,
                    uasTulis,
                    uasLisan,
                    akhlak: isPembimbing ? akhlak : null,
                    kedisiplinan: isPembimbing ? kedisiplinan : null,
                })
            );
            toast({
                title: "Berhasil",
                description: "Nilai berhasil disimpan."
            });
        },
        onError: (error: any) => {
            toast({
                variant: "destructive",
                title: "Gagal",
                description: error.message
            });
        }
    });

    if (!activeSemester) {
        return <div>Belum ada tahun ajaran aktif.</div>;
    }

    if (!teacherAssignments || teacherAssignments.length === 0) {
        return (
            <div className="p-6 bg-yellow-50 border border-yellow-200 rounded-md">
                <h2 className="text-lg font-bold text-yellow-800 mb-2">Belum Ada Penugasan</h2>
                <p className="text-yellow-700">
                    Anda belum ditugaskan ke halaqah manapun. Silakan hubungi admin untuk mendapatkan penugasan.
                </p>
            </div>
        );
    }

    const shiftToCheck = currentHalaqah?.shift || selectedStudent?.shift;
    const tahsinAvg = calculateAverage(tahsin);
    const akhlakAvg = calculateAverage(akhlak);
    const cleanPembimbingKed = filterKedisiplinanByShift(kedisiplinan, shiftToCheck);
    const kedisiplinanAvg = calculateAverage(cleanPembimbingKed);

    // Data Kehadiran untuk santri & halaqah terpilih (hanya dibaca dari DB / semester; hanya Admin yang bisa edit)
    const displayEffectiveDays =
        existingReport?.jumlah_hari_efektif ?? activeSemester?.jumlah_hari_efektif ?? 120;
    const displaySakit = existingReport?.sakit ?? 0;
    const displayIzin = existingReport?.izin ?? 0;
    const displayAlpa = existingReport?.alpa ?? 0;
    const calculatedAttendanceScore = calculateAttendanceScore(
        displayEffectiveDays,
        displaySakit,
        displayIzin,
        displayAlpa
    );
    const displayAttendanceScore =
        existingReport?.kedisiplinan?.['Kehadiran'] ?? calculatedAttendanceScore;

    const previewTahfidz = isTahfidz ? tahfidzScore : existingTahfidzAvg;
    const previewTahsin = isTahsin ? tahsinAvg : (existingReport?.kognitif?.Tahsin ? calculateAverage(existingReport.kognitif.Tahsin) : 0);
    const previewUasTulis = canInputUas ? uasTulis : (existingReport?.uas_tulis || 0);
    const previewUasLisan = canInputUas ? uasLisan : (existingReport?.uas_lisan || 0);
    const kognitifBreakdown = getKognitifBreakdown(
        {
            tahfidzScore: previewTahfidz,
            tahsinAvg: previewTahsin,
            uasTulis: previewUasTulis,
            uasLisan: previewUasLisan,
        },
        kognitifConfig
    );

    const existingAkhlakAvg =
        existingReport && Object.keys(existingReport.akhlak || {}).length > 0
            ? calculateAverage(existingReport.akhlak)
            : (existingReport?.nilai_akhir_akhlak || 0);
    const cleanExistingKed = filterKedisiplinanByShift(existingReport?.kedisiplinan || {}, shiftToCheck);
    const existingKedAvg =
        existingReport && Object.keys(cleanExistingKed).length > 0
            ? calculateAverage(cleanExistingKed)
            : (existingReport?.nilai_akhir_kedisiplinan || 0);

    const previewAkhlakAvg = isPembimbing ? akhlakAvg : existingAkhlakAvg;
    const previewKedisiplinanAvg = isPembimbing ? kedisiplinanAvg : existingKedAvg;
    const previewFinalScore = calculateFinalScore(
        previewAkhlakAvg,
        previewKedisiplinanAvg,
        kognitifBreakdown.average,
        settings
            ? {
                  bobot_akhlak: settings.bobot_akhlak,
                  bobot_kedisiplinan: settings.bobot_kedisiplinan,
                  bobot_kognitif: settings.bobot_kognitif,
              }
            : null
    );
    const previewPredikat = settings
        ? getPredikat(previewFinalScore, settings.skala_penilaian)
        : getPredikat(previewFinalScore);



    return (
        <div className="space-y-6 pb-20">
            <div>
                <h1 className="text-2xl font-bold">Input Nilai</h1>
                <p className="text-gray-500">
                    {activeSemester.academic_year?.tahun_ajaran} - Semester {activeSemester.nama}
                </p>
            </div>

            {/* Filters */}
            <Card>
                <CardContent className="pt-6 space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                            <Label>Halaqah</Label>
                            <select
                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                value={selectedHalaqahId}
                                onChange={(e) => {
                                    setSelectedHalaqahId(e.target.value);
                                    setSelectedSubject('');
                                    setSelectedStudentId('');
                                }}
                            >
                                <option value="">-- Pilih Halaqah --</option>
                                {assignedHalaqahs.map((h) => (
                                    <option key={h.id} value={h.id}>
                                        {h.nama}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="space-y-2">
                            <Label>Materi</Label>
                            <select
                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                value={selectedSubject}
                                onChange={(e) => {
                                    setSelectedSubject(e.target.value as 'Tahfidz' | 'Tahsin' | 'Keduanya');
                                    setSelectedStudentId('');
                                }}
                                disabled={!selectedHalaqahId}
                            >
                                <option value="">-- Pilih Materi --</option>
                                {availableSubjects.map((subject) => (
                                    <option key={subject} value={subject}>
                                        {subject === 'Keduanya' ? 'Keduanya (Tahfidz & Tahsin)' : subject}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {selectedHalaqahId && selectedSubject && (
                        <div className="space-y-2">
                            <Label>Santri</Label>
                            <select
                                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                                value={selectedStudentId}
                                onChange={(e) => setSelectedStudentId(e.target.value)}
                            >
                                <option value="">-- Pilih Santri --</option>
                                {students?.map(s => (
                                    <option key={s.id} value={s.id}>
                                        {s.nama} ({s.nis})
                                    </option>
                                ))}
                            </select>
                        </div>
                    )}
                </CardContent>
            </Card>

            {/* Draft restored banner */}
            {selectedStudentId && selectedSubject && restoredDraftTime && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                    <div className="flex items-center gap-2">
                        <Clock className="h-4 w-4 shrink-0 text-amber-600" />
                        <span>
                            <strong>Draft pengisian terakhir dipulihkan</strong> (pukul {restoredDraftTime}). Lanjutkan sampai selesai lalu klik <strong>Simpan Nilai</strong>.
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

            {/* Input Fields */}
            {selectedStudentId && selectedSubject && (
                <div className="space-y-6">
                    {isTahfidz && (
                        kognitifConfig.tahfidz ? (
                            <Card>
                                <CardHeader>
                                    <CardTitle className="flex justify-between items-center">
                                        Tahfidz (10-100)
                                        <span className="text-blue-600">{formatScore(tahfidzScore)}</span>
                                    </CardTitle>
                                </CardHeader>
                                <CardContent>
                                    <TahfidzInput
                                        studentId={selectedStudent?.id}
                                        reportCardId={existingReport?.id}
                                        restoredProgress={restoredTahfidz}
                                        onScoreChange={setTahfidzScore}
                                        onProgressChange={handleTahfidzProgressChange}
                                        onHydratedChange={setTahfidzHydrated}
                                    />
                                </CardContent>
                            </Card>
                        ) : (
                            <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                                Penilaian <strong>Tahfidz</strong> dinonaktifkan untuk halaqah ini di Manajemen Halaqah.
                            </div>
                        )
                    )}

                    {isTahsin && (
                        <>
                            {kognitifConfig.tahsin ? (
                                <Card>
                                    <CardHeader>
                                        <CardTitle className="flex justify-between items-center">
                                            Tahsin (10-100)
                                            <span className="text-blue-600">{formatScore(tahsinAvg)}</span>
                                        </CardTitle>
                                    </CardHeader>
                                    <CardContent className="space-y-4">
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
                                                Belum ada materi Tahsin aktif untuk halaqah ini. Silakan hubungi admin untuk mengatur item di menu Data Tahsin.
                                            </div>
                                        )}
                                    </CardContent>
                                </Card>
                            ) : (
                                <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                                    Penilaian indikator <strong>Tahsin</strong> dinonaktifkan untuk halaqah ini (nilai Tahsin keseluruhan dapat diisi melalui <strong>UAS Lisan</strong> di bawah).
                                </div>
                            )}
                        </>
                    )}

                    {canInputUas && (kognitifConfig.uasTulis || kognitifConfig.uasLisan) && (
                        <Card>
                            <CardHeader>
                                <CardTitle>Ujian Akhir Semester (10-100)</CardTitle>
                            </CardHeader>
                            <CardContent className="grid md:grid-cols-2 gap-4">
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
                            </CardContent>
                        </Card>
                    )}

                    {/* PEMBIMBING SECTION - Akhlak & Disiplin */}
                    {isPembimbing && (
                        <div className="animate-in fade-in slide-in-from-bottom-4 space-y-6">
                            <div className="flex items-center gap-2 text-purple-700 bg-purple-50 p-3 rounded-lg border border-purple-200">
                                <span className="font-bold">Info:</span> Anda login sebagai Pembimbing Halaqah, silakan input nilai Akhlak & Kedisiplinan.
                            </div>

                            <Card>
                                <CardHeader>
                                    <CardTitle className="flex justify-between items-center">
                                        Akhlak & Perilaku (10-100)
                                        <span className="text-blue-600">{formatScore(akhlakAvg)}</span>
                                    </CardTitle>
                                </CardHeader>
                                <CardContent className="space-y-4">
                                    {Object.entries(akhlak).map(([key, val]) => (
                                        <ScoreInput
                                            key={key}
                                            label={key}
                                            value={val}
                                            onChange={(v) => setAkhlak(prev => ({ ...prev, [key]: v }))}
                                        />
                                    ))}
                                </CardContent>
                            </Card>

                            <Card>
                                <CardHeader>
                                    <CardTitle className="flex justify-between items-center">
                                        Kedisiplinan (10-100)
                                        <span className="text-blue-600">{formatScore(kedisiplinanAvg)}</span>
                                    </CardTitle>
                                </CardHeader>
                                <CardContent className="space-y-4">
                                    {Object.entries(kedisiplinan)
                                        .filter(([key]) => key !== 'Kehadiran' && key !== 'Ketepatan Waktu') // Hide Kehadiran & Ketepatan Waktu from Teachers
                                        .map(([key, val]) => (
                                            <ScoreInput
                                                key={key}
                                                label={key}
                                                value={val}
                                                onChange={(v) => setKedisiplinan(prev => ({ ...prev, [key]: v }))}
                                            />
                                        ))}
                                </CardContent>
                            </Card>
                        </div>
                    )}

                    {/* BLOK KEHADIRAN (TERKUNCI - HANYA ADMIN YANG BISA EDIT) */}
                    <Card>
                        <CardHeader>
                            <CardTitle className="flex flex-wrap items-center justify-between gap-2">
                                <span className="flex items-center gap-2">
                                    Kehadiran
                                    <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                                        <Lock className="h-3 w-3" />
                                        Terkunci (Khusus Admin)
                                    </span>
                                </span>
                                <span className="text-sm font-semibold text-blue-600">
                                    Skor Kehadiran: {displayAttendanceScore}
                                </span>
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <Label>Jumlah Hari Efektif</Label>
                                    <input
                                        type="number"
                                        value={displayEffectiveDays}
                                        disabled
                                        readOnly
                                        tabIndex={-1}
                                        aria-readonly="true"
                                        className="w-full rounded-md border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-700 cursor-not-allowed"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>Sakit</Label>
                                    <input
                                        type="number"
                                        value={displaySakit}
                                        disabled
                                        readOnly
                                        tabIndex={-1}
                                        aria-readonly="true"
                                        className="w-full rounded-md border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-700 cursor-not-allowed"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>Izin</Label>
                                    <input
                                        type="number"
                                        value={displayIzin}
                                        disabled
                                        readOnly
                                        tabIndex={-1}
                                        aria-readonly="true"
                                        className="w-full rounded-md border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-700 cursor-not-allowed"
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label>Alpa / Tanpa Keterangan</Label>
                                    <input
                                        type="number"
                                        value={displayAlpa}
                                        disabled
                                        readOnly
                                        tabIndex={-1}
                                        aria-readonly="true"
                                        className="w-full rounded-md border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-700 cursor-not-allowed"
                                    />
                                </div>
                            </div>
                            <p className="text-xs text-slate-500">
                                * Nilai Kedisiplinan &quot;Kehadiran&quot; otomatis dihitung berdasarkan data ini. Data kehadiran hanya dapat diisi atau diubah oleh Admin.
                            </p>
                        </CardContent>
                    </Card>

                    {/* RINGKASAN NILAI AKHIR */}
                    <Card className="bg-blue-50 border-blue-200">
                        <CardHeader>
                            <CardTitle>Ringkasan Nilai Akhir</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-center">
                                <div>
                                    <p className="text-sm text-gray-500">
                                        Akhlak ({settings?.bobot_akhlak ?? 30}%)
                                    </p>
                                    <p className="text-xl font-bold">{formatScore(previewAkhlakAvg)}</p>
                                </div>
                                <div>
                                    <p className="text-sm text-gray-500">
                                        Kedisiplinan ({settings?.bobot_kedisiplinan ?? 30}%)
                                    </p>
                                    <p className="text-xl font-bold">{formatScore(previewKedisiplinanAvg)}</p>
                                </div>
                                <div>
                                    <p className="text-sm text-gray-500">
                                        Kognitif ({settings?.bobot_kognitif ?? 40}%)
                                    </p>
                                    <p className="text-xl font-bold">{formatScore(kognitifBreakdown.average)}</p>
                                </div>
                                <div>
                                    <p className="text-sm text-gray-500">Total / Predikat</p>
                                    <p className="text-2xl font-bold text-blue-700">
                                        {formatScore(previewFinalScore)} / {previewPredikat}
                                    </p>
                                </div>
                            </div>

                            {kognitifBreakdown.parts.length > 0 && (
                                <div className="rounded-lg border border-emerald-200 bg-white/80 px-4 py-3 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
                                    <span>
                                        <strong className="text-emerald-800">Rumus Kognitif Aktif:</strong>{' '}
                                        ({kognitifBreakdown.parts.map(p => `${p.label} ${formatScore(p.value)}`).join(' + ')}) ÷ {kognitifBreakdown.parts.length}
                                    </span>
                                    <span className="font-bold text-sm text-emerald-700">
                                        = {formatScore(kognitifBreakdown.average)}
                                    </span>
                                </div>
                            )}

                            <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                                <span className="text-xs text-slate-500">
                                    Auto-save draft aktif · Nilai tersimpan otomatis di browser dan bisa dilanjutkan kapan saja.
                                </span>
                                <Button size="lg" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
                                    <Save className="mr-2 h-4 w-4" />
                                    {saveMutation.isPending ? 'Menyimpan...' : 'Simpan Nilai'}
                                </Button>
                            </div>
                        </CardContent>
                    </Card>
                </div>
            )}
        </div>
    );
}

