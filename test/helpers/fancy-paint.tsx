import { Button } from '@particle-academy/react-fancy';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/** The classes of a tag that paint: backgrounds, text colours and borders, at any state or look; sizes are left out. */
export const paintOf = (tag: string): string[] => (tag.match(/class="([^"]*)"/)?.[1] ?? '').split(/[ ]+/)
    .filter((c) => /^(?:[a-z-]+:)*(?:bg|text|border)-/.test(c) && !/text-(?:[[][0-9]|xs|sm|base|left|center)/.test(c)).sort();

/** What Fancy's Button paints itself with in one of its own colours. */
export const fancyPaint = (color: ComponentProps<typeof Button>['color'], size: 'xs' | 'sm'): string[] => paintOf(renderToStaticMarkup(<Button {...(color === undefined ? {} : { color })} size={size}>a</Button>));
