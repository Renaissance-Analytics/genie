import { useEffect, useState } from 'react';
import { readersDay } from '../core/clock-words.js';

/** The reader's day and time zone (core/clock-words.ts): looked at each minute, on the minute; it draws again only when one has changed. */
export function useReadersDay(): string {
    const [day, setDay] = useState(() => readersDay());
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout>;
        const arm = (): void => { timer = setTimeout(() => { setDay(readersDay()); arm(); }, 60_000 - (Date.now() % 60_000) + 50); };
        setDay(readersDay());
        arm();
        return () => clearTimeout(timer);
    }, []);
    return day;
}
