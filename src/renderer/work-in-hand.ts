/** What the person has begun on this window's page. */
export class WorkInHand {
    constructor(readonly page: Document) {}

    /** Whether going to another page would lose something. */
    held(): boolean {
        return false;
    }

    stop(): void {}
}
