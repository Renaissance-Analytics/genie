import { afterEach, expect } from 'vitest';
import { stopProviders, takeRefused } from './helpers/no-provider.js';

/** EVERY TEST FILE RUNS UNDER THIS (vite.config.ts): a call to a real provider goes nowhere, and fails the test it lands on, also when its error was swallowed. */
stopProviders();
afterEach(() => { expect(takeRefused(), 'this test asked a real provider; give it a stand-in').toEqual([]); });
