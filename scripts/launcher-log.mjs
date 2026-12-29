/** How the launcher saw the program `pid` end, from what its log says; `null` = it does not say so. */
export function endIn(log, pid) {
    const m = new RegExp(`[(]pid ${pid}[)] ended ([0-9]+) ms after it was started, exit code ([^ ,]+), another window open: (true|false), counted: (true|false)`).exec(log);
    return m ? { ms: Number(m[1]), code: m[2], beside: m[3] === 'true', counted: m[4] === 'true' } : null;
}
