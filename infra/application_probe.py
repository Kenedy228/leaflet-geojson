"""Read the application's public startup event and wait for usable dependencies."""

from contextlib import contextmanager
import json
import os
from pathlib import Path
import subprocess
import time
import urllib.error
import urllib.request

import manage


def events(log: Path) -> list[dict]:
    result = []
    for line in log.read_text(encoding="utf-8").splitlines():
        try:
            value = json.loads(line)
        except ValueError:
            continue  # JVM warnings are not application events.
        if isinstance(value, dict):
            result.append(value)
    return result


def wait_ready(base: str, timeout: float = 30) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(base + "/actuator/health/readiness", timeout=3) as response:
                if response.status == 200 and json.load(response) == {"status": "UP"}:
                    return
        except (OSError, urllib.error.URLError, ValueError):
            pass
        time.sleep(0.1)
    raise RuntimeError("Application readiness timed out")


def wait_application(process: subprocess.Popen, log: Path, timeout: float = 90) -> str:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError("Test application exited during startup; inspect startup_failed")
        for event in events(log):
            port = event.get("http_port")
            if event.get("event") == "application_ready" and type(port) is int and 0 < port < 65536:
                base = f"http://127.0.0.1:{port}"
                wait_ready(base, max(0, deadline - time.monotonic()))
                return base
        time.sleep(0.1)
    raise RuntimeError("Test application startup timed out")


def packaged_test_database(suite: str):
    # Ignore settings that could redirect tests to the user's application or database.
    prefixes = ("DB_", "TEST_DB_", "SPRING_", "FLYWAY_", "SERVER_", "CORS_",
                "MANAGEMENT_", "LOGGING_")
    java_options = ("JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS", "_JAVA_OPTIONS")
    env = {key: value for key, value in os.environ.items()
           if not key.startswith(prefixes) and key not in java_options}
    env.update(DB_USER="gis", SPRING_PROFILES_ACTIVE="demo")
    return manage.isolated_database(env, "leaflet-geojson-" + suite)


@contextmanager
def application(env: dict[str, str], log: Path):
    java = str(Path(env["JAVA_HOME"]) / "bin/java") if env.get("JAVA_HOME") else "java"
    with log.open("w", encoding="utf-8") as output:
        process = subprocess.Popen([java, "-jar", str(manage.ROOT / "backend/target/gis.jar"),
                                    "--server.port=0"],
                                   cwd=manage.ROOT, env=env, stdout=output, stderr=subprocess.STDOUT)
        try:
            yield process
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
