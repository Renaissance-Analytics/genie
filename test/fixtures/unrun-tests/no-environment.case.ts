// @vitest-environment of-no-package
import { expect, it } from 'vitest';

it('never runs: its environment is not there', () => { expect(1).toBe(1); });
