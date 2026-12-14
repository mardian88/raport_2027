import type { ReportCard, SettingsLembaga, User, TahsinMaster, Student, Semester, AcademicYear, TahfidzProgress } from '../../types';
import {
    formatScore,
    getPredikat,
    getMotivationalMessage,
    getCategoryNote,
    calculateFinalScore,
    calculateAverage,
    calculateTahfidzAverage,
    calculateKognitifScore,
    deduplicateTahfidzProgress,
    filterKedisiplinanByShift,
    resolveActiveTahsinItems,
    resolveHalaqahKognitifConfig,
} from '../../utils/grading';
import {
    buildPrintCopyrightText,
    buildPrintPageCss,
    getPrintThemeStyles,
} from '../../utils/printTheme';

interface RaportTemplateProps {
    report: ReportCard & {
        student: Student & { halaqah_data?: any },
        semester: Semester & { academic_year: AcademicYear },
        tahfidz_progress?: TahfidzProgress[]
    };
    settings: SettingsLembaga;
    guruPembimbing?: User;
    tahsinMasterItems?: TahsinMaster[];
    theme: string;
    options: {
        size: 'A4' | 'F4';
        breakBeforeKognitif: boolean;
        breakBeforeTahsin: boolean;
        breakBeforeUAS: boolean;
        showWatermark?: boolean;
    };
    pageBreakAfter?: boolean; // For bulk printing
}

