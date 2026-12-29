/** A command-line program that stands in for a real one, as it is installed on this system: for the rows that need a CLI to be there. Not a row itself. */
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const WIN = process.platform === 'win32';
/** npm's shim, which runs a script beside it with Node. */
export const shim = (script) => `@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${script}" %*\r\n`;
/** `name` in `dir`, a program that runs this JavaScript. */
export function program(dir, name, js) {
    mkdirSync(dir, { recursive: true });
    if (!WIN) { writeFileSync(join(dir, name), `#!${process.execPath}\n${js}\n`); chmodSync(join(dir, name), 0o755); return; }
    writeFileSync(join(dir, `${name}-program.js`), js);
    writeFileSync(join(dir, `${name}.cmd`), shim(`${name}-program.js`));
}
