#!/usr/bin/env python3
"""Puts the built site (dist/) on the web server over SFTP, sending only what has changed.

The server keeps a list of what it was last sent (deployed.sha256), so nothing is
fetched back to compare. Everything goes in two connections at most, as the host
turns away a client that opens many. index.html is sent last, so that the page
never names a file that is not there yet.

Settings come from the environment: DEPLOY_HOST, DEPLOY_USER, DEPLOY_DIR (the
site's folder under the account) and DEPLOY_KEY_FILE.
"""
import hashlib
import os
import posixpath
import subprocess
import sys
import tempfile

DIST = "dist"
MANIFEST = "deployed.sha256"


def settings():
    return [os.environ[n] for n in ("DEPLOY_HOST", "DEPLOY_USER", "DEPLOY_DIR", "DEPLOY_KEY_FILE")]


def sftp(commands):
    host, user, _, key = settings()
    run = subprocess.run(
        ["sftp", "-q", "-b", "-", "-i", key, "-o", "IdentitiesOnly=yes", "-o", "ConnectTimeout=30",
         "-o", "ServerAliveInterval=15", f"{user}@{host}"],
        input="".join(c + "\n" for c in commands), capture_output=True, text=True, timeout=900)
    if run.returncode:
        sys.exit(f"sftp failed ({run.returncode}): {run.stderr[-800:]}")
    return run.stdout


def local_files():
    out = {}
    for folder, _, names in os.walk(DIST):
        for name in names:
            path = os.path.join(folder, name)
            with open(path, "rb") as f:
                out[os.path.relpath(path, DIST).replace(os.sep, "/")] = hashlib.sha256(f.read()).hexdigest()
    return out


def plan(new, old):
    """What to send, in order, and which old built files to take away."""
    changed = sorted((p for p in new if old.get(p) != new[p]), key=lambda p: (p == "index.html", not p.startswith("assets/"), p))
    # Only the hashed bundles are removed: anything else on the server may have been put there by hand.
    stale = sorted(p for p in old if p not in new and p.startswith("assets/"))
    return changed, stale


def main():
    base = settings()[2].rstrip("/")
    new = local_files()
    if "index.html" not in new:
        sys.exit("Nothing built: dist/index.html is missing.")
    with tempfile.TemporaryDirectory() as tmp:
        got = os.path.join(tmp, MANIFEST)
        sftp([f'-get "{base}/{MANIFEST}" "{got}"'])
        old = {}
        if os.path.exists(got):
            with open(got) as f:
                old = {line.split("  ", 1)[1]: line.split("  ", 1)[0] for line in f.read().splitlines() if "  " in line}
        changed, stale = plan(new, old)
        folders = sorted({posixpath.dirname(p) for p in changed} - {""})
        commands = []
        for folder in folders:
            parts = folder.split("/")
            commands += [f'-mkdir "{base}/{"/".join(parts[:i + 1])}"' for i in range(len(parts))]
        for p in changed:
            commands += [f'put "{DIST}/{p}" "{base}/{p}"', f'chmod 644 "{base}/{p}"']
        commands += [f'-rm "{base}/{p}"' for p in stale]
        listing = os.path.join(tmp, "new")
        with open(listing, "w") as f:
            f.write("".join(f"{digest}  {p}\n" for p, digest in sorted(new.items())))
        commands.append(f'put "{listing}" "{base}/{MANIFEST}"')
        sftp(commands)
    print(f"Sent {len(changed)} of {len(new)} files; removed {len(stale)} old ones.")


if __name__ == "__main__":
    main()
