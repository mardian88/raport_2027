import { useState, useRef, useEffect } from 'react';
import { Settings, X, Upload, Save, Palette, FileText, Image as ImageIcon, Check, RotateCcw } from 'lucide-react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { tursoClient as db } from '../../lib/turso-client';
import type { SettingsLembaga, User } from '../../types';
import {
    PRINT_THEME_PRESETS,
    getPrintThemeStyles,
    normalizePrintTheme,
    parseHexColor,
    resolveInitialPrintTheme,
    saveStoredPrintTheme,
    themeToHexColor,
} from '../../utils/printTheme';

interface PrintSettingsProps {
    settings: SettingsLembaga;
    teacher?: User | null;
    theme?: string;
    onSettingsChange: () => void;
    onThemeChange: (theme: string) => void;
    onSizeChange: (size: 'A4' | 'F4') => void;
    orientation?: 'portrait' | 'landscape';
    onOrientationChange?: (orientation: 'portrait' | 'landscape') => void;
    showPageBreaks?: boolean;
    showKopAndAssets?: boolean;
    breakBeforeKognitif?: boolean;
    setBreakBeforeKognitif?: (value: boolean) => void;
    breakBeforeTahsin?: boolean;
    setBreakBeforeTahsin?: (value: boolean) => void;
    breakBeforeUAS?: boolean;
    setBreakBeforeUAS?: (value: boolean) => void;
}

