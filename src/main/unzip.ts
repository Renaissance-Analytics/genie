import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import type { Entry, ZipFile } from 'yauzl';

/**
 * A VENDOR'S ZIP, UNPACKED (Tynn #752), once it is known to be theirs. A Linux machine need not have `unzip`, and its tar does not read one.
 * Files and folders only, each inside `into`, with what may be run still runnable. More than any such program holds is refused.
 */
const MOST_BYTES = 2 * 1024 ** 3;
const MOST_FILES = 100_000;

const opened = (archive: string): Promise<ZipFile> => new Promise((done, fail) => { yauzl.open(archive, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true }, (error, zip) => { if (error || !zip) fail(error ?? new Error('not a zip')); else done(zip); }); });
const reading = (zip: ZipFile, entry: Entry): Promise<NodeJS.ReadableStream> => new Promise((done, fail) => { zip.openReadStream(entry, (error, stream) => { if (error || !stream) fail(error ?? new Error('unreadable')); else done(stream); }); });

export async function unzip(archive: string, into: string): Promise<void> {
    const zip = await opened(archive);
    let bytes = 0, files = 0;
    const one = async (entry: Entry): Promise<void> => {
        const name = entry.fileName, folder = name.endsWith('/'), mode = entry.externalFileAttributes >>> 16, type = mode & 0o170000;
        if (type !== 0 && type !== (folder ? 0o040000 : 0o100000)) throw new Error(`${name} is neither a file nor a folder`);
        const to = join(into, name), from = relative(into, to);
        if (from === '..' || from.startsWith(`..${sep}`)) throw new Error(`${name} is outside its folder`);
        files += 1;
        bytes += entry.uncompressedSize;
        if (files > MOST_FILES || bytes > MOST_BYTES) throw new Error('it holds more than it should');
        if (folder) { await mkdir(to, { recursive: true }); return; }
        await mkdir(dirname(to), { recursive: true });
        await pipeline(await reading(zip, entry), createWriteStream(to, { flags: 'wx', mode: (mode & 0o111) !== 0 ? 0o755 : 0o644 }));
    };
    try {
        await new Promise<void>((done, fail) => {
            zip.on('error', fail);
            zip.once('end', () => { done(); });
            zip.on('entry', (entry: Entry) => { one(entry).then(() => { zip.readEntry(); }, fail); });
            zip.readEntry();
        });
    } finally { zip.close(); }
}
