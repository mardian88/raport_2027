export interface PrintThemePreset {
    value: string;
    label: string;
    swatch: string;
    isStandardBlack?: boolean;
}

export const PRINT_THEME_STORAGE_KEY = 'rqm_print_theme';

export const PRINT_THEME_PRESETS: PrintThemePreset[] = [
    { value: 'black', label: 'Hitam Standar (Hemat Tinta)', swatch: '#111827', isStandardBlack: true },
    { value: '#047857', label: 'Hijau Zamrud', swatch: '#047857' },
    { value: '#1e3a8a', label: 'Biru Navy', swatch: '#1e3a8a' },
    { value: '#0f766e', label: 'Hijau Teal', swatch: '#0f766e' },
    { value: '#991b1b', label: 'Merah Marun', swatch: '#991b1b' },
    { value: '#92400e', label: 'Coklat Emas', swatch: '#92400e' },
    { value: '#5b21b6', label: 'Ungu Tua', swatch: '#5b21b6' },
    { value: '#334155', label: 'Abu Slate', swatch: '#334155' },
];

const NAMED_THEME_HEX: Record<string, string> = {
    black: '#111827',
    blue: '#0000ff',
    green: '#008000',
    red: '#ff0000',
};

/** Parse hex color input (#RGB or #RRGGBB, with or without leading #) into #rrggbb or null. */
export function parseHexColor(raw?: string | null): string | null {
    if (!raw) return null;
    const cleaned = raw.trim().toLowerCase();
    const withHash = cleaned.startsWith('#') ? cleaned : `#${cleaned}`;

    if (/^#[0-9a-f]{6}$/.test(withHash)) {
        return withHash;
    }
    if (/^#[0-9a-f]{3}$/.test(withHash)) {
        const [, r, g, b] = withHash;
        return `#${r}${r}${g}${g}${b}${b}`;
    }
    return null;
}

/** Normalize persisted or selected theme into 'black', legacy named color, or '#rrggbb'. */
export function normalizePrintTheme(theme?: string | null): string {
    if (!theme) return 'black';
    const trimmed = theme.trim().toLowerCase();
    if (!trimmed || trimmed === 'black') return 'black';
    if (trimmed in NAMED_THEME_HEX) return trimmed;
    const hex = parseHexColor(trimmed);
    return hex ?? 'black';
}

/** Convert any supported theme string into '#rrggbb' for <input type="color"> and luminance math. */
export function themeToHexColor(theme?: string | null): string {
    const normalized = normalizePrintTheme(theme);
    if (normalized in NAMED_THEME_HEX) {
        return NAMED_THEME_HEX[normalized];
    }
    return normalized;
}

/** Compute WCAG 2.1 relative luminance in [0, 1] for a #rrggbb color. */
export function getHexLuminance(hexColor: string): number {
    const hex = parseHexColor(hexColor) ?? '#000000';
    const channels = [1, 3, 5].map((offset) => {
        const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
        return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

export interface ResolvedPrintThemeStyles {
    normalizedTheme: string;
    hexColor: string;
    isStandardBlack: boolean;
    borderColor: string;
    kopTitleColor: string;
    underlineColor: string;
    tableHeaderStyle: {
        backgroundColor: string;
        color: string;
    };
}

/** Resolve print-safe borders, headings, and auto-contrast table header styles for any theme. */
export function getPrintThemeStyles(theme?: string | null): ResolvedPrintThemeStyles {
    const normalizedTheme = normalizePrintTheme(theme);
    const isStandardBlack = normalizedTheme === 'black';

    if (isStandardBlack) {
        return {
            normalizedTheme,
            hexColor: '#111827',
            isStandardBlack: true,
            borderColor: '#000000',
            kopTitleColor: 'inherit',
            underlineColor: '#000000',
            tableHeaderStyle: {
                backgroundColor: '#f3f4f6',
                color: '#000000',
            },
        };
    }

    const hexColor = themeToHexColor(normalizedTheme);
    const luminance = getHexLuminance(hexColor);

    // Keep text readable on white paper and inside colored table headers
    return {
        normalizedTheme,
        hexColor,
        isStandardBlack: false,
        borderColor: luminance > 0.92 ? '#9ca3af' : hexColor,
        kopTitleColor: luminance > 0.72 ? '#1f2937' : hexColor,
        underlineColor: luminance > 0.85 ? '#374151' : hexColor,
        tableHeaderStyle: {
            backgroundColor: hexColor,
            color: luminance > 0.32 ? '#111827' : '#ffffff',
        },
    };
}

export function getStoredPrintTheme(): string | null {
    try {
        if (typeof window === 'undefined') return null;
        const stored = window.localStorage.getItem(PRINT_THEME_STORAGE_KEY);
        return stored ? normalizePrintTheme(stored) : null;
    } catch {
        return null;
    }
}

export function saveStoredPrintTheme(theme: string): void {
    try {
        if (typeof window === 'undefined') return;
        window.localStorage.setItem(PRINT_THEME_STORAGE_KEY, normalizePrintTheme(theme));
    } catch {
        // Ignore storage quota/privacy mode errors
    }
}

export function resolveInitialPrintTheme(settingsTheme?: string | null): string {
    if (settingsTheme && settingsTheme.trim()) {
        return normalizePrintTheme(settingsTheme);
    }
    return getStoredPrintTheme() ?? 'black';
}

/** Format institutional print copyright footer with institution name and current print year. */
export function buildPrintCopyrightText(
    namaLembaga?: string | null,
    year: number = new Date().getFullYear()
): string {
    const cleanName = namaLembaga?.trim() || "Rumah Qur'an Mujaddid";
    return `Copyright | ${cleanName} ${year}`;
}

/** Escape characters so dynamic text can be embedded safely inside CSS content: "...". */
export function escapeCssStringContent(value: string): string {
    return value
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\r?\n/g, ' ');
}

/** Build @media print @page CSS that replaces browser URL/date headers with institutional copyright footer. */
export function buildPrintPageCss(options: {
    namaLembaga?: string | null;
    year?: number;
    size?: 'A4' | 'F4';
    orientation?: 'portrait' | 'landscape';
    margin?: string;
    extraPrintCss?: string;
}): string {
    const copyrightText = escapeCssStringContent(
        buildPrintCopyrightText(options.namaLembaga, options.year)
    );
    const pageSize = options.size === 'F4' ? '215mm 330mm' : 'A4';
    const orientation = options.orientation === 'landscape' ? 'landscape' : 'portrait';
    const pageMargin = options.margin || '10mm';

    return `
        @media print {
            @page {
                size: ${pageSize} ${orientation};
                margin: ${pageMargin};

                @top-left {
                    content: "";
                }
                @top-center {
                    content: "";
                }
                @top-right {
                    content: "";
                }

                @bottom-left {
                    content: "${copyrightText}";
                    font-family: 'Inter', Arial, sans-serif;
                    font-size: 8pt;
                    color: #6b7280;
                    vertical-align: middle;
                }

                @bottom-center {
                    content: "";
                }

                @bottom-right {
                    content: counter(page) "/" counter(pages);
                    font-family: 'Inter', Arial, sans-serif;
                    font-size: 8pt;
                    color: #6b7280;
                    vertical-align: middle;
                }
            }
            ${options.extraPrintCss || ''}
        }
    `;
}

