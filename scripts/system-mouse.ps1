# The system's own mouse, for scripts/system-mouse.mjs on a Windows test machine: move in steps, press, let go.
param([string]$Do, [int]$X = 0, [int]$Y = 0)
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Hand {
  [StructLayout(LayoutKind.Sequential)] public struct At { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out At at);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, IntPtr e);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'@
[void][Hand]::SetProcessDPIAware()
if ($Do -eq 'down') { [Hand]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero); exit 0 }
if ($Do -eq 'up') { [Hand]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero); exit 0 }
$from = New-Object 'Hand+At'; [void][Hand]::GetCursorPos([ref]$from)
foreach ($i in 1..12) { [void][Hand]::SetCursorPos($from.X + ($X - $from.X) * $i / 12, $from.Y + ($Y - $from.Y) * $i / 12); Start-Sleep -Milliseconds 30 }
