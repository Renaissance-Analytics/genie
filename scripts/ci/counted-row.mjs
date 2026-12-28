#!/usr/bin/env node
/** Runs a row's script (Tynn #1283). The counting comes with the next commit. */
import { spawnSync } from 'node:child_process';
const [, command, ...args] = process.argv.slice(2);
process.exit(spawnSync(command, args, { stdio: 'inherit' }).status ?? 1);
