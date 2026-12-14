import { useState, useEffect, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { tursoClient as db } from '../../lib/turso-client';
import type { TahsinMaster, Halaqah, HalaqahTahsinMode, SettingsLembaga } from '../../types';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Label } from '../../components/ui/label';
import { showAlert } from '../../utils/sweetAlert';
import {
    Plus,
    Trash2,
    GripVertical,
    Save,
    ChevronUp,
    ChevronDown,
    Pencil,
    Check,
    X,
    Copy,
    Sparkles,
    Layers,
    AlertCircle,
} from 'lucide-react';
import { useToast } from '../../components/ui/use-toast';
import { Checkbox } from '../../components/ui/checkbox';
import { DEFAULT_KOGNITIF_CONFIG, resolveActiveTahsinItems } from '../../utils/grading';

const DEFAULT_TAHSIN_BANK = [
    'Mad',
    'Ghunnah',
    'Idgham',
    'Ikhfa',
    'Iqlab',
    'Qalqalah',
    'Tafkhim',
    'Tarqiq',
    'Waqaf & Ibtida',
];

export default function TahsinManagement() {
    const { toast } = useToast();
    const queryClient = useQueryClient();

    // Bank Materi states
    const [newItemName, setNewItemName] = useState('');
    const [editingItemId, setEditingItemId] = useState<string | null>(null);
    const [editingItemName, setEditingItemName] = useState('');

    // Halaqah Configuration states
    const [selectedHalaqahId, setSelectedHalaqahId] = useState<string>('');
    const [tahsinMode, setTahsinMode] = useState<HalaqahTahsinMode>('inherit');
    const [uasLisanMode, setUasLisanMode] = useState<'inherit' | 'true' | 'false'>('inherit');
    const [selectedTahsinIds, setSelectedTahsinIds] = useState<string[]>([]);
    const [copySourceHalaqahId, setCopySourceHalaqahId] = useState<string>('');
    const [applyToHalaqahIds, setApplyToHalaqahIds] = useState<string[]>([]);

    const invalidateAllTahsinCaches = () => {
        queryClient.invalidateQueries({ queryKey: ['tahsin_master'] });
        queryClient.invalidateQueries({ queryKey: ['tahsin_master_all'] });
        queryClient.invalidateQueries({ queryKey: ['tahsin_master_active'] });
        queryClient.invalidateQueries({ queryKey: ['tahsin_master_global'] });
        queryClient.invalidateQueries({ queryKey: ['tahsin_delegation'] });
        queryClient.invalidateQueries({ queryKey: ['halaqah'] });
        queryClient.invalidateQueries({ queryKey: ['halaqah_list'] });
        queryClient.invalidateQueries({ queryKey: ['halaqah_detail'] });
        queryClient.invalidateQueries({ queryKey: ['students'] });
        queryClient.invalidateQueries({ queryKey: ['leger'] });
        queryClient.invalidateQueries({ queryKey: ['rankings'] });
    };

    // Fetch Halaqah list (termasuk relasi halaqah_tahsin_items)
    const {
        data: halaqahList = [],
        isLoading: loadingHalaqah,
    } = useQuery({
        queryKey: ['halaqah_list'],
        queryFn: async () => {
            const { data, error } = await db
                .from('halaqah')
                .select('*')
                .eq('is_active', true)
                .order('nama');
            if (error) throw error;
            return (data || []) as Halaqah[];
        },
    });

    // Fetch global settings (untuk info status default UAS Lisan lembaga)
    const { data: settings } = useQuery({
        queryKey: ['settings'],
        queryFn: async () => {
            const { data } = await db.from('settings_lembaga').select('*').maybeSingle();
            return data as SettingsLembaga | null;
        },
    });

    // Fetch semua item Bank Materi Tahsin
    const {
        data: tahsinItems = [],
        isLoading: loadingMaster,
        isError: isMasterError,
        error: masterError,
    } = useQuery({
        queryKey: ['tahsin_master_all'],
        queryFn: async () => {
            const { data, error } = await db
                .from('tahsin_master')
                .select('*')
                .order('urutan');
            if (error) throw error;
            return (data || []) as TahsinMaster[];
        },
    });

    const activeMasterItems = useMemo(
        () => tahsinItems.filter(item => item.is_active),
        [tahsinItems]
    );

    const selectedHalaqah = useMemo(
        () => halaqahList.find(h => h.id === selectedHalaqahId) || null,
        [halaqahList, selectedHalaqahId]
    );

    // Sinkronkan state panel konfigurasi saat halaqah atau master berubah
    useEffect(() => {
        if (!selectedHalaqah) {
            setTahsinMode('inherit');
            setUasLisanMode('inherit');
            setSelectedTahsinIds([]);
            setApplyToHalaqahIds([]);
            setCopySourceHalaqahId('');
            return;
        }

        const resolvedMode: HalaqahTahsinMode =
            selectedHalaqah.tahsin_mode === 'none' || selectedHalaqah.kognitif_config?.tahsin === false
                ? 'none'
                : selectedHalaqah.tahsin_mode === 'custom' || (selectedHalaqah.halaqah_tahsin_items?.length || 0) > 0
                    ? 'custom'
                    : (selectedHalaqah.tahsin_items?.length || 0) > 0
                        ? 'custom'
                        : 'inherit';

        setTahsinMode(resolvedMode);

        const rawUasLisan = selectedHalaqah.kognitif_config?.uas_lisan;
        setUasLisanMode(
            rawUasLisan === 'inherit' || rawUasLisan === undefined || rawUasLisan === null
                ? 'inherit'
                : rawUasLisan ? 'true' : 'false'
        );

        // Ambil daftar tahsin_id dari relasi, atau cocokkan nama legacy bila ada
        const relIds = (selectedHalaqah.halaqah_tahsin_items || [])
            .map(r => r.tahsin_id)
            .filter(id => tahsinItems.some(m => m.id === id));

        if (relIds.length > 0) {
            setSelectedTahsinIds(relIds);
        } else if ((selectedHalaqah.tahsin_items?.length || 0) > 0) {
            const matchedIds = tahsinItems
                .filter(m => selectedHalaqah.tahsin_items!.includes(m.nama_item))
                .map(m => m.id);
            setSelectedTahsinIds(matchedIds);
        } else {
            setSelectedTahsinIds([]);
        }

        setApplyToHalaqahIds([]);
        setCopySourceHalaqahId('');
    }, [selectedHalaqah, tahsinItems]);

    // Seed default items when bank is empty
    const seedDefaultMutation = useMutation({
        mutationFn: async () => {
            const existingNames = new Set(tahsinItems.map(i => i.nama_item.toLowerCase().trim()));
            let nextUrutan = tahsinItems.reduce((max, item) => Math.max(max, item.urutan), 0);
            const rowsToInsert = DEFAULT_TAHSIN_BANK
                .filter(name => !existingNames.has(name.toLowerCase()))
                .map(name => {
                    nextUrutan += 1;
                    return {
                        nama_item: name,
                        urutan: nextUrutan,
                        is_active: true,
                        halaqah_id: null,
                    };
                });

            if (rowsToInsert.length === 0) return 0;
            const { error } = await db.from('tahsin_master').insert(rowsToInsert);
            if (error) throw error;
            return rowsToInsert.length;
        },
        onSuccess: (count) => {
            invalidateAllTahsinCaches();
            toast({
                title: 'Berhasil',
                description: `${count} materi Tahsin standar berhasil ditambahkan ke Bank Materi.`,
                variant: 'success',
            });
        },
        onError: (err: any) => {
            toast({ title: 'Gagal', description: err.message, variant: 'destructive' });
        },
    });

    // Add new item to Bank Materi
    const addMutation = useMutation({
        mutationFn: async (nama: string) => {
            const cleanName = nama.trim();
            if (!cleanName) throw new Error('Nama item tidak boleh kosong.');
            const duplicate = tahsinItems.some(
                i => i.nama_item.trim().toLowerCase() === cleanName.toLowerCase()
            );
            if (duplicate) {
                throw new Error(`Item "${cleanName}" sudah ada di Bank Materi.`);
            }

            const maxUrutan = tahsinItems.reduce((max, item) => Math.max(max, item.urutan), 0);
            const { error } = await db.from('tahsin_master').insert([
                {
                    nama_item: cleanName,
                    urutan: maxUrutan + 1,
                    is_active: true,
                    halaqah_id: null,
                },
            ]);
            if (error) throw error;
        },
        onSuccess: () => {
            invalidateAllTahsinCaches();
            setNewItemName('');
            toast({
                title: 'Berhasil',
                description: 'Item Tahsin berhasil ditambahkan ke Bank Materi',
                variant: 'success',
            });
        },
        onError: (error: any) => {
            toast({ title: 'Gagal', description: error.message, variant: 'destructive' });
        },
    });

    // Rename item in Bank Materi (otomatis sinkron ke seluruh halaqah & cache legacy)
    const renameMutation = useMutation({
        mutationFn: async ({ id, newName, oldName }: { id: string; newName: string; oldName: string }) => {
            const cleanName = newName.trim();
            if (!cleanName) throw new Error('Nama item tidak boleh kosong.');
            const duplicate = tahsinItems.some(
                i => i.id !== id && i.nama_item.trim().toLowerCase() === cleanName.toLowerCase()
            );
            if (duplicate) {
                throw new Error(`Nama "${cleanName}" sudah dipakai item lain.`);
            }

            const { error } = await db
                .from('tahsin_master')
                .update({ nama_item: cleanName })
                .eq('id', id);
            if (error) throw error;

            // Sinkronkan juga kolom legacy tahsin_items pada halaqah agar tidak ada nama lama tertinggal
            for (const h of halaqahList) {
                if (h.tahsin_items && h.tahsin_items.includes(oldName)) {
                    const updatedNames = h.tahsin_items.map(n => (n === oldName ? cleanName : n));
                    await db.from('halaqah').update({ tahsin_items: updatedNames }).eq('id', h.id);
                }
            }
        },
        onSuccess: () => {
            invalidateAllTahsinCaches();
            setEditingItemId(null);
            setEditingItemName('');
            toast({ title: 'Berhasil', description: 'Nama item berhasil diperbarui', variant: 'success' });
        },
        onError: (err: any) => {
            toast({ title: 'Gagal', description: err.message, variant: 'destructive' });
        },
    });

    // Toggle active status
    const toggleMutation = useMutation({
        mutationFn: async ({ id, is_active }: { id: string; is_active: boolean }) => {
            const { error } = await db
                .from('tahsin_master')
                .update({ is_active })
                .eq('id', id);
            if (error) throw error;
        },
        onSuccess: () => {
            invalidateAllTahsinCaches();
            toast({ title: 'Berhasil', description: 'Status item berhasil diubah', variant: 'success' });
        },
    });

    // Delete item (bersihkan juga relasi halaqah_tahsin_items dan kolom legacy halaqah.tahsin_items)
    const deleteMutation = useMutation({
        mutationFn: async (item: TahsinMaster) => {
            await db.from('halaqah_tahsin_items').delete().eq('tahsin_id', item.id);

            const { error } = await db
                .from('tahsin_master')
                .delete()
                .eq('id', item.id);
            if (error) throw error;

            for (const h of halaqahList) {
                if (h.tahsin_items && h.tahsin_items.includes(item.nama_item)) {
                    const filtered = h.tahsin_items.filter(n => n !== item.nama_item);
                    await db.from('halaqah').update({ tahsin_items: filtered }).eq('id', h.id);
                }
            }
        },
        onSuccess: () => {
            invalidateAllTahsinCaches();
            toast({ title: 'Berhasil', description: 'Item Tahsin berhasil dihapus', variant: 'success' });
        },
        onError: (err: any) => {
            toast({ title: 'Gagal', description: err.message, variant: 'destructive' });
        },
    });

    // Update order
    const updateOrderMutation = useMutation({
        mutationFn: async (items: TahsinMaster[]) => {
            for (let index = 0; index < items.length; index++) {
                await db
                    .from('tahsin_master')
                    .update({ urutan: index + 1 })
                    .eq('id', items[index].id);
            }
        },
        onSuccess: () => {
            invalidateAllTahsinCaches();
            toast({ title: 'Berhasil', description: 'Urutan item berhasil diubah', variant: 'success' });
        },
    });

    // Simpan konfigurasi untuk halaqah utama + target halaqah tambahan (jika dipilih)
    const saveHalaqahConfigMutation = useMutation({
        mutationFn: async () => {
            if (!selectedHalaqahId) return;
            if (tahsinMode === 'custom' && selectedTahsinIds.length === 0) {
                throw new Error('Pilih minimal satu item Tahsin untuk mode Custom, atau pilih mode "Tidak Menilai Tahsin".');
            }

            const targetIds = Array.from(new Set([selectedHalaqahId, ...applyToHalaqahIds]));
            const orderedSelectedMaster = activeMasterItems.filter(m => selectedTahsinIds.includes(m.id));
            const orderedNames = tahsinMode === 'custom' ? orderedSelectedMaster.map(m => m.nama_item) : [];

            for (const hId of targetIds) {
                const targetHalaqah = halaqahList.find(h => h.id === hId);
                const prevCfg = targetHalaqah?.kognitif_config || DEFAULT_KOGNITIF_CONFIG;

                const resolvedUasLisanValue: 'inherit' | boolean =
                    uasLisanMode === 'inherit' ? 'inherit' : uasLisanMode === 'true';

                const nextCfg = {
                    tahfidz: prevCfg.tahfidz !== false,
                    tahsin: tahsinMode !== 'none',
                    uas_tulis: prevCfg.uas_tulis !== false,
                    uas_lisan: resolvedUasLisanValue,
                };

                const { error: updErr } = await db
                    .from('halaqah')
                    .update({
                        tahsin_mode: tahsinMode,
                        tahsin_items: orderedNames,
                        kognitif_config: nextCfg,
                        enable_tahsin: tahsinMode !== 'none' ? 1 : 0,
                        enable_uas_lisan: uasLisanMode === 'inherit' ? null : (uasLisanMode === 'true' ? 1 : 0),
                    })
                    .eq('id', hId);
                if (updErr) throw updErr;

                // Sinkronkan tabel relasi halaqah_tahsin_items
                const { error: delRelErr } = await db
                    .from('halaqah_tahsin_items')
                    .delete()
                    .eq('halaqah_id', hId);
                if (delRelErr) throw delRelErr;

                if (tahsinMode === 'custom' && orderedSelectedMaster.length > 0) {
                    const relRows = orderedSelectedMaster.map((item, idx) => ({
                        halaqah_id: hId,
                        tahsin_id: item.id,
                        urutan: idx + 1,
                    }));
                    const { error: insRelErr } = await db.from('halaqah_tahsin_items').insert(relRows);
                    if (insRelErr) throw insRelErr;
                }
            }

            return targetIds.length;
        },
        onSuccess: (count) => {
            invalidateAllTahsinCaches();
            setApplyToHalaqahIds([]);
            toast({
                title: 'Berhasil',
                description: `Konfigurasi Tahsin berhasil disimpan untuk ${count} halaqah.`,
                variant: 'success',
            });
        },
        onError: (error: any) => {
            toast({ title: 'Gagal', description: error.message, variant: 'destructive' });
        },
    });

    const handleCopyFromHalaqah = (sourceId: string) => {
        setCopySourceHalaqahId(sourceId);
        const source = halaqahList.find(h => h.id === sourceId);
        if (!source) return;

        const sourceMode: HalaqahTahsinMode =
            source.tahsin_mode === 'none' || source.kognitif_config?.tahsin === false
                ? 'none'
                : source.tahsin_mode === 'custom' || (source.halaqah_tahsin_items?.length || 0) > 0
                    ? 'custom'
                    : (source.tahsin_items?.length || 0) > 0
                        ? 'custom'
                        : 'inherit';

        setTahsinMode(sourceMode);

        const rawSourceUasLisan = source.kognitif_config?.uas_lisan;
        setUasLisanMode(
            rawSourceUasLisan === 'inherit' || rawSourceUasLisan === undefined || rawSourceUasLisan === null
                ? 'inherit'
                : rawSourceUasLisan ? 'true' : 'false'
        );

        if (sourceMode === 'custom') {
            const relIds = (source.halaqah_tahsin_items || [])
                .map(r => r.tahsin_id)
                .filter(id => activeMasterItems.some(m => m.id === id));
            if (relIds.length > 0) {
                setSelectedTahsinIds(relIds);
            } else {
                const matched = activeMasterItems
                    .filter(m => (source.tahsin_items || []).includes(m.nama_item))
                    .map(m => m.id);
                setSelectedTahsinIds(matched);
            }
        } else {
            setSelectedTahsinIds([]);
        }

        toast({
            title: 'Konfigurasi Disalin',
            description: `Pengaturan dari ${source.nama} dimuat. Klik "Simpan Konfigurasi" untuk menerapkan.`,
            variant: 'success',
        });
    };

    const moveItem = (index: number, direction: 'up' | 'down') => {
        const newItems = [...tahsinItems];
        const targetIndex = direction === 'up' ? index - 1 : index + 1;
        if (targetIndex < 0 || targetIndex >= newItems.length) return;
        [newItems[index], newItems[targetIndex]] = [newItems[targetIndex], newItems[index]];
        updateOrderMutation.mutate(newItems);
    };

    if (loadingMaster || loadingHalaqah) {
        return <div className="p-6 text-slate-500">Memuat data Tahsin & Halaqah...</div>;
    }

    return (
        <div className="space-y-6">
            <div>
                <h1 className="text-2xl font-bold text-slate-900">Manajemen Item & Kurikulum Tahsin</h1>
                <p className="text-sm text-slate-500">
                    Kelola Bank Materi Tahsin lalu atur materi penilaian tiap halaqah (bisa berbeda antar halaqah atau disamakan ke beberapa halaqah sekaligus).
                </p>
            </div>

            {isMasterError && (
                <div className="flex items-start gap-3 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
                    <AlertCircle className="h-5 w-5 shrink-0 text-rose-600 mt-0.5" />
                    <div>
                        <p className="font-semibold">Gagal memuat Bank Materi Tahsin</p>
                        <p className="text-xs mt-0.5">{(masterError as Error)?.message || 'Terjadi kesalahan koneksi database.'}</p>
                    </div>
                </div>
            )}

            {/* BAGIAN 1: BANK MATERI TAHSIN */}
            <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-4 flex-wrap">
                    <div>
                        <CardTitle className="flex items-center gap-2">
                            <Layers className="h-5 w-5 text-emerald-600" />
                            1. Bank Materi Tahsin ({tahsinItems.length})
                        </CardTitle>
                        <p className="text-xs text-slate-500 mt-1">
                            Daftar seluruh indikator penilaian Tahsin di lembaga. Semua materi di sini bebas dipasang ke halaqah mana saja.
                        </p>
                    </div>
                    {tahsinItems.length === 0 && (
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => seedDefaultMutation.mutate()}
                            disabled={seedDefaultMutation.isPending}
                            className="border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                        >
                            <Sparkles className="mr-2 h-4 w-4" />
                            {seedDefaultMutation.isPending ? 'Menambahkan...' : 'Isi 9 Materi Standar'}
                        </Button>
                    )}
                </CardHeader>
                <CardContent className="space-y-5">
                    {/* Form Tambah Item */}
                    <div className="flex flex-col sm:flex-row gap-3">
                        <div className="flex-1">
                            <Input
                                type="text"
                                placeholder="Tambah materi baru, contoh: Idgham Lanjutan / Hukum Nun Sukun & Tanwin"
                                value={newItemName}
                                onChange={(e) => setNewItemName(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && newItemName.trim()) {
                                        addMutation.mutate(newItemName);
                                    }
                                }}
                            />
                        </div>
                        <Button
                            onClick={() => newItemName.trim() && addMutation.mutate(newItemName)}
                            disabled={!newItemName.trim() || addMutation.isPending}
                        >
                            <Plus className="mr-2 h-4 w-4" />
                            Tambah ke Bank Materi
                        </Button>
                    </div>

                    {/* Daftar Item */}
                    <div className="space-y-2">
                        {tahsinItems.length > 0 ? (
                            tahsinItems.map((item, index) => {
                                const isEditing = editingItemId === item.id;
                                return (
                                    <div
                                        key={item.id}
                                        className={`flex items-center gap-3 p-3 border rounded-lg transition-colors ${
                                            item.is_active ? 'bg-white' : 'bg-slate-50 opacity-65'
                                        }`}
                                    >
                                        {/* Order Controls */}
                                        <div className="flex flex-col items-center">
                                            <button
                                                type="button"
                                                onClick={() => moveItem(index, 'up')}
                                                disabled={index === 0 || updateOrderMutation.isPending}
                                                className="text-slate-400 hover:text-slate-700 disabled:opacity-30"
                                                aria-label="Naikkan urutan"
                                            >
                                                <ChevronUp className="h-4 w-4" />
                                            </button>
                                            <GripVertical className="h-3.5 w-3.5 text-slate-300" />
                                            <button
                                                type="button"
                                                onClick={() => moveItem(index, 'down')}
                                                disabled={index === tahsinItems.length - 1 || updateOrderMutation.isPending}
                                                className="text-slate-400 hover:text-slate-700 disabled:opacity-30"
                                                aria-label="Turunkan urutan"
                                            >
                                                <ChevronDown className="h-4 w-4" />
                                            </button>
                                        </div>

                                        <div className="w-7 text-center font-bold text-sm text-slate-400">
                                            {index + 1}
                                        </div>

                                        {/* Name or Inline Edit */}
                                        <div className="flex-1 min-w-0">
                                            {isEditing ? (
                                                <div className="flex items-center gap-2 max-w-md">
                                                    <Input
                                                        value={editingItemName}
                                                        onChange={(e) => setEditingItemName(e.target.value)}
                                                        className="h-8 text-sm"
                                                        autoFocus
                                                        onKeyDown={(e) => {
                                                            if (e.key === 'Enter') {
                                                                renameMutation.mutate({
                                                                    id: item.id,
                                                                    newName: editingItemName,
                                                                    oldName: item.nama_item,
                                                                });
                                                            }
                                                            if (e.key === 'Escape') {
                                                                setEditingItemId(null);
                                                                setEditingItemName('');
                                                            }
                                                        }}
                                                    />
                                                    <Button
                                                        type="button"
                                                        size="icon"
                                                        variant="ghost"
                                                        className="h-8 w-8 text-emerald-600"
                                                        onClick={() =>
                                                            renameMutation.mutate({
                                                                id: item.id,
                                                                newName: editingItemName,
                                                                oldName: item.nama_item,
                                                            })
                                                        }
                                                    >
                                                        <Check className="h-4 w-4" />
                                                    </Button>
                                                    <Button
                                                        type="button"
                                                        size="icon"
                                                        variant="ghost"
                                                        className="h-8 w-8 text-slate-500"
                                                        onClick={() => {
                                                            setEditingItemId(null);
                                                            setEditingItemName('');
                                                        }}
                                                    >
                                                        <X className="h-4 w-4" />
                                                    </Button>
                                                </div>
                                            ) : (
                                                <div className="flex items-center gap-2">
                                                    <p className="font-medium text-slate-800 truncate">{item.nama_item}</p>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setEditingItemId(item.id);
                                                            setEditingItemName(item.nama_item);
                                                        }}
                                                        className="text-slate-400 hover:text-blue-600 p-1"
                                                        title="Ubah nama materi"
                                                    >
                                                        <Pencil className="h-3.5 w-3.5" />
                                                    </button>
                                                </div>
                                            )}
                                        </div>

                                        {/* Active Toggle */}
                                        <div className="flex items-center gap-2">
                                            <label className="relative inline-flex items-center cursor-pointer">
                                                <input
                                                    type="checkbox"
                                                    className="sr-only peer"
                                                    checked={item.is_active}
                                                    onChange={(e) =>
                                                        toggleMutation.mutate({
                                                            id: item.id,
                                                            is_active: e.target.checked,
                                                        })
                                                    }
                                                />
                                                <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-emerald-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600"></div>
                                            </label>
                                            <span className="text-xs text-slate-600 w-14">
                                                {item.is_active ? 'Aktif' : 'Nonaktif'}
                                            </span>
                                        </div>

                                        {/* Delete */}
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            className="text-rose-500 hover:text-rose-700 hover:bg-rose-50"
                                            onClick={async () => {
                                                if (
                                                    await showAlert.confirm(
                                                        `Hapus "${item.nama_item}"?`,
                                                        'Item ini juga akan otomatis dilepas dari seluruh halaqah yang menggunakannya.'
                                                    )
                                                ) {
                                                    deleteMutation.mutate(item);
                                                }
                                            }}
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    </div>
                                );
                            })
                        ) : (
                            <div className="text-center py-8 border border-dashed rounded-lg bg-slate-50/70">
                                <p className="text-sm text-slate-600 font-medium">Bank Materi Tahsin masih kosong</p>
                                <p className="text-xs text-slate-500 mt-1">
                                    Tambahkan materi di kolom atas atau klik tombol "Isi 9 Materi Standar" di kanan atas.
                                </p>
                            </div>
                        )}
                    </div>
                </CardContent>
            </Card>

            {/* BAGIAN 2: PENGATURAN PER HALAQAH + COPY / TERAPKAN KE BANYAK HALAQAH */}
            <Card className="border-blue-200 bg-blue-50/20">
                <CardHeader>
                    <CardTitle className="text-blue-900">
                        2. Atur Materi Tahsin per Halaqah
                    </CardTitle>
                    <p className="text-xs text-slate-600">
                        Pilih halaqah, tentukan apakah memakai standar global, memilih materi khusus, atau menonaktifkan Tahsin. Anda juga bisa menyalin & menerapkan konfigurasi yang sama ke banyak halaqah sekaligus.
                    </p>
                </CardHeader>
                <CardContent className="space-y-5">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                            <Label>Pilih Halaqah yang Diatur</Label>
                            <select
                                className="w-full h-10 rounded-md border border-input bg-white px-3 py-2 text-sm"
                                value={selectedHalaqahId}
                                onChange={(e) => setSelectedHalaqahId(e.target.value)}
                            >
                                <option value="">-- Pilih Halaqah --</option>
                                {halaqahList.map(h => (
                                    <option key={h.id} value={h.id}>
                                        {h.nama} {h.shift ? `(${h.shift})` : ''}
                                    </option>
                                ))}
                            </select>
                        </div>

                        {selectedHalaqahId && halaqahList.length > 1 && (
                            <div className="space-y-1.5">
                                <Label className="flex items-center gap-1.5">
                                    <Copy className="h-3.5 w-3.5 text-blue-600" />
                                    Salin Pengaturan dari Halaqah Lain (Opsional)
                                </Label>
                                <select
                                    className="w-full h-10 rounded-md border border-input bg-white px-3 py-2 text-sm"
                                    value={copySourceHalaqahId}
                                    onChange={(e) => e.target.value && handleCopyFromHalaqah(e.target.value)}
                                >
                                    <option value="">-- Pilih Halaqah Sumber --</option>
                                    {halaqahList
                                        .filter(h => h.id !== selectedHalaqahId)
                                        .map(h => (
                                            <option key={h.id} value={h.id}>
                                                Salin dari {h.nama}
                                            </option>
                                        ))}
                                </select>
                            </div>
                        )}
                    </div>

                    {selectedHalaqahId && (
                        <div className="space-y-5 animate-in fade-in slide-in-from-top-2">
                            {/* Mode Selector */}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                <label
                                    className={`flex items-start gap-2.5 rounded-lg border p-3.5 cursor-pointer transition-all ${
                                        tahsinMode === 'inherit'
                                            ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-500'
                                            : 'bg-white hover:bg-slate-50'
                                    }`}
                                >
                                    <input
                                        type="radio"
                                        name="tahsinMode"
                                        checked={tahsinMode === 'inherit'}
                                        onChange={() => setTahsinMode('inherit')}
                                        className="mt-1"
                                    />
                                    <div>
                                        <p className="text-sm font-semibold text-slate-900">Ikut Standar Global</p>
                                        <p className="text-xs text-slate-500 mt-0.5">
                                            Otomatis menilai semua materi aktif di Bank Materi ({activeMasterItems.length} item).
                                        </p>
                                    </div>
                                </label>

                                <label
                                    className={`flex items-start gap-2.5 rounded-lg border p-3.5 cursor-pointer transition-all ${
                                        tahsinMode === 'custom'
                                            ? 'border-blue-500 bg-blue-50/80 ring-1 ring-blue-500'
                                            : 'bg-white hover:bg-slate-50'
                                    }`}
                                >
                                    <input
                                        type="radio"
                                        name="tahsinMode"
                                        checked={tahsinMode === 'custom'}
                                        onChange={() => setTahsinMode('custom')}
                                        className="mt-1"
                                    />
                                    <div>
                                        <p className="text-sm font-semibold text-slate-900">Custom Halaqah Ini</p>
                                        <p className="text-xs text-slate-500 mt-0.5">
                                            Pilih materi spesifik dari Bank Materi yang hanya dinilai di halaqah ini.
                                        </p>
                                    </div>
                                </label>

                                <label
                                    className={`flex items-start gap-2.5 rounded-lg border p-3.5 cursor-pointer transition-all ${
                                        tahsinMode === 'none'
                                            ? 'border-slate-500 bg-slate-100 ring-1 ring-slate-500'
                                            : 'bg-white hover:bg-slate-50'
                                    }`}
                                >
                                    <input
                                        type="radio"
                                        name="tahsinMode"
                                        checked={tahsinMode === 'none'}
                                        onChange={() => {
                                            setTahsinMode('none');
                                            if (uasLisanMode === 'inherit' && settings?.show_uas_lisan === false) {
                                                setUasLisanMode('true');
                                            }
                                        }}
                                        className="mt-1"
                                    />
                                    <div>
                                        <p className="text-sm font-semibold text-slate-900">Tidak Menilai Tahsin</p>
                                        <p className="text-xs text-slate-500 mt-0.5">
                                            Sembunyikan indikator Tahsin dan gunakan UAS Lisan sebagai nilai keseluruhan.
                                        </p>
                                    </div>
                                </label>
                            </div>

                            {/* Pengaturan UAS Lisan khusus halaqah */}
                            <div
                                className={`rounded-lg border p-4 space-y-2 ${
                                    tahsinMode === 'none'
                                        ? 'border-amber-300 bg-amber-50/70'
                                        : 'border-slate-200 bg-white'
                                }`}
                            >
                                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                                    <div>
                                        <Label className="text-sm font-semibold text-slate-800">
                                            Status UAS Lisan untuk Halaqah Ini
                                        </Label>
                                        <p className="text-xs text-slate-600 mt-0.5">
                                            {tahsinMode === 'none'
                                                ? 'Karena rincian item Tahsin dinonaktifkan, Anda dapat mengaktifkan UAS Lisan khusus halaqah ini agar penilaian Tahsin diisi secara keseluruhan di UAS Lisan.'
                                                : `Pengaturan lembaga saat ini: UAS Lisan ${settings?.show_uas_lisan === false ? 'Nonaktif' : 'Aktif'}. Anda tetap bisa override khusus untuk halaqah ini.`}
                                        </p>
                                    </div>
                                </div>
                                <select
                                    className="flex h-10 w-full rounded-md border border-input bg-white px-3 py-2 text-sm"
                                    value={uasLisanMode}
                                    onChange={(e) => setUasLisanMode(e.target.value as 'inherit' | 'true' | 'false')}
                                >
                                    <option value="inherit">
                                        Ikuti Pengaturan Lembaga (Saat ini: {settings?.show_uas_lisan === false ? 'Nonaktif' : 'Aktif'})
                                    </option>
                                    <option value="true">
                                        Aktif Khusus Halaqah Ini (Tampilkan &amp; Hitung UAS Lisan)
                                    </option>
                                    <option value="false">
                                        Nonaktif Khusus Halaqah Ini
                                    </option>
                                </select>
                            </div>

                            {/* Custom Checklist */}
                            {tahsinMode === 'custom' && (
                                <div className="border rounded-lg p-4 bg-white space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <Label className="font-semibold">
                                            Pilih Materi Tahsin untuk {selectedHalaqah?.nama} ({selectedTahsinIds.length} dipilih)
                                        </Label>
                                        {activeMasterItems.length > 0 && (
                                            <div className="flex gap-2">
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => setSelectedTahsinIds(activeMasterItems.map(i => i.id))}
                                                >
                                                    Pilih Semua
                                                </Button>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => setSelectedTahsinIds([])}
                                                >
                                                    Kosongkan
                                                </Button>
                                            </div>
                                        )}
                                    </div>

                                    {activeMasterItems.length > 0 ? (
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
                                            {activeMasterItems.map((item) => {
                                                const checked = selectedTahsinIds.includes(item.id);
                                                return (
                                                    <div
                                                        key={item.id}
                                                        className={`flex items-center space-x-2.5 rounded-md border p-2.5 ${
                                                            checked ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200'
                                                        }`}
                                                    >
                                                        <Checkbox
                                                            id={`custom-item-${item.id}`}
                                                            checked={checked}
                                                            onCheckedChange={(c) => {
                                                                if (c) {
                                                                    setSelectedTahsinIds(prev => [...prev, item.id]);
                                                                } else {
                                                                    setSelectedTahsinIds(prev => prev.filter(id => id !== item.id));
                                                                }
                                                            }}
                                                        />
                                                        <label
                                                            htmlFor={`custom-item-${item.id}`}
                                                            className="text-sm font-medium cursor-pointer flex-1"
                                                        >
                                                            {item.nama_item}
                                                        </label>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    ) : (
                                        <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded p-3">
                                            Bank Materi masih kosong atau seluruh item nonaktif. Tambahkan item di Bagian 1 terlebih dahulu.
                                        </p>
                                    )}
                                </div>
                            )}

                            {/* Apply Also To Other Halaqahs */}
                            {halaqahList.length > 1 && (
                                <div className="border rounded-lg p-4 bg-white space-y-2.5">
                                    <Label className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                                        Terapkan Pengaturan Ini Sekaligus ke Halaqah Lain (Opsional)
                                    </Label>
                                    <p className="text-xs text-slate-500">
                                        Centang halaqah lain yang ingin disamakan materinya (misal: menyamakan 1 Sore, 2 Sore, dan 3 Sore dalam satu kali simpan).
                                    </p>
                                    <div className="flex flex-wrap gap-2 pt-1">
                                        {halaqahList
                                            .filter(h => h.id !== selectedHalaqahId)
                                            .map(h => {
                                                const checked = applyToHalaqahIds.includes(h.id);
                                                return (
                                                    <label
                                                        key={h.id}
                                                        className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                                                            checked
                                                                ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                                                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                                                        }`}
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            className="rounded border-slate-300"
                                                            checked={checked}
                                                            onChange={(e) => {
                                                                if (e.target.checked) {
                                                                    setApplyToHalaqahIds(prev => [...prev, h.id]);
                                                                } else {
                                                                    setApplyToHalaqahIds(prev => prev.filter(id => id !== h.id));
                                                                }
                                                            }}
                                                        />
                                                        <span>{h.nama}</span>
                                                    </label>
                                                );
                                            })}
                                    </div>
                                </div>
                            )}

                            <div className="flex justify-end">
                                <Button
                                    onClick={() => saveHalaqahConfigMutation.mutate()}
                                    disabled={saveHalaqahConfigMutation.isPending}
                                >
                                    <Save className="mr-2 h-4 w-4" />
                                    {saveHalaqahConfigMutation.isPending
                                        ? 'Menyimpan...'
                                        : applyToHalaqahIds.length > 0
                                            ? `Simpan untuk ${1 + applyToHalaqahIds.length} Halaqah`
                                            : `Simpan Konfigurasi ${selectedHalaqah?.nama}`}
                                </Button>
                            </div>
                        </div>
                    )}
                </CardContent>
            </Card>

            {/* BAGIAN 3: MATRIKS RINGKASAN SEMUA HALAQAH */}
            <Card>
                <CardHeader>
                    <CardTitle>3. Ringkasan Materi Tahsin Seluruh Halaqah</CardTitle>
                    <p className="text-xs text-slate-500">
                        Menampilkan daftar persis materi yang akan muncul saat Input Raport Admin, Input Guru, dan Cetakan Raport.
                    </p>
                </CardHeader>
                <CardContent className="p-0 overflow-x-auto">
                    <table className="w-full text-sm text-left">
                        <thead className="bg-slate-50 border-y text-xs uppercase text-slate-600">
                            <tr>
                                <th className="px-4 py-3">Halaqah</th>
                                <th className="px-4 py-3">Mode</th>
                                <th className="px-4 py-3">UAS Lisan</th>
                                <th className="px-4 py-3">Materi yang Dinilai</th>
                                <th className="px-4 py-3 text-right">Aksi</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y">
                            {halaqahList.map(h => {
                                const resolvedItems = resolveActiveTahsinItems(h, tahsinItems);
                                const mode: HalaqahTahsinMode =
                                    h.tahsin_mode === 'none' || h.kognitif_config?.tahsin === false
                                        ? 'none'
                                        : h.tahsin_mode === 'custom' || (h.halaqah_tahsin_items?.length || 0) > 0
                                            ? 'custom'
                                            : 'inherit';
                                const hUasLisan = h.kognitif_config?.uas_lisan;
                                return (
                                    <tr key={h.id} className={selectedHalaqahId === h.id ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'}>
                                        <td className="px-4 py-3 font-medium whitespace-nowrap">
                                            {h.nama}
                                            {h.shift && (
                                                <span className="ml-2 text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                                                    {h.shift}
                                                </span>
                                            )}
                                        </td>
                                        <td className="px-4 py-3 whitespace-nowrap">
                                            {mode === 'none' ? (
                                                <span className="text-xs px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-medium">
                                                    Nonaktif
                                                </span>
                                            ) : mode === 'custom' ? (
                                                <span className="text-xs px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-medium">
                                                    Custom ({resolvedItems.length})
                                                </span>
                                            ) : (
                                                <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-medium">
                                                    Global ({resolvedItems.length})
                                                </span>
                                            )}
                                        </td>
                                        <td className="px-4 py-3 whitespace-nowrap">
                                            {hUasLisan === true ? (
                                                <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium">
                                                    Aktif Khusus
                                                </span>
                                            ) : hUasLisan === false ? (
                                                <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
                                                    Off Khusus
                                                </span>
                                            ) : (
                                                <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                                                    Ikut Lembaga ({settings?.show_uas_lisan === false ? 'Off' : 'On'})
                                                </span>
                                            )}
                                        </td>
                                        <td className="px-4 py-3">
                                            {mode === 'none' ? (
                                                <span className="text-xs text-slate-400 italic">Tidak menilai Tahsin</span>
                                            ) : resolvedItems.length > 0 ? (
                                                <div className="flex flex-wrap gap-1">
                                                    {resolvedItems.map(name => (
                                                        <span
                                                            key={name}
                                                            className="text-[11px] px-2 py-0.5 rounded border border-slate-200 bg-white text-slate-700"
                                                        >
                                                            {name}
                                                        </span>
                                                    ))}
                                                </div>
                                            ) : (
                                                <span className="text-xs text-amber-600 italic">
                                                    Belum ada materi aktif di Bank Materi
                                                </span>
                                            )}
                                        </td>
                                        <td className="px-4 py-3 text-right whitespace-nowrap">
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                onClick={() => setSelectedHalaqahId(h.id)}
                                            >
                                                Atur
                                            </Button>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </CardContent>
            </Card>
        </div>
    );
}
