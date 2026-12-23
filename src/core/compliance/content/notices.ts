/** WHAT IS SAID WITH THE COMPLIANCE CONTENT (Tynn #509): where it comes from, on what terms, and what it is not. */

export interface Notice {
    readonly title: string;
    readonly text: string;
}

export const CREDIT: string = '';
export const NOTICES: readonly Notice[] = [];

/** The NOTICE file beside this one. */
export function noticeFile(): string {
    return '';
}
