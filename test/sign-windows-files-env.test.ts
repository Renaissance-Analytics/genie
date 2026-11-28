import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Round tracks-v2026.11.28-1 (run 46193419781): "sign the launcher" runs in pwsh 7, and the script's powershell.exe (5.1)
 * child inherited pwsh's PSModulePath, so 5.1 could not autoload PowerShellGet: Install-Module / Install-PackageProvider
 * were CommandNotFound (CouldNotAutoloadMatchingModule) and nothing was signed. The child gets its own default module path.
 */
describe('sign-windows-files.mjs: Windows PowerShell gets its own module path', () => {
    const src = readFileSync('scripts/sign-windows-files.mjs', 'utf8');
    it('spawns powershell.exe with PSModulePath removed from the inherited environment', () => {
        expect(src).toMatch(/spawnSync\('powershell\.exe', \[[^\]]*\], \{ stdio: 'inherit', env: psEnv \}\)/);
        expect(src).toMatch(/const psEnv = \{ \.\.\.process\.env \};\s*delete psEnv\.PSModulePath;/);
    });
});
