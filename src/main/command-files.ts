import type { SkillPlaces } from './skill-steps.js';

/** Shapes only (Tynn #1192). */
export const COMMAND_FILE_WORDS = 'Claude Code takes commands from this file.';
export interface CommandFilePlaces extends SkillPlaces { readonly home: string }
export function partsOf(path: string, _platform: string = process.platform): string[] { return [path]; }
export async function takesCommands(_path: string, _places: CommandFilePlaces, _later = false): Promise<boolean> { return false; }
