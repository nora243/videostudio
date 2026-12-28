param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('status', 'focus', 'new-chat', 'select-mode', 'select-video-tool', 'submit-prompt', 'poll-state', 'click-download', 'save-dialog', 'list-accounts', 'switch-account', 'read-usage')]
  [string]$Action,
  [string]$PromptFile = '',
  [string]$AspectRatio = '9:16',
  [string]$Mode = 'chat',
  [int]$MinDownloadCount = 0,
  [string]$ResponseId = '',
  [string]$TargetEmail = '',
  [string]$SaveAsPath = '',
  [switch]$UseMouseFallback,
  [switch]$BackgroundMode
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

function U([string]$s) {
  return [regex]::Replace($s, '\\u([0-9a-fA-F]{4})', {
    param($m)
    [char][Convert]::ToInt32($m.Groups[1].Value, 16)
  })
}


Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class GeminiWin32 {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWndParent, EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, IntPtr lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);
  [DllImport("user32.dll", EntryPoint = "SendMessageW", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageText(IntPtr hWnd, uint Msg, IntPtr wParam, string lParam);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, UIntPtr dwExtraInfo);

  public const uint WM_GETOBJECT = 0x003D;
  public const uint WM_SETTEXT = 0x000C;
  public const uint BM_CLICK = 0x00F5;
  public const uint SMTO_ABORTIFHUNG = 0x0002;
  public const int SW_RESTORE = 9;
  public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
  public const uint MOUSEEVENTF_LEFTUP = 0x0004;
  public const uint SWP_NOSIZE = 0x0001;
  public const uint SWP_NOZORDER = 0x0004;
  public const uint SWP_NOACTIVATE = 0x0010;

  public static void MoveOffscreenNoActivate(IntPtr hWnd) {
    SetWindowPos(hWnd, IntPtr.Zero, -32000, -32000, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
  }

  public static void MoveOnscreen(IntPtr hWnd, int x, int y) {
    SetWindowPos(hWnd, IntPtr.Zero, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER);
  }

  public static void RestoreWindowIfValid(IntPtr prevHwnd, uint geminiPid) {
    if (prevHwnd == IntPtr.Zero || !IsWindowVisible(prevHwnd)) return;
    if (GetForegroundWindow() == prevHwnd) return;
    uint pid;
    GetWindowThreadProcessId(prevHwnd, out pid);
    if (pid == geminiPid) return;
    SetForegroundWindow(prevHwnd);
  }

  public static IntPtr[] FindSaveDialogControls(IntPtr dlgHwnd) {
    IntPtr editHwnd = IntPtr.Zero;
    IntPtr saveBtnHwnd = IntPtr.Zero;
    EnumChildWindows(dlgHwnd, (h, l) => {
      var cls = new StringBuilder(64);
      GetClassName(h, cls, cls.Capacity);
      string c = cls.ToString();
      int id = GetDlgCtrlID(h);
      if (c == "Edit" && id == 1001) editHwnd = h;
      else if (c == "Button" && id == 1) saveBtnHwnd = h;
      return true;
    }, IntPtr.Zero);
    return new IntPtr[] { editHwnd, saveBtnHwnd };
  }

  public static List<IntPtr> ListChildWindows(IntPtr parent) {
    var list = new List<IntPtr>();
    EnumChildWindows(parent, (h, l) => { list.Add(h); return true; }, IntPtr.Zero);
    return list;
  }

  public static List<IntPtr> FindDialogsForPid(uint targetPid) {
    var list = new List<IntPtr>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      if (pid != targetPid) return true;
      var cls = new StringBuilder(64);
      GetClassName(h, cls, cls.Capacity);
      if (cls.ToString() == "#32770") list.Add(h);
      return true;
    }, IntPtr.Zero);
    return list;
  }

  public static void LeftClick(int x, int y) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(60);
    mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(40);
    mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
  }
}
"@

function Get-ExternalForeground([uint32]$geminiPid) {
  try {
    $fg = [GeminiWin32]::GetForegroundWindow()
    if ($fg -eq [IntPtr]::Zero) { return [IntPtr]::Zero }
    [uint32]$fgPid = 0
    [void][GeminiWin32]::GetWindowThreadProcessId($fg, [ref]$fgPid)
    if ($fgPid -eq $geminiPid) { return [IntPtr]::Zero }
    return $fg
  } catch {
    return [IntPtr]::Zero
  }
}

function Restore-ExternalForeground([IntPtr]$prevFg, [uint32]$geminiPid) {
  if (-not $BackgroundMode -or $prevFg -eq [IntPtr]::Zero) { return }
  try { [GeminiWin32]::RestoreWindowIfValid($prevFg, $geminiPid) } catch {}
}

