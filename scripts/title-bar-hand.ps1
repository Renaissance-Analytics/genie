# Windows' own part of scripts/title-bar-cdp.mjs (Tynn #1317), on a test machine: what a point of a window is, a drag, a double-click.
param([string]$Do, [string]$Window, [string]$Points, [int]$By = 0)
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Hand {
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr w, uint m, IntPtr a, IntPtr b);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr w);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, IntPtr e);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'@
[void][Hand]::SetProcessDPIAware()
$w = [IntPtr][long]$Window
$at = @($Points -split ' ' | Where-Object { $_ } | ForEach-Object { , @([int]($_ -split ',')[0], [int]($_ -split ',')[1]) })
if ($Do -eq 'hit') {
  # WM_NCHITTEST: 1 = the page, 2 = the title bar.
  foreach ($p in $at) { [Hand]::SendMessage($w, 0x84, [IntPtr]::Zero, [IntPtr](($p[1] -shl 16) -bor ($p[0] -band 0xFFFF))).ToInt64() }
  exit 0
}
[void][Hand]::SetForegroundWindow($w); $x = $at[0][0]; $y = $at[0][1]
[void][Hand]::SetCursorPos($x, $y); Start-Sleep -Milliseconds 200
if ($Do -eq 'drag') {
  [Hand]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 200
  foreach ($i in 1..10) { [void][Hand]::SetCursorPos($x + $By * $i / 10, $y + $By * $i / 10); Start-Sleep -Milliseconds 40 }
  [Hand]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero)
} else {
  foreach ($i in 1..2) { [Hand]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero); [Hand]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 60 }
}
