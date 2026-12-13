"""Run real-browser regressions against an application and PostGIS owned by this run."""

from pathlib import Path
import subprocess
import sys
import tempfile

import manage
from application_probe import application, packaged_test_database, wait_application


def main() -> None:
    with packaged_test_database("browser") as env, tempfile.TemporaryDirectory(prefix="leaflet-browser-") as directory:
        log = Path(directory) / "application.log"
        with application(env, log) as process:
            base = wait_application(process, log)
            # Test-only SQL fault: never install this constraint in production migrations.
            manage.compose(env, "exec", "-T", "test-db", "psql", "-U", "gis", "-d", "gis_test",
                           "-v", "ON_ERROR_STOP=1", input="""
                ALTER TABLE app.user_points ADD CONSTRAINT browser_test_batch_failure
                CHECK (name <> 'browser-test-db-failure');
                """, text=True)
            env.update(POPUP_TEST_ISOLATED="1", POPUP_TEST_BASE_URL=base)
            subprocess.run(["npm", "run", "test:browser"], cwd=manage.ROOT / "frontend", env=env, check=True)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode)
    except (RuntimeError, OSError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
    except KeyboardInterrupt:
        sys.exit(130)