function Handle-SaveDialog([uint32]$targetPid, [string]$saveAsPath, [int]$waitMs, [bool]$background = $false) {
  $prevFg = Get-ExternalForeground $targetPid
  $deadline = (Get-Date).AddMilliseconds($waitMs)
  $dlgHwnd = [IntPtr]::Zero
  while ((Get-Date) -lt $deadline) {
    $dialogs = [GeminiWin32]::FindDialogsForPid($targetPid)
    if ($dialogs.Count -gt 0) {
      $dlgHwnd = $dialogs[0]
      break
    }
    Start-Sleep -Milliseconds 40
  }
  if ($dlgHwnd -eq [IntPtr]::Zero) {
    return @{ found = $false; handled = $false; closed = $false; method = 'none' }
  }
  if (-not $saveAsPath) {
    return @{ found = $true; handled = $false; closed = $false; method = 'no-path' }
  }

  $parentDir = [System.IO.Path]::GetDirectoryName($saveAsPath)
  if ($parentDir -and -not (Test-Path -LiteralPath $parentDir)) {
    New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
  }
  if (Test-Path -LiteralPath $saveAsPath) {
    try { Remove-Item -LiteralPath $saveAsPath -Force -ErrorAction SilentlyContinue } catch {}
  }

  $handled = $false
  $closed = $false
  $method = 'none'

  try {
    if ($background) {
      try { [GeminiWin32]::MoveOffscreenNoActivate($dlgHwnd) } catch {}
      Restore-ExternalForeground $prevFg $targetPid
    }

    # Primary path: classic Win32 WM_SETTEXT on Edit (id=1001) + BM_CLICK on Save (id=1)
    $ctrls = [GeminiWin32]::FindSaveDialogControls($dlgHwnd)
    $editHwnd = $ctrls[0]
    $saveBtnHwnd = $ctrls[1]
    if ($editHwnd -ne [IntPtr]::Zero -and $saveBtnHwnd -ne [IntPtr]::Zero) {
      try {
        [void][GeminiWin32]::SendMessageText($editHwnd, [GeminiWin32]::WM_SETTEXT, [IntPtr]::Zero, $saveAsPath)
        Start-Sleep -Milliseconds 80
        [void][GeminiWin32]::PostMessage($saveBtnHwnd, [GeminiWin32]::BM_CLICK, [IntPtr]::Zero, [IntPtr]::Zero)
        $handled = $true
        $method = 'win32'
        $closeDeadline = (Get-Date).AddMilliseconds(1800)
        while ((Get-Date) -lt $closeDeadline) {
          Start-Sleep -Milliseconds 60
          if (-not [GeminiWin32]::IsWindowVisible($dlgHwnd)) {
            $closed = $true
            break
          }
        }
      } catch {}
    }

    # Fallback path: focus Save As dialog, Alt+N, paste path via clipboard, Enter
    if (-not $closed -and [GeminiWin32]::IsWindowVisible($dlgHwnd)) {
      if ($background) {
        try { [GeminiWin32]::MoveOnscreen($dlgHwnd, 120, 120) } catch {}
      }
      $hadPriorClipText = $false
      $priorClipText = $null
      try {
        if ([System.Windows.Forms.Clipboard]::ContainsText()) {
          $hadPriorClipText = $true
          $priorClipText = [System.Windows.Forms.Clipboard]::GetText([System.Windows.Forms.TextDataFormat]::UnicodeText)
        }
      } catch {}
      try {
        [System.Windows.Forms.Clipboard]::SetText($saveAsPath, [System.Windows.Forms.TextDataFormat]::UnicodeText)
        Focus-GeminiWindow $dlgHwnd
        Start-Sleep -Milliseconds 100
        [System.Windows.Forms.SendKeys]::SendWait('%n')
        Start-Sleep -Milliseconds 100
        [System.Windows.Forms.SendKeys]::SendWait('^a')
        Start-Sleep -Milliseconds 60
        [System.Windows.Forms.SendKeys]::SendWait('^v')
        Start-Sleep -Milliseconds 180
        [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
        $handled = $true
        $method = 'keys'
        $closeDeadline2 = (Get-Date).AddMilliseconds(2200)
        while ((Get-Date) -lt $closeDeadline2) {
          Start-Sleep -Milliseconds 80
          if (-not [GeminiWin32]::IsWindowVisible($dlgHwnd)) {
            $closed = $true
            break
          }
        }
      } finally {
        try {
          if ($hadPriorClipText -and $null -ne $priorClipText) {
            [System.Windows.Forms.Clipboard]::SetText($priorClipText, [System.Windows.Forms.TextDataFormat]::UnicodeText)
          }
        } catch {}
      }
    }
  } finally {
    if ($background) {
      Restore-ExternalForeground $prevFg $targetPid
    }
  }

  return @{ found = $true; handled = $handled; closed = $closed; method = $method }
}

function Emit-Json($obj) {
  $json = $obj | ConvertTo-Json -Depth 8 -Compress
  [Console]::Out.WriteLine("__GV_UIA_JSON__:$json")
  exit 0
}

function Find-GeminiExe {
  if ($env:LOCALAPPDATA) {
    $ver = Get-ChildItem (Join-Path $env:LOCALAPPDATA 'Google\Gemini\app-*\Gemini.exe') -ErrorAction SilentlyContinue |
      Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
    if ($ver -and (Test-Path -LiteralPath $ver)) { return $ver }
    $direct = Join-Path $env:LOCALAPPDATA 'Google\Gemini\Gemini.exe'
    if (Test-Path -LiteralPath $direct) { return $direct }
  }
  return ''
}

function Get-DownloadsDir {
  try {
    $reg = Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders' -ErrorAction SilentlyContinue
    $val = $reg.'{374DE290-123F-4565-9164-39C4925E467B}'
    if ($val) {
      $expanded = [Environment]::ExpandEnvironmentVariables([string]$val)
      if ($expanded -and (Test-Path -LiteralPath $expanded)) { return $expanded }
    }
  } catch {}
  if ($env:USERPROFILE) { return (Join-Path $env:USERPROFILE 'Downloads') }
  return ''
}

function Get-GeminiProcess {
  $procs = @(Get-Process -Name Gemini -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
  if ($procs.Count -eq 0) { return $null }
  return $procs[0]
}

function Get-SafeRect($el) {
  try {
    $r = $el.Current.BoundingRectangle
    if ([double]::IsInfinity($r.X) -or [double]::IsInfinity($r.Y) -or [double]::IsInfinity($r.Width) -or [double]::IsInfinity($r.Height)) {
      return $null
    }
    if ($r.Width -le 0 -or $r.Height -le 0) { return $null }
    return @{
      x = [int][Math]::Round($r.X)
      y = [int][Math]::Round($r.Y)
      width = [int][Math]::Round($r.Width)
      height = [int][Math]::Round($r.Height)
      cx = [int][Math]::Round($r.X + $r.Width / 2.0)
      cy = [int][Math]::Round($r.Y + $r.Height / 2.0)
    }
  } catch {
    return $null
  }
}

function Get-ControlTypeName($el) {
  try {
    return ($el.Current.ControlType.ProgrammaticName -replace '^ControlType\.', '')
  } catch { return '' }
}

function Get-ElName($el) {
  try {
    return (([string]$el.Current.Name) -replace '[\r\n]+', ' ').Trim()
  } catch { return '' }
}

function Get-ElClass($el) {
  try { return [string]$el.Current.ClassName } catch { return '' }
}

function Get-ElAid($el) {
  try { return [string]$el.Current.AutomationId } catch { return '' }
}

function Get-ElEnabled($el) {
  try { return [bool]$el.Current.IsEnabled } catch { return $false }
}

function Get-ElOffscreen($el) {
  try { return [bool]$el.Current.IsOffscreen } catch { return $true }
}

function Wake-GeminiUia([IntPtr]$hwnd) {
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  if ($all.Count -ge 20) {
    return @{ root = $root; all = $all }
  }
  $res = [UIntPtr]::Zero
  $objId = [IntPtr](-4)
  [void][GeminiWin32]::SendMessageTimeout($hwnd, [GeminiWin32]::WM_GETOBJECT, [UIntPtr]::Zero, $objId, [GeminiWin32]::SMTO_ABORTIFHUNG, 1000, [ref]$res)
  $children = [GeminiWin32]::ListChildWindows($hwnd)
  foreach ($ch in $children) {
    [void][GeminiWin32]::SendMessageTimeout($ch, [GeminiWin32]::WM_GETOBJECT, [UIntPtr]::Zero, $objId, [GeminiWin32]::SMTO_ABORTIFHUNG, 1000, [ref]$res)
  }
  Start-Sleep -Milliseconds 500
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  return @{ root = $root; all = $all }
}

function Focus-GeminiWindow([IntPtr]$hwnd) {
  try {
    if ([GeminiWin32]::IsIconic($hwnd)) {
      [void][GeminiWin32]::ShowWindow($hwnd, [GeminiWin32]::SW_RESTORE)
      Start-Sleep -Milliseconds 200
    }
    [void][GeminiWin32]::SetForegroundWindow($hwnd)
    Start-Sleep -Milliseconds 180
  } catch {}
}

function Invoke-El($el) {
  try {
    $pat = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $pat.Invoke()
    return $true
  } catch {
    return $false
  }
}

function Get-ToggleState($el) {
  try {
    $pat = $el.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
    return [string]$pat.Current.ToggleState
  } catch {
    return 'Unknown'
  }
}

function Toggle-El($el) {
  try {
    $pat = $el.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
    $pat.Toggle()
    return $true
  } catch {
    return $false
  }
}

function Test-TaskConsentDialog($all) {
  for ($i = 0; $i -lt $all.Count; $i++) {
    $el = $all[$i]
    $ct = Get-ControlTypeName $el
    $name = Get-ElName $el
    if ($ct -eq 'Window' -and $name -match 'Spark onboarding') { return $true }
    if ($ct -eq 'Text' -and $name -match (U 'Giao nhi\u1ec7m v\u1ee5 cho Gemini|Assign tasks to Gemini|Delegate tasks to Gemini')) { return $true }
  }
  return $false
}

function Test-TaskModeActive($all) {
  for ($i = $all.Count - 1; $i -ge 0; $i--) {
    $el = $all[$i]
    $ct = Get-ControlTypeName $el
    $name = Get-ElName $el
    $cls = Get-ElClass $el
    if ($ct -eq 'Button' -and ($cls -match 'folder-chip' -or $name -match (U '^Th\u01b0 m\u1ee5c$'))) { return $true }
    if ($ct -eq 'Text' -and $name -match (U '^(M\u00f4 t\u1ea3 t\u00e1c v\u1ee5|C\u1ee9 giao nhi\u1ec7m v\u1ee5 cho t\u00f4i|B\u1eaft \u0111\u1ea7u l\u00e0m vi\u1ec7c th\u00f4i)$')) { return $true }
  }
  return $false
}

function Expand-El($el) {
  try {
    $pat = $el.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
    $pat.Expand()
    return $true
  } catch {
    return (Invoke-El $el)
  }
}

function Collapse-El($el) {
  try {
    $pat = $el.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
    $pat.Collapse()
    return $true
  } catch {
    return $false
  }
}

function Scroll-ElIntoView($el) {
  try {
    $pat = $el.GetCurrentPattern([System.Windows.Automation.ScrollItemPattern]::Pattern)
    $pat.ScrollIntoView()
    return $true
  } catch {
    return $false
  }
}

function Click-ElMouse($el, [IntPtr]$hwnd) {
  [uint32]$gPid = 0
  [void][GeminiWin32]::GetWindowThreadProcessId($hwnd, [ref]$gPid)
  $prevFg = Get-ExternalForeground $gPid
  try {
    Focus-GeminiWindow $hwnd
    [void](Scroll-ElIntoView $el)
    Start-Sleep -Milliseconds 200
    $rect = Get-SafeRect $el
    if (-not $rect) { return $false }
    [GeminiWin32]::LeftClick($rect.cx, $rect.cy)
    return $true
  } finally {
    Restore-ExternalForeground $prevFg $gPid
  }
}

function Find-Composer($all) {
  for ($i = $all.Count - 1; $i -ge 0; $i--) {
    $el = $all[$i]
    $ct = Get-ControlTypeName $el
    if ($ct -ne 'Edit') { continue }
    $cls = Get-ElClass $el
    $name = Get-ElName $el
    if ($cls -match 'ql-editor' -or $name -match (U 'Nh\u1eadp c\u00e2u l\u1ec7nh cho Gemini|Enter a prompt|Ask Gemini|H\u1ecfi Gemini')) {
      return $el
    }
  }
  return $null
}

function Find-Account($all) {
  for ($i = 0; $i -lt $all.Count; $i++) {
    $el = $all[$i]
    $ct = Get-ControlTypeName $el
    if ($ct -ne 'Button') { continue }
    $cls = Get-ElClass $el
    $name = Get-ElName $el
    if ($cls -match 'account-switcher-trigger' -or $name -match (U 'T\u00e0i kho\u1ea3n Google|Google Account')) {
      return $name
    }
  }
  return ''
}

function Close-AccountSwitcher([IntPtr]$hwnd) {
  $tree = Wake-GeminiUia $hwnd
  for ($i = $tree.all.Count - 1; $i -ge 0; $i--) {
    $el = $tree.all[$i]
    if ((Get-ControlTypeName $el) -eq 'Button' -and (Get-ElClass $el) -match 'account-switcher-close-btn') {
      [void](Invoke-El $el)
      Start-Sleep -Milliseconds 300
      return $true
    }
  }
  return $false
}

function Open-AccountSwitcher([IntPtr]$hwnd) {
  $tree = Wake-GeminiUia $hwnd
  $hasDialog = $false
  for ($i = $tree.all.Count - 1; $i -ge 0; $i--) {
    if ((Get-ElClass $tree.all[$i]) -match 'account-switcher-dialog') {
      $hasDialog = $true
      break
    }
  }
  if (-not $hasDialog) {
    $trigger = $null
    for ($i = $tree.all.Count - 1; $i -ge 0; $i--) {
      $el = $tree.all[$i]
      if ((Get-ControlTypeName $el) -ne 'Button') { continue }
      $cls = Get-ElClass $el
      $n = Get-ElName $el
      if ($cls -match 'account-switcher-trigger' -or $n -match (U 'T\u00e0i kho\u1ea3n Google|Google Account')) {
        $trigger = $el
        break
      }
    }
    if (-not $trigger) { return $null }
    if (-not (Expand-El $trigger)) {
      [void](Click-ElMouse $trigger $hwnd)
    }
    $deadline = (Get-Date).AddSeconds(4)
    while ((Get-Date) -lt $deadline) {
      Start-Sleep -Milliseconds 300
      $tree = Wake-GeminiUia $hwnd
      for ($i = $tree.all.Count - 1; $i -ge 0; $i--) {
        if ((Get-ElClass $tree.all[$i]) -match 'account-switcher-dialog') {
          $hasDialog = $true
          break
        }
      }
      if ($hasDialog) { break }
    }
  }
  if (-not $hasDialog) { return $null }

  # Expand active-account-header if other-account-row items are collapsed
  $otherCount = 0
  $headerBtn = $null
  for ($i = 0; $i -lt $tree.all.Count; $i++) {
    $el = $tree.all[$i]
    $cls = Get-ElClass $el
    if ($cls -match 'other-account-row') { $otherCount++ }
    if ($cls -match 'active-account-header') { $headerBtn = $el }
  }
  if ($otherCount -eq 0 -and $headerBtn) {
    [void](Expand-El $headerBtn)
    Start-Sleep -Milliseconds 450
    $tree = Wake-GeminiUia $hwnd
  }
  return $tree
}

function Find-SendButton($all) {
  for ($i = $all.Count - 1; $i -ge 0; $i--) {
    $el = $all[$i]
    $ct = Get-ControlTypeName $el
    if ($ct -ne 'Button') { continue }
    $name = Get-ElName $el
    if ($name -match (U 'Nh\u1eadp b\u1eb1ng gi\u1ecdng n\u00f3i|Dictation|Microphone|Voice')) { continue }
    $cls = Get-ElClass $el
    if ($name -match (U '^(G\u1eedi|Send)\b|G\u1eedi tin nh\u1eafn|G\u1eedi c\u00e2u l\u1ec7nh|Send message|Send prompt') -or $cls -match 'send-button') {
      $enabled = Get-ElEnabled $el
      $disabledCls = ($cls -match 'disabled')
      if ($enabled -and -not $disabledCls) { return $el }
    }
  }
  return $null
}

function Find-StopButton($all) {
  for ($i = $all.Count - 1; $i -ge 0; $i--) {
    $el = $all[$i]
    $ct = Get-ControlTypeName $el
    if ($ct -ne 'Button') { continue }
    $name = Get-ElName $el
    $cls = Get-ElClass $el
    if (($name -match (U 'Ng\u1eebng t\u1ea1o c\u00e2u tr\u1ea3 l\u1eddi|D\u1eebng t\u1ea1o c\u00e2u tr\u1ea3 l\u1eddi|Stop response|Stop generating|^D\u1eebng$|^Stop$') -or $cls -match 'stop-button') -and (Get-ElEnabled $el) -and ($cls -notmatch 'disabled')) {
      return $el
    }
  }
  return $null
}

function Dismiss-OnboardingDialogs($all) {
  if (Test-TaskConsentDialog $all) { return $false }
  $pattern = (U '^(S\u1eed d\u1ee5ng m\u00e0 kh\u00f4ng k\u1ebft n\u1ed1i|Use without connecting|Kh\u00f4ng, c\u1ea3m \u01a1n|No thanks|\u0110\u1ec3 sau|Not now|\u0110\u00e3 hi\u1ec3u|Got it)')
  $dismissed = $false
  for ($i = $all.Count - 1; $i -ge 0; $i--) {
    $el = $all[$i]
    $ct = Get-ControlTypeName $el
    if ($ct -ne 'Button') { continue }
    $name = Get-ElName $el
    if ($name -match $pattern -and (Get-ElEnabled $el)) {
      if (Invoke-El $el) {
        $dismissed = $true
        Start-Sleep -Milliseconds 350
        break
      }
    }
  }
  return $dismissed
}

function Get-StatusInfo($exePath, $downloadsDir, [bool]$wake) {
  $pr = Get-GeminiProcess
  if (-not $pr) {
    return @{
      ok = $true
      installed = [bool]$exePath
      exePath = $exePath
      running = $false
      hwnd = 0
      pid = 0
      windowTitle = ''
      account = ''
      hasComposer = $false
      downloadsDir = $downloadsDir
    }
  }
  $account = ''
  $hasComposer = $false
  if ($wake) {
    try {
      $tree = Wake-GeminiUia $pr.MainWindowHandle
      $account = Find-Account $tree.all
      $hasComposer = [bool](Find-Composer $tree.all)
    } catch {}
  }
  return @{
    ok = $true
    installed = [bool]$exePath
    exePath = $exePath
    running = $true
    hwnd = [int64]$pr.MainWindowHandle
    pid = [int]$pr.Id
    windowTitle = [string]$pr.MainWindowTitle
    account = $account
    hasComposer = $hasComposer
    downloadsDir = $downloadsDir
  }
}

try {
  $exePath = Find-GeminiExe
  $downloadsDir = Get-DownloadsDir

  if ($Action -eq 'status') {
    Emit-Json (Get-StatusInfo $exePath $downloadsDir $true)
  }

  if ($Action -eq 'focus') {
    $pr = Get-GeminiProcess
    if (-not $pr) {
      if (-not $exePath) {
        Emit-Json @{ ok = $false; error = (U 'Kh\u00f4ng t\u00ecm th\u1ea5y file c\u00e0i \u0111\u1eb7t Gemini.exe tr\u00ean m\u00e1y.'); code = 'GEMINI_DESKTOP_NOT_FOUND' }
      }
      Start-Process -FilePath $exePath | Out-Null
      $deadline = (Get-Date).AddSeconds(20)
      while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 500
        $pr = Get-GeminiProcess
        if ($pr) { break }
      }
      if (-not $pr) {
        Emit-Json @{ ok = $false; error = (U '\u0110\u00e3 m\u1edf Gemini Desktop nh\u01b0ng ch\u01b0a th\u1ea5y c\u1eeda s\u1ed5 ch\u00ednh.'); code = 'GEMINI_DESKTOP_NOT_READY' }
      }
      Start-Sleep -Milliseconds 1200
    }
    Focus-GeminiWindow $pr.MainWindowHandle
    $deadline = (Get-Date).AddSeconds(12)
    $info = $null
    while ((Get-Date) -lt $deadline) {
      $info = Get-StatusInfo $exePath $downloadsDir $true
      if ($info.hasComposer) { break }
      Start-Sleep -Milliseconds 600
    }
    Emit-Json $info
  }

  $pr = Get-GeminiProcess
  if (-not $pr) {
    Emit-Json @{ ok = $false; error = (U 'App Gemini Desktop ch\u01b0a m\u1edf.'); code = 'GEMINI_DESKTOP_NOT_RUNNING' }
  }
  $hwnd = $pr.MainWindowHandle
  $targetPid = [uint32]$pr.Id

  if ($Action -eq 'new-chat') {
    $tree = Wake-GeminiUia $hwnd
    [void](Dismiss-OnboardingDialogs $tree.all)
    $tree = Wake-GeminiUia $hwnd
    $newBtn = $null
    for ($i = 0; $i -lt $tree.all.Count; $i++) {
      $el = $tree.all[$i]
      $ct = Get-ControlTypeName $el
      if ($ct -notin @('Hyperlink', 'Button')) { continue }
      $name = Get-ElName $el
      $cls = Get-ElClass $el
      if ($name -match (U '^(Cu\u1ed9c tr\u00f2 chuy\u1ec7n m\u1edbi|New chat)$') -or $cls -match 'side-nav-sparkle-button' -or $name -match (U 'cu\u1ed9c tr\u00f2 chuy\u1ec7n m\u1edbi')) {
        $newBtn = $el
        if ($name -match (U '^(Cu\u1ed9c tr\u00f2 chuy\u1ec7n m\u1edbi|New chat)$')) { break }
      }
    }
    $method = 'none'
    if ($newBtn) {
      if (Invoke-El $newBtn) {
        $method = 'invoke'
      } elseif (Click-ElMouse $newBtn $hwnd) {
        $method = 'mouse'
      }
    }
    if ($method -eq 'none') {
      Focus-GeminiWindow $hwnd
      [System.Windows.Forms.SendKeys]::SendWait('^+o')
      $method = 'hotkey'
    }

    $deadline = (Get-Date).AddSeconds(6)
    $cleared = $false
    $respCount = 0
    $dlCount = 0
    $hasComp = $false
    while ((Get-Date) -lt $deadline) {
      Start-Sleep -Milliseconds 450
      $tree = Wake-GeminiUia $hwnd
      [void](Dismiss-OnboardingDialogs $tree.all)
      $respCount = 0
      $dlCount = 0
      $hasComp = [bool](Find-Composer $tree.all)
      for ($i = 0; $i -lt $tree.all.Count; $i++) {
        $el = $tree.all[$i]
        $aid = Get-ElAid $el
        if ($aid -match '^model-response-message-content') { $respCount++ }
        $ct = Get-ControlTypeName $el
        if ($ct -eq 'Button') {
          $n = Get-ElName $el
          if ($n -match (U 'T\u1ea3i video xu\u1ed1ng|Download video')) { $dlCount++ }
        }
      }
      if ($hasComp -and $respCount -eq 0 -and $dlCount -eq 0) {
        $cleared = $true
        break
      }
    }
    $pr2 = Get-GeminiProcess
    Emit-Json @{
      ok = $true
      cleared = $cleared
      method = $method
      hasComposer = $hasComp
      responseCount = $respCount
      downloadCount = $dlCount
      windowTitle = if ($pr2) { [string]$pr2.MainWindowTitle } else { '' }
    }
  }

  if ($Action -eq 'select-mode') {
    $targetMode = if ($Mode -eq 'task') { 'task' } else { 'chat' }
    $modePattern = if ($targetMode -eq 'task') { (U '^(Nhi\u1ec7m v\u1ee5|Tasks?|Mission)$') } else { (U '^(Cu\u1ed9c tr\u00f2 chuy\u1ec7n|Chat)$') }
    $tree = Wake-GeminiUia $hwnd
    [void](Dismiss-OnboardingDialogs $tree.all)
    $tree = Wake-GeminiUia $hwnd

    $btn = $null
    for ($i = $tree.all.Count - 1; $i -ge 0; $i--) {
      $el = $tree.all[$i]
      if ((Get-ControlTypeName $el) -ne 'Button') { continue }
      $cls = Get-ElClass $el
      $n = Get-ElName $el
      if ($cls -match 'gem-segmented-button-action' -and $n -match $modePattern) {
        $btn = $el
        break
      }
    }
    if (-not $btn) {
      for ($i = $tree.all.Count - 1; $i -ge 0; $i--) {
        $el = $tree.all[$i]
        if ((Get-ControlTypeName $el) -ne 'Button') { continue }
        $n = Get-ElName $el
        if ($n -match $modePattern) {
          $btn = $el
          break
        }
      }
    }

    if (-not $btn) {
      $activeNow = Test-TaskModeActive $tree.all
      $selectedNow = if ($targetMode -eq 'task') { $activeNow } else { -not $activeNow }
      Emit-Json @{
        ok = $true
        found = $false
        selected = $selectedNow
        mode = $targetMode
        method = 'not-found'
        taskModeActive = $activeNow
      }
    }

    $beforeState = Get-ToggleState $btn
    $activeBefore = Test-TaskModeActive $tree.all
    if ($beforeState -eq 'On' -and ($targetMode -ne 'task' -or $activeBefore)) {
      Emit-Json @{
        ok = $true
        found = $true
        selected = $true
        mode = $targetMode
        method = 'already-on'
        taskModeActive = $activeBefore
      }
    }

    $method = 'none'
    if (Toggle-El $btn) {
      $method = 'toggle'
    } elseif (Invoke-El $btn) {
      $method = 'invoke'
    } elseif (Click-ElMouse $btn $hwnd) {
      $method = 'mouse'
    }

    Start-Sleep -Milliseconds 600
    $tree2 = Wake-GeminiUia $hwnd
    $taskActiveAfter = Test-TaskModeActive $tree2.all
    $selectedAfter = if ($targetMode -eq 'task') { $taskActiveAfter } else { -not $taskActiveAfter }

    if (-not $selectedAfter -and $method -ne 'mouse') {
      $btnRetry = $null
      for ($i = $tree2.all.Count - 1; $i -ge 0; $i--) {
        $el = $tree2.all[$i]
        if ((Get-ControlTypeName $el) -ne 'Button') { continue }
        $cls = Get-ElClass $el
        $n = Get-ElName $el
        if ($cls -match 'gem-segmented-button-action' -and $n -match $modePattern) {
          $btnRetry = $el
          break
        }
      }
      if ($btnRetry -and (Click-ElMouse $btnRetry $hwnd)) {
        $method = 'mouse'
        Start-Sleep -Milliseconds 600
        $tree2 = Wake-GeminiUia $hwnd
        $taskActiveAfter = Test-TaskModeActive $tree2.all
        $selectedAfter = if ($targetMode -eq 'task') { $taskActiveAfter } else { -not $taskActiveAfter }
      }
    }

    Emit-Json @{
      ok = $true
      found = $true
      selected = $selectedAfter
      mode = $targetMode
      method = $method
      taskModeActive = $taskActiveAfter
    }
  }

  if ($Action -eq 'select-video-tool') {
    $tree = Wake-GeminiUia $hwnd
    [void](Dismiss-OnboardingDialogs $tree.all)

    $alreadySelected = $false
    for ($i = 0; $i -lt $tree.all.Count; $i++) {
      $el = $tree.all[$i]
      $ct = Get-ControlTypeName $el
      if ($ct -notin @('Button', 'CheckBox', 'Group')) { continue }
      $n = Get-ElName $el
      if ($n -match (U '^(Video|T\u1ea1o video|Create video)$|b\u1ecf ch\u1ecdn.*video|remove.*video') -and (Get-ElOffscreen $el) -eq $false) {
        $alreadySelected = $true
        break
      }
    }

    $selected = $alreadySelected
    $method = if ($alreadySelected) { 'already-set' } else { 'not-found' }

    if (-not $alreadySelected) {
      $plusBtn = $null
      for ($i = $tree.all.Count - 1; $i -ge 0; $i--) {
        $el = $tree.all[$i]
        if ((Get-ControlTypeName $el) -ne 'Button') { continue }
        $n = Get-ElName $el
        if ($n -match (U 'N\u1ed9i dung t\u1ea3i l\u00ean v\u00e0 c\u00f4ng c\u1ee5|Upload and tools|Uploads and tools|Tools')) {
          $plusBtn = $el
          break
        }
      }
      if ($plusBtn) {
        [void](Expand-El $plusBtn)
        Start-Sleep -Milliseconds 500
        $tree = Wake-GeminiUia $hwnd
        $videoItem = $null
        for ($i = 0; $i -lt $tree.all.Count; $i++) {
          $el = $tree.all[$i]
          $ct = Get-ControlTypeName $el
          if ($ct -notin @('MenuItem', 'CheckBox', 'Button', 'ListItem')) { continue }
          $n = Get-ElName $el
          if ($n -match (U 'T\u1ea1o video|Create video|Video')) {
            if ($n -match (U 'T\u1ea3i video|Chia s\u1ebb video|Ph\u00e1t video|T\u1eaft ti\u1ebfng video|T\u1ea1o Video')) { continue }
            $videoItem = $el
            if ($n -match (U '^(T\u1ea1o video|Create video)')) { break }
          }
        }
        if ($videoItem) {
          if (-not (Invoke-El $videoItem)) {
            [void](Click-ElMouse $videoItem $hwnd)
          }
          $selected = $true
          $method = 'menu'
          Start-Sleep -Milliseconds 600
          $tree = Wake-GeminiUia $hwnd
          [void](Dismiss-OnboardingDialogs $tree.all)
        } else {
          [void](Collapse-El $plusBtn)
        }
      }
    }

    $ratioSelected = $false
    if ($selected -and ($AspectRatio -in @('9:16', '16:9'))) {
      $tree = Wake-GeminiUia $hwnd
      $ratioBtn = $null
      for ($i = $tree.all.Count - 1; $i -ge 0; $i--) {
        $el = $tree.all[$i]
        if ((Get-ControlTypeName $el) -ne 'Button') { continue }
        $n = Get-ElName $el
        if ($n -match (U 'T\u1ef7 l\u1ec7 khung h\u00ecnh|Aspect ratio')) {
          $ratioBtn = $el
          break
        }
      }
      if ($ratioBtn) {
        $rName = Get-ElName $ratioBtn
        if ($rName -like "*$AspectRatio*") {
          $ratioSelected = $true
        } else {
          [void](Expand-El $ratioBtn)
          Start-Sleep -Milliseconds 400
          $tree = Wake-GeminiUia $hwnd
          $optPat = if ($AspectRatio -eq '9:16') { (U '9:16|D\u1ecdc|Portrait') } else { '16:9|Ngang|Landscape' }
          for ($i = 0; $i -lt $tree.all.Count; $i++) {
            $el = $tree.all[$i]
            $ct = Get-ControlTypeName $el
            if ($ct -notin @('MenuItem', 'RadioButton', 'Button', 'ListItem')) { continue }
            $n = Get-ElName $el
            if ($n -match $optPat) {
              if (-not (Invoke-El $el)) { [void](Click-ElMouse $el $hwnd) }
              $ratioSelected = $true
              Start-Sleep -Milliseconds 300
              break
            }
          }
          if (-not $ratioSelected) { [void](Collapse-El $ratioBtn) }
        }
      }
    }

    Emit-Json @{
      ok = $true
      selected = $selected
      method = $method
      ratioSelected = $ratioSelected
    }
  }

  if ($Action -eq 'submit-prompt') {
    if (-not $PromptFile -or -not (Test-Path -LiteralPath $PromptFile)) {
      Emit-Json @{ ok = $false; error = (U 'Thi\u1ebfu file prompt \u0111\u1ec3 g\u1eedi l\u00ean Gemini Desktop.'); code = 'GEMINI_INVALID_PROMPT' }
    }
    $prompt = [System.IO.File]::ReadAllText($PromptFile, [System.Text.Encoding]::UTF8).Trim()
    if (-not $prompt) {
      Emit-Json @{ ok = $false; error = (U 'Prompt tr\u1ed1ng.'); code = 'GEMINI_INVALID_PROMPT' }
    }

    $tree = Wake-GeminiUia $hwnd
    [void](Dismiss-OnboardingDialogs $tree.all)
    $tree = Wake-GeminiUia $hwnd
    $composer = Find-Composer $tree.all
    if (-not $composer) {
      Emit-Json @{ ok = $false; error = (U 'Kh\u00f4ng t\u00ecm th\u1ea5y \u00f4 nh\u1eadp "H\u1ecfi Gemini" trong App Gemini Desktop.'); code = 'GEMINI_COMPOSER_NOT_FOUND' }
    }

    $userQueriesBefore = 0
    $lastUserQueryIdBefore = ''
    for ($i = 0; $i -lt $tree.all.Count; $i++) {
      $aidBefore = Get-ElAid $tree.all[$i]
      if ($aidBefore -match '^user-query-content-') {
        $userQueriesBefore++
        $lastUserQueryIdBefore = $aidBefore
      }
    }

    $inputMethod = 'none'
    $sendBtn = $null
    $prevFgSubmit = Get-ExternalForeground $targetPid

    # 1) Try ValuePattern.SetValue first (background, no focus steal)
    try {
      $valPat = $composer.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
      if ($valPat -and -not $valPat.Current.IsReadOnly) {
        $valPat.SetValue($prompt)
        Start-Sleep -Milliseconds 450
        $tree = Wake-GeminiUia $hwnd
        $sendBtn = Find-SendButton $tree.all
        if (-not $sendBtn -and $BackgroundMode) {
          Start-Sleep -Milliseconds 450
          $tree = Wake-GeminiUia $hwnd
          $sendBtn = Find-SendButton $tree.all
        }
        if ($sendBtn) { $inputMethod = 'value-pattern' }
      }
    } catch {}

    # 2) Fallback: Clipboard + Ctrl+V into focused composer
    if (-not $sendBtn) {
      $hadPriorClipText = $false
      $priorClipText = $null
      try {
        if ([System.Windows.Forms.Clipboard]::ContainsText()) {
          $hadPriorClipText = $true
          $priorClipText = [System.Windows.Forms.Clipboard]::GetText([System.Windows.Forms.TextDataFormat]::UnicodeText)
        }
      } catch {}
      try {
        [System.Windows.Forms.Clipboard]::SetText($prompt, [System.Windows.Forms.TextDataFormat]::UnicodeText)
        Focus-GeminiWindow $hwnd
        $tree = Wake-GeminiUia $hwnd
        $composer = Find-Composer $tree.all
        if (-not $composer) {
          Emit-Json @{ ok = $false; error = (U 'Kh\u00f4ng t\u00ecm th\u1ea5y \u00f4 nh\u1eadp sau khi chuy\u1ec3n c\u1eeda s\u1ed5.'); code = 'GEMINI_COMPOSER_NOT_FOUND' }
        }
        $clicked = Click-ElMouse $composer $hwnd
        if (-not $clicked) {
          try { $composer.SetFocus() } catch {}
        }
        Start-Sleep -Milliseconds 200
        [System.Windows.Forms.SendKeys]::SendWait('^a')
        Start-Sleep -Milliseconds 80
        [System.Windows.Forms.SendKeys]::SendWait('{BACKSPACE}')
        Start-Sleep -Milliseconds 80
        [System.Windows.Forms.SendKeys]::SendWait('^v')
        Start-Sleep -Milliseconds 550
        $tree = Wake-GeminiUia $hwnd
        $sendBtn = Find-SendButton $tree.all
        $inputMethod = 'clipboard'
      } finally {
        try {
          if ($hadPriorClipText -and $null -ne $priorClipText) {
            [System.Windows.Forms.Clipboard]::SetText($priorClipText, [System.Windows.Forms.TextDataFormat]::UnicodeText)
          }
        } catch {}
        Restore-ExternalForeground $prevFgSubmit $targetPid
      }
    }

    $sendMethod = 'none'
    $sent = $false
    $needsTaskConsent = $false
    $hasStop = $false
    $userQueriesAfter = $userQueriesBefore

    function Check-SubmitResult($curTree, $uqBefore, $uqIdBefore) {
      $stopEl = Find-StopButton $curTree.all
      $hs = [bool]$stopEl
      $uq = 0
      $lastUqId = ''
      for ($i = 0; $i -lt $curTree.all.Count; $i++) {
        $aidNow = Get-ElAid $curTree.all[$i]
        if ($aidNow -match '^user-query-content-') {
          $uq++
          $lastUqId = $aidNow
        }
      }
      $compNow = Find-Composer $curTree.all
      $cb = $false
      if ($compNow) {
        $cb = ((Get-ElClass $compNow) -match 'ql-blank')
      }
      $nc = Test-TaskConsentDialog $curTree.all
      $newUqId = ($lastUqId -and $lastUqId -ne $uqIdBefore)
      return @{
        sent = ($hs -or $uq -gt $uqBefore -or $newUqId -or $cb)
        hasStop = $hs
        userQueries = $uq
        lastUserQueryId = $lastUqId
        needsTaskConsent = $nc
      }
    }

    if ($sendBtn) {
      if (Invoke-El $sendBtn) {
        $sendMethod = 'invoke'
        $waitConfirmMs = if ($BackgroundMode) { 2200 } else { 1500 }
        $d1 = (Get-Date).AddMilliseconds($waitConfirmMs)
        while ((Get-Date) -lt $d1) {
          Start-Sleep -Milliseconds 300
          $tree = Wake-GeminiUia $hwnd
          $chk = Check-SubmitResult $tree $userQueriesBefore $lastUserQueryIdBefore
          $hasStop = $chk.hasStop
          $userQueriesAfter = $chk.userQueries
          $needsTaskConsent = $chk.needsTaskConsent
          $sent = $chk.sent
          if ($sent -or $needsTaskConsent) { break }
        }
      }
      if (-not $sent -and -not $needsTaskConsent) {
        $tree = Wake-GeminiUia $hwnd
        $sendBtnMouse = Find-SendButton $tree.all
        if ($sendBtnMouse -and (Click-ElMouse $sendBtnMouse $hwnd)) {
          $sendMethod = 'mouse'
        }
      }
    }
    if (-not $sent -and -not $needsTaskConsent -and $sendMethod -eq 'none') {
      Focus-GeminiWindow $hwnd
      [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
      $sendMethod = 'enter'
    }

    if (-not $sent -and -not $needsTaskConsent) {
      $deadline = (Get-Date).AddSeconds(4)
      while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 400
        $tree = Wake-GeminiUia $hwnd
        [void](Dismiss-OnboardingDialogs $tree.all)
        $chk = Check-SubmitResult $tree $userQueriesBefore $lastUserQueryIdBefore
        $hasStop = $chk.hasStop
        $userQueriesAfter = $chk.userQueries
        $needsTaskConsent = $chk.needsTaskConsent
        $sent = $chk.sent
        if ($sent -or $needsTaskConsent) { break }
      }
    }

    Emit-Json @{
      ok = $true
      sent = $sent
      needsTaskConsent = $needsTaskConsent
      method = "$inputMethod+$sendMethod"
      hasStopButton = $hasStop
      userQueryCount = $userQueriesAfter
    }
  }

  if ($Action -eq 'poll-state') {
    $tree = Wake-GeminiUia $hwnd
    $dismissed = Dismiss-OnboardingDialogs $tree.all
    if ($dismissed) {
      $tree = Wake-GeminiUia $hwnd
    }

    $account = Find-Account $tree.all
    $hasComposer = [bool](Find-Composer $tree.all)
    $stopVisible = [bool](Find-StopButton $tree.all)
    $userQueryCount = 0
    $lastUserQueryId = ''
    $responseContainers = @()
    $videoReadyCount = 0
    $videoPlayerCount = 0
    $stoppedByUserCount = 0
    $hasAuthText = $false
    $downloadButtons = @()
    $lastResponseId = ''

    for ($i = 0; $i -lt $tree.all.Count; $i++) {
      $el = $tree.all[$i]
      $aid = Get-ElAid $el
      $ct = Get-ControlTypeName $el
      $name = Get-ElName $el
      $cls = Get-ElClass $el

      if ($aid -match '^user-query-content-') {
        $userQueryCount++
        $lastUserQueryId = $aid
      }
      if ($aid -match '^model-response-message-content') {
        $responseContainers += $el
        $lastResponseId = $aid
      }

      if ($ct -eq 'Text') {
        if ($name -match (U '^(Video c\u1ee7a b\u1ea1n \u0111\u00e3 s\u1eb5n s\u00e0ng|Your video is ready)[!.\s]*$')) { $videoReadyCount++ }
        if ($name -match (U 'B\u1ea1n \u0111\u00e3 d\u1eebng vi\u1ec7c n\u00e0y|You stopped this response')) { $stoppedByUserCount++ }
        if ($name -match (U '\u0110\u0103ng nh\u1eadp \u0111\u1ec3 ti\u1ebfp t\u1ee5c|Sign in to continue|Vui l\u00f2ng \u0111\u0103ng nh\u1eadp|Please sign in')) { $hasAuthText = $true }
      }
      if ($ct -eq 'Button' -and $name -match (U 'Ph\u00e1t video|Play video')) { $videoPlayerCount++ }
      if ($ct -eq 'Button' -and $name -match (U 'T\u1ea3i video xu\u1ed1ng|Download video')) {
        $downloadButtons += @{
          name = $name
          enabled = (Get-ElEnabled $el)
          offscreen = (Get-ElOffscreen $el)
          disabledClass = ($cls -match 'disabled')
        }
      }
    }

    $taskModeActive = Test-TaskModeActive $tree.all
    $needsTaskConsent = Test-TaskConsentDialog $tree.all
    $hasVideoReadyText = ($videoReadyCount -gt 0)
    $hasVideoPlayer = ($videoPlayerCount -gt 0)
    $stoppedByUser = ($stoppedByUserCount -gt 0)

    $latestResponseText = ''
    $lastResponseDownloadButton = @{ found = $false; name = ''; enabled = $false; offscreen = $true; disabledClass = $false }
    $lastResponseHasVideoPlayer = $false
    if ($responseContainers.Count -gt 0) {
      $lastResp = $responseContainers[$responseContainers.Count - 1]
      $txtCond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Text
      )
      $txtEls = $lastResp.FindAll([System.Windows.Automation.TreeScope]::Descendants, $txtCond)
      $parts = @()
      for ($j = 0; $j -lt $txtEls.Count; $j++) {
        $t = Get-ElName $txtEls[$j]
        if ($t) { $parts += $t }
      }
      $joined = ($parts -join ' ').Trim()
      if ($joined.Length -gt 1500) { $joined = $joined.Substring(0, 1500) }
      $latestResponseText = $joined

      $btnCond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Button
      )
      $btnEls = $lastResp.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
      for ($j = $btnEls.Count - 1; $j -ge 0; $j--) {
        $bEl = $btnEls[$j]
        $bName = Get-ElName $bEl
        if (-not $lastResponseDownloadButton.found -and $bName -match (U 'T\u1ea3i video xu\u1ed1ng|Download video')) {
          $bCls = Get-ElClass $bEl
          $lastResponseDownloadButton = @{
            found = $true
            name = $bName
            enabled = (Get-ElEnabled $bEl)
            offscreen = (Get-ElOffscreen $bEl)
            disabledClass = ($bCls -match 'disabled')
          }
        }
        if ($bName -match (U 'Ph\u00e1t video|Play video')) {
          $lastResponseHasVideoPlayer = $true
        }
      }
    }

    $pr2 = Get-GeminiProcess
    Emit-Json @{
      ok = $true
      windowTitle = if ($pr2) { [string]$pr2.MainWindowTitle } else { '' }
      account = $account
      hasComposer = $hasComposer
      userQueryCount = $userQueryCount
      lastUserQueryId = $lastUserQueryId
      responseCount = $responseContainers.Count
      lastResponseId = $lastResponseId
      latestResponseText = $latestResponseText
      lastResponseDownloadButton = $lastResponseDownloadButton
      lastResponseHasVideoPlayer = $lastResponseHasVideoPlayer
      hasVideoReadyText = $hasVideoReadyText
      videoReadyCount = $videoReadyCount
      hasVideoPlayer = $hasVideoPlayer
      videoPlayerCount = $videoPlayerCount
      downloadButtons = $downloadButtons
      stopVisible = $stopVisible
      stoppedByUser = $stoppedByUser
      stoppedByUserCount = $stoppedByUserCount
      taskModeActive = $taskModeActive
      needsTaskConsent = $needsTaskConsent
      authRequired = ($hasAuthText -and -not $hasComposer)
      dismissedOverlay = $dismissed
    }
  }

  if ($Action -eq 'save-dialog') {
    $dlgRes = Handle-SaveDialog $targetPid $SaveAsPath 1500 ([bool]$BackgroundMode)
    Emit-Json @{
      ok = $true
      found = $dlgRes.found
      handled = $dlgRes.handled
      closed = $dlgRes.closed
      method = $dlgRes.method
    }
  }

  if ($Action -eq 'click-download') {
    $tree = Wake-GeminiUia $hwnd
    $dlBtn = $null
    $btnCount = 0

    if ($ResponseId) {
      $targetContainer = $null
      for ($i = $tree.all.Count - 1; $i -ge 0; $i--) {
        if ((Get-ElAid $tree.all[$i]) -eq $ResponseId) {
          $targetContainer = $tree.all[$i]
          break
        }
      }
      if ($targetContainer) {
        $btnCond = New-Object System.Windows.Automation.PropertyCondition(
          [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
          [System.Windows.Automation.ControlType]::Button
        )
        $cBtns = $targetContainer.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
        for ($j = $cBtns.Count - 1; $j -ge 0; $j--) {
          $bEl = $cBtns[$j]
          $bName = Get-ElName $bEl
          if ($bName -notmatch (U 'T\u1ea3i video xu\u1ed1ng|Download video')) { continue }
          $btnCount++
          $bCls = Get-ElClass $bEl
          if ((Get-ElEnabled $bEl) -and ($bCls -notmatch 'disabled')) {
            $dlBtn = $bEl
            break
          }
        }
      }
    } else {
      $allDlBtns = @()
      for ($i = 0; $i -lt $tree.all.Count; $i++) {
        $el = $tree.all[$i]
        if ((Get-ControlTypeName $el) -ne 'Button') { continue }
        $n = Get-ElName $el
        if ($n -notmatch (U 'T\u1ea3i video xu\u1ed1ng|Download video')) { continue }
        $allDlBtns += $el
      }
      $btnCount = $allDlBtns.Count
      if ($MinDownloadCount -gt 0 -and $allDlBtns.Count -lt $MinDownloadCount) {
        Emit-Json @{ ok = $true; clicked = $false; method = 'waiting-new-button'; count = $allDlBtns.Count; saveDialogHandled = $false }
      }
      if ($allDlBtns.Count -gt 0) {
        $candidate = $allDlBtns[$allDlBtns.Count - 1]
        $cls = Get-ElClass $candidate
        if ((Get-ElEnabled $candidate) -and ($cls -notmatch 'disabled')) {
          $dlBtn = $candidate
        }
      }
    }
    if (-not $dlBtn) {
      Emit-Json @{ ok = $true; clicked = $false; method = 'not-found-or-disabled'; count = $btnCount; saveDialogHandled = $false }
    }

    $method = 'none'
    if (-not $UseMouseFallback) {
      if (Invoke-El $dlBtn) { $method = 'invoke' }
    }
    if ($method -eq 'none') {
      if (Click-ElMouse $dlBtn $hwnd) { $method = 'mouse' }
    }

    $prevFgDl = Get-ExternalForeground $targetPid
    $saveDialogHandled = $false
    $saveDialogClosed = $false
    $saveDialogMethod = 'none'
    if ($method -ne 'none') {
      $dlgRes = Handle-SaveDialog $targetPid $SaveAsPath 6000 ([bool]$BackgroundMode)
      $saveDialogHandled = [bool]$dlgRes.handled
      $saveDialogClosed = [bool]$dlgRes.closed
      $saveDialogMethod = [string]$dlgRes.method
    }
    if ($BackgroundMode) {
      Restore-ExternalForeground $prevFgDl $targetPid
    }

    Emit-Json @{
      ok = $true
      clicked = ($method -ne 'none')
      method = $method
      saveDialogHandled = $saveDialogHandled
      saveDialogClosed = $saveDialogClosed
      saveDialogMethod = $saveDialogMethod
    }
  }

  if ($Action -eq 'list-accounts') {
    $tree0 = Wake-GeminiUia $hwnd
    $activeAccount = Find-Account $tree0.all
    $tree = Open-AccountSwitcher $hwnd
    if (-not $tree) {
      Emit-Json @{ ok = $false; error = (U 'Kh\u00f4ng m\u1edf \u0111\u01b0\u1ee3c h\u1ed9p tho\u1ea1i chuy\u1ec3n t\u00e0i kho\u1ea3n tr\u00ean App Gemini.'); code = 'GEMINI_SWITCHER_NOT_FOUND' }
    }
    $items = @()
    $seen = @{}
    for ($i = 0; $i -lt $tree.all.Count; $i++) {
      $el = $tree.all[$i]
      if ((Get-ControlTypeName $el) -ne 'Button') { continue }
      $cls = Get-ElClass $el
      if ($cls -notmatch 'account-switcher-item') { continue }
      $label = Get-ElName $el
      if (-not $label -or $label -notmatch '@') { continue }
      if ($seen.ContainsKey($label)) { continue }
      $seen[$label] = $true
      $items += @{
        label = $label
        isActive = ($cls -match 'active-account-header')
      }
    }
    [void](Close-AccountSwitcher $hwnd)
    Emit-Json @{
      ok = $true
      activeAccount = $activeAccount
      accounts = $items
    }
  }

  if ($Action -eq 'switch-account') {
    $target = ([string]$TargetEmail).Trim().ToLower()
    if (-not $target) {
      Emit-Json @{ ok = $false; error = (U 'Thi\u1ebfu email t\u00e0i kho\u1ea3n c\u1ea7n chuy\u1ec3n.'); code = 'GEMINI_INVALID_ACCOUNT' }
    }
    $tree0 = Wake-GeminiUia $hwnd
    $curAcc = Find-Account $tree0.all
    if ($curAcc -and $curAcc.ToLower().Contains($target)) {
      [void](Close-AccountSwitcher $hwnd)
      Emit-Json @{ ok = $true; switched = $true; alreadyActive = $true; account = $curAcc }
    }

    $tree = Open-AccountSwitcher $hwnd
    if (-not $tree) {
      Emit-Json @{ ok = $false; error = (U 'Kh\u00f4ng m\u1edf \u0111\u01b0\u1ee3c h\u1ed9p tho\u1ea1i chuy\u1ec3n t\u00e0i kho\u1ea3n tr\u00ean App Gemini.'); code = 'GEMINI_SWITCHER_NOT_FOUND' }
    }

    $targetBtn = $null
    for ($i = 0; $i -lt $tree.all.Count; $i++) {
      $el = $tree.all[$i]
      if ((Get-ControlTypeName $el) -ne 'Button') { continue }
      $cls = Get-ElClass $el
      if ($cls -notmatch 'account-switcher-item') { continue }
      $n = Get-ElName $el
      if ($n.ToLower().Contains($target)) {
        $targetBtn = $el
        break
      }
    }
    if (-not $targetBtn) {
      [void](Close-AccountSwitcher $hwnd)
      Emit-Json @{ ok = $false; error = (U 'Kh\u00f4ng t\u00ecm th\u1ea5y t\u00e0i kho\u1ea3n trong App Gemini: ') + $target; code = 'GEMINI_ACCOUNT_NOT_FOUND' }
    }

    $method = 'none'
    if (Invoke-El $targetBtn) { $method = 'invoke' }
    elseif (Click-ElMouse $targetBtn $hwnd) { $method = 'mouse' }

    $deadline = (Get-Date).AddSeconds(15)
    $switched = $false
    $afterAcc = $curAcc
    while ((Get-Date) -lt $deadline) {
      Start-Sleep -Milliseconds 600
      $prNow = Get-GeminiProcess
      if (-not $prNow) { continue }
      $hwnd = $prNow.MainWindowHandle
      try {
        $treeNow = Wake-GeminiUia $hwnd
        $afterAcc = Find-Account $treeNow.all
        if ($afterAcc -and $afterAcc.ToLower().Contains($target)) {
          $switched = $true
          break
        }
      } catch {}
    }

    if ($switched) {
      Start-Sleep -Milliseconds 800
    }
    Emit-Json @{
      ok = $true
      switched = $switched
      alreadyActive = $false
      method = $method
      account = $afterAcc
    }
  }

  if ($Action -eq 'read-usage') {
    [void](Close-AccountSwitcher $hwnd)

    function Extract-UsageFromTree($t) {
      $curText = ''
      $wkText = ''
      $tierText = ''
      $accText = Find-Account $t.all
      for ($i = 0; $i -lt $t.all.Count; $i++) {
        $el = $t.all[$i]
        $ct = Get-ControlTypeName $el
        $n = Get-ElName $el
        if ($ct -eq 'ListItem') {
          if (-not $curText -and $n -match (U 'M\u1ee9c s\u1eed d\u1ee5ng hi\u1ec7n t\u1ea1i|Current usage')) { $curText = $n }
          if (-not $wkText -and $n -match (U 'H\u1ea1n m\u1ee9c h\u1eb1ng tu\u1ea7n|Weekly limit')) { $wkText = $n }
        }
        if ($ct -eq 'Text' -and -not $tierText -and $n -match '^(PRO|ULTRA|FREE)$') {
          $tierText = $n
        }
      }
      return @{
        found = [bool]($curText -or $wkText)
        account = $accText
        planTier = $tierText
        currentItemText = $curText
        weeklyItemText = $wkText
      }
    }

    $tree = Wake-GeminiUia $hwnd
    $usage = Extract-UsageFromTree $tree
    if (-not $usage.found) {
      $settingsBtn = $null
      for ($i = $tree.all.Count - 1; $i -ge 0; $i--) {
        $el = $tree.all[$i]
        if ((Get-ControlTypeName $el) -ne 'Button') { continue }
        $n = Get-ElName $el
        if ($n -match (U '^(C\u00e0i \u0111\u1eb7t|Settings)$')) {
          $settingsBtn = $el
          break
        }
      }
      if ($settingsBtn) {
        [void](Expand-El $settingsBtn)
        Start-Sleep -Milliseconds 450
        $tree = Wake-GeminiUia $hwnd
        $usageItem = $null
        for ($i = $tree.all.Count - 1; $i -ge 0; $i--) {
          $el = $tree.all[$i]
          if ((Get-ControlTypeName $el) -ne 'MenuItem') { continue }
          $n = Get-ElName $el
          if ($n -match (U '^(H\u1ea1n m\u1ee9c s\u1eed d\u1ee5ng|Usage limits?|Usage)$')) {
            $usageItem = $el
            break
          }
        }
        if ($usageItem) {
          if (-not (Invoke-El $usageItem)) {
            [void](Click-ElMouse $usageItem $hwnd)
          }
          $deadline = (Get-Date).AddSeconds(6)
          while ((Get-Date) -lt $deadline) {
            Start-Sleep -Milliseconds 450
            $tree = Wake-GeminiUia $hwnd
            $usage = Extract-UsageFromTree $tree
            if ($usage.found) { break }
          }
        } else {
          [void](Collapse-El $settingsBtn)
        }
      }
    }

    Emit-Json @{
      ok = $true
      found = $usage.found
      account = $usage.account
      planTier = $usage.planTier
      currentItemText = $usage.currentItemText
      weeklyItemText = $usage.weeklyItemText
    }
  }
} catch {
  Emit-Json @{
    ok = $false
    error = $_.Exception.Message
    code = 'GEMINI_UIA_ERROR'
  }
}
