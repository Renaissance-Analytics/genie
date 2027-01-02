/**
 * Do the controls stand where they stood when the page gets a scroll bar? `spots(bar)` answers each as "name left-right" (Tynn #1664).
 * The agent's turn goes on meanwhile, and one that ends takes its Stop away. So when a control came or went it is looked at again,
 * three times at most; one that stands in both looks and moved is a move at once.
 */
export async function scrollBarMovesNothing(spots) {
    const nameOf = (spot) => spot.slice(0, spot.lastIndexOf(' '));
    for (let look = 1; ; look += 1) {
        const without = await spots('hidden'), withBar = await spots('scroll'), before = without.map(nameOf), after = withBar.map(nameOf);
        const same = JSON.stringify(before) === JSON.stringify(after);
        const stand = JSON.stringify(without.filter((s) => after.includes(nameOf(s)))) === JSON.stringify(withBar.filter((s) => before.includes(nameOf(s))));
        if (same || !stand || look === 3) return { ok: same && stand && without.length > 4, without, withBar };
    }
}
