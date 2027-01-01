# The person's hand on Windows' tray and on the launcher's question (Tynn #1602), on a test machine: real clicks and keys, and which window is in front.
#   front                 what is in front
#   keys  -Of <pid>       -Keys, only while the launcher's question ("Genie", of that process) is in front
#   panel                 a click on Genie's icon in the tray, which opens the panel
#   entry -Name <words>   a click on the panel's entry whose words begin so, once nothing else lies over it (-Quick: at once, as a person in a
#                         hurry). It says what lay under the pointer, and is ok when the panel went away over the click
#   rest                  the pointer put on the icon, and left there
#   tip -For <ms>         whether the icon's tip was seen in that time: its words and its place
#   click -Name <title>   a click on the title bar of the window with that title
# One line of JSON: { ok, front, said }.
param([Parameter(Mandatory = $true)][string]$Do, [int]$Of = 0, [string]$Name = '', [string]$Keys = '', [switch]$Quick, [int]$For = 0)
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
# What lies under a place on the screen: its name and whose it is.
function Under([double]$x, [double]$y) {
  try { $c = [System.Windows.Automation.AutomationElement]::FromPoint((New-Object System.Windows.Point $x, $y)).Current } catch { return [ordered]@{ name = ''; process = 'unread'; pid = 0 } }
  $n = ''; try { $n = (Get-Process -Id $c.ProcessId -ErrorAction Stop).ProcessName } catch { }
  [ordered]@{ name = $c.Name; process = $n; pid = $c.ProcessId }
}
# To an entry of the panel as a hand goes there, over the panel. Says what lies there as it arrives, and unless it is in a hurry waits until that is
# the entry: the tip of the tray's icon stays up for a moment after the pointer left the icon, and takes the click.
function GoTo($e, [bool]$quick) {
  $r = $e.Current.BoundingRectangle; $x = $r.X + $r.Width / 2; $y = $r.Y + $r.Height / 2; $seen = @()
  $w = New-Object TrayHand+R; [void][TrayHand]::GetWindowRect([TrayHand]::FindWindow([NullString]::Value, 'Genie tray'), [ref]$w)
  $fx = ($w.L + $w.Ri) / 2; $fy = $w.T + 20
  if (-not $quick) { foreach ($i in 0..20) { [void][TrayHand]::SetCursorPos([int]($fx + ($x - $fx) * $i / 20), [int]($fy + ($y - $fy) * $i / 20)); Start-Sleep -Milliseconds 30 } }
  else { [void][TrayHand]::SetCursorPos([int]$x, [int]$y) }
  foreach ($i in 1..40) {
    $u = Under $x $y; $words = "$($u.process) '$($u.name)'"
    if ($seen.Count -eq 0 -or $seen[-1] -ne $words) { $seen += $words }
    if ($quick -or $u.pid -eq $e.Current.ProcessId) { break }
    Start-Sleep -Milliseconds 250
  }
  [ordered]@{ free = ($u.pid -eq $e.Current.ProcessId); seen = ($seen -join ', then ') }
}
function ClickOn($e) { $r = $e.Current.BoundingRectangle; $x = $r.X + $r.Width / 2; $y = $r.Y + $r.Height / 2; Click $x $y; "$([int]$x),$([int]$y)" }
function Window([string]$class, [string]$title) {
  $h = [TrayHand]::FindWindow($(if ($class) { $class } else { [NullString]::Value }), $(if ($title) { $title } else { [NullString]::Value }))
  if ($h -eq [IntPtr]::Zero) { return $null }
  [System.Windows.Automation.AutomationElement]::FromHandle($h)
}
function PanelUp { $h = [TrayHand]::FindWindow([NullString]::Value, 'Genie tray'); $h -ne [IntPtr]::Zero -and [TrayHand]::IsWindowVisible($h) }
# The tips of Genie's icon that can be seen, with their place.
function Tips {
  foreach ($w in [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
    try {
      if ($w.Current.Name -ne 'PopupHost' -and $w.Current.ClassName -notlike '*tooltip*') { continue }
      $e = Named $w 'Genie'; if ($null -eq $e -and $w.Current.Name.StartsWith('Genie')) { $e = $w }
      if ($e) { $r = $w.Current.BoundingRectangle; "$($e.Current.Name) at $([int]$r.X),$([int]$r.Y) $([int]$r.Width)x$([int]$r.Height)" }
    } catch { }
  }
}
# Genie's icon, on the taskbar or behind its arrow, where Windows keeps a new one.
function FindIcon {
  $bar = Window 'Shell_TrayWnd' ''; $icon = Named $bar 'Genie' 'ControlType.Button'
  if ($icon) { return @{ icon = $icon; said = '' } }
  $arrow = $null
  foreach ($words in 'Show Hidden Icons', 'Show hidden icons', 'Notification Chevron') { $arrow = Named $bar $words; if ($arrow) { break } }
  if ($null -eq $arrow) { return @{ icon = $null; said = "no icon of Genie's and no arrow in the taskbar: $(TaskbarNames $bar)" } }
  $said = "the arrow at $(ClickOn $arrow), "
  foreach ($i in 1..20) {
    Start-Sleep -Milliseconds 250
    foreach ($class in 'TopLevelWindowForOverflowXamlIsland', 'NotifyIconOverflowWindow') { $icon = Named (Window $class '') 'Genie'; if ($icon) { return @{ icon = $icon; said = $said } } }
  }
  @{ icon = $null; said = "no icon of Genie's behind the arrow" }
}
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
    $at = FindIcon
    if ($null -eq $at.icon) { Done $false $at.said }
    $said = "$($at.said)the icon at $(ClickOn $at.icon)"
    foreach ($i in 1..40) { if (PanelUp) { break }; Start-Sleep -Milliseconds 250 }
    Done (PanelUp) $said
  }
  'rest' {
    $at = FindIcon
    if ($null -eq $at.icon) { Done $false $at.said }
    $r = $at.icon.Current.BoundingRectangle
    foreach ($i in 0..5) { [void][TrayHand]::SetCursorPos([int]($r.X + $r.Width / 2 - 5 + $i), [int]($r.Y + $r.Height / 2)); Start-Sleep -Milliseconds 40 }
    # Moves of the mouse itself: for a pointer that was only put there Windows shows no tip.
    foreach ($i in 0..5) { [TrayHand]::mouse_event(1, $(if ($i % 2) { -1 } else { 1 }), 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 60 }
    Done $true "$($at.said)on the icon at $([int]$r.X),$([int]$r.Y)"
  }
  'tip' {
    $seen = @(); $end = (Get-Date).AddMilliseconds($For)
    do { foreach ($t in @(Tips)) { if ($t -and $seen -notcontains $t) { $seen += $t } }; Start-Sleep -Milliseconds 150 } while ((Get-Date) -lt $end)
    Done ($seen.Count -gt 0) ($seen -join ' | ')
  }
  'entry' {
    $e = $null
    foreach ($i in 1..40) { $e = Named (Window '' 'Genie tray') $Name; if ($e) { break }; Start-Sleep -Milliseconds 250 }
    if ($null -eq $e) { Done $false "the panel has no entry $Name" }
    $to = GoTo $e $Quick.IsPresent
    if (-not $to.free -and -not $Quick) { Done $false "not clicked, under the pointer: $($to.seen)" }
    $said = "the entry at $(ClickOn $e), under the pointer: $($to.seen)"
    foreach ($i in 1..20) { if (-not (PanelUp)) { Done $true $said }; Start-Sleep -Milliseconds 250 }
    Done $false "$said; the panel is still there"
  }
  default { throw "no such thing to do: $Do" }
}
