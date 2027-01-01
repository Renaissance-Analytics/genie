/** WHAT A PERSON DOES IN A ROW over the debugger port, for the rows that press, read and look (Tynn #1292, #1293). Not a row itself. */
import { spawnSync } from 'node:child_process';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { until } from './two-genies-relay.mjs';

/** A press with the mouse at a place in the window, whatever is there: for a press BESIDE something. */
export async function clickAt(p, x, y) {
    await closeWhatsNew((expression) => p.evaluate(expression));
    for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
}

/** A press with the mouse, where nothing lies over it and it has come to rest. */
export async function click(p, selector, ms = 20_000) {
    await closeWhatsNew((expression) => p.evaluate(expression));
    const spot = await until(() => p.evaluate(async (sel) => {
        const find = () => [...document.querySelectorAll(sel)].find((x) => x.getBoundingClientRect().width > 0 && !x.disabled);
        find()?.scrollIntoView({ block: 'nearest' });
        const was = find()?.getBoundingClientRect();
        await new Promise((done) => setTimeout(done, 250));
        const e = find();
        if (!was || !e) return null;
        const b = e.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
        if (was.x !== b.x || was.y !== b.y) return null;
        const top = document.elementFromPoint(x, y);
        return top && (e.contains(top) || top.contains(e)) ? { x, y } : null;
    }, selector), ms);
    if (!spot) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: spot.x, y: spot.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    return true;
}
export const text = (p, sel) => p.evaluate((s) => document.querySelector(s)?.innerText?.replace(/\s+/g, ' ').trim() ?? null, sel);
export const has = (p, sel, ms = 15_000) => until(() => p.evaluate((s) => document.querySelector(s) !== null, sel), ms);
/** There, and drawn: a bubble at a button is there one frame before that, unseen and outside the window, to be measured. */
export const drawn = (p, sel, ms = 15_000) => until(() => p.evaluate((s) => { const e = document.querySelector(s); return e !== null && getComputedStyle(e).visibility === 'visible' && e.getBoundingClientRect().width > 0; }, sel), ms);
export const gone = (p, sel, ms = 15_000) => until(() => p.evaluate((s) => document.querySelector(s) === null, sel), ms);
/**
 * Windows PowerShell: whether process $at is $root or was started under it. Windows gives a number out again once its process has
 * ended, so what a process names as its parent can be a later one: a real parent is never younger than its child.
 */
export const UNDER = `
function Test-Under([int]$at, [int]$root, $parent, $born) {
  for ($n = 0; $n -lt 32 -and $at; $n++) {
    if ($at -eq $root) { return $true }
    $up = $parent[$at]
    if (-not $up -or -not $born.ContainsKey($up) -or $born[$up] -gt $born[$at]) { return $false }
    $at = $up
  }
  return $false
}
`;
/**
 * Windows PowerShell: the windows of the Genie started as `root` are brought back if minimised, and every other Genie's window is
 * minimised, as a press on its own minimise button does it. By whose window it is, not by which lies on top: the one wanted may
 * have been minimised itself, when the other one's turn came. `under`: the topmost of its own goes too, for the one behind it.
 */
const ONLY = (root, under) => `${UNDER}
Add-Type -Namespace W -Name U -MemberDefinition @'
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string t);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
[DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
'@
$parent = @{}; $born = @{}
Get-CimInstance Win32_Process | ForEach-Object { $parent[[int]$_.ProcessId] = [int]$_.ParentProcessId; $born[[int]$_.ProcessId] = [long]$(if ($_.CreationDate) { $_.CreationDate.Ticks } else { 0 }) }
$all = @(); $h = [IntPtr]::Zero
while (($h = [W.U]::FindWindowEx([IntPtr]::Zero, $h, 'Chrome_WidgetWin_1', [NullString]::Value)) -ne [IntPtr]::Zero) { if ([W.U]::IsWindowVisible($h) -and [W.U]::GetWindowTextLength($h) -gt 0) { $all += $h } }
$top = $${under ? 'true' : 'false'}
foreach ($h in $all) {
  $owner = [uint32]0; $null = [W.U]::GetWindowThreadProcessId($h, [ref]$owner)
  $mine = Test-Under ([int]$owner) ${Number(root)} $parent $born
  if ($mine -and $top) { $top = $false; $null = [W.U]::ShowWindow($h, 6); "window $h of $owner, on top, minimised" }
  elseif ($mine) { if ([W.U]::IsIconic($h)) { $null = [W.U]::ShowWindow($h, 9); "window $h of $owner brought back" } else { "window $h of $owner stays" } }
  elseif (-not [W.U]::IsIconic($h)) { $null = [W.U]::ShowWindow($h, 6); "window $h of $owner minimised" }
}
`;
/** Whether the page is drawn: it says so, and a frame comes. A window that was covered and then minimised can go on saying "visible" (gate 1231-151042). */
export const isDrawn = (page) => page.evaluate('new Promise((done) => { if (document.visibilityState !== "visible") return done(false); requestAnimationFrame(() => done(true)); setTimeout(() => done(false), 2000); })');
/** Whose windows `uncover` left on the screen last; null before its first turn. */
let front = null;
/** Windows gives a page that another window covers wholly no presses and no pictures, so only the windows of `side` are left on the screen, and `page` is seen. */
export async function uncover(side, page = side.page) {
    if (process.platform !== 'win32') return;
    const visible = () => isDrawn(page);
    // The turn of another side minimised this one's windows, and a minimised window can go on saying that it is drawn (gates 1231-221903,
    // 1231-233215: no picture of it came). So its windows are brought back whatever the page says.
    for (let n = 0; n < 4 && ((front !== null && front !== side) || !(await visible())); n += 1) {
        const r = spawnSync('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(ONLY(side.child.pid, n % 2 === 1), 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
        console.log(`  ${side.name}'s window: ${(r.stdout || r.stderr || String(r.error)).trim().replace(/\s*\n\s*/g, '; ').slice(0, 300)}`);
        if (r.status === 0) front = side;
        await until(visible, 8_000);
    }
    if (!(await visible())) throw new Error(`${side.name}: its window is covered, so nothing pressed there would count`);
}