export function PrintSettings({
    settings,
    teacher,
    theme: themeProp,
    onSettingsChange,
    onThemeChange,
    onSizeChange,
    orientation,
    onOrientationChange,
    showPageBreaks = true,
    showKopAndAssets = true,
    breakBeforeKognitif = false,
    setBreakBeforeKognitif,
    breakBeforeTahsin = false,
    setBreakBeforeTahsin,
    breakBeforeUAS = false,
    setBreakBeforeUAS
}: PrintSettingsProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [internalTheme, setInternalTheme] = useState(() => resolveInitialPrintTheme(settings.print_theme));
    const [size, setSize] = useState<'A4' | 'F4'>('A4');
    const [isUploading, setIsUploading] = useState(false);

    const activeTheme = normalizePrintTheme(themeProp ?? internalTheme);
    const savedDefaultTheme = normalizePrintTheme(settings.print_theme);
    const isAlreadyDefault = activeTheme === savedDefaultTheme;
    const previewStyles = getPrintThemeStyles(activeTheme);

    const [hexInput, setHexInput] = useState(() => themeToHexColor(activeTheme).toUpperCase());
    const [isSavingTheme, setIsSavingTheme] = useState(false);
    const [themeFeedback, setThemeFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

    useEffect(() => {
        setHexInput(themeToHexColor(activeTheme).toUpperCase());
    }, [activeTheme]);

    // Form states for quick edit
    const [namaLembaga, setNamaLembaga] = useState(settings.nama_lembaga);
    const [alamat, setAlamat] = useState(settings.alamat || '');
    const [kota, setKota] = useState(settings.kota || '');
    const [kontak, setKontak] = useState(settings.nomor_kontak || '');

    const logoInputRef = useRef<HTMLInputElement>(null);
    const headSigInputRef = useRef<HTMLInputElement>(null);
    const teacherSigInputRef = useRef<HTMLInputElement>(null);

    const handleThemeChange = (t: string) => {
        const normalized = normalizePrintTheme(t);
        setInternalTheme(normalized);
        setThemeFeedback(null);
        onThemeChange(normalized);
    };

    const handleHexTextChange = (raw: string) => {
        setHexInput(raw.toUpperCase());
        const parsed = parseHexColor(raw);
        if (parsed) {
            handleThemeChange(parsed);
        }
    };

    const handleHexBlur = () => {
        const parsed = parseHexColor(hexInput);
        if (!parsed) {
            setHexInput(themeToHexColor(activeTheme).toUpperCase());
        } else {
            setHexInput(parsed.toUpperCase());
        }
    };

    const handleSaveDefaultTheme = async () => {
        if (!settings.id) return;
        setIsSavingTheme(true);
        setThemeFeedback(null);
        try {
            const { error } = await db
                .from('settings_lembaga')
                .update({ print_theme: activeTheme })
                .eq('id', settings.id);

            if (error) throw error;
            saveStoredPrintTheme(activeTheme);
            onSettingsChange();
            setThemeFeedback({
                type: 'success',
                message: 'Warna tema default berhasil ditetapkan untuk semua cetakan raport.'
            });
        } catch (e: unknown) {
            const message = e instanceof Error ? e.message : 'Terjadi kesalahan saat menyimpan';
            setThemeFeedback({
                type: 'error',
                message: `Gagal menetapkan warna: ${message}`
            });
        } finally {
            setIsSavingTheme(false);
        }
    };

    const handleSizeChange = (s: 'A4' | 'F4') => {
        setSize(s);
        onSizeChange(s);
    };

    const handleSaveKop = async () => {
        try {
            const { error } = await db
                .from('settings_lembaga')
                .update({
                    nama_lembaga: namaLembaga,
                    alamat,
                    kota,
                    nomor_kontak: kontak
                })
                .eq('id', settings.id);

            if (error) throw error;
            onSettingsChange();
            alert('Data Kop berhasil disimpan');
        } catch (e: any) {
            alert('Gagal menyimpan: ' + e.message);
        }
    };

    const apiKey = import.meta.env.VITE_CLOUDINARY_API_KEY || "788299416675769";
    const apiSecret = import.meta.env.VITE_CLOUDINARY_API_SECRET || "1YzmUcP2QKvO_-_Z6CSMCaW9nWA";
    const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME || "jx1p1p2b";

    const generateSignature = async (timestamp: number, secret: string) => {
        const str = `timestamp=${timestamp}${secret}`;
        const encoder = new TextEncoder();
        const data = encoder.encode(str);
        const hashBuffer = await crypto.subtle.digest('SHA-1', data);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    };

    const handleFileUpload = async (file: File, type: 'logo' | 'head_sig' | 'teacher_sig') => {
        if (!file) return;

        setIsUploading(true);

        try {
            const timestamp = Math.floor(Date.now() / 1000);
            const signature = await generateSignature(timestamp, apiSecret);

            const formData = new FormData();
            formData.append('file', file);
            formData.append('api_key', apiKey);
            formData.append('timestamp', timestamp.toString());
            formData.append('signature', signature);

            const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
                method: 'POST',
                body: formData,
            });

            if (!response.ok) {
                const errData = await response.json();
                throw new Error(errData.error?.message || 'Gagal mengupload gambar');
            }

            const data = await response.json();
            const publicUrl = data.secure_url;

            // Update Database
            if (type === 'logo') {
                const { error } = await db.from('settings_lembaga').update({ logo_url: publicUrl }).eq('id', settings.id);
                if (error) throw error;
            } else if (type === 'head_sig') {
                const { error } = await db.from('settings_lembaga').update({ signature_url: publicUrl }).eq('id', settings.id);
                if (error) throw error;
            } else if (type === 'teacher_sig' && teacher) {
                const { error } = await db.from('users').update({ signature_url: publicUrl }).eq('id', teacher.id);
                if (error) throw error;
            }

            onSettingsChange();
        } catch (e: any) {
            console.error('Upload failed:', e);
            alert('Gagal upload: ' + (e.message || e.error_description || JSON.stringify(e)));
        } finally {
            setIsUploading(false);
        }
    };

    if (!isOpen) {
        return (
            <Button
                className="fixed top-4 right-4 z-50 shadow-lg no-print"
                onClick={() => setIsOpen(true)}
            >
                <Settings className="mr-2 h-4 w-4" /> Kustomisasi
            </Button>
        );
    }

    return (
        <div className="fixed inset-y-0 right-0 w-96 bg-white shadow-2xl z-50 overflow-y-auto border-l no-print p-6">
            <div className="flex justify-between items-center mb-6">
                <h2 className="text-xl font-bold">Pengaturan Cetak</h2>
                <Button variant="ghost" size="icon" onClick={() => setIsOpen(false)}>
                    <X className="h-4 w-4" />
                </Button>
            </div>

            <div className="space-y-6">
                {/* THEME & SIZE */}
                <Card>
                    <CardHeader className="pb-3">
                        <CardTitle className="text-sm font-medium flex items-center gap-2">
                            <Palette className="h-4 w-4" /> Tampilan
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="space-y-3">
                            <div className="flex items-center justify-between">
                                <Label className="text-xs font-semibold">Warna Tema</Label>
                                {activeTheme !== 'black' && (
                                    <button
                                        type="button"
                                        onClick={() => handleThemeChange('black')}
                                        className="text-[11px] text-gray-500 hover:text-gray-800 inline-flex items-center gap-1"
                                        title="Kembali ke Hitam Standar (Hemat Tinta)"
                                    >
                                        <RotateCcw className="h-3 w-3" /> Reset Standar
                                    </button>
                                )}
                            </div>

                            {/* Preset Pilihan Cepat */}
                            <div className="flex flex-wrap gap-2">
                                {PRINT_THEME_PRESETS.map(preset => {
                                    const isSelected = activeTheme === preset.value;
                                    return (
                                        <button
                                            key={preset.value}
                                            type="button"
                                            title={preset.label}
                                            aria-label={preset.label}
                                            className={`w-7 h-7 rounded-full border-2 flex items-center justify-center transition-transform ${
                                                isSelected ? 'border-gray-900 ring-2 ring-offset-1 ring-gray-400 scale-110' : 'border-gray-200 hover:scale-105'
                                            }`}
                                            style={{ backgroundColor: preset.swatch }}
                                            onClick={() => handleThemeChange(preset.value)}
                                        >
                                            {isSelected && <Check className="h-3.5 w-3.5 text-white drop-shadow" />}
                                        </button>
                                    );
                                })}
                            </div>

                            {/* Color Picker & Input Hex Custom */}
                            <div className="space-y-1.5">
                                <Label className="text-[11px] text-gray-600 block">Pilih Warna Custom (Color Picker / Hex)</Label>
                                <div className="flex items-center gap-2">
                                    <input
                                        type="color"
                                        value={themeToHexColor(activeTheme)}
                                        onChange={(e) => handleThemeChange(e.target.value)}
                                        aria-label="Pilih warna custom"
                                        className="h-9 w-11 p-0.5 border border-gray-300 rounded cursor-pointer bg-white shrink-0"
                                    />
                                    <Input
                                        value={hexInput}
                                        onChange={(e) => handleHexTextChange(e.target.value)}
                                        onBlur={handleHexBlur}
                                        placeholder="#047857"
                                        maxLength={7}
                                        className="h-9 font-mono text-xs uppercase"
                                    />
                                </div>
                            </div>

                            {/* Preview Singkat Warna Kop & Header Tabel */}
                            <div className="rounded-md border border-gray-200 p-2 bg-gray-50/70 space-y-1.5">
                                <div
                                    className="text-[11px] font-bold border-b pb-1 flex items-center justify-between"
                                    style={{ borderColor: previewStyles.borderColor, color: previewStyles.kopTitleColor }}
                                >
                                    <span>Preview Garis & Judul</span>
                                    <span className="text-[10px] font-normal text-gray-500">
                                        {previewStyles.isStandardBlack ? 'Hemat Tinta' : previewStyles.hexColor.toUpperCase()}
                                    </span>
                                </div>
                                <div
                                    className="text-[11px] font-semibold px-2 py-1 rounded border border-gray-300"
                                    style={previewStyles.tableHeaderStyle}
                                >
                                    Header Tabel Raport
                                </div>
                            </div>

                            {/* Tetapkan Warna Default ke Database */}
                            <div className="space-y-1.5">
                                <Button
                                    type="button"
                                    size="sm"
                                    variant={isAlreadyDefault ? 'outline' : 'default'}
                                    className="w-full"
                                    disabled={isSavingTheme || isAlreadyDefault}
                                    onClick={handleSaveDefaultTheme}
                                >
                                    {isSavingTheme ? (
                                        'Menyimpan...'
                                    ) : isAlreadyDefault ? (
                                        <>
                                            <Check className="mr-1.5 h-3.5 w-3.5 text-emerald-600" /> Tersimpan sebagai Default
                                        </>
                                    ) : (
                                        <>
                                            <Save className="mr-1.5 h-3.5 w-3.5" /> Tetapkan sebagai Default
                                        </>
                                    )}
                                </Button>
                                <p className="text-[10px] text-gray-500 leading-relaxed">
                                    Warna langsung tampil di preview. Klik <strong>Tetapkan sebagai Default</strong> agar otomatis dipakai di cetak raport berikutnya.
                                </p>
                                {themeFeedback && (
                                    <p className={`text-[11px] font-medium ${themeFeedback.type === 'success' ? 'text-emerald-700' : 'text-red-600'}`}>
                                        {themeFeedback.message}
                                    </p>
                                )}
                            </div>
                        </div>
                        <div>
                            <Label className="text-xs mb-2 block">Ukuran Kertas</Label>
                            <div className="flex gap-2">
                                <Button
                                    variant={size === 'A4' ? 'default' : 'outline'}
                                    size="sm"
                                    onClick={() => handleSizeChange('A4')}
                                >
                                    A4
                                </Button>
                                <Button
                                    variant={size === 'F4' ? 'default' : 'outline'}
                                    size="sm"
                                    onClick={() => handleSizeChange('F4')}
                                >
                                    F4 (Folio)
                                </Button>
                            </div>
                        </div>
                        {onOrientationChange && (
                            <div>
                                <Label className="text-xs mb-2 block">Orientasi Halaman</Label>
                                <div className="flex gap-2">
                                    <Button
                                        variant={orientation !== 'landscape' ? 'default' : 'outline'}
                                        size="sm"
                                        onClick={() => onOrientationChange('portrait')}
                                    >
                                        Portrait (Tegak)
                                    </Button>
                                    <Button
                                        variant={orientation === 'landscape' ? 'default' : 'outline'}
                                        size="sm"
                                        onClick={() => onOrientationChange('landscape')}
                                    >
                                        Landscape (Mendatar)
                                    </Button>
                                </div>
                            </div>
                        )}
                        <div className="pt-2 border-t">
                            <Button
                                className="w-full"
                                variant="default"
                                onClick={() => window.print()}
                            >
                                <FileText className="mr-2 h-4 w-4" /> Cetak / Simpan PDF
                            </Button>
                            <p className="text-xs text-gray-500 mt-2 text-center">
                                Gunakan "Save as PDF" di dialog cetak
                            </p>
                        </div>
                    </CardContent>
                </Card>

                {/* PAGE BREAK SETTINGS */}
                {showPageBreaks && setBreakBeforeKognitif && setBreakBeforeTahsin && setBreakBeforeUAS && (
                    <Card>
                        <CardHeader className="pb-3">
                            <CardTitle className="text-sm font-medium flex items-center gap-2">
                                <FileText className="h-4 w-4" /> Pengaturan Halaman
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            <div className="space-y-2">
                                <Label className="text-xs font-semibold">Halaman Baru Sebelum:</Label>
                                <div className="space-y-2">
                                    <label className="flex items-center gap-2 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={breakBeforeKognitif}
                                            onChange={(e) => setBreakBeforeKognitif(e.target.checked)}
                                            className="w-4 h-4"
                                        />
                                        <span className="text-xs">C. Kognitif Qur'ani</span>
                                    </label>
                                    <label className="flex items-center gap-2 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={breakBeforeTahsin}
                                            onChange={(e) => setBreakBeforeTahsin(e.target.checked)}
                                            className="w-4 h-4"
                                        />
                                        <span className="text-xs">2. Tahsin</span>
                                    </label>
                                    <label className="flex items-center gap-2 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={breakBeforeUAS}
                                            onChange={(e) => setBreakBeforeUAS(e.target.checked)}
                                            className="w-4 h-4"
                                        />
                                        <span className="text-xs">3. Ujian Akhir Semester</span>
                                    </label>
                                </div>
                                <p className="text-[10px] text-gray-500 mt-2">
                                    * Centang untuk memulai bagian di halaman baru saat mencetak
                                </p>
                            </div>
                        </CardContent>
                    </Card>
                )}

                {/* KOP SETTINGS */}
                {showKopAndAssets && (
                <Card>
                    <CardHeader className="pb-3">
                        <CardTitle className="text-sm font-medium flex items-center gap-2">
                            <FileText className="h-4 w-4" /> Data Kop
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                        <div className="space-y-1">
                            <Label className="text-xs">Nama Lembaga</Label>
                            <Input value={namaLembaga} onChange={e => setNamaLembaga(e.target.value)} className="h-8 text-sm" />
                        </div>
                        <div className="space-y-1">
                            <Label className="text-xs">Alamat</Label>
                            <Input value={alamat} onChange={e => setAlamat(e.target.value)} className="h-8 text-sm" />
                        </div>
                        <div className="space-y-1">
                            <Label className="text-xs">Kota</Label>
                            <Input value={kota} onChange={e => setKota(e.target.value)} className="h-8 text-sm" />
                        </div>
                        <div className="space-y-1">
                            <Label className="text-xs">Kontak</Label>
                            <Input value={kontak} onChange={e => setKontak(e.target.value)} className="h-8 text-sm" />
                        </div>
                        <Button size="sm" className="w-full mt-2" onClick={handleSaveKop}>
                            <Save className="mr-2 h-3 w-3" /> Simpan Perubahan
                        </Button>
                    </CardContent>
                </Card>
                )}

                {/* UPLOADS */}
                {showKopAndAssets && (
                <Card>
                    <CardHeader className="pb-3">
                        <CardTitle className="text-sm font-medium flex items-center gap-2">
                            <ImageIcon className="h-4 w-4" /> Upload Aset
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        {/* LOGO */}
                        <div className="space-y-2">
                            <Label className="text-xs">Logo Lembaga</Label>
                            <div className="flex items-center gap-3">
                                {settings.logo_url ? (
                                    <img src={settings.logo_url} className="h-10 w-10 object-contain border rounded" />
                                ) : (
                                    <div className="h-10 w-10 bg-gray-100 rounded border flex items-center justify-center text-xs text-gray-400">No Img</div>
                                )}
                                <div className="flex-1">
                                    <input
                                        type="file"
                                        ref={logoInputRef}
                                        className="hidden"
                                        accept="image/*"
                                        onChange={(e) => e.target.files?.[0] && handleFileUpload(e.target.files[0], 'logo')}
                                    />
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        className="w-full"
                                        disabled={isUploading}
                                        onClick={() => logoInputRef.current?.click()}
                                    >
                                        <Upload className="mr-2 h-3 w-3" /> {isUploading ? '...' : 'Ganti Logo'}
                                    </Button>
                                </div>
                            </div>
                        </div>

                        {/* HEADMASTER SIG */}
                        <div className="space-y-2">
                            <Label className="text-xs">TTD Kepala Lembaga</Label>
                            <div className="flex items-center gap-3">
                                {settings.signature_url ? (
                                    <img src={settings.signature_url} className="h-10 w-20 object-contain border rounded" />
                                ) : (
                                    <div className="h-10 w-20 bg-gray-100 rounded border flex items-center justify-center text-xs text-gray-400">No Sig</div>
                                )}
                                <div className="flex-1">
                                    <input
                                        type="file"
                                        ref={headSigInputRef}
                                        className="hidden"
                                        accept="image/*"
                                        onChange={(e) => e.target.files?.[0] && handleFileUpload(e.target.files[0], 'head_sig')}
                                    />
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        className="w-full"
                                        disabled={isUploading}
                                        onClick={() => headSigInputRef.current?.click()}
                                    >
                                        <Upload className="mr-2 h-3 w-3" /> {isUploading ? '...' : 'Upload TTD'}
                                    </Button>
                                </div>
                            </div>
                        </div>

                        {/* TEACHER SIG */}
                        <div className="space-y-2">
                            <Label className="text-xs">TTD Guru ({teacher?.full_name || '...'})</Label>
                            <div className="flex items-center gap-3">
                                {teacher?.signature_url ? (
                                    <img src={teacher.signature_url} className="h-10 w-20 object-contain border rounded" />
                                ) : (
                                    <div className="h-10 w-20 bg-gray-100 rounded border flex items-center justify-center text-xs text-gray-400">No Sig</div>
                                )}
                                <div className="flex-1">
                                    <input
                                        type="file"
                                        ref={teacherSigInputRef}
                                        className="hidden"
                                        accept="image/*"
                                        onChange={(e) => e.target.files?.[0] && handleFileUpload(e.target.files[0], 'teacher_sig')}
                                    />
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        className="w-full"
                                        disabled={isUploading || !teacher}
                                        onClick={() => teacherSigInputRef.current?.click()}
                                    >
                                        <Upload className="mr-2 h-3 w-3" /> {isUploading ? '...' : 'Upload TTD'}
                                    </Button>
                                </div>
                            </div>
                        </div>
                    </CardContent>
                </Card>
                )}
            </div>
        </div>
    );
}

