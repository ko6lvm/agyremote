#!/usr/bin/env python3
"""Minimal zero-dependency Windows ConPTY helper using ctypes and JSON-line framing."""

import base64
import ctypes
import json
import os
import shutil
import sys
import threading

if sys.platform == "win32":
    from ctypes import wintypes

    PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE = 0x00020016
    EXTENDED_STARTUPINFO_PRESENT = 0x00080000
    CREATE_SUSPENDED = 0x00000004
    CREATE_UNICODE_ENVIRONMENT = 0x00000400
    STARTF_USESTDHANDLES = 0x00000100
    JOB_OBJECT_EXTENDED_LIMIT_INFO_CLASS = 9
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000
    INFINITE = 0xFFFFFFFF
    WAIT_OBJECT_0 = 0x00000000
    ERROR_INSUFFICIENT_BUFFER = 122

    HPCON = wintypes.HANDLE

    class STARTUPINFOW(ctypes.Structure):
        _fields_ = [
            ("cb", wintypes.DWORD),
            ("lpReserved", wintypes.LPWSTR),
            ("lpDesktop", wintypes.LPWSTR),
            ("lpTitle", wintypes.LPWSTR),
            ("dwX", wintypes.DWORD),
            ("dwY", wintypes.DWORD),
            ("dwXSize", wintypes.DWORD),
            ("dwYSize", wintypes.DWORD),
            ("dwXCountChars", wintypes.DWORD),
            ("dwYCountChars", wintypes.DWORD),
            ("dwFillAttribute", wintypes.DWORD),
            ("dwFlags", wintypes.DWORD),
            ("wShowWindow", wintypes.WORD),
            ("cbReserved2", wintypes.WORD),
            ("lpReserved2", ctypes.c_void_p),
            ("hStdInput", wintypes.HANDLE),
            ("hStdOutput", wintypes.HANDLE),
            ("hStdError", wintypes.HANDLE),
        ]

    class STARTUPINFOEXW(ctypes.Structure):
        _fields_ = [
            ("StartupInfo", STARTUPINFOW),
            ("lpAttributeList", ctypes.c_void_p),
        ]

    class PROCESS_INFORMATION(ctypes.Structure):
        _fields_ = [
            ("hProcess", wintypes.HANDLE),
            ("hThread", wintypes.HANDLE),
            ("dwProcessId", wintypes.DWORD),
            ("dwThreadId", wintypes.DWORD),
        ]

    class JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
        _fields_ = [
            ("PerProcessUserTimeLimit", ctypes.c_int64),
            ("PerJobUserTimeLimit", ctypes.c_int64),
            ("LimitFlags", wintypes.DWORD),
            ("MinimumWorkingSetSize", ctypes.c_size_t),
            ("MaximumWorkingSetSize", ctypes.c_size_t),
            ("ActiveProcessLimit", wintypes.DWORD),
            ("Affinity", ctypes.c_size_t),
            ("PriorityClass", wintypes.DWORD),
            ("SchedulingClass", wintypes.DWORD),
        ]

    class IO_COUNTERS(ctypes.Structure):
        _fields_ = [
            ("ReadOperationCount", ctypes.c_uint64),
            ("WriteOperationCount", ctypes.c_uint64),
            ("OtherOperationCount", ctypes.c_uint64),
            ("ReadTransferCount", ctypes.c_uint64),
            ("WriteTransferCount", ctypes.c_uint64),
            ("OtherTransferCount", ctypes.c_uint64),
        ]

    class JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
        _fields_ = [
            ("BasicLimitInformation", JOBOBJECT_BASIC_LIMIT_INFORMATION),
            ("IoInfo", IO_COUNTERS),
            ("ProcessMemoryLimit", ctypes.c_size_t),
            ("JobMemoryLimit", ctypes.c_size_t),
            ("PeakProcessMemoryUsed", ctypes.c_size_t),
            ("PeakJobMemoryUsed", ctypes.c_size_t),
        ]


def pack_coord(cols: int, rows: int) -> int:
    c = max(20, min(500, int(cols))) & 0xFFFF
    r = max(5, min(500, int(rows))) & 0xFFFF
    return (r << 16) | c


