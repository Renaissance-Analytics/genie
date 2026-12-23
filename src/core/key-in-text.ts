/**
 * WHETHER SOME TEXT MAY HOLD A KEY (Tynn #1182, #1186). A permission rule or a hook can be a whole command line, with a password typed
 * into it. This errs towards yes: what it catches stays with the main account, and the person is told. Two ways to see one: what keys
 * and their names look like anywhere, and the options that take a password in the programs people type them for (`curl -u me:pw`,
 * `mysql -pSECRET`), where nothing in the text itself looks like a key. A variable, a wildcard or an empty value holds none.
 */
const WORD = '[-_A-Za-z0-9]{8,}', PLAIN = '[A-Za-z0-9]{8,}';
/**
 * How keys start, each with what follows it, as parts of a pattern. secret-scan.ts has a rule for each of these; its test keeps the two
 * together. The later ones with the mark they are written with: `npm-check-updates` is a program.
 */
export const KEY_STARTS: Readonly<Record<string, string>> = {
    ghp: WORD, gho: WORD, ghu: WORD, ghs: WORD, ghr: WORD, github_pat: WORD, glpat: WORD, 'xox[abeoprs]': WORD, AKIA: WORD, ASIA: WORD, AIza: WORD, 'ya29\\.?': WORD, eyJ: WORD,
    'sk[-_]': WORD, 'pk[-_]': WORD, 'rk[-_]': WORD, whsec_: PLAIN, npm_: PLAIN, hf_: PLAIN, gpk_: PLAIN, rpk_: PLAIN, 'hv[sb]\\.': '\\w{8,}',
};
const KEYISH: readonly RegExp[] = [
    new RegExp(`\\b(${Object.entries(KEY_STARTS).map(([start, rest]) => start + rest).join('|')})`),
    /\b(bearer|basic)\s+\S{6,}/i,
    /(token|secret|passw(or)?d|pwd|api[-_ ]?key|access[-_ ]?key|private[-_ ]?key|credential|authorization)["']?\s*[=:]\s*["']?(?!\$[\w{(])[^\s"'*)]{3,}/i,
    /(?<!--no)--?(token|password|passwd|pass|secret|api-?key|key)[ =]["']?(?!\$[\w{(])[^\s"'*)-]{3,}/i,
    // In an address: a password after a name or none, or a token as the name.
    /:\/\/([^/\s:@]*:[^/\s@]+|[^/\s:@]{16,})@/,
    // A long run of letters and digits together: what most keys look like, and no word or path part does.
    /(?=[A-Za-z0-9+=]*[0-9])(?=[A-Za-z0-9+=]*[A-Za-z])[A-Za-z0-9+=]{32,}/,
];

/** Stands for a `$` in single quotes or after a backslash: a character of the value, not a variable. */
const PLAIN_DOLLAR = '\u0001';
interface Command { readonly words: readonly string[]; /** Its input is what the command before it prints. */ readonly piped: boolean }

/** A command line as commands of words, quotes taken off. What it cannot close, it takes as one word to the end. */
function commandsOf(line: string): Command[] {
    const out: Command[] = [];
    let words: string[] = [], word = '', open = false, quote = '', piped = false;
    const endWord = () => { if (open) words.push(word); word = ''; open = false; };
    const endCommand = (byPipe: boolean) => { endWord(); if (words.length > 0) out.push({ words, piped }); words = []; piped = byPipe; };
    for (let i = 0; i < line.length; i++) {
        const c = line[i]!;
        if (c === '\\' && quote !== "'" && i + 1 < line.length && '"\'\\ $`'.includes(line[i + 1]!)) { i++; word += line[i] === '$' ? PLAIN_DOLLAR : line[i]!; open = true; }
        else if (quote !== '') { if (c === quote) quote = ''; else word += c === '$' && quote === "'" ? PLAIN_DOLLAR : c; }
        else if (c === '"' || c === "'") { quote = c; open = true; }
        else if (c === ' ' || c === '\t' || c === '\r') endWord();
        else if ('|;&()`\n'.includes(c)) endCommand(c === '|' && line[i + 1] !== '|' && line[i - 1] !== '|');
        else { word += c; open = true; }
    }
    endCommand(false);
    return out;
}

/** Whether `v` is a value typed out: not nothing, a wildcard, a variable or a `<placeholder>`. */
const real = (v: string | undefined): boolean => v !== undefined && !/^(-|\*+|\$(\w+(:\w+)?|\{\w+(:\w+)?\})?|%\w+%|<[^<>]*>)?$/.test(v);
/** The same for a value in a word of its own, where one that starts with `-` is the next option. */
const next = (v: string | undefined): boolean => real(v) && !v!.startsWith('-');
/** `name:password`, with the password typed out. */
const pair = (v: string, by = ':'): boolean => { const i = v.indexOf(by); return i >= 0 && real(v.slice(i + 1)); };

