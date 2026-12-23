export interface ReviewStep {
    readonly id: string;
    readonly prompt: string;
}
export type LookUp = (where: string, words: string) => Promise<string | null>;
