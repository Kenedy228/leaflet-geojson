"""Validate the OpenAPI contract and executable examples against an application and PostGIS owned by this run."""

from pathlib import Path
import subprocess
import sys
import tempfile

import manage
from application_probe import application, packaged_test_database, wait_application


def main() -> None:
    with packaged_test_database("contract") as env, tempfile.TemporaryDirectory(prefix="leaflet-contract-") as directory:
        log = Path(directory) / "application.log"
        with application(env, log) as process:
            base = wait_application(process, log)
            env.update(API_CONTRACT_ISOLATED="1", API_CONTRACT_BASE_URL=base)
            subprocess.run(["npm", "run", "test:contract"], cwd=manage.ROOT / "frontend", env=env, check=True)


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
