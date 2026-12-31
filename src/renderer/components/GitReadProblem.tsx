import { HostButton } from './HostButton.js';

/** A git read that failed, and the way to try it again: never an empty list that reads as "nothing changed". `of`: whose it is. */
export function GitReadProblem({ reason, of, onRetry }: { reason: string; of?: string | undefined; onRetry: () => unknown }) {
    return (
        <div data-git-read-problem role="alert" className="flex items-center gap-2 px-3 py-1.5 text-sm text-[var(--danger)]">
            <span>{reason}</span>
            <HostButton action="files.read-git" of={of} type="button" size="xs" icon="rotate-ccw" data-git-read-retry="" run={onRetry}>Retry</HostButton>
        </div>
    );
}
