#!/usr/bin/env bash
set -euo pipefail

UUID="smooth-window-swipe@abay"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_DIR="${SCRIPT_DIR}/${UUID}"
DEST_DIR="${HOME}/.local/share/gnome-shell/extensions/${UUID}"

if [[ ! -d "${SRC_DIR}" ]]; then
  echo "Error: Extension directory not found at ${SRC_DIR}" >&2
  exit 1
fi

echo "==> Checking GNOME Shell version..."
if command -v gnome-shell >/dev/null 2>&1; then
  gnome-shell --version
fi

echo "==> Validating GSettings schema..."
if command -v glib-compile-schemas >/dev/null 2>&1; then
  glib-compile-schemas --strict --dry-run "${SRC_DIR}/schemas"
fi

# Ensure no stale compiled schema sits in SRC_DIR before packing.
rm -f "${SRC_DIR}/schemas/gschemas.compiled"

if command -v gnome-extensions >/dev/null 2>&1; then
  echo "==> Packing extension bundle..."
  BUNDLE_OUT="${SCRIPT_DIR}/${UUID}.shell-extension.zip"
  rm -f "${BUNDLE_OUT}"
  (
    cd "${SRC_DIR}"
    gnome-extensions pack . \
      --extra-source=switcherOverlay.js \
      --out-dir="${SCRIPT_DIR}" \
      --force
  )

  echo "==> Installing via gnome-extensions..."
  gnome-extensions install --force "${BUNDLE_OUT}"
  gnome-extensions enable "${UUID}" || true
else
  echo "==> Compiling schema and copying extension directly to ${DEST_DIR}..."
  mkdir -p "${DEST_DIR}"
  cp -r "${SRC_DIR}/"* "${DEST_DIR}/"
  glib-compile-schemas --strict "${DEST_DIR}/schemas"
  echo "Installed to ${DEST_DIR}. Enable it with: gnome-extensions enable ${UUID}"
fi

echo ""
echo "Installation complete!"
echo "IMPORTANT on Wayland (GNOME 51): Log out and log back in so GNOME Shell loads the extension."
echo "To open settings after logging back in:"
echo "  gnome-extensions prefs ${UUID}"
echo "To watch live logs while testing:"
echo "  journalctl -f -o cat /usr/bin/gnome-shell"