def resolve_windows_shell(explicit_shell: str = "") -> str:
    candidates = []
    if explicit_shell:
        candidates.append(explicit_shell)
    candidates.extend(["pwsh.exe", "powershell.exe", os.environ.get("COMSPEC") or "cmd.exe", "cmd.exe"])
    for cand in candidates:
        if not cand:
            continue
        if os.path.isabs(cand) and os.path.isfile(cand):
            return f'"{cand}"'
        found = shutil.which(cand)
        if found:
            return f'"{found}"'
    return "cmd.exe"


def _bind_kernel32():
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)

    k32.CreatePipe.argtypes = [
        ctypes.POINTER(wintypes.HANDLE),
        ctypes.POINTER(wintypes.HANDLE),
        ctypes.c_void_p,
        wintypes.DWORD,
    ]
    k32.CreatePipe.restype = wintypes.BOOL

    k32.CreatePseudoConsole.argtypes = [
        ctypes.c_uint32,
        wintypes.HANDLE,
        wintypes.HANDLE,
        wintypes.DWORD,
        ctypes.POINTER(HPCON),
    ]
    k32.CreatePseudoConsole.restype = ctypes.c_long

    k32.ResizePseudoConsole.argtypes = [HPCON, ctypes.c_uint32]
    k32.ResizePseudoConsole.restype = ctypes.c_long

    k32.ClosePseudoConsole.argtypes = [HPCON]
    k32.ClosePseudoConsole.restype = None

    k32.InitializeProcThreadAttributeList.argtypes = [
        ctypes.c_void_p,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.POINTER(ctypes.c_size_t),
    ]
    k32.InitializeProcThreadAttributeList.restype = wintypes.BOOL

    k32.UpdateProcThreadAttribute.argtypes = [
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.c_size_t,
        ctypes.c_void_p,
        ctypes.c_size_t,
        ctypes.c_void_p,
        ctypes.c_void_p,
    ]
    k32.UpdateProcThreadAttribute.restype = wintypes.BOOL

    k32.DeleteProcThreadAttributeList.argtypes = [ctypes.c_void_p]
    k32.DeleteProcThreadAttributeList.restype = None

    k32.CreateProcessW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.LPWSTR,
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.BOOL,
        wintypes.DWORD,
        ctypes.c_void_p,
        wintypes.LPCWSTR,
        ctypes.c_void_p,
        ctypes.POINTER(PROCESS_INFORMATION),
    ]
    k32.CreateProcessW.restype = wintypes.BOOL

    k32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
    k32.CreateJobObjectW.restype = wintypes.HANDLE

    k32.SetInformationJobObject.argtypes = [
        wintypes.HANDLE,
        ctypes.c_int,
        ctypes.c_void_p,
        wintypes.DWORD,
    ]
    k32.SetInformationJobObject.restype = wintypes.BOOL

    k32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    k32.AssignProcessToJobObject.restype = wintypes.BOOL

    k32.ResumeThread.argtypes = [wintypes.HANDLE]
    k32.ResumeThread.restype = wintypes.DWORD

    k32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    k32.WaitForSingleObject.restype = wintypes.DWORD

    k32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    k32.GetExitCodeProcess.restype = wintypes.BOOL

    k32.ReadFile.argtypes = [
        wintypes.HANDLE,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.DWORD),
        ctypes.c_void_p,
    ]
    k32.ReadFile.restype = wintypes.BOOL

    k32.WriteFile.argtypes = [
        wintypes.HANDLE,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(wintypes.DWORD),
        ctypes.c_void_p,
    ]
    k32.WriteFile.restype = wintypes.BOOL

    k32.TerminateProcess.argtypes = [wintypes.HANDLE, wintypes.UINT]
    k32.TerminateProcess.restype = wintypes.BOOL

    k32.CloseHandle.argtypes = [wintypes.HANDLE]
    k32.CloseHandle.restype = wintypes.BOOL

    return k32


