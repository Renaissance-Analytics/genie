import { describe, expect, it } from 'vitest';
import { rendererSources } from './helpers/button-colours-scan.js';
import { badTriggers } from './helpers/trigger-scan.js';

/** A TRIGGER HOLDS ONE CONTROL (Tynn #1285): otherwise Fancy puts a button without a name around what it holds. */
const scan = (source: string) => badTriggers(new Map([['a.tsx', source]])).map((h) => h.why);

describe('a trigger', () => {
    it('holds one control, everywhere in the app', () => {
        expect(badTriggers(rendererSources()).map((h) => `${h.file}:${h.line} ${h.why}`)).toEqual([]);
    });
    it('CONTROL: the app has triggers', () => {
        expect([...rendererSources().values()].join('').match(/<(?:Popover|Dropdown)[.]Trigger/g)!.length).toBeGreaterThan(15);
    });
});

describe('what the scan sees', () => {
    it.each([
        ['nothing in it', '<Popover.Trigger></Popover.Trigger>', 'holds 0'],
        ['two in it', '<Popover.Trigger><Button>a</Button><Button>b</Button></Popover.Trigger>', 'holds 2'],
        ['two in one box', '<Popover.Trigger><span><Button>a</Button><Button>b</Button></span></Popover.Trigger>', '<span> is no control'],
        ['a box in one of two cases', 'const open = <Button>a</Button>; const x = <Popover.Trigger>{both ? <span>{open}</span> : open}</Popover.Trigger>;', '<span> is no control'],
        ['words', '<Dropdown.Trigger>More</Dropdown.Trigger>', 'JSXText may be none, or several'],
        ['what is handed in', 'const F = ({ children }) => <Popover.Trigger>{children}</Popover.Trigger>;', '{children} may be anything'],
        ['what a function draws', '<Popover.Trigger>{draw({ busy })}</Popover.Trigger>', 'CallExpression may be none, or several'],
        ['a component nobody knows', '<Popover.Trigger><Both /></Popover.Trigger>', '<Both> is no control'],
        ['a tooltip around a box', '<Popover.Trigger><Tooltip content="a"><span>b</span></Tooltip></Popover.Trigger>', '<span> is no control'],
    ])('%s', (_name, source, why) => { expect(scan(source)).toEqual([why]); });

    it.each([
        ['a button', '<Dropdown.Trigger>\n  <Button>a</Button>\n</Dropdown.Trigger>'],
        ['a button in a tooltip', '<Popover.Trigger><Tooltip content="a"><Button>b</Button></Tooltip></Popover.Trigger>'],
        ['a constant', 'const open = <Button>a</Button>; const x = <Popover.Trigger>{open}</Popover.Trigger>;'],
        ['words the keyboard reaches', '<Popover.Trigger><span tabIndex={0}>a</span></Popover.Trigger>'],
        ['no trigger', '<span><Button>a</Button><Button>b</Button></span>'],
    ])('CONTROL: %s', (_name, source) => { expect(scan(source)).toEqual([]); });
});
