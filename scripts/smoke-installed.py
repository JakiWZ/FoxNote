"""Installs the packages just built on this Windows or Linux CI machine, asks the
bundled AI a question through the app's own engine guard, and takes a picture of
the open window. Meant for CI: it installs software.

Usage: smoke-installed.py <bundle folder> <output folder>
"""

import glob
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

WINDOWS = os.name == "nt"
PORT = 18099
KEY = "smoke-test-key"
# The "light" model of the catalog in src-tauri/src/models.rs.
MODEL_URL = "https://huggingface.co/ggml-org/gemma-4-E2B-it-GGUF/resolve/main/gemma-4-E2B-it-Q4_0.gguf"
MODEL_SHA = "8e30dff3ac4c8434c49a7036fa15564bdbb6044e42bf04550bf1a096ad7e6a52"


def install(bundle):
    """Installs the package and returns the app's path."""
    if WINDOWS:
        subprocess.run([glob.glob(f"{bundle}/nsis/*-setup.exe")[0], "/S"], check=True)
        return os.path.join(os.environ["LOCALAPPDATA"], "FoxNote", "foxnote-app.exe")
    deb = os.path.abspath(glob.glob(f"{bundle}/deb/*.deb")[0])
    subprocess.run(["sudo", "apt-get", "update", "-qq"], check=True)
    subprocess.run(
        ["sudo", "apt-get", "install", "-y", "-qq", deb, "xvfb", "imagemagick"],
        check=True,
        stdout=subprocess.DEVNULL,
    )
    return "/usr/bin/foxnote-app"


def download_model(path):
    digest = hashlib.sha256()
    with urllib.request.urlopen(MODEL_URL) as source, open(path, "wb") as dest:
        while chunk := source.read(1 << 20):
            digest.update(chunk)
            dest.write(chunk)
    assert digest.hexdigest() == MODEL_SHA, "wrong model checksum"


def call(path, body=None, timeout=2):
    request = urllib.request.Request(
        f"http://127.0.0.1:{PORT}{path}",
        data=body and json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.load(response)


def healthy():
    try:
        call("/health")
        return True
    except (urllib.error.URLError, OSError):
        return False


def wait(condition, seconds):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if condition():
            return True
        time.sleep(1)
    return False


def try_engine(app, work, out):
    model = os.path.join(work, "model.gguf")
    key_file = os.path.join(work, "key")
    download_model(model)
    with open(key_file, "w") as f:
        f.write(KEY)
    # Exactly what `engine::args` builds, or the guard refuses to start.
    args = f"-c 16384 -ngl 99 -np 1 -cram 0 -fa on -ctk q8_0 -ctv q8_0 --host 127.0.0.1 --port {PORT}"
    args = ["-m", model, *args.split(), "--api-key-file", key_file]
    args += ["--sleep-idle-seconds", "300", "--no-webui"]
    guard = subprocess.Popen([app, "--engine-guard", *args], stdin=subprocess.PIPE)
    started = time.monotonic()
    if not wait(lambda: healthy() or guard.poll() is not None, 180) or not healthy():
        print("guard exit code:", guard.poll())
        guard.kill()
        # The guard silences the engine: run it directly to see what it says.
        engine = os.path.join(os.path.dirname(app), "llama-server" + (".exe" if WINDOWS else ""))
        try:
            subprocess.run([engine, *args], timeout=60)
        except subprocess.TimeoutExpired:
            pass
        sys.exit("the engine did not start")
    print(f"engine ready after {time.monotonic() - started:.0f}s")
    question = {"role": "user", "content": "Rispondi solo con il numero: quanto fa 2+3?"}
    reply = call(
        "/v1/chat/completions",
        {
            "messages": [question],
            "max_tokens": 20,
            "chat_template_kwargs": {"enable_thinking": False},
        },
        timeout=300,
    )
    with open(os.path.join(out, "reply.json"), "w") as f:
        json.dump(reply, f, indent=2)
    answer = reply["choices"][0]["message"]["content"]
    print("the AI answered:", answer)
    assert "5" in answer
    # The app going away closes the guard's stdin: no engine may be left running.
    guard.stdin.close()
    assert wait(lambda: not healthy(), 15), "engine still running after the app closed"
    print("the engine stopped with the app")


def screenshot(path):
    if WINDOWS:
        script = (
            "Add-Type -AssemblyName System.Windows.Forms,System.Drawing;"
            "$b=[Windows.Forms.Screen]::PrimaryScreen.Bounds;"
            "$i=New-Object Drawing.Bitmap $b.Width,$b.Height;"
            "[Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size);"
            f"$i.Save('{path}')"
        )
        subprocess.run(["powershell", "-NoProfile", "-Command", script], check=True)
    else:
        subprocess.run(["import", "-window", "root", path], check=True)


def try_window(command, name, out):
    """Opens the app and pictures it after 10 and 30 seconds."""
    if not WINDOWS:
        # Without a session bus, as on a CI machine, the window stays black for 30 s.
        command = ["dbus-run-session", "--", *command]
    with open(os.path.join(out, f"{name}.log"), "w") as log:
        app = subprocess.Popen(command, stdout=log, stderr=log)
        for seconds, pause in ((10, 10), (30, 20)):
            time.sleep(pause)
            assert app.poll() is None, f"{name} closed by itself: {app.poll()}"
            screenshot(os.path.join(out, f"{name}-{seconds}.png"))
        app.kill()


def main():
    bundle, out = sys.argv[1], os.path.abspath(sys.argv[2])
    os.makedirs(out, exist_ok=True)
    app = install(bundle)
    if WINDOWS:
        try_window([app], "installed", out)
    else:
        os.environ["DISPLAY"] = ":99"
        os.environ["APPIMAGE_EXTRACT_AND_RUN"] = "1"
        subprocess.Popen(["Xvfb", ":99", "-screen", "0", "1280x820x24"])
        time.sleep(2)
        try_window([app], "deb", out)
        subprocess.run(["pkill", "-f", "foxnote-app"])
        appimage = os.path.abspath(glob.glob(f"{bundle}/appimage/*.AppImage")[0])
        os.chmod(appimage, 0o755)
        try_window([appimage], "appimage", out)
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as work:
        try_engine(app, work, out)


main()
