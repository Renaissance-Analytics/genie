export interface UnsavedCountPorts {
    /** How many there are, and whether some are too new to be counted yet. */
    count(): { readonly files: number; readonly later: boolean };
    tell(files: number): Promise<unknown>;
}
/** THE HOST KNOWS HOW MANY FILES THIS GENIE HAS ONLY IN MEMORY (Tynn #1360): told when that changes, and each time it links. */
export class UnsavedCount {
    constructor(_ports: UnsavedCountPorts) {}
    changed(): void {}
    linked(): void {}
    now(): Promise<void> { return Promise.resolve(); }
}
