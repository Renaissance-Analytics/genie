/**
 * WHICH HOST A host.json IS OF, for the rows that wait for a new one: its process number AND when it started. Windows gives a
 * number that was just freed to the next process, so a new host can have the number of the one before (gate
 * 1229-122744-8d0ea5: 6860 both times), and a row that compares the number alone waits for a host that is already serving.
 */
const isRecord = (r) => Number.isInteger(r?.pid) && typeof r.startedAt === 'number';

/** Both are records of one and the same host. */
export const sameHost = (a, b) => isRecord(a) && isRecord(b) && a.pid === b.pid && a.startedAt === b.startedAt;

/** `now` when it is the record of another host than `before`, whose process runs; `null` otherwise. */
export const newHostSince = (before, now, isAlive) => (isRecord(now) && !sameHost(before, now) && isAlive(now.pid) ? now : null);
