#!/usr/bin/env bash
set -euo pipefail

# ModelCheck one-command installer (CLI + multi-agent Skill).
# Works both when piped from GitHub (`curl -fsSL .../scripts/install.sh | bash`)
# and when run locally inside a cloned repository (`bash scripts/install.sh`).

REPO_URL="${MODEL_CHECK_REPO_URL:-https://github.com/kayaklee/ModelCheck.git}"
REPO_BRANCH="${MODEL_CHECK_BRANCH:-main}"
INSTALL_DIR="${MODEL_CHECK_INSTALL_DIR:-${HOME}/.model-check/repo}"
SKILL_ONLY=0
SKIP_BUILD=0

for arg in "$@"; do
  case "$arg" in
    --skill-only) SKILL_ONLY=1 ;;
    --no-build) SKIP_BUILD=1 ;;
    -h|--help)
      cat <<'EOF'
Usage: install.sh [--skill-only] [--no-build]

Environment overrides:
  MODEL_CHECK_INSTALL_DIR  Target clone directory (default: ~/.model-check/repo)
  MODEL_CHECK_HOME         Use an existing local ModelCheck checkout
  MODEL_CHECK_REPO_URL     Git repository URL (default: https://github.com/kayaklee/ModelCheck.git)
  MODEL_CHECK_BRANCH       Git branch to install (default: main)
EOF
      exit 0
      ;;
  esac
done

log() {
  printf '[model-check] %s\n' "$*"
}

fail() {
  printf '[model-check] ERROR: %s\n' "$*" >&2
  exit 1
}

# 1. Verify Node.js >= 22
if ! command -v node >/dev/null 2>&1; then
  fail "Node.js >= 22 is required, but 'node' was not found in PATH. Install Node.js 22+ from https://nodejs.org/ and retry."
fi

NODE_MAJOR="$(node -p "Number(process.versions.node.split('.')[0])" 2>/dev/null || echo 0)"
if [[ "${NODE_MAJOR}" -lt 22 ]]; then
  fail "Node.js >= 22 is required (detected $(node -v)). Please upgrade Node.js and retry."
fi

if ! command -v npm >/dev/null 2>&1; then
  fail "'npm' was not found in PATH."
fi

# 2. Resolve or clone/update repository
resolve_local_repo() {
  if [[ -n "${MODEL_CHECK_HOME:-}" && -f "${MODEL_CHECK_HOME}/package.json" && -f "${MODEL_CHECK_HOME}/src/cli/index.ts" ]]; then
    (cd "${MODEL_CHECK_HOME}" && pwd)
    return 0
  fi

  local script_path="${BASH_SOURCE[0]:-}"
  if [[ -n "${script_path}" && -f "${script_path}" ]]; then
    local candidate
    candidate="$(cd "$(dirname "${script_path}")/.." 2>/dev/null && pwd || true)"
    if [[ -n "${candidate}" && -f "${candidate}/package.json" && -f "${candidate}/src/cli/index.ts" ]]; then
      printf '%s\n' "${candidate}"
      return 0
    fi
  fi

  if [[ -f "./package.json" && -f "./src/cli/index.ts" && -d "./.agents/skills/model-check" ]]; then
    pwd
    return 0
  fi

  return 1
}

if REPO_DIR="$(resolve_local_repo)"; then
  log "Using local ModelCheck repository: ${REPO_DIR}"
else
  if ! command -v git >/dev/null 2>&1; then
    fail "'git' is required to clone ${REPO_URL}."
  fi
  mkdir -p "$(dirname "${INSTALL_DIR}")"
  if [[ -d "${INSTALL_DIR}/.git" ]]; then
    log "Updating existing checkout in ${INSTALL_DIR}..."
    git -C "${INSTALL_DIR}" fetch --depth 1 origin "${REPO_BRANCH}"
    git -C "${INSTALL_DIR}" checkout -B "${REPO_BRANCH}" "origin/${REPO_BRANCH}"
  else
    log "Cloning ${REPO_URL} -> ${INSTALL_DIR}..."
    git clone --depth 1 --branch "${REPO_BRANCH}" "${REPO_URL}" "${INSTALL_DIR}"
  fi
  REPO_DIR="$(cd "${INSTALL_DIR}" && pwd)"
fi

# 3. Install dependencies & build CLI + Web Studio
if [[ "${SKILL_ONLY}" -eq 0 ]]; then
  log "Installing npm dependencies..."
  (cd "${REPO_DIR}" && npm install --no-audit --no-fund)
  (cd "${REPO_DIR}" && npm run setup:mini) || log "mini-swe-agent unavailable. Install Python 3.10+ with venv and run npm run setup:mini."
fi

if [[ "${SKIP_BUILD}" -eq 0 ]]; then
  if [[ "${SKILL_ONLY}" -eq 0 || ! -f "${REPO_DIR}/dist/cli/index.js" ]]; then
    log "Building ModelCheck CLI & Web Studio..."
    (cd "${REPO_DIR}" && npm run build)
  fi
fi

if [[ -f "${REPO_DIR}/dist/cli/index.js" ]]; then
  chmod +x "${REPO_DIR}/dist/cli/index.js"
fi

# 4. Install Skill into Antigravity & detected coding agent skill directories
SKILL_SRC="${REPO_DIR}/.agents/skills/model-check"
if [[ ! -d "${SKILL_SRC}" ]]; then
  fail "Skill directory not found at ${SKILL_SRC}"
fi

install_skill_to() {
  local base_dir="$1"
  local target_dir="${base_dir}/model-check"
  mkdir -p "${base_dir}"

  local src_real target_real
  src_real="$(cd "${SKILL_SRC}" && pwd -P)"
  if [[ -d "${target_dir}" ]]; then
    target_real="$(cd "${target_dir}" && pwd -P)"
    if [[ "${src_real}" == "${target_real}" ]]; then
      log "Skill already in place at ${target_dir}"
      return 0
    fi
    rm -rf "${target_dir}"
  fi

  cp -R "${SKILL_SRC}" "${target_dir}"
  printf '%s\n' "${REPO_DIR}" > "${target_dir}/.project-dir"
  chmod +x "${target_dir}/scripts/model-check.sh"
  log "Installed skill -> ${target_dir}"
}

# Always install for Antigravity
install_skill_to "${HOME}/.gemini/config/skills"

# Also install for Claude Code / Codex / generic Agents if present on this machine
if [[ -d "${HOME}/.claude" ]]; then
  install_skill_to "${HOME}/.claude/skills"
fi
if [[ -d "${HOME}/.codex" ]]; then
  install_skill_to "${HOME}/.codex/skills"
fi
if [[ -d "${HOME}/.agents" && "${REPO_DIR}" != "${HOME}" ]]; then
  install_skill_to "${HOME}/.agents/skills"
fi

# 5. Link `model-check` CLI binary into ~/.local/bin when writable
BIN_DIR="${HOME}/.local/bin"
if [[ -f "${REPO_DIR}/dist/cli/index.js" ]]; then
  if mkdir -p "${BIN_DIR}" 2>/dev/null && [[ -w "${BIN_DIR}" ]]; then
    ln -sf "${REPO_DIR}/dist/cli/index.js" "${BIN_DIR}/model-check"
    log "Linked CLI binary -> ${BIN_DIR}/model-check"
  fi
fi

printf '\n'
log "Installation complete!"
log "Repository : ${REPO_DIR}"
log "CLI entry  : ${REPO_DIR}/dist/cli/index.js"
log "Quick check: node \"${REPO_DIR}/dist/cli/index.js\" harnesses"
if [[ ":${PATH}:" != *":${BIN_DIR}:"* ]]; then
  log "Tip        : Add ${BIN_DIR} to PATH (or run via skill script) to invoke 'model-check' directly."
fi