type Values = ReadonlyArray<{ readonly value: string; readonly own: boolean }>;
/** What the short options in `wanted` are given: `-p x`, `-px`, and `-sSp x` among others. `taking`: every short option with a value. */
function shorts(args: readonly string[], wanted: string, taking: string): Values {
    const out: Array<{ value: string; own: boolean }> = [];
    args.forEach((arg, at) => {
        if (!/^-[^-]/.test(arg)) return;
        for (let i = 1; i < arg.length; i++) {
            const letter = arg[i]!, isWanted = wanted.includes(letter);
            if (!isWanted && !taking.includes(letter)) continue;
            if (isWanted) { const rest = arg.slice(i + 1); if (rest !== '') out.push({ value: rest.replace(/^=/, ''), own: false }); else if (args[at + 1] !== undefined) out.push({ value: args[at + 1]!, own: true }); }
            return;
        }
    });
    return out;
}
const typed = (values: Values): boolean => values.some((v) => (v.own ? next(v.value) : real(v.value)));
const after = (args: readonly string[], option: RegExp): boolean => args.some((a, i) => option.test(a) && next(args[i + 1]));
const stuck = (args: readonly string[], option: RegExp): boolean => args.some((a) => real(option.exec(a)?.[1]));

/** Programs whose password option is not one the general forms below know, and how each takes it. */
const PROGRAMS: ReadonlyArray<readonly [RegExp, (args: readonly string[]) => boolean]> = [
    [/^curl$/, (args) => {
        const taking = 'AbcCdDeEFhHKmoPQrtTuUwxXyYz', of = (letter: string, long: RegExp) => [
            ...shorts(args, letter, taking).map((v) => v.value), ...args.flatMap((a, i) => (long.test(a) ? [a.includes('=') ? a.slice(a.indexOf('=') + 1) : args[i + 1] ?? ''] : []))];
        return of('u', /^--user(=|$)/).some((v) => pair(v)) || of('U', /^--proxy-user(=|$)/).some((v) => pair(v)) || of('b', /^--cookie$/).some((v) => pair(v, '='))
            || of('H', /^--(proxy-)?header$/).some((v) => /^\s*cookie\s*:/i.test(v) && v.slice(v.indexOf(':') + 1).split(';').some((c) => pair(c.trim(), '=')))
            // A certificate's own password; a Windows path has a colon too.
            || of('E', /^--(proxy-)?cert$/).some((v) => pair(v.replace(/^[A-Za-z]:(?=[\\/])/, '')))
            || of('x', /^--(proxy|preproxy)$/).some((v) => /^[^/\s:@]+:[^/\s@]+@/.test(v) && pair(v.slice(0, v.indexOf('@')))) || after(args, /^--oauth2-bearer$/);
    }],
    // Only joined on: `-p app` asks for the password and names a database.
    [/^(mysql|mariadb)[\w-]*$/, (args) => shorts(args, 'p', 'uhPDSe').some((v) => !v.own && real(v.value))],
    [/^mycli$/, (args) => typed(shorts(args, 'p', 'uhPDSe'))],
    [/^(7z|7za|7zz|7zr|rar|unrar)$/, (args) => stuck(args, /^-h?p(.+)$/)],
    [/^sshpass$/, (args) => {
        // Its own options only: what follows them is the command it runs, `ssh -p 22` for one.
        for (let i = 0; i < args.length && args[i]!.startsWith('-'); i++) {
            if (args[i]!.startsWith('-p')) return args[i] === '-p' ? real(args[i + 1]) : real(args[i]!.slice(2));
            if (/^-[fdP]$/.test(args[i]!)) i++;
        }
        return false;
    }],
    [/^redis-cli$/, (args) => typed(shorts(args, 'a', 'hpsurnidD'))],
    [/^mongo(sh|dump|restore|export|import|stat|top|files)?$/, (args) => typed(shorts(args, 'p', 'uhdcoq'))],
    [/^(sqlcmd|bcp|osql|isql)$/, (args) => typed(shorts(args, 'P', 'SUdQqiobtrf'))],
    [/^ldap[a-z]+$/, (args) => typed(shorts(args, 'w', 'DHbsfpyYUXRlzOS'))],
    [/^(zip|unzip)$/, (args) => typed(shorts(args, 'P', 'bdntxi'))],
    [/^(plink|pscp|psftp|putty)$/, (args) => after(args, /^-pw$/)],
    [/^(docker|podman|nerdctl|buildah|skopeo|crane|oras|helm|oc|az)$/, (args) => args.includes('login') && typed(shorts(args.slice(args.indexOf('login')), 'p', 'ut'))],
    [/^(https?|xhs?)$/, (args) => shorts(args, 'a', 'Aobs').some((v) => pair(v.value)) || (args.some((a) => /^(-A|--auth-type=?)?bearer$/i.test(a)) && typed(shorts(args, 'a', 'Aobs')))],
    [/^(smbclient|rpcclient|smbget|winexe)$/, (args) => shorts(args, 'U', 'cWpIDTN').some((v) => pair(v.value, '%'))],
    [/^lftp$/, (args) => shorts(args, 'u', 'epcf').some((v) => pair(v.value, ','))],
    [/^openssl$/, (args) => after(args, /^-(k|K|hmac)$/) || args.some((a) => real(/^pass:(.*)$/.exec(a)?.[1]))],
    [/^(keytool|jarsigner)$/, (args) => after(args, /^-\w*pass$/i)],
    [/^(psexec|pskill|pslist|psservice)(64)?$/, (args) => after(args, /^-p$/i)],
    [/^winrs$/, (args) => stuck(args, /^[-/]p(?:assword)?:(.+)$/i)],
    [/^(xfreerdp|wlfreerdp|sdl-freerdp)\d?$/, (args) => stuck(args, /^\/p:(.+)$/i)],
    [/^net1?$/, (args) => {
        const named = args.slice(1).filter((a) => !/^[/\\]|^([A-Za-z]:|\*)$/.test(a));
        return /^use$/i.test(args[0] ?? '') ? named.some(real) : /^user$/i.test(args[0] ?? '') && real(named[1]);
    }],
    [/^schtasks$/, (args) => after(args, /^\/rp$/i)],
    [/^gh$/, (args) => args.includes('secret') && args.includes('set') && (typed(shorts(args, 'b', 'aefoRru')) || stuck(args, /^--body=(.+)$/) || after(args, /^--body$/))],
    [/^htpasswd$/, (args) => {
        const letters = args.filter((a) => /^-[^-]/.test(a)).join(''), named = args.filter((a) => !a.startsWith('-'));
        return letters.includes('b') && named.length >= (letters.includes('n') ? 2 : 3) && real(named.at(-1));
    }],
    [/^ssh-keygen$/, (args) => typed(shorts(args, 'NP', 'bCfFtmOsnIVz'))],
    [/^mosquitto_\w+$/, (args) => typed(shorts(args, 'P', 'uhtmpiqfklL'))],
    [/^ipmitool$/, (args) => typed(shorts(args, 'P', 'IHUpL'))],
    [/^snmp\w+$/, (args) => typed(shorts(args, 'AXc', 'vualxnetrmMO'))],
    [/^composer(\.phar)?$/, (args) => {
        // A name and a password for a host, or a token alone; with neither it prints or removes the setting.
        const at = args.findIndex((a) => /^(http-basic|bearer|gitlab-token)\../.test(a)), given = args.slice(at + 1).filter((a) => !a.startsWith('-'));
        return at > 0 && args.slice(0, at).includes('config') && real(given[args[at]!.startsWith('http-basic') ? 1 : 0]);
    }],
    [/^convertto-securestring$/, (args) => args.some((a) => /^-AsPlainText$/i.test(a)) && args.some(next)],
];
const programOf = (word: string): string => word.slice(Math.max(word.lastIndexOf('/'), word.lastIndexOf('\\')) + 1).toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
/** An option whose value is a name of the person's: `docker run --name mongo -p 80:80` starts no `mongo`. */
const NAMES = /^--(name|network|network-alias|hostname|link|service|label)$/;

