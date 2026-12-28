#!/usr/bin/env node
/**
 * STAND-INS FOR `aws`, `gcloud` AND `az` (Tynn #752, scripts/cloud-accounts-cdp.mjs); test machines only, never in the suite. The first argument
 * says which one it is. Signing in prints what the real ones print with the words Genie asks them with, starts a program of its own, as they
 * do, and waits: for the file `<name>.in` beside this one (somebody finished on the page), or, for Google, for the code on its input.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url)), [name, ...args] = process.argv.slice(2), signedIn = join(HERE, `${name}.in`);
appendFileSync(join(HERE, 'cli-calls.jsonl'), `${JSON.stringify({ name, args })}\n`);
if (!args.includes('login')) {
    if (existsSync(signedIn)) process.exit(0);
    process.stderr.write('Nobody is signed in here.\n');
    process.exit(name === 'aws' ? 255 : 1);
}
const helper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'ignore' });
writeFileSync(join(HERE, 'sign-in-pids.json'), JSON.stringify([process.pid, helper.pid]));
const done = () => { writeFileSync(signedIn, ''); helper.kill(); process.exit(0); };
if (name === 'gcloud') {
    process.stderr.write('Go to the following link in your browser, and complete the sign-in prompts:\n\n    https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=made-up&state=made-up\n\nOnce finished, enter the verification code provided in your browser: ');
    process.stdin.setEncoding('utf8').on('data', (code) => { appendFileSync(join(HERE, 'codes.txt'), code); done(); });
} else {
    if (name === 'aws') process.stdout.write('Browser will not be automatically opened.\nPlease visit the following URL:\n\nhttps://example.awsapps.com/start/#/device\n\nThen enter the code:\n\nBCDF-GHJK\n\nAlternatively, you may visit the following URL which will autofill the code upon loading:\nhttps://example.awsapps.com/start/#/device?user_code=BCDF-GHJK\n');
    else process.stderr.write('To sign in, use a web browser to open the page https://microsoft.com/devicelogin and enter the code BCDFGHJKL to authenticate.\n');
    setInterval(() => { if (existsSync(signedIn)) done(); }, 200);
}
