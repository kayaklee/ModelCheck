#!/bin/sh
# The isolated adapter uses only DefaultAgent, Jinja templates and the Chat transport.
# Skip unused dataset, LiteLLM, interactive UI and shell backends.
set -eu
cd "$(dirname "$0")/.."
venv=.model-check/mini
"${PYTHON:-python3}" -m venv "$venv"
python="$venv/bin/python"
"$python" -m pip install --disable-pip-version-check --only-binary=:all: 'pydantic>=2,<3' jinja2 rich python-dotenv platformdirs requests
"$python" -m pip install --disable-pip-version-check --only-binary=:all: --no-deps mini-swe-agent==3.1.0
MSWEA_SILENT_STARTUP=1 MSWEA_GLOBAL_CONFIG_DIR="$venv/config" "$python" -I -c 'from minisweagent.agents.default import DefaultAgent'
