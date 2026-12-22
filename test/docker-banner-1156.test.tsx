import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DockerView } from '../src/core/docker-keeper.js';
import type { ServiceInstance } from '../src/core/services.js';
import { HostingSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { markupText } from './helpers/markup-text.js';

/** THE SERVICES TAB WHILE DOCKER IS DOWN OR COMING UP (Tynn #1156): what is happening, and the one thing to press. */
const pg: ServiceInstance = { id: 'svc_pg', engine: 'postgres', version: '17', scope: { kind: 'dedicated', workspaceId: 'w' }, publishedPort: 54301, credentials: {}, active: true };
const render = (docker: DockerView | null) => renderToStaticMarkup(<HostingSurface data={{ ...EMPTY_FEATURES, hosting: { sites: [], processes: [], adding: null, frontDoor: { running: false, reason: 'off' } }, services: { instances: [{ instance: pg, status: 'docker-not-running', note: 'start Docker Desktop and try again' }], adding: null, ...(docker ? { docker } : {}) } }} onAction={() => {}} onNavigate={() => {}} tab="services" workspaces={[{ id: 'w', path: '/w' }]} />);

describe('the Docker line on the Services tab', () => {
    it('starting: says so with the time so far and a bar, and offers no second Start', () => {
        const html = render({ state: 'starting', since: Date.now() - 14_000 });
        expect(html).toContain('data-services-docker="starting"');
        expect(markupText(html)).toMatch(/Starting Docker/);
        expect(html).toContain('data-docker-elapsed');
        expect(html).toMatch(/role="progressbar"/);
        expect(html).not.toContain('data-action="services-start-docker"');
        expect(markupText(html)).not.toContain('start Docker Desktop and try again');
    });
    it('down and startable: the reason and Start Docker', () => {
        const html = render({ state: 'down', why: 'failed', canStart: true, reason: 'it did not answer within 5 minutes' });
        expect(html).toContain('data-action="services-start-docker"');
        expect(markupText(html)).toContain('it did not answer within 5 minutes');
    });
    it('closed by the person: said plainly, with Start Docker', () => {
        const html = render({ state: 'down', why: 'quit', canStart: true, reason: 'r' });
        expect(markupText(html)).toMatch(/Docker was closed, so Genie leaves it closed/);
        expect(html).toContain('data-action="services-start-docker"');
    });
    it('CONTROL: not startable here, or nothing known: the Toolchain door as before, and no Start Docker', () => {
        for (const d of [null, { state: 'down', why: 'down', canStart: false, reason: 'r' } as const]) {
            const html = render(d);
            expect(html).toContain('data-action="services-open-docker"');
            expect(markupText(html)).toContain('start Docker Desktop and try again');
            expect(html).not.toContain('data-action="services-start-docker"');
        }
    });
});