/** `--db-password x`, `--password=x`, `-password x`, whatever the program; without a mark between, only the names that are known. */
const PASSWORD_OPTION = /^--?(?:[\w-]*(?:password|passwd|passphrase)|(?:[a-z\d]+-)*(?:token|pass|secret|pwd|api-?key|auth-?key)|db_?pass|user_pass)(?:=(.*))?$/i;
/** `DB_PASS=x`, `$env:DB_PASS=x`. */
const PASSWORD_VARIABLE = /^(?:\$env:)?(?:\w*(?:password|passwd|passphrase|token|secret|pwd|api_?key|access_?key|secret_?key)|(?:\w*_)?pass)=(.*)$/i;
const PASSWORD_SETTING = /(?:^|[._:/])_?(?:password|passwd|passphrase|secret|token|auth_?token|(?:aws_)?(?:secret_access_key|session_token)|api_?key)$/i;
/** A statement about who may sign in to a database, and the password in it. Only together: either alone is in ordinary text too. */
const SIGN_IN = /\b(?:create|alter)\s+(?:or\s+replace\s+)?(?:user|role|login|group)\b|\bset\s+password\b|\bgrant\b(?=[\s\S]*\bto\b)/i;
const ITS_PASSWORD = /\b(?:identified\s+(?:with\s+\S+\s+)?by|password)\s*[=(]?\s*(?:password\s*\(\s*)?n?(['"])([\s\S]*?)\1/gi;
function sqlHoldsKey(text: string): boolean {
    const at = text.search(SIGN_IN);
    return at >= 0 && [...text.slice(at).matchAll(ITS_PASSWORD)].some((m) => real(m[2]));
}
/** Lines that are typed into a command (`<<EOF`): no quotes are taken off in them. */
const TYPED_IN = /(?<!<)<<-?\s*['"\\]?[A-Za-z_]/;
/** A value read from somewhere else, not typed here. */
const ELSEWHERE = /^(env|file|fd):|^(stdin|prompt)$/i;
/** A command that reads a password from what is printed into it. */
const readsPassword = (words: readonly string[]): boolean => {
    const programs = words.map(programOf);
    return programs.includes('chpasswd') || words.some((w) => /^--(password-stdin|pass-stdin|with-token|stdin)$/.test(w))
        || (programs.includes('sudo') && words.some((w) => /^-[A-Za-z]*S[A-Za-z]*$/.test(w))) || (words.includes('secret') && words.some((w) => /^(set|put|create)$/.test(w)));
};

function commandHoldsKey({ words, piped }: Command, before: Command | undefined): boolean {
    for (const [i, word] of words.entries()) {
        const option = PASSWORD_OPTION.exec(word);
        if (option && !/^--?no-/i.test(word)) { const v = option[1] ?? words[i + 1]; if ((option[1] === undefined ? next(v) : real(v)) && !ELSEWHERE.test(v!)) return true; }
        // `X=1` here, or `$env:X = 1` as PowerShell is written.
        const variable = PASSWORD_VARIABLE.exec(words[i + 1] === '=' ? `${word}=${words[i + 2] ?? ''}` : word);
        if (variable && real(variable[1])) return true;
        if (/^--[\w-]*creds=./.test(word) ? pair(word.slice(word.indexOf('=') + 1)) : /^--[\w-]*creds$/.test(word) && pair(words[i + 1] ?? '')) return true;
        if (/^\/(pass|password|rp):/i.test(word) && real(word.slice(word.indexOf(':') + 1))) return true;
        if (PASSWORD_SETTING.test(word) && next(words[i + 1]) && words[i + 1] !== '=' && words.slice(0, i).some((w) => w === 'set' || w === 'config')) return true;
        if (i > 0 && NAMES.test(words[i - 1]!)) continue;
        const name = programOf(word), program = PROGRAMS.find(([of]) => of.test(name));
        if (program?.[1](words.slice(i + 1))) return true;
    }
    if (!readsPassword(words)) return false;
    const given = words.findIndex((w) => w.startsWith('<<<')), printed = piped && before && /^(echo|printf|write-output)$/.test(programOf(before.words[0]!)) ? before.words.slice(1) : [];
    return [...printed, ...(given < 0 ? [] : [words[given]!.slice(3) || words[given + 1] || ''])].some((v) => next(v) && !/^%[^%]*$/.test(v) && !/\$[\w{]/.test(v));
}

/** `depth`: a word can be a command line itself (`bash -c "…"`, `ssh host '…'`). */
function lineHoldsKey(line: string, depth = 0): boolean {
    const commands = commandsOf(line);
    return commands.some((command, i) => commandHoldsKey(command, commands[i - 1]) || (depth < 4 && command.words.some((w) => /\s/.test(w) && (sqlHoldsKey(w) || lineHoldsKey(w.replaceAll(PLAIN_DOLLAR, '$'), depth + 1)))));
}

/** What a rule names, out of its tool and without the `:*` that means "and whatever follows". */
const withoutTool = (text: string): string => (/^\w+\(([\s\S]*)\)$/.exec(text)?.[1] ?? text).replace(/:\*$/, '');
/** Twice the longest rule that is passed on: a longer hook is a program written on one line, which nobody can check. */
const LONGEST = 8_000;
export const mayHoldKey = (text: string): boolean => text.length > LONGEST || KEYISH.some((r) => r.test(text)) || lineHoldsKey(withoutTool(text)) || (TYPED_IN.test(text) && sqlHoldsKey(text.slice(text.search(TYPED_IN))));
