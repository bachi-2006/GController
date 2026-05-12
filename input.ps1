Add-Type -AssemblyName System.Windows.Forms

Add-Type @"
using System;
using System.Runtime.InteropServices;

public class WinInput {
    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int x, int y);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, int dwExtraInfo);

    [DllImport("user32.dll")]
    public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, int dwExtraInfo);

    [DllImport("user32.dll")]
    public static extern int GetSystemMetrics(int nIndex);

    public const uint LEFTDOWN  = 0x0002;
    public const uint LEFTUP    = 0x0004;
    public const uint RIGHTDOWN = 0x0008;
    public const uint RIGHTUP   = 0x0010;
    public const uint SCROLL    = 0x0800;
    public const uint KEYDOWN   = 0x0000;
    public const uint KEYUP     = 0x0002;
}
"@

# SM_CXVIRTUALSCREEN / SM_CYVIRTUALSCREEN (full multi-monitor extent)
$SM_CX = 78
$SM_CY = 79

# ── Virtual-key lookup table ───────────────────────────────────────────────────
$VK = @{
    # Arrow / navigation
    "UP"    = [byte]0x26;  "DOWN"  = [byte]0x28
    "LEFT"  = [byte]0x25;  "RIGHT" = [byte]0x27
    "HOME"  = [byte]0x24;  "END"   = [byte]0x23
    "PGUP"  = [byte]0x21;  "PGDN"  = [byte]0x22
    "DEL"   = [byte]0x2E;  "INS"   = [byte]0x2D

    # Common keys
    "ENTER" = [byte]0x0D;  "ESC"   = [byte]0x1B
    "TAB"   = [byte]0x09;  "BACK"  = [byte]0x08
    "SPACE" = [byte]0x20

    # Modifiers
    "SHIFT" = [byte]0x10;  "CTRL"  = [byte]0x11
    "ALT"   = [byte]0x12;  "WIN"   = [byte]0x5B

    # Function keys
    "F1"  = [byte]0x70;  "F2"  = [byte]0x71;  "F3"  = [byte]0x72
    "F4"  = [byte]0x73;  "F5"  = [byte]0x74;  "F6"  = [byte]0x75
    "F7"  = [byte]0x76;  "F8"  = [byte]0x77;  "F9"  = [byte]0x78
    "F10" = [byte]0x79;  "F11" = [byte]0x7A;  "F12" = [byte]0x7B

    # Letter keys
    "A" = [byte]0x41;  "B" = [byte]0x42;  "C" = [byte]0x43;  "D" = [byte]0x44
    "E" = [byte]0x45;  "F" = [byte]0x46;  "G" = [byte]0x47;  "H" = [byte]0x48
    "I" = [byte]0x49;  "J" = [byte]0x4A;  "K" = [byte]0x4B;  "L" = [byte]0x4C
    "M" = [byte]0x4D;  "N" = [byte]0x4E;  "O" = [byte]0x4F;  "P" = [byte]0x50
    "Q" = [byte]0x51;  "R" = [byte]0x52;  "S" = [byte]0x53;  "T" = [byte]0x54
    "U" = [byte]0x55;  "V" = [byte]0x56;  "W" = [byte]0x57;  "X" = [byte]0x58
    "Y" = [byte]0x59;  "Z" = [byte]0x5A

    # Digit keys
    "0" = [byte]0x30;  "1" = [byte]0x31;  "2" = [byte]0x32;  "3" = [byte]0x33
    "4" = [byte]0x34;  "5" = [byte]0x35;  "6" = [byte]0x36;  "7" = [byte]0x37
    "8" = [byte]0x38;  "9" = [byte]0x39

    # Media keys
    "PLAY"  = [byte]0xB3;  "NEXT"  = [byte]0xB0
    "PREV"  = [byte]0xB1;  "STOP"  = [byte]0xB2
    "VOLUP" = [byte]0xAF;  "VOLDN" = [byte]0xAE;  "MUTE" = [byte]0xAD
}

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

