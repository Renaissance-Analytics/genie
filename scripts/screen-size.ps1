# The screen of a Windows TEST machine made large enough for a window as wide as people have it (Tynn #1643): theirs start at 1024x768,
# and Windows makes no window wider than its screen. Prints the size before and after, as JSON. Never on a person's computer.
param([Parameter(Mandatory)][int]$Width, [Parameter(Mandatory)][int]$Height)
if ($env:CI -ne 'true' -and $env:GENIE_TEST_MACHINE -ne '1') { Write-Error 'refused: only on CI or a test machine'; exit 2 }
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class Screen1643 {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct Mode {
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
        public short SpecVersion, DriverVersion, Size, DriverExtra; public int Fields;
        public int PositionX, PositionY, Orientation, FixedOutput;
        public short Color, Duplex, YResolution, TTOption, Collate;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string FormName;
        public short LogPixels; public int BitsPerPel, Width, Height, Flags, Frequency, ICMMethod, ICMIntent, MediaType, DitherType, Reserved1, Reserved2, PanningWidth, PanningHeight;
    }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettingsW(string device, int mode, ref Mode m);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsW(ref Mode m, int flags);
    static Mode Blank() { Mode m = new Mode(); m.Size = (short)Marshal.SizeOf(typeof(Mode)); return m; }
    public static string Now() { Mode m = Blank(); return EnumDisplaySettingsW(null, -1, ref m) ? m.Width + "x" + m.Height : "none"; }
    public static string[] Modes() { List<string> all = new List<string>(); Mode m = Blank(); for (int i = 0; EnumDisplaySettingsW(null, i, ref m); i++) { string s = m.Width + "x" + m.Height; if (!all.Contains(s)) all.Add(s); } return all.ToArray(); }
    public static int Set(int width, int height) {
        Mode m = Blank(); if (!EnumDisplaySettingsW(null, -1, ref m)) return -99;
        m.Width = width; m.Height = height; m.Fields = 0x80000 | 0x100000; // the width and the height, for this session only
        return ChangeDisplaySettingsW(ref m, 0);
    }
}
'@
$before = [Screen1643]::Now()
$answer = if ($before -eq "${Width}x${Height}") { 0 } else { [Screen1643]::Set($Width, $Height) }
[pscustomobject]@{ before = $before; answer = $answer; after = [Screen1643]::Now(); modes = [Screen1643]::Modes() } | ConvertTo-Json -Compress