def main() -> int:
    if sys.platform != "win32":
        sys.stderr.write("win_conpty_helper.py requires Windows\n")
        return 1

    try:
        sys.stdout.reconfigure(encoding="utf-8", write_through=True)
    except Exception:
        pass

    cwd = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser("~")
    cols = int(sys.argv[2]) if len(sys.argv) > 2 else 100
    rows = int(sys.argv[3]) if len(sys.argv) > 3 else 30
    explicit_shell = sys.argv[4] if len(sys.argv) > 4 else ""

    if not os.path.isdir(cwd):
        cwd = os.path.expanduser("~")

    k32 = _bind_kernel32()
    emit_lock = threading.Lock()
    write_lock = threading.Lock()
    hpcon_lock = threading.Lock()
    hpcon_closed = False

    def emit(obj: dict) -> None:
        line = (json.dumps(obj, separators=(",", ":")) + "\n").encode("utf-8")
        with emit_lock:
            sys.stdout.buffer.write(line)
            sys.stdout.buffer.flush()

    h_pty_in_read = wintypes.HANDLE()
    h_pty_in_write = wintypes.HANDLE()
    h_pty_out_read = wintypes.HANDLE()
    h_pty_out_write = wintypes.HANDLE()

    if not k32.CreatePipe(ctypes.byref(h_pty_in_read), ctypes.byref(h_pty_in_write), None, 0):
        raise ctypes.WinError(ctypes.get_last_error())
    if not k32.CreatePipe(ctypes.byref(h_pty_out_read), ctypes.byref(h_pty_out_write), None, 0):
        raise ctypes.WinError(ctypes.get_last_error())

    hpcon = HPCON()
    hr = k32.CreatePseudoConsole(
        pack_coord(cols, rows),
        h_pty_in_read,
        h_pty_out_write,
        0,
        ctypes.byref(hpcon),
    )
    if hr != 0:
        raise OSError(f"CreatePseudoConsole failed: HRESULT 0x{hr & 0xFFFFFFFF:08x}")

    # Close PTY-side pipe ends in parent immediately so closing ConPTY signals EOF cleanly
    k32.CloseHandle(h_pty_in_read)
    k32.CloseHandle(h_pty_out_write)

    attr_size = ctypes.c_size_t(0)
    k32.InitializeProcThreadAttributeList(None, 1, 0, ctypes.byref(attr_size))
    err = ctypes.get_last_error()
    if attr_size.value == 0 and err != ERROR_INSUFFICIENT_BUFFER:
        raise ctypes.WinError(err)

    attr_buf = ctypes.create_string_buffer(attr_size.value)
    if not k32.InitializeProcThreadAttributeList(attr_buf, 1, 0, ctypes.byref(attr_size)):
        raise ctypes.WinError(ctypes.get_last_error())

    if not k32.UpdateProcThreadAttribute(
        attr_buf,
        0,
        PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE,
        ctypes.c_void_p(hpcon.value),
        ctypes.sizeof(ctypes.c_void_p),
        None,
        None,
    ):
        k32.DeleteProcThreadAttributeList(attr_buf)
        raise ctypes.WinError(ctypes.get_last_error())

    si = STARTUPINFOEXW()
    si.StartupInfo.cb = ctypes.sizeof(STARTUPINFOEXW)
    si.StartupInfo.dwFlags = STARTF_USESTDHANDLES
    si.lpAttributeList = ctypes.cast(attr_buf, ctypes.c_void_p)

    pi = PROCESS_INFORMATION()
    cmd_buf = ctypes.create_unicode_buffer(resolve_windows_shell(explicit_shell))

    child_env = dict(os.environ)
    child_env.setdefault("TERM", "xterm-256color")
    child_env.setdefault("COLORTERM", "truecolor")
    env_block = "\0".join(
        f"{k}={v}" for k, v in sorted(child_env.items(), key=lambda kv: kv[0].upper())
    ) + "\0\0"
    env_buf = ctypes.create_unicode_buffer(env_block)

    created = k32.CreateProcessW(
        None,
        cmd_buf,
        None,
        None,
        False,
        EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED,
        ctypes.cast(env_buf, ctypes.c_void_p),
        cwd,
        ctypes.byref(si),
        ctypes.byref(pi),
    )
    k32.DeleteProcThreadAttributeList(attr_buf)
    if not created:
        last_err = ctypes.get_last_error()
        k32.ClosePseudoConsole(hpcon)
        k32.CloseHandle(h_pty_in_write)
        k32.CloseHandle(h_pty_out_read)
        raise ctypes.WinError(last_err)

    h_job = k32.CreateJobObjectW(None, None)
    if h_job:
        limit = JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
        limit.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        k32.SetInformationJobObject(
            h_job,
            JOB_OBJECT_EXTENDED_LIMIT_INFO_CLASS,
            ctypes.byref(limit),
            ctypes.sizeof(limit),
        )
        k32.AssignProcessToJobObject(h_job, pi.hProcess)
    k32.ResumeThread(pi.hThread)

    stop_event = threading.Event()
    terminate_requested = threading.Event()

    def write_pty(raw_bytes: bytes) -> None:
        if not raw_bytes or stop_event.is_set():
            return
        with write_lock:
            buf = ctypes.create_string_buffer(raw_bytes, len(raw_bytes))
            offset = 0
            total = len(raw_bytes)
            while offset < total:
                written = wintypes.DWORD(0)
                ptr = ctypes.c_void_p(ctypes.addressof(buf) + offset)
                ok = k32.WriteFile(h_pty_in_write, ptr, total - offset, ctypes.byref(written), None)
                if not ok or written.value == 0:
                    break
                offset += written.value

    def output_loop() -> None:
        buf = ctypes.create_string_buffer(65536)
        bytes_read = wintypes.DWORD(0)
        while True:
            ok = k32.ReadFile(h_pty_out_read, buf, 65536, ctypes.byref(bytes_read), None)
            if not ok or bytes_read.value == 0:
                break
            chunk = buf.raw[: bytes_read.value]
            emit({"type": "output", "data": base64.b64encode(chunk).decode("ascii")})

    def input_loop() -> None:
        while not stop_event.is_set():
            line_bytes = sys.stdin.buffer.readline()
            if not line_bytes:
                terminate_requested.set()
                stop_event.set()
                break
            text = line_bytes.decode("utf-8", errors="replace").strip()
            if not text:
                continue
            try:
                msg = json.loads(text)
            except json.JSONDecodeError:
                continue
            mtype = msg.get("type")
            if mtype == "input":
                data = msg.get("data", "")
                if isinstance(data, str) and data:
                    write_pty(data.encode("utf-8"))
            elif mtype == "resize":
                try:
                    coord = pack_coord(int(msg.get("cols", cols)), int(msg.get("rows", rows)))
                    with hpcon_lock:
                        if not hpcon_closed:
                            k32.ResizePseudoConsole(hpcon, coord)
                except (TypeError, ValueError):
                    pass
            elif mtype == "signal":
                sig_name = msg.get("sig", "SIGINT")
                if sig_name == "SIGINT":
                    write_pty(b"\x03")
                else:
                    terminate_requested.set()
                    stop_event.set()
                    break

    out_thread = threading.Thread(target=output_loop, daemon=True)
    in_thread = threading.Thread(target=input_loop, daemon=True)
    out_thread.start()
    in_thread.start()

    while not stop_event.is_set():
        rc = k32.WaitForSingleObject(pi.hProcess, 200)
        if rc == WAIT_OBJECT_0:
            stop_event.set()
            break

    # ClosePseudoConsole while output_loop is actively draining h_pty_out_read to prevent deadlocks
    with hpcon_lock:
        hpcon_closed = True
        k32.ClosePseudoConsole(hpcon)
    k32.CloseHandle(h_pty_in_write)

    if terminate_requested.is_set():
        k32.TerminateProcess(pi.hProcess, 1)
    k32.WaitForSingleObject(pi.hProcess, 2000)

    exit_code_dw = wintypes.DWORD(0)
    k32.GetExitCodeProcess(pi.hProcess, ctypes.byref(exit_code_dw))
    out_thread.join(timeout=2.0)

    k32.CloseHandle(h_pty_out_read)
    k32.CloseHandle(pi.hThread)
    k32.CloseHandle(pi.hProcess)
    if h_job:
        k32.CloseHandle(h_job)

    emit({"type": "exit", "code": int(exit_code_dw.value)})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
