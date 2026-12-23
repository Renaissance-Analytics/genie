import type { DriverEvents } from '../core/session.js';

export interface SkillPlaces { readonly cwd: string; readonly configDir: string; readonly pluginDirs?: readonly string[]; readonly since: number; readonly managedDir?: string }
export interface SkillSteps { readonly steps: readonly string[]; readonly unsure: string | null }
export const SKILL_STEP_WORDS = { unread: 'unread', changed: 'changed', hooks: 'hooks' } as const;
export async function skillSteps(_name: string, _args: string, _places: SkillPlaces): Promise<SkillSteps> { return { steps: [], unsure: 'not built' }; }
export function withSkillSteps(events: DriverEvents, _places: SkillPlaces): DriverEvents { return events; }
