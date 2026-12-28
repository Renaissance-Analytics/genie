import { stillCalled } from '../core/agent-folder.js';
import { outsideMailOf, outsideSender, type OutsideCandidate, type OutsideFormerly, type OutsideMailProps } from '../core/outside-comms.js';

/**
 * OUTSIDE MAIL STARTS FLOWS (Tynn #1111), as genie-host wires it: a message another workstation's agent sent an agent here
 * (it carries its `origin`) is offered to the armed flows. Mail from here has none, a flow's own included, and starts
 * nothing. A flow that waits for either of the two under an old name is offered it too (Tynn #1277): the recipient's are
 * this Genie's to know, the sender's come with the delivery. The inbox announces each message once, a station's repeat never. Answers what takes the wiring away.
 */
export function startFlowsOnOutsideMail(ports: {
    readonly inbox: { onSend(listener: (to: string, message: OutsideCandidate, was: readonly string[]) => void): () => void };
    readonly agents: () => readonly { readonly id: string; readonly name: string; readonly workspaceId: string; readonly formerNames?: readonly string[] | undefined }[];
    readonly scheduler: { outsideMail(mail: OutsideMailProps, formerly: OutsideFormerly): boolean };
}): () => void {
    return ports.inbox.onSend((_to, message, was) => {
        const agents = ports.agents(), agent = agents.find((a) => a.id === message.to);
        const mail = outsideMailOf(message, agent ? { name: agent.name, workspaceId: agent.workspaceId } : null);
        if (!mail || !agent) return;
        const senders = was.flatMap((from) => outsideSender({ from, origin: message.origin }) ?? []);
        ports.scheduler.outsideMail(mail, { to: stillCalled(agent, agents), from: senders });
    });
}
