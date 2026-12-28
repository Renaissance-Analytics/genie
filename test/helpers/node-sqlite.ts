/**
 * node:sqlite for a test with a page (happy-dom, jsdom): Vite takes such a file for a browser's and refuses the module, which this Node
 * does not name among its built-in ones. The same module, asked of Node itself (vite.config.ts).
 */
export const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