while ($true) {
    $line = [Console]::ReadLine()
    if ($null -eq $line) { break }
    $line = $line.Trim()
    if ($line -eq "") { continue }

    try {
        $cmd = $line | ConvertFrom-Json

        switch ($cmd.type) {

            "move" {
                $sw   = [WinInput]::GetSystemMetrics($SM_CX)
                $sh   = [WinInput]::GetSystemMetrics($SM_CY)
                $pos  = [System.Windows.Forms.Cursor]::Position
                $newX = [Math]::Max(0, [Math]::Min($sw - 1, $pos.X + [int]$cmd.dx))
                $newY = [Math]::Max(0, [Math]::Min($sh - 1, $pos.Y + [int]$cmd.dy))
                [WinInput]::SetCursorPos($newX, $newY)
            }

            "click" {
                if ($cmd.button -eq "right") {
                    [WinInput]::mouse_event([WinInput]::RIGHTDOWN, 0, 0, 0, 0)
                    [WinInput]::mouse_event([WinInput]::RIGHTUP,   0, 0, 0, 0)
                } elseif ($cmd.button -eq "double") {
                    [WinInput]::mouse_event([WinInput]::LEFTDOWN, 0, 0, 0, 0)
                    [WinInput]::mouse_event([WinInput]::LEFTUP,   0, 0, 0, 0)
                    Start-Sleep -Milliseconds 50
                    [WinInput]::mouse_event([WinInput]::LEFTDOWN, 0, 0, 0, 0)
                    [WinInput]::mouse_event([WinInput]::LEFTUP,   0, 0, 0, 0)
                } else {
                    [WinInput]::mouse_event([WinInput]::LEFTDOWN, 0, 0, 0, 0)
                    [WinInput]::mouse_event([WinInput]::LEFTUP,   0, 0, 0, 0)
                }
            }

            "scroll" {
                $amount = [int]$cmd.dy * -120
                [WinInput]::mouse_event([WinInput]::SCROLL, 0, 0, $amount, 0)
            }

            # SendKeys combo shortcuts — passed as-is (e.g. "^c" = Ctrl+C)
            "keyboard" {
                [System.Windows.Forms.SendKeys]::Send($cmd.key)
            }

            # Freetext — escape SendKeys special characters before sending
            "text" {
                $escaped = [System.Text.RegularExpressions.Regex]::Replace(
                    $cmd.key, '([+^%~(){}])', '{$1}')
                [System.Windows.Forms.SendKeys]::Send($escaped)
            }

            # Single key tap (press + release)
            "keypress" {
                if ($VK.ContainsKey($cmd.key)) {
                    $vk = $VK[$cmd.key]
                    [WinInput]::keybd_event($vk, 0, [WinInput]::KEYDOWN, 0)
                    [WinInput]::keybd_event($vk, 0, [WinInput]::KEYUP,   0)
                }
            }

            # Hold key down
            "keydown" {
                if ($VK.ContainsKey($cmd.key)) {
                    [WinInput]::keybd_event($VK[$cmd.key], 0, [WinInput]::KEYDOWN, 0)
                }
            }

            # Release held key
            "keyup" {
                if ($VK.ContainsKey($cmd.key)) {
                    [WinInput]::keybd_event($VK[$cmd.key], 0, [WinInput]::KEYUP, 0)
                }
            }

            # Chord: hold all keys in order, release in reverse
            # e.g. { type:"combo", keys:["WIN","D"] }
            "combo" {
                $keys = @($cmd.keys)
                foreach ($k in $keys) {
                    if ($VK.ContainsKey($k)) {
                        [WinInput]::keybd_event($VK[$k], 0, [WinInput]::KEYDOWN, 0)
                    }
                }
                Start-Sleep -Milliseconds 30
                [Array]::Reverse($keys)
                foreach ($k in $keys) {
                    if ($VK.ContainsKey($k)) {
                        [WinInput]::keybd_event($VK[$k], 0, [WinInput]::KEYUP, 0)
                    }
                }
            }
        }

    } catch {
        # Silently skip malformed commands
    }
}
