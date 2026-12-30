/** A container's own environment, one NAME=value on a line. It may hold a password: it is never kept (src/core/typed-text.ts). */
export function ContainerEnvField({ env }: { readonly env: Readonly<Record<string, string>> }) {
    return <textarea name="env" rows={3} defaultValue={Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n')} className="rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] px-2 py-1 font-mono text-sm" />;
}
