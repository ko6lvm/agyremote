#!/usr/bin/env python3
"""Minimal stdlib PTY helper using JSON-line framing for stdin/stdout."""

import base64
import errno
import fcntl
import json
import os
import pty
import select
import shutil
import signal
import struct
import sys
import termios


def set_winsize(fd: int, rows: int, cols: int) -> None:
    rows = max(5, min(500, rows))
    cols = max(20, min(500, cols))
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def emit(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def resolve_shell() -> str:
    env_shell = (os.environ.get("SHELL") or "").strip()
    candidates = []
    if env_shell:
        if os.path.isabs(env_shell):
            candidates.append(env_shell)
        else:
            found = shutil.which(env_shell)
            if found:
                candidates.append(found)
    if sys.platform == "darwin":
        candidates.extend(["/bin/zsh", "/bin/bash", "/bin/sh"])
    else:
        candidates.extend(["/bin/bash", "/bin/zsh", "/bin/sh"])
    for cand in candidates:
        if cand and os.path.isfile(cand) and os.access(cand, os.X_OK):
            return cand
    return "/bin/sh"


def main() -> int:
    cwd = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser("~")
    cols = int(sys.argv[2]) if len(sys.argv) > 2 else 100
    rows = int(sys.argv[3]) if len(sys.argv) > 3 else 30

    if not os.path.isdir(cwd):
        cwd = os.path.expanduser("~")

    shell = resolve_shell()
    master_fd, slave_fd = pty.openpty()
    set_winsize(master_fd, rows, cols)

    pid = os.fork()
    if pid == 0:
        os.close(master_fd)
        os.setsid()
        fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)
        os.dup2(slave_fd, 0)
        os.dup2(slave_fd, 1)
        os.dup2(slave_fd, 2)
        if slave_fd > 2:
            os.close(slave_fd)
        os.chdir(cwd)
        env = dict(os.environ)
        env.setdefault("TERM", "xterm-256color")
        env.setdefault("COLORTERM", "truecolor")
        shell_name = os.path.basename(shell) or "bash"
        login_argv0 = shell_name if shell_name.startswith("-") else f"-{shell_name}"
        os.execvpe(shell, [login_argv0], env)
        os._exit(127)

    os.close(slave_fd)
    stdin_fd = sys.stdin.fileno()
    os.set_blocking(stdin_fd, False)
    os.set_blocking(master_fd, False)

    stdin_buf = b""
    master_write_buf = bytearray()
    stdin_eof = False
    exit_code = 0

    try:
        while True:
            watch_fds = [master_fd]
            if not stdin_eof:
                watch_fds.append(stdin_fd)
            write_fds = [master_fd] if master_write_buf else []
            rlist, wlist, _ = select.select(watch_fds, write_fds, [], 0.25)

            if stdin_fd in rlist:
                try:
                    chunk = os.read(stdin_fd, 65536)
                except BlockingIOError:
                    chunk = b""
                if not chunk:
                    stdin_eof = True
                    break
                stdin_buf += chunk
                while b"\n" in stdin_buf:
                    line, stdin_buf = stdin_buf.split(b"\n", 1)
                    if not line.strip():
                        continue
                    try:
                        msg = json.loads(line.decode("utf-8", errors="replace"))
                    except json.JSONDecodeError:
                        continue
                    mtype = msg.get("type")
                    if mtype == "input":
                        data = msg.get("data", "")
                        if isinstance(data, str) and data:
                            master_write_buf.extend(data.encode("utf-8"))
                    elif mtype == "resize":
                        try:
                            set_winsize(
                                master_fd,
                                int(msg.get("rows", rows)),
                                int(msg.get("cols", cols)),
                            )
                        except (TypeError, ValueError, OSError):
                            pass
                    elif mtype == "signal":
                        sig_name = msg.get("sig", "SIGINT")
                        if sig_name == "SIGINT":
                            # Send ETX (^C) to the PTY line discipline so foreground job groups receive SIGINT
                            master_write_buf.extend(b"\x03")
                        else:
                            sig = signal.SIGTERM if sig_name == "SIGTERM" else signal.SIGHUP
                            try:
                                os.killpg(pid, sig)
                            except OSError:
                                pass

            if master_fd in wlist and master_write_buf:
                try:
                    written = os.write(master_fd, master_write_buf)
                    if written > 0:
                        del master_write_buf[:written]
                except BlockingIOError:
                    pass
                except OSError:
                    master_write_buf.clear()

            if master_fd in rlist:
                try:
                    out = os.read(master_fd, 65536)
                except BlockingIOError:
                    continue
                except OSError as exc:
                    if exc.errno in (errno.EAGAIN, errno.EWOULDBLOCK):
                        continue
                    out = b""
                if not out:
                    break
                emit({"type": "output", "data": base64.b64encode(out).decode("ascii")})

            wpid, status = os.waitpid(pid, os.WNOHANG)
            if wpid == pid:
                if os.WIFEXITED(status):
                    exit_code = os.WEXITSTATUS(status)
                elif os.WIFSIGNALED(status):
                    exit_code = 128 + os.WTERMSIG(status)
                # Drain any trailing output in master_fd
                while True:
                    try:
                        out = os.read(master_fd, 65536)
                    except OSError:
                        out = b""
                    if not out:
                        break
                    emit({"type": "output", "data": base64.b64encode(out).decode("ascii")})
                break
    finally:
        try:
            os.killpg(pid, signal.SIGHUP)
        except OSError:
            pass
        try:
            os.close(master_fd)
        except OSError:
            pass
        try:
            os.waitpid(pid, os.WNOHANG)
        except OSError:
            pass

    emit({"type": "exit", "code": exit_code})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
