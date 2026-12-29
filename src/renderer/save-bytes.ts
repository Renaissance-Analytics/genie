/** Save bytes as a download (Genie 1's attachment download: a Blob and `<a download>`, path-stripped name). Nothing opens them. */
export function saveBytes(name: string, pieces: readonly Uint8Array[]): void {
    const url = URL.createObjectURL(new Blob([...pieces] as BlobPart[]));
    const a = document.createElement('a');
    a.href = url;
    a.download = name.split(/[\\/]/).pop() || 'attachment';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export const bytesOf = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
