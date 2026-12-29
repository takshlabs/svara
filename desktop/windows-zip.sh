# Read a file from a ZIP without changing its bytes.
zip_member() {
  if type -P unzip >/dev/null; then
    command unzip -p "$@"
  elif [[ -n ${SYSTEMROOT:-${SystemRoot:-}} ]]; then
    local windows_root
    windows_root=$(cygpath -u "${SYSTEMROOT:-${SystemRoot}}") || return
    "$windows_root/System32/tar.exe" -xOf "$@"
  else
    echo 'Install unzip before packaging the Windows app.' >&2
    return 127
  fi
}
