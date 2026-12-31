import { Button, Icon, Input } from '@particle-academy/react-fancy';
import { settingLines } from '../../core/deploy-page.js';

/**
 * THE SETTINGS AND PASSWORDS A SERVICE READS (Tynn #883). Their values are secrets: they are in this form while it is open and in the one
 * call that sends it, and are kept nowhere else. A pasted settings file fills in one line for each of its own.
 */
export type Setting = readonly [name: string, value: string];
export function DeployVariables({ settings, onSettings, note, touch }: { settings: readonly Setting[]; onSettings: (settings: readonly Setting[]) => void; note: string | null; touch: boolean }) {
    const size = touch ? 'md' : 'sm', put = (i: number, one: Setting): void => onSettings(settings.map((s, at) => (at === i ? one : s)));
    /** One that is there already takes the newer value. */
    const paste = (i: number, text: string): boolean => {
        const lines = settingLines(text);
        if (lines.length === 0 || (lines.length === 1 && !text.includes('='))) return false;
        onSettings([...new Map([...settings.filter(([name], at) => at !== i && name !== ''), ...lines])]);
        return true;
    };
    return (
        <div data-deploy-settings="" className="flex flex-col gap-2">
            {settings.length === 0 ? null : <h4 className="text-[13px] font-medium">Settings and passwords</h4>}
            {settings.length === 0 || note === null ? null : <p className="flex items-start gap-2 text-[13px] text-[var(--fg-2)]"><Icon name="info" size="xs" className="mt-0.5 shrink-0" />{note}</p>}
            {settings.map(([name, value], i) => (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
                    <Input size={size} aria-label="Name of a setting" placeholder="NAME, or paste a .env file" autoComplete="off" spellCheck={false} value={name} onValueChange={(to) => put(i, [to, value])} onPaste={(e) => { if (paste(i, e.clipboardData.getData('text'))) e.preventDefault(); }} />
                    <Input size={size} type="password" aria-label="Value of a setting" placeholder="Value" autoComplete="off" value={value} onValueChange={(to) => put(i, [name, to])} />
                    <Button type="button" size={size} variant="ghost" icon="x" aria-label={`Leave out ${name || 'this setting'}`} onClick={() => onSettings(settings.filter((_, at) => at !== i))} />
                </div>
            ))}
            <div><Button type="button" size={size} variant="ghost" icon="plus" data-action="add-setting" onClick={() => onSettings([...settings, ['', '']])}>Add a setting</Button></div>
        </div>
    );
}
