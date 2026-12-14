import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { cn } from '../../lib/utils';
import { showAlert } from '../../utils/sweetAlert';
import { tursoClient as db } from '../../lib/turso-client';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Card, CardContent } from '../../components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '../../components/ui/dialog';
import { Label } from '../../components/ui/label';
import { Pencil, Trash2, Plus, User as UserIcon } from 'lucide-react';
import type { Halaqah, HalaqahKognitifConfig, User } from '../../types';
import { DEFAULT_KOGNITIF_CONFIG } from '../../utils/grading';

export default function HalaqahManagement() {
    const queryClient = useQueryClient();
    const [isOpen, setIsOpen] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [editingHalaqah, setEditingHalaqah] = useState<Halaqah | null>(null);
    const [formData, setFormData] = useState({
        nama: '',
        guru_id: '',
        shift: '' as 'Siang' | 'Sore' | 'Malam' | '',
        tahsin_items: [] as string[],
        kognitif_config: { ...DEFAULT_KOGNITIF_CONFIG } as HalaqahKognitifConfig,
    });



    // Fetch Halaqah
    const { data: halaqahList, isLoading } = useQuery({
        queryKey: ['halaqah'],
        queryFn: async () => {
            const { data, error } = await db
                .from('halaqah')
                .select('*, guru:users(id, email, full_name)')
                .order('nama');
            if (error) throw error;
            return data as Halaqah[];
        }
    });

    // Fetch Teachers (Users with role 'guru' or 'admin')
    const { data: teachers } = useQuery({
        queryKey: ['teachers'],
        queryFn: async () => {
            const { data, error } = await db
                .from('users')
                .select('*')
                .in('role', ['guru', 'admin'])
                .order('email');
            if (error) throw error;
            return data as User[];
        }
    });

    const mutation = useMutation({
        mutationFn: async (data: typeof formData) => {
            const hadCustomItems =
                (editingHalaqah?.halaqah_tahsin_items?.length || 0) > 0 ||
                (data.tahsin_items?.length || 0) > 0;
            const nextTahsinMode = !data.kognitif_config.tahsin
                ? 'none'
                : editingHalaqah?.tahsin_mode === 'custom' || hadCustomItems
                    ? 'custom'
                    : 'inherit';

            const payload = {
                nama: data.nama.trim(),
                guru_id: data.guru_id || null,
                shift: data.shift || null,
                tahsin_items: data.tahsin_items,
                tahsin_mode: nextTahsinMode,
                kognitif_config: data.kognitif_config,
                enable_tahfidz: data.kognitif_config.tahfidz ? 1 : 0,
                enable_tahsin: data.kognitif_config.tahsin ? 1 : 0,
                enable_uas_tulis: data.kognitif_config.uas_tulis ? 1 : 0,
                enable_uas_lisan:
                    data.kognitif_config.uas_lisan === 'inherit'
                        ? null
                        : data.kognitif_config.uas_lisan ? 1 : 0,
            };
            if (editingId) {
                const { error } = await db
                    .from('halaqah')
                    .update(payload)
                    .eq('id', editingId);
                if (error) throw error;
            } else {
                const { error } = await db
                    .from('halaqah')
                    .insert([payload]);
                if (error) throw error;
            }
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['halaqah'] });
            queryClient.invalidateQueries({ queryKey: ['halaqah_list'] });
            queryClient.invalidateQueries({ queryKey: ['all_halaqahs_filter'] });
            setIsOpen(false);
            resetForm();
            showAlert.success('Berhasil', 'Data berhasil disimpan');
        },
        onError: (error: any) => {
            showAlert.error('Gagal', error.message);
        }
    });

    const deleteMutation = useMutation({
        mutationFn: async (id: string) => {
            const { error } = await db.from('halaqah').delete().eq('id', id);
            if (error) throw error;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['halaqah'] });
            showAlert.success('Berhasil', 'Data berhasil dihapus');
        }
    });

    const resetForm = () => {
        setFormData({
            nama: '',
            guru_id: '',
            shift: '',
            tahsin_items: [],
            kognitif_config: { ...DEFAULT_KOGNITIF_CONFIG },
        });
        setEditingId(null);
        setEditingHalaqah(null);
    };

    const handleEdit = (halaqah: Halaqah) => {
        setEditingHalaqah(halaqah);
        setFormData({
            nama: halaqah.nama,
            guru_id: halaqah.guru_id || '',
            shift: halaqah.shift || '',
            tahsin_items: halaqah.tahsin_items || [],
            kognitif_config: {
                tahfidz: halaqah.kognitif_config?.tahfidz !== false,
                tahsin: halaqah.kognitif_config?.tahsin !== false,
                uas_tulis: halaqah.kognitif_config?.uas_tulis !== false,
                uas_lisan: halaqah.kognitif_config?.uas_lisan ?? 'inherit',
            },
        });
        setEditingId(halaqah.id);
        setIsOpen(true);
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const cfg = formData.kognitif_config;
        if (!cfg.tahfidz && !cfg.tahsin && !cfg.uas_tulis && cfg.uas_lisan === false) {
            showAlert.warning('Komponen Kosong', 'Minimal satu komponen penilaian Kognitif harus aktif untuk halaqah ini.');
            return;
        }
        mutation.mutate(formData);
    };



    if (isLoading) return <div>Loading...</div>;

    return (
        <div className="space-y-6">
            <div className="flex justify-between items-center">
                <h1 className="text-2xl font-bold">Manajemen Halaqah</h1>
                <Dialog open={isOpen} onOpenChange={(open) => {
                    setIsOpen(open);
                    if (!open) resetForm();
                }}>
                    <DialogTrigger asChild>
                        <Button><Plus className="mr-2 h-4 w-4" /> Tambah Halaqah</Button>
                    </DialogTrigger>
                    <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                        <DialogHeader>
                            <DialogTitle>{editingId ? 'Edit Halaqah' : 'Tambah Halaqah Baru'}</DialogTitle>
                        </DialogHeader>
                        <form onSubmit={handleSubmit} className="space-y-6">
                            <div className="space-y-2">
                                <Label>Nama Halaqah</Label>
                                <Input
                                    value={formData.nama}
                                    onChange={(e) => setFormData({ ...formData, nama: e.target.value })}
                                    placeholder="Contoh: Halaqah Abu Bakar"
                                    required
                                />
                            </div>
                            <div className="space-y-2">
                                <Label>Guru Pembimbing</Label>
                                <select
                                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                                    value={formData.guru_id}
                                    onChange={(e) => setFormData({ ...formData, guru_id: e.target.value })}
                                >
                                    <option value="">-- Pilih Guru --</option>
                                    {teachers?.map((t) => (
                                        <option key={t.id} value={t.id}>
                                            {t.full_name || t.email} ({t.role})
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div className="space-y-2">
                                <Label>Shift (Opsional)</Label>
                                <select
                                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                                    value={formData.shift}
                                    onChange={(e) => setFormData({ ...formData, shift: e.target.value as 'Siang' | 'Sore' | 'Malam' | '' })}
                                >
                                    <option value="">-- Tidak ditentukan --</option>
                                    <option value="Siang">Siang</option>
                                    <option value="Sore">Sore</option>
                                    <option value="Malam">Malam</option>
                                </select>
                                <p className="text-xs text-muted-foreground">
                                    Jika diisi, semua santri dalam halaqah ini akan mengikuti aturan shift ini (misal: Shift Siang tidak ada input Shalat Berjamaah).
                                </p>
                            </div>



                            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
                                <div>
                                    <Label className="text-sm font-semibold text-slate-800">
                                        Komponen Penilaian & Ujian (Kognitif)
                                    </Label>
                                    <p className="text-xs text-muted-foreground mt-0.5">
                                        Sesuaikan materi apa saja yang dinilai dan diujikan di halaqah ini. Nilai Kognitif hanya membagi rata komponen yang aktif.
                                    </p>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                    <label className="flex items-center gap-2 rounded-md border bg-white px-3 py-2 text-sm cursor-pointer">
                                        <input
                                            type="checkbox"
                                            className="h-4 w-4 rounded border-gray-300"
                                            checked={formData.kognitif_config.tahfidz}
                                            onChange={(e) => setFormData({
                                                ...formData,
                                                kognitif_config: { ...formData.kognitif_config, tahfidz: e.target.checked }
                                            })}
                                        />
                                        <span>Tahfidz (Hafalan)</span>
                                    </label>
                                    <label className="flex items-center gap-2 rounded-md border bg-white px-3 py-2 text-sm cursor-pointer">
                                        <input
                                            type="checkbox"
                                            className="h-4 w-4 rounded border-gray-300"
                                            checked={formData.kognitif_config.tahsin}
                                            onChange={(e) => setFormData({
                                                ...formData,
                                                kognitif_config: { ...formData.kognitif_config, tahsin: e.target.checked }
                                            })}
                                        />
                                        <span>Tahsin (Indikator)</span>
                                    </label>
                                    <label className="flex items-center gap-2 rounded-md border bg-white px-3 py-2 text-sm cursor-pointer">
                                        <input
                                            type="checkbox"
                                            className="h-4 w-4 rounded border-gray-300"
                                            checked={formData.kognitif_config.uas_tulis}
                                            onChange={(e) => setFormData({
                                                ...formData,
                                                kognitif_config: { ...formData.kognitif_config, uas_tulis: e.target.checked }
                                            })}
                                        />
                                        <span>UAS Tulis</span>
                                    </label>
                                </div>
                                <div className="space-y-1.5 pt-1">
                                    <Label className="text-xs font-medium text-slate-700">Ujian Akhir Semester (UAS) Lisan</Label>
                                    <select
                                        className="flex h-9 w-full rounded-md border border-input bg-white px-3 py-1.5 text-sm"
                                        value={
                                            formData.kognitif_config.uas_lisan === 'inherit'
                                                ? 'inherit'
                                                : formData.kognitif_config.uas_lisan ? 'true' : 'false'
                                        }
                                        onChange={(e) => {
                                            const v = e.target.value;
                                            setFormData({
                                                ...formData,
                                                kognitif_config: {
                                                    ...formData.kognitif_config,
                                                    uas_lisan: v === 'inherit' ? 'inherit' : v === 'true',
                                                },
                                            });
                                        }}
                                    >
                                        <option value="inherit">Ikuti Pengaturan Lembaga (Default)</option>
                                        <option value="true">Aktif Khusus Halaqah Ini</option>
                                        <option value="false">Nonaktif Khusus Halaqah Ini</option>
                                    </select>
                                </div>
                            </div>

                            <div className="flex justify-end gap-2 pt-4">
                                <Button type="button" variant="outline" onClick={() => setIsOpen(false)}>Batal</Button>
                                <Button type="submit" disabled={mutation.isPending}>Simpan</Button>
                            </div>
                        </form>
                    </DialogContent>
                </Dialog>
            </div>

            <Card>
                <CardContent className="p-0">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>Nama Halaqah</TableHead>
                                <TableHead>Guru Pembimbing</TableHead>
                                <TableHead>Shift</TableHead>
                                <TableHead>Materi & Ujian</TableHead>
                                <TableHead className="text-right">Aksi</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {halaqahList?.length === 0 ? (
                                <TableRow>
                                    <TableCell colSpan={5} className="text-center py-8 text-gray-500">
                                        Belum ada data halaqah
                                    </TableCell>
                                </TableRow>
                            ) : (
                                halaqahList?.map((h) => {
                                    const cfg = h.kognitif_config || DEFAULT_KOGNITIF_CONFIG;
                                    const uasLisanBadge =
                                        cfg.uas_lisan === 'inherit' || cfg.uas_lisan === undefined
                                            ? 'UAS Lisan: Ikut Lembaga'
                                            : cfg.uas_lisan ? 'UAS Lisan: Aktif' : 'UAS Lisan: Off';
                                    return (
                                    <TableRow key={h.id}>
                                        <TableCell className="font-medium">{h.nama}</TableCell>
                                        <TableCell>
                                            <div className="flex items-center gap-2">
                                                <UserIcon className="h-4 w-4 text-gray-400" />
                                                {h.guru?.full_name || h.guru?.email || <span className="text-gray-400 italic">Belum ada guru</span>}
                                            </div>
                                        </TableCell>
                                        <TableCell>
                                            {h.shift ? (
                                                <span className={`px-2 py-1 rounded-full text-xs font-medium ${h.shift === 'Siang' ? 'bg-yellow-100 text-yellow-800' : 'bg-blue-100 text-blue-800'
                                                    }`}>
                                                    {h.shift}
                                                </span>
                                            ) : (
                                                <span className="text-gray-400 text-xs">-</span>
                                            )}
                                        </TableCell>
                                        <TableCell>
                                            <div className="flex flex-wrap gap-1">
                                                {cfg.tahfidz !== false && (
                                                    <span className="text-[11px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">Tahfidz</span>
                                                )}
                                                {cfg.tahsin !== false && h.tahsin_mode !== 'none' && (
                                                    <span className="text-[11px] bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full">
                                                        Tahsin ({h.tahsin_mode === 'custom' || (h.halaqah_tahsin_items?.length || 0) > 0
                                                            ? `${h.halaqah_tahsin_items?.length || h.tahsin_items?.length || 0} custom`
                                                            : 'Global'})
                                                    </span>
                                                )}
                                                {cfg.uas_tulis !== false && (
                                                    <span className="text-[11px] bg-purple-100 text-purple-800 px-2 py-0.5 rounded-full">UAS Tulis</span>
                                                )}
                                                <span className={`text-[11px] px-2 py-0.5 rounded-full ${cfg.uas_lisan === false ? 'bg-slate-100 text-slate-600' : 'bg-amber-100 text-amber-800'}`}>
                                                    {uasLisanBadge}
                                                </span>
                                            </div>
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <div className="flex justify-end gap-2">
                                                <Button variant="ghost" size="icon" onClick={() => handleEdit(h)}>
                                                    <Pencil className="h-4 w-4" />
                                                </Button>
                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    className="text-red-500 hover:text-red-700"
                                                    onClick={async () => {
                                                        if (await showAlert.confirm('Yakin ingin menghapus halaqah ini?')) {
                                                            deleteMutation.mutate(h.id);
                                                        }
                                                    }}
                                                >
                                                    <Trash2 className="h-4 w-4" />
                                                </Button>
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                    );
                                })
                            )}
                        </TableBody>
                    </Table>
                </CardContent>
            </Card>
        </div>
    );
}

