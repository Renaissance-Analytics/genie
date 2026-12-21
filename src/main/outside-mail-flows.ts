import { outsideMailOf, type OutsideCandidate, type OutsideMailProps } from '../core/outside-comms.js';

/**
 * OUTSIDE MAIL STARTS FLOWS (Tynn #1111), as genie-host wires it: a message another workstation's agent sent an agent here
 * (it carries its `origin`) is offered to the armed flows. Mail from here has none, a flow's own included, and starts
 * nothing. The inbox announces each message once, a station's repeat never. Answers what takes the wiring away.
 */
export function startFlowsOnOutsideMail(ports: {
    readonly inbox: { onSend(listener: (to: string, message: OutsideCandidate) => void): () => void };
    readonly agent: (id: string) => { readonly name: string; readonly workspaceId: string } | null | undefined;
    readonly scheduler: { outsideMail(mail: OutsideMailProps): boolean };
}): () => void {
    return ports.inbox.onSend((_to, message) => {
        const agent = ports.agent(message.to);
        const mail = outsideMailOf(message, agent ? { name: agent.name, workspaceId: agent.workspaceId } : null);
        if (mail) ports.scheduler.outsideMail(mail);
    });
}
