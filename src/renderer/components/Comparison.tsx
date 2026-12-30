import { FancyDiff } from '@particle-academy/fancy-diff';
import type { ComponentProps } from 'react';
import { useWindowLook } from '../window-look.js';

/** TWO TEXTS COMPARED, to look at: in the window's look. Told nothing, the package goes dark when either Genie or the computer is (Tynn #1548). */
export function Comparison({ source }: { source: ComponentProps<typeof FancyDiff>['source'] }) {
    return <FancyDiff theme={useWindowLook()} source={source} variant="compare" mode="inline" />;
}
