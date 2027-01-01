import { defineConfig } from 'vitest/config';

/** Three files for test/unrun-tests-1840.test.ts (Tynn #1840); one of them cannot start. Their names keep them out of Genie's own suite. */
export default defineConfig({ test: { include: ['*.case.ts'] } });
