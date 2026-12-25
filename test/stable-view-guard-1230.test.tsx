import type { ComponentType, ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { AgentViewProps } from '../src/renderer/components/AgentView.js';
import type { ChatFlyoutProps } from '../src/renderer/components/ChatFlyout.js';
import { stableView, type DrawnByAFunction } from '../src/renderer/stable-view.js';

/**
 * A VIEW IN `stableView` IS HANDED DATA, NEVER A FUNCTION THAT DRAWS (Tynn #1230): the wrapper hands every function on as one that
 * never changes, so what it draws is an old drawing or none. The typecheck decides, at each `stableView(…)` there is or will be.
 */
describe('a prop that draws is named by the typecheck', () => {
    it('as a function, an optional one, a component, or a member of an object', () => {
        expectTypeOf<DrawnByAFunction<{ bar: (end: ReactNode) => ReactNode; rows: readonly string[] }>>().toEqualTypeOf<'bar'>();
        expectTypeOf<DrawnByAFunction<{ bar?: ((end: ReactNode) => ReactElement | null) | undefined }>>().toEqualTypeOf<'bar'>();
        expectTypeOf<DrawnByAFunction<{ icon: () => ReactElement }>>().toEqualTypeOf<'icon'>();
        expectTypeOf<DrawnByAFunction<{ slots?: { head: () => ReactNode; onClose: () => void } }>>().toEqualTypeOf<'slots'>();
    });

    it('CONTROL: handlers, questions, lists and a drawing handed over as it is are not', () => {
        expectTypeOf<DrawnByAFunction<{ onOpen: (id: string) => void; now: () => number; ask: () => Promise<unknown>; label?: () => string; head: ReactElement; rows: readonly string[]; ops: { onStop: () => void; count: number } }>>().toEqualTypeOf<never>();
    });

    it('a handler whose answer is handed on is none; one that may answer with anything at all is', () => {
        expectTypeOf<DrawnByAFunction<{ onStop: (id: string) => unknown; ops: { onRetry?: () => unknown } }>>().toEqualTypeOf<never>();
        expectTypeOf<DrawnByAFunction<{ bar: () => ReturnType<typeof JSON.parse> }>>().toEqualTypeOf<'bar'>();
    });

    it('the views that are wrapped have none', () => {
        expectTypeOf<DrawnByAFunction<AgentViewProps>>().toEqualTypeOf<never>();
        expectTypeOf<DrawnByAFunction<ChatFlyoutProps>>().toEqualTypeOf<never>();
    });

    it('so such a view cannot be wrapped: its name is no longer taken as one', () => {
        type NameFor<P extends object> = Parameters<typeof stableView<P>>[1];
        expectTypeOf<string>().not.toExtend<NameFor<{ bar: () => ReactNode }>>();
        expectTypeOf<string>().toExtend<NameFor<{ onOpen: () => void }>>();
        const Plain: ComponentType<{ word: string }> = ({ word }) => <p>{word}</p>;
        const View = stableView(Plain, 'Plain');
        expect(renderToStaticMarkup(<View word="here" />)).toBe('<p>here</p>');
    });
});
