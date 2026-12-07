#!/bin/sh
# Installs the spark command (Spark Studio in the terminal) for the current user.
#
#   curl -fsSL https://sparkstudioai.vercel.app/install.sh | sh
#
# It goes in ~/.local/share/spark-cli, with the command itself in ~/.local/bin. Without Node.js 20
# or newer on the computer, it also gets its own copy of Node.js from nodejs.org.
# To remove it: rm -r ~/.local/share/spark-cli ~/.local/bin/spark

set -eu

RELEASES="${SPARK_RELEASES_URL:-https://github.com/warkhora/Spark-Studio/releases}"
DIR="${SPARK_CLI_HOME:-$HOME/.local/share/spark-cli}"
BIN="${SPARK_CLI_BIN:-$HOME/.local/bin}"
NODE_DIST=https://nodejs.org/dist/latest-v24.x

fail() {
  echo "Spark could not be installed: $1" >&2
  exit 1
}
get() { curl -fsSL "$1" -o "$2" || fail "couldn't download $1"; }
sum() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d ' ' -f 1; }
check() { [ "$(sum "$1")" = "$2" ] || fail "a download was damaged. Run the command again."; }

own_node() {
  case "$(uname -s)" in
    Darwin) os=darwin ;;
    Linux) os=linux ;;
    *) fail "install Node.js from https://nodejs.org and run this again." ;;
  esac
  case "$(uname -m)" in
    x86_64 | amd64) arch=x64 ;;
    arm64 | aarch64) arch=arm64 ;;
    *) fail "install Node.js from your package manager and run this again." ;;
  esac
  if [ "$os" = linux ] && (ldd --version 2>&1 || true) | grep -qi musl; then
    fail "install Node.js with your package manager (apk add nodejs) and run this again."
  fi
  echo "Getting Node.js, which Spark runs on..."
  get "$NODE_DIST/SHASUMS256.txt" "$TMP/sums"
  row="$(grep -E " node-v[0-9.]+-$os-$arch\.tar\.gz\$" "$TMP/sums" | head -n 1)" || true
  [ -n "$row" ] || fail "install Node.js from https://nodejs.org and run this again."
  get "$NODE_DIST/${row##* }" "$TMP/node.tar.gz"
  check "$TMP/node.tar.gz" "${row%% *}"
  mkdir -p "$TMP/node" "$DIR/node"
  tar -xzf "$TMP/node.tar.gz" -C "$TMP/node" --strip-components 1
  cp "$TMP/node/LICENSE" "$DIR/node/LICENSE"
  # a running copy can't be written to, only replaced
  cp "$TMP/node/bin/node" "$DIR/node/node.new"
  mv -f "$DIR/node/node.new" "$DIR/node/node"
}

# new terminals need to find ~/.local/bin
add_to_path() {
  case ":$PATH:" in *":$BIN:"*) return 0 ;; esac
  case "${SHELL:-}" in
    */zsh) rc="${ZDOTDIR:-$HOME}/.zshrc" ;;
    */bash) if [ "$(uname -s)" = Darwin ]; then rc="$HOME/.bash_profile"; else rc="$HOME/.bashrc"; fi ;;
    */fish) rc="$HOME/.config/fish/conf.d/spark.fish" ;;
    *) rc="$HOME/.profile" ;;
  esac
  mkdir -p "$(dirname "$rc")"
  if ! grep -qs "# spark command" "$rc"; then
    case "$rc" in
      *.fish) printf '\nset -gx PATH "%s" $PATH # spark command\n' "$BIN" >>"$rc" ;;
      *) printf '\nexport PATH="%s:$PATH" # spark command\n' "$BIN" >>"$rc" ;;
    esac
  fi
  echo "Added $BIN to your PATH in $rc. Open a new terminal before you go on."
}

main() {
  command -v curl >/dev/null 2>&1 || fail "it needs curl."
  link="$BIN/spark"
  if [ -e "$link" ]; then
    head -c 400 "$link" | grep -q "Spark Studio's command line" || fail "another program called spark is already at $link."
    if [ -L "$link" ]; then
      echo "The Spark Studio app has already installed the spark command. Run: spark update"
      exit 0
    fi
  fi

  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  echo "Installing Spark..."
  get "$RELEASES/latest/download/spark.mjs" "$TMP/spark.mjs"
  get "$RELEASES/latest/download/spark.mjs.sha256" "$TMP/spark.sha256"
  check "$TMP/spark.mjs" "$(cut -d ' ' -f 1 "$TMP/spark.sha256")"

  mkdir -p "$DIR" "$BIN"
  major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  if [ -n "${SPARK_OWN_NODE:-}" ] || [ "$major" -lt 20 ]; then
    [ -x "$DIR/node/node" ] || own_node
  fi
  mv -f "$TMP/spark.mjs" "$DIR/spark.mjs"
  cat >"$TMP/spark" <<END
#!/bin/sh
# Spark Studio's command line.
NODE=node
if [ -x "$DIR/node/node" ]; then NODE="$DIR/node/node"; fi
exec "\$NODE" "$DIR/spark.mjs" "\$@"
END
  chmod 755 "$TMP/spark"
  mv -f "$TMP/spark" "$link"

  version="$("$link" --version)" || fail "it was installed, but it doesn't start."
  echo "Spark $version is installed."
  [ -n "${SPARK_NO_PATH:-}" ] || add_to_path
  echo
  echo "Set an API key, then type spark in a project folder:"
  echo
  echo '  export ANTHROPIC_API_KEY="your key"'
  echo "  spark"
  echo
}

# in a function, so that half a download does nothing
main
