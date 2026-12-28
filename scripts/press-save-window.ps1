# Windows' own Save window (a #32770 with a Save button), found by its window and pressed with the mouse; for
# scripts/guest-sites-cdp.mjs on a TEST MACHINE only (Tynn #1261).
#   powershell -File scripts/press-save-window.ps1 <go file>
# Started BEFORE the download is pressed, since PowerShell itself takes seconds to start. It prints, each with the time in ms:
# READY, then SEEN or NONE; once <go file> exists, PRESSED for each press, then CLOSED or OPEN.
param($Go)
Add-Type -TypeDefinition 'using System; using System.Text; using System.Runtime.InteropServices;
public static class W {
  public delegate bool Each(IntPtr h, IntPtr p); public struct R { public int L, T, Rr, B; }
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr w, Each e, IntPtr p);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, uint x, uint y, uint d, IntPtr e);
  static string Class(IntPtr h) { var s = new StringBuilder(200); GetClassName(h, s, 200); return s.ToString(); }
  public static string Text(IntPtr h) { var s = new StringBuilder(400); GetWindowText(h, s, 400); return s.ToString(); }
  public static IntPtr Save(IntPtr w) { IntPtr f = IntPtr.Zero; EnumChildWindows(w, (h, p) => { if (Class(h) == "Button" && Text(h).Replace("&", "") == "Save" && IsWindowVisible(h)) { f = h; return false; } return true; }, IntPtr.Zero); return f; }
  public static IntPtr Find() { IntPtr f = IntPtr.Zero; EnumWindows((h, p) => { if (IsWindowVisible(h) && Class(h) == "#32770" && Save(h) != IntPtr.Zero) { f = h; return false; } return true; }, IntPtr.Zero); return f; }
  public static void Press(IntPtr b) { R r; GetWindowRect(b, out r); SetCursorPos((r.L + r.Rr) / 2, (r.T + r.B) / 2); System.Threading.Thread.Sleep(150); mouse_event(2, 0, 0, 0, IntPtr.Zero); mouse_event(4, 0, 0, 0, IntPtr.Zero); }
}'
function Now { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
function Say($t) { [Console]::Out.WriteLine($t); [Console]::Out.Flush() }
Say "READY $(Now)"
$end = (Now) + 90000; $w = [IntPtr]::Zero
while ($w -eq [IntPtr]::Zero -and (Now) -lt $end) { $w = [W]::Find(); if ($w -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 50 } }
if ($w -eq [IntPtr]::Zero) { Say "NONE $(Now)"; exit 0 }
Say "SEEN $(Now) $([W]::Text($w))"
while (-not (Test-Path $Go)) { Start-Sleep -Milliseconds 50 }
for ($n = 0; $n -lt 3 -and [W]::IsWindowVisible($w); $n++) {
  [void][W]::SetForegroundWindow($w); Start-Sleep -Milliseconds 400
  $b = [W]::Save($w); if ($b -eq [IntPtr]::Zero) { break }
  [W]::Press($b); Say "PRESSED $(Now) front=$([W]::GetForegroundWindow() -eq $w) enabled=$([W]::IsWindowEnabled($b))"
  for ($i = 0; $i -lt 60 -and [W]::IsWindowVisible($w); $i++) { Start-Sleep -Milliseconds 50 }
}
if ([W]::IsWindowVisible($w)) { Say "OPEN $(Now)" } else { Say "CLOSED $(Now)" }
