export interface DayWords { readonly year?: boolean | undefined; readonly now?: Date | undefined }

export const plainDay = (_value: string | null | undefined, _options?: DayWords): string => '';
export const momentDay = (_value: string | number | null | undefined, _options?: DayWords): string => '';