export function RaportTemplate({
    report,
    settings,
    guruPembimbing,
    tahsinMasterItems,
    theme,
    options,
    pageBreakAfter = false
}: RaportTemplateProps) {
    const { student, semester, akhlak, tahfidz_progress, sakit, izin, alpa } = report;
    const academicYear = semester.academic_year?.tahun_ajaran;
    const shiftToCheck = student.halaqah_data?.shift || student.shift;

    // Normalisasi kedisiplinan sesuai shift & legacy keys
    const kedisiplinan = filterKedisiplinanByShift(report.kedisiplinan || {}, shiftToCheck);

    const kognitif = report.kognitif || {};
    const kognitifConfig = resolveHalaqahKognitifConfig(student.halaqah_data, settings);

    // Deduplikasi & urutkan Tahfidz Progress
    const uniqueTahfidz = deduplicateTahfidzProgress(tahfidz_progress);
    const sortedTahfidz = [...uniqueTahfidz].sort((a, b) => {
        const numA = a.surah?.nomor_surah || 999;
        const numB = b.surah?.nomor_surah || 999;
        if (numA !== numB) return numA - numB;
        const juzA = a.surah?.juz || 0;
        const juzB = b.surah?.juz || 0;
        if (juzA !== juzB) return juzB - juzA;
        return (a.surah?.urutan_dalam_juz || 999) - (b.surah?.urutan_dalam_juz || 999);
    });

    // Resolusi item Tahsin aktif per Halaqah (dengan fallback arsip raport lama bila kurikulum semester berubah)
    const tahsinScoresMap = kognitif.Tahsin || {};
    const savedTahsinKeys = Object.keys(tahsinScoresMap).filter(
        key => key !== 'Panjang Pendek' && key !== 'Panjang-Pendek'
    );
    const activeConfiguredItems = resolveActiveTahsinItems(student.halaqah_data, tahsinMasterItems);
    const hasOverlapWithActive = activeConfiguredItems.some(item => tahsinScoresMap[item] !== undefined);

    let tahsinItemsToRender: string[] = [];
    if (activeConfiguredItems.length > 0 && (savedTahsinKeys.length === 0 || hasOverlapWithActive)) {
        tahsinItemsToRender = activeConfiguredItems;
    } else if (savedTahsinKeys.length > 0) {
        // Raport arsip/lama dengan item berbeda: tampilkan key tersimpan, urut sesuai master bila tersedia
        const masterOrder = new Map((tahsinMasterItems || []).map(m => [m.nama_item, m.urutan]));
        tahsinItemsToRender = [...savedTahsinKeys].sort(
            (a, b) => (masterOrder.get(a) ?? 999) - (masterOrder.get(b) ?? 999)
        );
    }

    // Hitung nilai akhir per kategori secara konsisten dengan skala & konfigurasi aktif
    const effectiveAkhlakAvg = Object.keys(akhlak || {}).length > 0
        ? calculateAverage(akhlak)
        : (report.nilai_akhir_akhlak || 0);

    const effectiveKedisiplinanAvg = Object.keys(kedisiplinan).length > 0
        ? calculateAverage(kedisiplinan)
        : (report.nilai_akhir_kedisiplinan || 0);

    const tahfidzAvgForPrint = sortedTahfidz.length > 0
        ? calculateTahfidzAverage(sortedTahfidz)
        : (kognitif.Tahfidz ? calculateAverage(kognitif.Tahfidz) : 0);

    const activeTahsinScores: Record<string, number> = {};
    tahsinItemsToRender.forEach(item => {
        if (tahsinScoresMap[item] !== undefined) {
            activeTahsinScores[item] = tahsinScoresMap[item];
        }
    });
    const tahsinAvgForPrint = Object.keys(activeTahsinScores).length > 0
        ? calculateAverage(activeTahsinScores)
        : calculateAverage(tahsinScoresMap);

    const hasRawKognitif =
        sortedTahfidz.length > 0 ||
        Object.keys(tahsinScoresMap).length > 0 ||
        (report.uas_tulis || 0) > 0 ||
        (report.uas_lisan || 0) > 0;

    const effectiveKognitifAvg = hasRawKognitif
        ? calculateKognitifScore(
              {
                  tahfidzScore: tahfidzAvgForPrint,
                  tahsinAvg: tahsinAvgForPrint,
                  uasTulis: report.uas_tulis || 0,
                  uasLisan: report.uas_lisan || 0,
              },
              { activeComponents: kognitifConfig }
          )
        : (report.nilai_akhir_kognitif || 0);

    // Helper to render Tahsin rows based on configuration
    const renderTahsinRows = () => {
        if (tahsinItemsToRender.length === 0) {
            return (
                <tr>
                    <td colSpan={4} className="p-2 text-center text-gray-500 italic text-xs">
                        Belum ada materi Tahsin yang dikonfigurasi untuk halaqah ini
                    </td>
                </tr>
            );
        }
        return tahsinItemsToRender.map((item, idx) => (
            <tr key={item} className="border-b border-gray-300">
                <td className="p-1 border-r border-gray-300 text-center">{idx + 1}</td>
                <td className="p-1 border-r border-gray-300">{item}</td>
                <td className="p-1 text-center font-medium border-r border-gray-300">{tahsinScoresMap[item] ?? '-'}</td>
                <td className="p-1 text-center text-xs">
                    {tahsinScoresMap[item] !== undefined && tahsinScoresMap[item] !== null
                        ? getPredikat(tahsinScoresMap[item], settings.skala_penilaian)
                        : '-'}
                </td>
            </tr>
        ));
    };

    // Dynamic styles based on theme (with WCAG contrast & ink-saving 'black' preset)
    const themeStyles = getPrintThemeStyles(theme);
    const headerStyle = { borderColor: themeStyles.borderColor };
    const showWatermark = options.showWatermark !== false;
    const copyrightText = buildPrintCopyrightText(settings.nama_lembaga);
    const printPageCss = buildPrintPageCss({
        namaLembaga: settings.nama_lembaga,
        size: options.size,
    });

    return (
        <div
            className={`bg-white text-black font-sans mx-auto p-8 min-h-screen relative print:p-0 ${options.size === 'A4' ? 'max-w-[210mm]' : 'max-w-[215mm]'} ${pageBreakAfter ? 'print:break-after-page' : ''}`}
        >
            <style>{printPageCss}</style>
            {/* HEADER / KOP */}
            <div className="flex items-center gap-4 border-b-4 border-double pb-4 mb-6" style={headerStyle}>
                {settings.logo_url && (
                    <img src={settings.logo_url} alt="Logo" className="w-24 h-24 object-contain" />
                )}
                <div className="flex-1 text-center">
                    <h1 className="text-2xl font-bold uppercase tracking-wide" style={{ color: themeStyles.kopTitleColor }}>{settings.nama_lembaga}</h1>
                    <p className="text-sm">{settings.alamat}</p>
                    <p className="text-sm">{settings.kota} - Telp: {settings.nomor_kontak}</p>
                </div>
            </div>

            <div className="text-center mb-6">
                <h2 className="text-xl font-bold uppercase underline" style={{ textDecorationColor: themeStyles.underlineColor }}>Laporan Hasil Belajar Santri</h2>
            </div>

            {/* IDENTITAS */}
            <div className="grid grid-cols-2 gap-x-8 gap-y-2 mb-6 text-sm">
                <div className="flex">
                    <span className="w-32 flex-shrink-0">Nama Santri</span>
                    <span className="w-4 flex-shrink-0">:</span>
                    <span className="flex-1">{student.nama}</span>
                </div>
                <div className="flex">
                    <span className="w-32 flex-shrink-0">Tahun Ajaran</span>
                    <span className="w-4 flex-shrink-0">:</span>
                    <span className="flex-1">{academicYear}</span>
                </div>
                <div className="flex">
                    <span className="w-32 flex-shrink-0">Nomor Induk</span>
                    <span className="w-4 flex-shrink-0">:</span>
                    <span className="flex-1">{student.nis || '-'}</span>
                </div>
                <div className="flex">
                    <span className="w-32 flex-shrink-0">Semester</span>
                    <span className="w-4 flex-shrink-0">:</span>
                    <span className="flex-1">{semester.nama}</span>
                </div>
                <div className="flex">
                    <span className="w-32 flex-shrink-0">Halaqah</span>
                    <span className="w-4 flex-shrink-0">:</span>
                    <span className="flex-1">{student.halaqah_data?.nama || student.halaqah || '-'}</span>
                </div>
                <div className="flex">
                    <span className="w-32 flex-shrink-0">Guru Pembimbing</span>
                    <span className="w-4 flex-shrink-0">:</span>
                    <span className="flex-1">{guruPembimbing?.full_name || '-'}</span>
                </div>
            </div>

            {/* CONTENT */}
            <div className="space-y-6 relative">
                {/* Watermark Logo */}
                {settings.logo_url && showWatermark && (
                    <>
                        {/* Style injection for Fixed Position Watermark (Only once?) No, each component injects. Browser handles redundancy. */}
                        <style dangerouslySetInnerHTML={{
                            __html: `
                                @media print {
                                    .watermark-logo {
                                        position: fixed;
                                        top: 50%;
                                        left: 50%;
                                        transform: translate(-50%, -50%);
                                        width: 400px;
                                        height: 400px;
                                        opacity: 0.05;
                                        z-index: 0;
                                        pointer-events: none;
                                    }
                                }
                            `
                        }} />
                        <div className="watermark-logo hidden print:block">
                            <img
                                src={settings.logo_url}
                                alt="Watermark"
                                className="w-full h-full object-contain"
                            />
                        </div>
                    </>
                )}

                {/* AKHLAK */}
                <div className="relative z-10">
                    <h3 className="font-bold mb-2 border-b inline-block" style={headerStyle}>A. Akhlak & Perilaku</h3>
                    <table className="w-full border border-gray-300 text-sm">
                        <thead className="border-b border-gray-300" style={themeStyles.tableHeaderStyle}>
                            <tr>
                                <th className="p-1.5 border-r border-gray-300 w-8">No</th>
                                <th className="p-1.5 border-r border-gray-300 text-left">Aspek Penilaian</th>
                                <th className="p-1.5 border-r border-gray-300 w-16">Nilai</th>
                                <th className="p-1.5 w-24">Predikat</th>
                            </tr>
                        </thead>
                        <tbody>
                            {Object.entries(akhlak).map(([key, val], idx) => (
                                <tr key={key} className="border-b border-gray-300">
                                    <td className="p-1.5 border-r border-gray-300 text-center">{idx + 1}</td>
                                    <td className="p-1.5 border-r border-gray-300">{key}</td>
                                    <td className="p-1.5 text-center font-medium border-r border-gray-300">{val}</td>
                                    <td className="p-1.5 text-center text-xs">
                                        {getPredikat(val, settings.skala_penilaian)}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    <div className="mt-2 border border-gray-300 p-2 bg-gray-50 print:bg-white">
                        <p
                            className="text-xs italic text-left"
                            dangerouslySetInnerHTML={{
                                __html: getCategoryNote(student.nama, akhlak, 'akhlak', settings.skala_penilaian)
                            }}
                        />
                    </div>
                </div>

                {/* KEDISIPLINAN */}
                <div className="relative z-10">
                    <h3 className="font-bold mb-2 border-b inline-block" style={headerStyle}>B. Kedisiplinan</h3>
                    <table className="w-full border border-gray-300 text-sm">
                        <thead className="border-b border-gray-300" style={themeStyles.tableHeaderStyle}>
                            <tr>
                                <th className="p-1.5 border-r border-gray-300 w-8">No</th>
                                <th className="p-1.5 border-r border-gray-300 text-left">Aspek Penilaian</th>
                                <th className="p-1.5 border-r border-gray-300 w-16">Nilai</th>
                                <th className="p-1.5 w-24">Predikat</th>
                            </tr>
                        </thead>
                        <tbody>
                            {Object.entries(kedisiplinan).map(([key, val], idx) => (
                                <tr key={key} className="border-b border-gray-300">
                                    <td className="p-1.5 border-r border-gray-300 text-center">{idx + 1}</td>
                                    <td className="p-1.5 border-r border-gray-300">{key}</td>
                                    <td className="p-1.5 text-center font-medium border-r border-gray-300">{val}</td>
                                    <td className="p-1.5 text-center text-xs">
                                        {getPredikat(val, settings.skala_penilaian)}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    <div className="mt-2 border border-gray-300 p-2 bg-gray-50 print:bg-white">
                        <p
                            className="text-xs italic text-left"
                            dangerouslySetInnerHTML={{
                                __html: getCategoryNote(student.nama, kedisiplinan, 'kedisiplinan', settings.skala_penilaian)
                            }}
                        />
                    </div>
                </div>

                {/* KOGNITIF */}
                <div className={`relative z-10 ${options.breakBeforeKognitif ? 'print:break-before-page' : ''}`}>
                    <h3 className="font-bold mb-1.5 border-b inline-block" style={headerStyle}>C. Kognitif Qur'ani</h3>

                    {/* TAHFIDZ DETAIL */}
                    {kognitifConfig.tahfidz && (
                        <div className="mb-2">
                            <div className="flex justify-between items-center mb-0.5">
                                <h4 className="font-semibold text-xs">1. Tahfidz (Hafalan)</h4>
                                <span className="text-[11px] font-semibold">Rata-rata: {formatScore(tahfidzAvgForPrint)}</span>
                            </div>
                            <table className="w-full border border-gray-300 text-xs">
                                <thead className="border-b border-gray-300" style={themeStyles.tableHeaderStyle}>
                                    <tr>
                                        <th className="p-1 border-r border-gray-300 w-8">No</th>
                                        <th className="p-1 border-r border-gray-300 text-left">Nama Surah</th>
                                        <th className="p-1 border-r border-gray-300 w-14 text-center">KB</th>
                                        <th className="p-1 border-r border-gray-300 w-14 text-center">KH</th>
                                        <th className="p-1 w-16 text-center">Rata-rata</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {sortedTahfidz && sortedTahfidz.length > 0 ? (
                                        sortedTahfidz.map((item, idx) => (
                                            <tr key={item.id || item.surah_id} className="border-b border-gray-300">
                                                <td className="p-1 border-r border-gray-300 text-center">{idx + 1}</td>
                                                <td className="p-1 border-r border-gray-300">{item.surah?.nama_surah}</td>
                                                <td className="p-1 border-r border-gray-300 text-center">{item.kb}</td>
                                                <td className="p-1 border-r border-gray-300 text-center">{item.kh}</td>
                                                <td className="p-1 text-center font-medium">{formatScore((item.kb + item.kh) / 2)}</td>
                                            </tr>
                                        ))
                                    ) : (
                                        <tr>
                                            <td colSpan={5} className="p-2 text-center text-gray-500 italic text-xs">Belum ada data hafalan</td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                            <p className="text-[10px] text-gray-500 mt-0.5">* KB: Kemampuan Bacaan, KH: Kemampuan Hafalan</p>
                        </div>
                    )}

                    {/* TAHSIN */}
                    {kognitifConfig.tahsin && (
                        <div className={`mb-2 ${options.breakBeforeTahsin ? 'print:break-before-page' : ''}`}>
                            <div className="flex justify-between items-center mb-0.5">
                                <h4 className="font-semibold text-xs">{kognitifConfig.tahfidz ? '2' : '1'}. Tahsin (Perbaikan Bacaan)</h4>
                                <span className="text-[11px] font-semibold">Rata-rata: {formatScore(tahsinAvgForPrint)}</span>
                            </div>
                            <table className="w-full border border-gray-300 text-xs">
                                <thead className="border-b border-gray-300" style={themeStyles.tableHeaderStyle}>
                                    <tr>
                                        <th className="p-1 border-r border-gray-300 w-8">No</th>
                                        <th className="p-1 border-r border-gray-300 text-left">Aspek Penilaian</th>
                                        <th className="p-1 border-r border-gray-300 w-14">Nilai</th>
                                        <th className="p-1 w-20">Predikat</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {renderTahsinRows()}
                                </tbody>
                            </table>
                        </div>
                    )}

                </div>


                {/* UAS & ATTENDANCE */}
                {(kognitifConfig.uasTulis || kognitifConfig.uasLisan) && (
                    <div className={`relative z-10 ${options.breakBeforeUAS ? 'print:break-before-page' : ''}`}>
                        {/* UAS */}
                        <div className="mb-4">
                            <h4 className="font-semibold text-xs mb-0.5">
                                {[kognitifConfig.tahfidz, kognitifConfig.tahsin].filter(Boolean).length + 1}. Ujian Akhir Semester
                            </h4>
                            <table className="w-full border border-gray-300 text-xs">
                                <thead className="border-b border-gray-300" style={themeStyles.tableHeaderStyle}>
                                    <tr>
                                        <th className="p-1 border-r border-gray-300 text-left">Materi Ujian</th>
                                        <th className="p-1 w-16 text-center">Nilai</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {kognitifConfig.uasTulis && (
                                        <tr className="border-b border-gray-300">
                                            <td className="p-1 border-r border-gray-300">Ujian Akhir Semester (UAS) Tulis</td>
                                            <td className="p-1 text-center font-bold">{report.uas_tulis}</td>
                                        </tr>
                                    )}
                                    {kognitifConfig.uasLisan && (
                                        <tr>
                                            <td className="p-1 border-r border-gray-300">
                                                {!kognitifConfig.tahsin
                                                    ? 'Ujian Akhir Semester (UAS) Lisan — Penilaian Tahsin Keseluruhan'
                                                    : 'Ujian Akhir Semester (UAS) Lisan'}
                                            </td>
                                            <td className="p-1 text-center font-bold">{report.uas_lisan}</td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {/* NILAI AKHIR */}
                <div className="mt-8 border p-4 bg-gray-50 print:bg-transparent" style={headerStyle}>
                    <h3 className="font-bold text-center mb-4">REKAPITULASI NILAI AKHIR</h3>
                    <div className="grid grid-cols-4 gap-4 text-center">
                        <div>
                            <p className="text-xs uppercase">Akhlak</p>
                            <p className="font-bold text-lg">{formatScore(effectiveAkhlakAvg)}</p>
                        </div>
                        <div>
                            <p className="text-xs uppercase">Kedisiplinan</p>
                            <p className="font-bold text-lg">{formatScore(effectiveKedisiplinanAvg)}</p>
                        </div>
                        <div>
                            <p className="text-xs uppercase">Kognitif</p>
                            <p className="font-bold text-lg">{formatScore(effectiveKognitifAvg)}</p>
                        </div>
                        <div className="border-l pl-4" style={headerStyle}>
                            <p className="text-xs uppercase font-bold">Total / Predikat</p>
                            <p className="font-bold text-xl">
                                {(() => {
                                    // C-1 + C-2 FIX: gunakan calculateFinalScore dengan weighted
                                    // (bobot dari settings � sesuai UI Pengaturan Lembaga).
                                    // Konsisten dengan LegerNilai dan view DB.
                                    const finalScore = calculateFinalScore(
                                        effectiveAkhlakAvg,
                                        effectiveKedisiplinanAvg,
                                        effectiveKognitifAvg,
                                        {
                                            bobot_akhlak: settings.bobot_akhlak,
                                            bobot_kedisiplinan: settings.bobot_kedisiplinan,
                                            bobot_kognitif: settings.bobot_kognitif,
                                        }
                                    );
                                    return `${formatScore(finalScore)} / ${getPredikat(finalScore, settings.skala_penilaian)}`;
                                })()}
                            </p>
                        </div>
                    </div>

                    {/* MOTIVATIONAL MESSAGE */}
                    <div className="mt-4 pt-4 border-t" style={headerStyle}>
                        <p
                            className="text-sm italic text-center text-gray-700"
                            dangerouslySetInnerHTML={{
                                __html: (() => {
                                    const finalScore = calculateFinalScore(
                                        effectiveAkhlakAvg,
                                        effectiveKedisiplinanAvg,
                                        effectiveKognitifAvg,
                                        {
                                            bobot_akhlak: settings.bobot_akhlak,
                                            bobot_kedisiplinan: settings.bobot_kedisiplinan,
                                            bobot_kognitif: settings.bobot_kognitif,
                                        }
                                    );
                                    const grade = getPredikat(finalScore, settings.skala_penilaian);
                                    return getMotivationalMessage(student.nama, grade, finalScore);
                                })()
                            }}
                        />
                    </div>
                </div>
            </div>

            {/* ATTENDANCE & DATE */}
            <div className="mt-8 flex justify-between items-start">
                <div className="w-1/2">
                    <table className="w-full border border-gray-300 text-xs">
                        <thead className="border-b border-gray-300" style={themeStyles.tableHeaderStyle}>
                            <tr>
                                <th colSpan={2} className="p-1.5 text-center font-bold">Ketidakhadiran</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr className="border-b border-gray-300">
                                <td className="p-1.5 border-r border-gray-300">Sakit</td>
                                <td className="p-1.5 text-center font-bold w-20">{sakit || 0} hari</td>
                            </tr>
                            <tr className="border-b border-gray-300">
                                <td className="p-1.5 border-r border-gray-300">Izin</td>
                                <td className="p-1.5 text-center font-bold">{izin || 0} hari</td>
                            </tr>
                            <tr>
                                <td className="p-1.5 border-r border-gray-300">Tanpa Keterangan</td>
                                <td className="p-1.5 text-center font-bold">{alpa || 0} hari</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
                <div className="w-1/2 flex justify-end items-center h-full pt-8">
                    <p className="font-bold text-sm pr-8">
                        {settings.tempat_tanggal_raport || '................., ....................'}
                    </p>
                </div>
            </div>

            {/* CATATAN */}
            {report.catatan && (
                <div className="mt-4 border p-4 min-h-[100px]" style={headerStyle}>
                    <h3 className="font-bold text-sm mb-2">Catatan:</h3>
                    <p className="text-sm whitespace-pre-wrap">{report.catatan}</p>
                </div>
            )}

            {/* TANDA TANGAN */}
            <div className="mt-16 flex justify-between text-center text-sm break-inside-avoid">
                <div className="w-1/3">
                    <p className="mb-2">Orang Tua / Wali</p>
                    <div className="h-20 flex items-end justify-center">
                        {/* Space for manual signature */}
                    </div>
                    <p className="font-bold border-t inline-block min-w-[150px] pt-1" style={headerStyle}>
                        {student.nama_orang_tua || '...................'}
                    </p>
                </div>
                <div className="w-1/3">
                    <p className="mb-2">Guru Pembimbing</p>
                    <div className="h-20 flex items-end justify-center">
                        {guruPembimbing?.signature_url && (
                            <img src={guruPembimbing.signature_url} alt="Signature" className="max-h-20 max-w-[150px] object-contain" />
                        )}
                    </div>
                    <p className="font-bold border-t inline-block min-w-[150px] pt-1" style={headerStyle}>
                        {guruPembimbing?.full_name || '...................'}
                    </p>
                </div>
                <div className="w-1/3">
                    <p className="mb-2">Kepala Lembaga</p>
                    <div className="h-20 flex items-end justify-center">
                        {settings.signature_url && (
                            <img src={settings.signature_url} alt="Signature" className="max-h-20 max-w-[150px] object-contain" />
                        )}
                    </div>
                    <p className="font-bold underline inline-block min-w-[150px]">{settings.nama_kepala_lembaga}</p>
                    <p className="text-xs">NIP. {settings.nip_kepala_lembaga || '-'}</p>
                </div>
            </div>

            {/* FOOTER (tampil di layar; saat cetak ditangani @page @bottom-left agar rapi di setiap halaman) */}
            {settings.footer_raport ? (
                <div className="mt-8 text-center text-xs text-gray-500 print:fixed print:bottom-4 print:left-0 print:w-full">
                    {settings.footer_raport}
                </div>
            ) : (
                <div className="mt-8 pt-3 border-t border-gray-200 text-center text-xs text-gray-500 print:hidden">
                    {copyrightText}
                </div>
            )}
        </div>
    );
}
