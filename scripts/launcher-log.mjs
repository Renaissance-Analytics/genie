/**
 * How the launcher saw the program `pid` end, from what its log says since `from`, where the log ended before that program was started;
 * `null` = it does not say so yet. The system gives a number a second time, so the whole log can hold another program's end under it.
 */
export function endIn(log, pid, from) {
    const m = new RegExp(`[(]pid ${pid}[)] ended ([0-9]+) ms after it was started, exit code ([^ ,]+), another window open: (true|false), counted: (true|false)`).exec(log.slice(from));
    return m ? { ms: Number(m[1]), code: m[2], beside: m[3] === 'true', counted: m[4] === 'true' } : null;
}
