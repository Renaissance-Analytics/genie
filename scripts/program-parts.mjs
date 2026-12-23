/** STUBS (Tynn #1224): what main does, which is to list neither Caddy's Go modules nor the Rust standard library. */
export const CADDY_MODULES = 'scripts/caddy-modules.json';
export const IN_CADDY = 'in Caddy';
export const IN_RUST = 'in the Rust standard library';
export const goModulesIn = () => ({ go: '', modules: [] });
export const rustIn = () => [];
export const namedIn = (notices) => new Set(notices.split('\n').map((l) => /^(\S+ \S+): /.exec(l)?.[1]).filter(Boolean));
export const leftOut = ({ notices, modules = [] }) => modules.filter((m) => !namedIn(notices).has(m));
export const readCaddyModules = () => ({ caddy: '', parts: [], texts: {} });
export const caddyParts = () => [];
export const caddyProblems = () => [];
export const rustParts = () => [];
export const rustPartsOf = () => [];
