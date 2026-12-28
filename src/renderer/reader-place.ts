/** THE READER'S PLACE in a chat (Tynn #1252): messages, and how far below the scroller's top each was. */
export type Place = readonly { readonly id: string; readonly top: number }[];

/** The first three messages in view, each with its distance below the scroller's top. */
export function messagesInView(el: HTMLElement): Place {
    const top = el.getBoundingClientRect().top;
    const out: { id: string; top: number }[] = [];
    for (const m of el.querySelectorAll<HTMLElement>('[data-chat-message]')) {
        const box = m.getBoundingClientRect();
        if (box.bottom <= top) continue;
        out.push({ id: m.dataset['chatMessage'] ?? '', top: box.top - top });
        if (out.length === 3) break;
    }
    return out;
}

/** How far the first of these messages still there is from where it was; 0 when none is. */
export function movedBy(el: HTMLElement, place: Place): number {
    if (place.length === 0) return 0;
    const now = new Map<string, HTMLElement>();
    for (const m of el.querySelectorAll<HTMLElement>('[data-chat-message]')) now.set(m.dataset['chatMessage'] ?? '', m);
    for (const { id, top } of place) {
        const m = now.get(id);
        if (m) return m.getBoundingClientRect().top - el.getBoundingClientRect().top - top;
    }
    return 0;
}
