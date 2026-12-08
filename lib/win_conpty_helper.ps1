param(
  [string]$Cwd = "",
  [int]$Cols = 100,
  [int]$Rows = 30,
  [string]$CacheDir = ""
)

$ErrorActionPreference = "Stop"

try {
  [Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
  [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
} catch {}

if ($ExecutionContext.SessionState.LanguageMode -ne "FullLanguage") {
  [Console]::Error.WriteLine("ConPTY PowerShell helper requires FullLanguage mode.")
  exit 2
}

$CSharpSource = @'
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace AgyRemote {
  public sealed class WinConPtyBridge : IDisposable {
    private const uint PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE = 0x00020016;
    private const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
    private const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;
    private const uint STARTF_USESTDHANDLES = 0x00000100;
    private const int JobObjectExtendedLimitInformation = 9;
    private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
    private const uint WAIT_OBJECT_0 = 0x00000000;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct STARTUPINFOW {
      public uint cb;
      public IntPtr lpReserved;
      public IntPtr lpDesktop;
      public IntPtr lpTitle;
      public uint dwX;
      public uint dwY;
      public uint dwXSize;
      public uint dwYSize;
      public uint dwXCountChars;
      public uint dwYCountChars;
      public uint dwFillAttribute;
      public uint dwFlags;
      public ushort wShowWindow;
      public ushort cbReserved2;
      public IntPtr lpReserved2;
      public IntPtr hStdInput;
      public IntPtr hStdOutput;
      public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct STARTUPINFOEXW {
      public STARTUPINFOW StartupInfo;
      public IntPtr lpAttributeList;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_INFORMATION {
      public IntPtr hProcess;
      public IntPtr hThread;
      public uint dwProcessId;
      public uint dwThreadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_LIMIT_INFORMATION {
      public long PerProcessUserTimeLimit;
      public long PerJobUserTimeLimit;
      public uint LimitFlags;
      public UIntPtr MinimumWorkingSetSize;
      public UIntPtr MaximumWorkingSetSize;
      public uint ActiveProcessLimit;
      public UIntPtr Affinity;
      public uint PriorityClass;
      public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IO_COUNTERS {
      public ulong ReadOperationCount;
      public ulong WriteOperationCount;
      public ulong OtherOperationCount;
      public ulong ReadTransferCount;
      public ulong WriteTransferCount;
      public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
      public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
      public IO_COUNTERS IoInfo;
      public UIntPtr ProcessMemoryLimit;
      public UIntPtr JobMemoryLimit;
      public UIntPtr PeakProcessMemoryUsed;
      public UIntPtr PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CreatePipe(out IntPtr hReadPipe, out IntPtr hWritePipe, IntPtr lpPipeAttributes, uint nSize);

    [DllImport("kernel32.dll", SetLastError = false)]
    private static extern int CreatePseudoConsole(uint size, IntPtr hInput, IntPtr hOutput, uint dwFlags, out IntPtr phPC);

    [DllImport("kernel32.dll", SetLastError = false)]
    private static extern int ResizePseudoConsole(IntPtr hPC, uint size);

    [DllImport("kernel32.dll", SetLastError = false)]
    private static extern void ClosePseudoConsole(IntPtr hPC);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool InitializeProcThreadAttributeList(IntPtr lpAttributeList, int dwAttributeCount, int dwFlags, ref UIntPtr lpSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool UpdateProcThreadAttribute(IntPtr lpAttributeList, uint dwFlags, UIntPtr Attribute, IntPtr lpValue, UIntPtr cbSize, IntPtr lpPreviousValue, IntPtr lpReturnSize);

    [DllImport("kernel32.dll", SetLastError = false)]
    private static extern void DeleteProcThreadAttributeList(IntPtr lpAttributeList);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CreateProcessW(
      string lpApplicationName,
      StringBuilder lpCommandLine,
      IntPtr lpProcessAttributes,
      IntPtr lpThreadAttributes,
      bool bInheritHandles,
      uint dwCreationFlags,
      IntPtr lpEnvironment,
      string lpCurrentDirectory,
      ref STARTUPINFOEXW lpStartupInfo,
      out PROCESS_INFORMATION lpProcessInformation
    );

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateJobObjectW(IntPtr lpJobAttributes, string lpName);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr hJob, int JobObjectInformationClass, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION lpJobObjectInformation, uint cbJobObjectInformationLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool ReadFile(IntPtr hFile, byte[] lpBuffer, uint nNumberOfBytesToRead, out uint lpNumberOfBytesRead, IntPtr lpOverlapped);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool WriteFile(IntPtr hFile, byte[] lpBuffer, uint nNumberOfBytesToWrite, out uint lpNumberOfBytesWritten, IntPtr lpOverlapped);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    private readonly object _emitLock = new object();
    private readonly object _writeLock = new object();
    private readonly Stream _stdout = Console.OpenStandardOutput();
    private IntPtr _hpcon = IntPtr.Zero;
    private IntPtr _hPtyInWrite = IntPtr.Zero;
    private IntPtr _hPtyOutRead = IntPtr.Zero;
    private IntPtr _hProcess = IntPtr.Zero;
    private IntPtr _hThread = IntPtr.Zero;
    private IntPtr _hJob = IntPtr.Zero;
    private Thread _outThread;
    private volatile bool _closed = false;

    private static uint PackCoord(int cols, int rows) {
      int c = Math.Max(20, Math.Min(500, cols)) & 0xFFFF;
      int r = Math.Max(5, Math.Min(500, rows)) & 0xFFFF;
      return (uint)((r << 16) | c);
    }

    private void EmitLine(string jsonLine) {
      byte[] bytes = Encoding.UTF8.GetBytes(jsonLine + "\n");
      lock (_emitLock) {
        _stdout.Write(bytes, 0, bytes.Length);
        _stdout.Flush();
      }
    }

    public void Start(string shellCmd, string cwd, int cols, int rows) {
      IntPtr hPtyInRead;
      IntPtr hPtyOutWrite;
      if (!CreatePipe(out hPtyInRead, out _hPtyInWrite, IntPtr.Zero, 0)) {
        throw new Win32Exception(Marshal.GetLastWin32Error());
      }
      if (!CreatePipe(out _hPtyOutRead, out hPtyOutWrite, IntPtr.Zero, 0)) {
        throw new Win32Exception(Marshal.GetLastWin32Error());
      }

      int hr = CreatePseudoConsole(PackCoord(cols, rows), hPtyInRead, hPtyOutWrite, 0, out _hpcon);
      if (hr != 0) {
        throw new InvalidOperationException("CreatePseudoConsole failed: 0x" + hr.ToString("x8"));
      }
      CloseHandle(hPtyInRead);
      CloseHandle(hPtyOutWrite);

      UIntPtr attrSize = UIntPtr.Zero;
      InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref attrSize);
      IntPtr attrList = Marshal.AllocHGlobal((int)attrSize.ToUInt32());
      try {
        if (!InitializeProcThreadAttributeList(attrList, 1, 0, ref attrSize)) {
          throw new Win32Exception(Marshal.GetLastWin32Error());
        }
        try {
          if (!UpdateProcThreadAttribute(
            attrList,
            0,
            (UIntPtr)PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE,
            _hpcon,
            (UIntPtr)IntPtr.Size,
            IntPtr.Zero,
            IntPtr.Zero
          )) {
            throw new Win32Exception(Marshal.GetLastWin32Error());
          }

          var si = new STARTUPINFOEXW();
          si.StartupInfo.cb = (uint)Marshal.SizeOf(typeof(STARTUPINFOEXW));
          si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
          si.lpAttributeList = attrList;

          PROCESS_INFORMATION pi;
          var cmd = new StringBuilder(shellCmd);
          if (!CreateProcessW(
            null,
            cmd,
            IntPtr.Zero,
            IntPtr.Zero,
            false,
            EXTENDED_STARTUPINFO_PRESENT,
            IntPtr.Zero,
            cwd,
            ref si,
            out pi
          )) {
            throw new Win32Exception(Marshal.GetLastWin32Error());
          }
          _hProcess = pi.hProcess;
          _hThread = pi.hThread;
        } finally {
          DeleteProcThreadAttributeList(attrList);
        }
      } finally {
        Marshal.FreeHGlobal(attrList);
      }

      _hJob = CreateJobObjectW(IntPtr.Zero, null);
      if (_hJob != IntPtr.Zero) {
        var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(_hJob, JobObjectExtendedLimitInformation, ref info, (uint)Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION)));
        AssignProcessToJobObject(_hJob, _hProcess);
      }

      _outThread = new Thread(OutputLoop) { IsBackground = true };
      _outThread.Start();
    }

    private void OutputLoop() {
      byte[] buf = new byte[65536];
      uint read = 0;
      while (ReadFile(_hPtyOutRead, buf, (uint)buf.Length, out read, IntPtr.Zero) && read > 0) {
        string b64 = Convert.ToBase64String(buf, 0, (int)read);
        EmitLine("{\"type\":\"output\",\"data\":\"" + b64 + "\"}");
      }
    }

    public void WriteInput(string text) {
      if (_closed || string.IsNullOrEmpty(text) || _hPtyInWrite == IntPtr.Zero) return;
      byte[] data = Encoding.UTF8.GetBytes(text);
      lock (_writeLock) {
        int offset = 0;
        while (offset < data.Length) {
          int remaining = data.Length - offset;
          byte[] slice;
          if (offset == 0) {
            slice = data;
          } else {
            slice = new byte[remaining];
            Buffer.BlockCopy(data, offset, slice, 0, remaining);
          }
          uint written;
          if (!WriteFile(_hPtyInWrite, slice, (uint)slice.Length, out written, IntPtr.Zero) || written == 0) {
            break;
          }
          offset += (int)written;
        }
      }
    }

    public void Resize(int cols, int rows) {
      if (_closed || _hpcon == IntPtr.Zero) return;
      ResizePseudoConsole(_hpcon, PackCoord(cols, rows));
    }

    public bool IsExited() {
      if (_hProcess == IntPtr.Zero) return true;
      return WaitForSingleObject(_hProcess, 0) == WAIT_OBJECT_0;
    }

    public void Shutdown(bool terminate) {
      if (_closed) return;
      _closed = true;
      if (_hpcon != IntPtr.Zero) {
        ClosePseudoConsole(_hpcon);
        _hpcon = IntPtr.Zero;
      }
      if (_hPtyInWrite != IntPtr.Zero) {
        CloseHandle(_hPtyInWrite);
        _hPtyInWrite = IntPtr.Zero;
      }
      if (_hProcess != IntPtr.Zero) {
        if (terminate) {
          TerminateProcess(_hProcess, 1);
        }
        WaitForSingleObject(_hProcess, 2000);
      }
      if (_outThread != null) {
        _outThread.Join(2000);
      }
      uint code = 0;
      if (_hProcess != IntPtr.Zero) {
        GetExitCodeProcess(_hProcess, out code);
      }
      EmitLine("{\"type\":\"exit\",\"code\":" + code.ToString() + "}");
      Dispose();
    }

    public void Dispose() {
      if (_hPtyOutRead != IntPtr.Zero) { CloseHandle(_hPtyOutRead); _hPtyOutRead = IntPtr.Zero; }
      if (_hThread != IntPtr.Zero) { CloseHandle(_hThread); _hThread = IntPtr.Zero; }
      if (_hProcess != IntPtr.Zero) { CloseHandle(_hProcess); _hProcess = IntPtr.Zero; }
      if (_hJob != IntPtr.Zero) { CloseHandle(_hJob); _hJob = IntPtr.Zero; }
    }
  }
}
'@

$Loaded = $false
if (-not [string]::IsNullOrWhiteSpace($CacheDir)) {
  try {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $hashBytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($CSharpSource))
    $shortHash = ([System.BitConverter]::ToString($hashBytes)).Replace("-", "").ToLowerInvariant().Substring(0, 16)
    New-Item -ItemType Directory -Force -Path $CacheDir | Out-Null
    $dllPath = Join-Path $CacheDir ("win_conpty_" + $shortHash + ".dll")
    if (Test-Path -LiteralPath $dllPath) {
      [void][System.Reflection.Assembly]::LoadFrom($dllPath)
      $Loaded = $true
    } else {
      $tmpDll = Join-Path $CacheDir ("win_conpty_" + $shortHash + "." + $PID + ".tmp.dll")
      try {
        Add-Type -TypeDefinition $CSharpSource -OutputAssembly $tmpDll -ErrorAction Stop
        if (-not (Test-Path -LiteralPath $dllPath)) {
          Move-Item -LiteralPath $tmpDll -Destination $dllPath -ErrorAction SilentlyContinue
        }
      } finally {
        Remove-Item -LiteralPath $tmpDll -Force -ErrorAction SilentlyContinue
      }
      if (Test-Path -LiteralPath $dllPath) {
        [void][System.Reflection.Assembly]::LoadFrom($dllPath)
        $Loaded = $true
      }
    }
  } catch {
    $Loaded = $false
  }
}
if (-not $Loaded -and -not ("AgyRemote.WinConPtyBridge" -as [type])) {
  Add-Type -TypeDefinition $CSharpSource -ErrorAction Stop
}

$WorkDir = $Cwd
if ([string]::IsNullOrWhiteSpace($WorkDir) -or -not (Test-Path -LiteralPath $WorkDir -PathType Container)) {
  $WorkDir = [Environment]::GetFolderPath("UserProfile")
}

$env:TERM = "xterm-256color"
$env:COLORTERM = "truecolor"

$ShellPath = $null
foreach ($cand in @("pwsh.exe", "powershell.exe", $env:COMSPEC, "cmd.exe")) {
  if ([string]::IsNullOrWhiteSpace($cand)) { continue }
  $cmdInfo = Get-Command -Name $cand -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cmdInfo -and $cmdInfo.Source) {
    $ShellPath = '"' + $cmdInfo.Source + '"'
    break
  }
}
if (-not $ShellPath) { $ShellPath = "cmd.exe" }

$bridge = New-Object AgyRemote.WinConPtyBridge
$bridge.Start($ShellPath, $WorkDir, $Cols, $Rows)

$readerTask = [Console]::In.ReadLineAsync()
$terminateChild = $false

while (-not $bridge.IsExited()) {
  if ($readerTask.Wait(100)) {
    $line = $readerTask.Result
    if ($null -eq $line) {
      $terminateChild = $true
      break
    }
    $trimmed = $line.Trim()
    if ($trimmed.Length -gt 0) {
      try {
        $msg = $trimmed | ConvertFrom-Json
        if ($msg.type -eq "input" -and $msg.data) {
          $bridge.WriteInput([string]$msg.data)
        } elseif ($msg.type -eq "resize") {
          $bridge.Resize([int]$msg.cols, [int]$msg.rows)
        } elseif ($msg.type -eq "signal") {
          if ($msg.sig -eq "SIGINT") {
            $bridge.WriteInput([char]3)
          } else {
            $terminateChild = $true
            break
          }
        }
      } catch {}
    }
    $readerTask = [Console]::In.ReadLineAsync()
  }
}

$bridge.Shutdown($terminateChild)
