/**
 * A NUMBER FORMAT AS THE FILE HAS IT, AND AS THE SHEET CAN SHOW IT (Tynn #1660). holy-sheet gives a format it has no name
 * for exactly as it is written (`formatCode`); the sheet editor knows names only (a number, a percentage, a currency, and
 * how many places). So a cell opens with the nearest name beside the code, and is saved with what the file had, unless the
 * person changed how it is shown.
 */
type Format = Record<string, unknown>;
const NUMBER = ['displayFormat', 'decimals', 'currency', 'formatCode', 'builtinFormat'] as const;
/** What a format code can be long in a spreadsheet, and the most places holy-sheet and the sheet editor share. */
const LONGEST_CODE = 255, MOST_PLACES = 10;

const numberPart = (format: Format): Format => Object.fromEntries(NUMBER.flatMap((key) => (format[key] === undefined ? [] : [[key, format[key]]])));

export function shownFormat<F extends object>(given: F): F {
    const format: Format = Object.fromEntries(Object.entries(given));
    const code = format.formatCode;
    if (typeof code !== 'string' || format.displayFormat !== undefined || code.length > LONGEST_CODE) return given;
    // Only the digits of the first section: no words, colours, spacing or signs.
    const digits = (code.split(';')[0] ?? '').replace(/"[^"]*"|\\.|\[[^\]]*\]|[_*]./g, '').trim();
    const places = Math.min(MOST_PLACES, /0\.(0+)/.exec(digits)?.[1]?.length ?? 0);
    if (digits.includes('%')) return { ...given, displayFormat: 'percentage', decimals: places };
    if (typeof format.currency === 'string') return { ...given, displayFormat: 'currency', decimals: places };
    if (!/^-?[#?,]*0(?:\.0+)?-?$/.test(digits)) return given;
    return digits.includes(',') ? { ...given, displayFormat: 'number', decimals: places } : { ...given, decimals: places };
}

/** From a sheet as it was read: what its file has for a format of the editor, or the format as the person set it. */
export function formatsInFile(cells: unknown): (format: object) => Format {
    const was = new Map<string, Format>();
    const key = (format: Format): string => JSON.stringify(NUMBER.map((name) => format[name] ?? null));
    for (const cell of Object.values(typeof cells === 'object' && cells !== null ? cells : {})) {
        const format: unknown = typeof cell === 'object' && cell !== null && 'format' in cell ? cell.format : null;
        if (typeof format !== 'object' || format === null) continue;
        const own = numberPart({ ...format });
        if (own.formatCode !== undefined || own.builtinFormat !== undefined) was.set(key(shownFormat(own)), own);
    }
    return (format) => {
        const all: Format = { ...format };
        if (all.formatCode === undefined && all.builtinFormat === undefined) return all;
        const own = was.get(key(all));
        const rest = Object.fromEntries(Object.entries(all).filter(([name]) => !NUMBER.some((one) => one === name)));
        if (own) return { ...rest, ...own };
        const { formatCode: _code, builtinFormat: _builtin, ...chosen } = numberPart(all);
        return { ...rest, ...chosen };
    };
}
