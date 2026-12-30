import { useSyncExternalStore } from 'react';
import { THEME_STORAGE_KEY, getThemePreference, resolveTheme, setThemePreference, subscribeTheme } from '@particle-academy/react-fancy';

/**
 * THE LOOK OF THE WINDOW, for what draws itself light or dark by its own `theme` (Tynn #1548): fancy-code's editor and viewer take the
 * computer's look when they are told "auto", and the window takes Genie's setting. Right from the first drawing, and again when it changes.
 */
export const useWindowLook = (): 'light' | 'dark' => useSyncExternalStore(subscribeTheme, () => resolveTheme(), () => 'light');

/**
 * A window without settings of its own (the question's, the doctor's) follows the look while it is open: Genie's window writes the choice
 * to the storage they share, and the browser tells every other window of that. Returns what ends it.
 */
export function followLook(): () => void {
    const changed = (event: StorageEvent): void => {
        // A cleared storage has no key. Set to what is stored already, it only draws this window again and tells nobody.
        if (event.key === null || event.key === THEME_STORAGE_KEY) setThemePreference(getThemePreference());
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
}
