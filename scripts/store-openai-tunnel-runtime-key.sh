#!/usr/bin/env bash
set -euo pipefail

key_file="$HOME/.config/tunnel-client/credentials/sam-gov-runtime-key"
replace_existing=false

usage() {
  cat <<'HELP'
Store an OpenAI Secure MCP Tunnel runtime key without echoing it.

Usage:
  store-openai-tunnel-runtime-key.sh [--replace]
  store-openai-tunnel-runtime-key.sh --file PATH [--replace]

The default destination is:
  $HOME/.config/tunnel-client/credentials/sam-gov-runtime-key
HELP
}

while (($#)); do
  case "$1" in
    --replace)
      replace_existing=true
      shift
      ;;
    --file)
      if (($# < 2)) || [[ -z "$2" ]]; then
        usage >&2
        exit 2
      fi
      key_file="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      usage >&2
      exit 2
      ;;
  esac
done

if [[ ! -t 0 ]]; then
  printf 'Run this helper from an interactive terminal so the key can be entered without echo.\n' >&2
  exit 1
fi

if [[ -L "$key_file" ]]; then
  printf 'Refusing to write through a symbolic link: %s\n' "$key_file" >&2
  exit 1
fi

if [[ -e "$key_file" ]]; then
  if [[ "$replace_existing" != true ]]; then
    printf 'A key file already exists. Use --replace to replace it.\n' >&2
    exit 1
  fi
  read -r -p 'Replace the existing runtime key? [y/N] ' confirmation
  case "$confirmation" in
    y|Y|yes|YES|Yes) ;;
    *)
      printf 'No key changed.\n'
      exit 0
      ;;
  esac
fi

key_dir="$(dirname "$key_file")"
mkdir -p -- "$key_dir"
chmod 700 -- "$key_dir"

read -r -s -p 'Paste the OpenAI runtime API key (input is hidden): ' runtime_key
printf '\n'
if [[ -z "$runtime_key" ]]; then
  printf 'No key entered; nothing saved.\n' >&2
  exit 1
fi

umask 077
printf '%s' "$runtime_key" > "$key_file"
unset runtime_key
chmod 600 -- "$key_file"
printf 'Runtime key saved locally with owner-only permissions.\n'
