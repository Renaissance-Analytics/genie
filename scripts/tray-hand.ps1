# The person's hand on Windows' tray and on the launcher's question (Tynn #1602), on a test machine: real clicks and keys, and which window is in front.
#   front                 what is in front
#   keys  -Of <pid>       -Keys, only while the launcher's question ("Genie", of that process) is in front
#   panel                 a click on Genie's icon in the tray, which opens the panel
#   entry -Name <words>   a click on the panel's entry whose words begin so
#   click -Name <title>   a click on the title bar of the window with that title
# One line of JSON: { ok, front, said }.
param([Parameter(Mandatory = $true)][string]$Do, [int]$Of = 0, [string]$Name = '', [string]$Keys = '')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class TrayHand {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Ri, B; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, IntPtr e);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'@
[void][TrayHand]::SetProcessDPIAware()
function Front {
  $h = [TrayHand]::GetForegroundWindow()
  if ($h -eq [IntPtr]::Zero) { return [ordered]@{ title = ''; process = 'none'; pid = 0; class = '' } }
  $p = [uint32]0; [void][TrayHand]::GetWindowThreadProcessId($h, [ref]$p)
  $t = New-Object System.Text.StringBuilder 256; [void][TrayHand]::GetWindowText($h, $t, 256)
  $c = New-Object System.Text.StringBuilder 256; [void][TrayHand]::GetClassName($h, $c, 256)
  $n = ''; try { $n = (Get-Process -Id $p -ErrorAction Stop).ProcessName } catch { }
  [ordered]@{ title = $t.ToString(); process = $n; pid = [int]$p; class = $c.ToString() }
}
function Done([bool]$ok, [string]$said) { [ordered]@{ ok = $ok; front = (Front); said = $said } | ConvertTo-Json -Compress; exit 0 }
function Click([double]$x, [double]$y) {
  [void][TrayHand]::SetCursorPos([int]$x, [int]$y); Start-Sleep -Milliseconds 250
  [TrayHand]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 60; [TrayHand]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero)
}
# What under a window has a name that begins so and can be seen.
function Named($root, [string]$begins, [string]$kind = '') {
  if ($null -eq $root) { return $null }
  foreach ($e in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
    try {
      $c = $e.Current
      if ($c.Name.StartsWith($begins) -and -not $c.IsOffscreen -and $c.BoundingRectangle.Width -gt 0 -and ($kind -eq '' -or $c.ControlType.ProgrammaticName -eq $kind)) { return $e }
    } catch { }
  }
  $null
}
# To a place as a hand goes there, over the window it is in, and there only once nothing of another program lies over it: the icon's own tip stays
# up for a moment after the pointer left it, over the last entry of a short panel, and takes the click.
function GoTo($e) {
  $r = $e.Current.BoundingRectangle; $x = $r.X + $r.Width / 2; $y = $r.Y + $r.Height / 2; $over = 'nothing'
  $w = New-Object TrayHand+R; [void][TrayHand]::GetWindowRect([TrayHand]::FindWindow([NullString]::Value, 'Genie tray'), [ref]$w)
  $fx = ($w.L + $w.Ri) / 2; $fy = $w.T + 20
  foreach ($i in 0..20) { [void][TrayHand]::SetCursorPos([int]($fx + ($x - $fx) * $i / 20), [int]($fy + ($y - $fy) * $i / 20)); Start-Sleep -Milliseconds 30 }
  foreach ($i in 1..40) {
    $at = $null; try { $at = [System.Windows.Automation.AutomationElement]::FromPoint((New-Object System.Windows.Point $x, $y)).Current } catch { }
    if ($at -and $at.ProcessId -eq $e.Current.ProcessId) { return '' }
    if ($at) { $over = "$($at.Name) ($($at.ProcessId))" }
    Start-Sleep -Milliseconds 250
  }
  "$over lies over it"
}
function ClickOn($e) { $r = $e.Current.BoundingRectangle; $x = $r.X + $r.Width / 2; $y = $r.Y + $r.Height / 2; Click $x $y; "$([int]$x),$([int]$y)" }
function Window([string]$class, [string]$title) {
  $h = [TrayHand]::FindWindow($(if ($class) { $class } else { [NullString]::Value }), $(if ($title) { $title } else { [NullString]::Value }))
  if ($h -eq [IntPtr]::Zero) { return $null }
  [System.Windows.Automation.AutomationElement]::FromHandle($h)
}
function PanelUp { $h = [TrayHand]::FindWindow([NullString]::Value, 'Genie tray'); $h -ne [IntPtr]::Zero -and [TrayHand]::IsWindowVisible($h) }
# Its names in the taskbar, for a row that finds no icon.
function TaskbarNames($root) {
  if ($null -eq $root) { return 'no taskbar' }
  $names = foreach ($e in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) { try { $e.Current.Name } catch { } }
  ($names | Where-Object { $_ } | Select-Object -Unique) -join ' | '
}

switch ($Do) {
  'front' { Done $true '' }
  'keys' {
    $f = Front
    if ($f.pid -ne $Of -or $f.title -ne 'Genie') { Done $false 'nothing was pressed: the question is not in front' }
    [System.Windows.Forms.SendKeys]::SendWait($Keys)
    Done $true "pressed $Keys"
  }
  'click' {
    $h = [TrayHand]::FindWindow([NullString]::Value, $Name)
    if ($h -eq [IntPtr]::Zero) { Done $false "no window named $Name" }
    $r = New-Object TrayHand+R; [void][TrayHand]::GetWindowRect($h, [ref]$r)
    Click (($r.L + $r.Ri) / 2) ($r.T + 14); Start-Sleep -Milliseconds 400
    Done ([TrayHand]::GetForegroundWindow() -eq $h) "clicked $Name"
  }
  'panel' {
    $said = @(); $bar = Window 'Shell_TrayWnd' ''
    $icon = Named $bar 'Genie' 'ControlType.Button'
    if ($null -eq $icon) {
      # Windows keeps a new icon behind the arrow.
      $arrow = $null
      foreach ($words in 'Show Hidden Icons', 'Show hidden icons', 'Notification Chevron') { $arrow = Named $bar $words; if ($arrow) { break } }
      if ($null -eq $arrow) { Done $false "no icon of Genie's and no arrow in the taskbar: $(TaskbarNames $bar)" }
      $said += "the arrow at $(ClickOn $arrow)"
      foreach ($i in 1..20) {
        Start-Sleep -Milliseconds 250
        foreach ($class in 'TopLevelWindowForOverflowXamlIsland', 'NotifyIconOverflowWindow') { $icon = Named (Window $class '') 'Genie'; if ($icon) { break } }
        if ($icon) { break }
      }
      if ($null -eq $icon) { Done $false "no icon of Genie's behind the arrow" }
    }
    $said += "the icon at $(ClickOn $icon)"
    foreach ($i in 1..40) { if (PanelUp) { break }; Start-Sleep -Milliseconds 250 }
    Done (PanelUp) ($said -join ', ')
  }
  'entry' {
    $e = $null
    foreach ($i in 1..40) { $e = Named (Window '' 'Genie tray') $Name; if ($e) { break }; Start-Sleep -Milliseconds 250 }
    if ($null -eq $e) { Done $false "the panel has no entry $Name" }
    $over = GoTo $e
    if ($over) { Done $false "the entry ${Name}: $over" }
    Done $true "the entry at $(ClickOn $e)"
  }
  default { throw "no such thing to do: $Do" }
}
