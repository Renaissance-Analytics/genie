/** Which agents the person stopped, kept over restarts of Genie (Tynn #1771). */
export class StoppedByPerson {
    static open(_home: string, _log: (line: string) => void = () => undefined): StoppedByPerson { return new StoppedByPerson(); }
    has(_id: string): boolean { return false; }
    mark(_id: string): void { /* not yet */ }
    clear(_id: string): void { /* not yet */ }
}
