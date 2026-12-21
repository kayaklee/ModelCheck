#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILL_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

resolve_project_dir() {
  if [[ -n "${MODEL_CHECK_HOME:-}" && -f "${MODEL_CHECK_HOME}/package.json" ]]; then
    printf '%s\n' "${MODEL_CHECK_HOME}"
    return 0
  fi

  if [[ -f "${SKILL_DIR}/.project-dir" ]]; then
    local recorded
    recorded="$(tr -d '\r\n' < "${SKILL_DIR}/.project-dir")"
    if [[ -n "${recorded}" && -f "${recorded}/package.json" ]]; then
      printf '%s\n' "${recorded}"
      return 0
    fi
  fi

  local repo_candidate
  repo_candidate="$(cd "${SCRIPT_DIR}/../../../.." 2>/dev/null && pwd || true)"
  if [[ -n "${repo_candidate}" && -f "${repo_candidate}/package.json" && -f "${repo_candidate}/src/cli/index.ts" ]]; then
    printf '%s\n' "${repo_candidate}"
    return 0
  fi

  return 1
}

if PROJECT_DIR="$(resolve_project_dir)"; then
  CLI_ENTRY="${PROJECT_DIR}/dist/cli/index.js"
  if [[ ! -f "${CLI_ENTRY}" ]]; then
    echo "[model-check] dist/cli/index.js not found, building project..." >&2
    (cd "${PROJECT_DIR}" && npm run build >&2)
  fi
  exec node "${CLI_ENTRY}" "$@"
fi

if command -v model-check >/dev/null 2>&1; then
  exec model-check "$@"
fi

echo "[model-check] Could not locate ModelCheck repository. Set MODEL_CHECK_HOME or run 'npm run install-skill' from the repository root." >&2
exit 1
