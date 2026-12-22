# AgntkTrmnl: runs for every login shell
export PATH="$HOME/.local/bin:$PATH"
# apt asks nothing in the middle of an install (its questions fill the small screen, and the
# usual answers are right)
export DEBIAN_FRONTEND=noninteractive
# Antigravity's own switch: Auto mode on a phone, which has no sandbox for it (see agy-auto)
export AGY_CLI_ALLOW_AUTO_AGENT_MODE_WITHOUT_SANDBOX=1
# The folder picked in the app: the shell (and Antigravity / Claude Code) starts there.
if [ -n "$ANTICODE_CWD" ]; then
  cd -- "$ANTICODE_CWD" 2>/dev/null ||
    printf '\033[33mAgntkTrmnl: %s could not be opened — starting in %s\033[0m\n' "$ANTICODE_CWD" "$PWD" >&2
  unset ANTICODE_CWD
fi
# First plain shell: install the basic tools (agents are installed by their own buttons,
# or the first time you type 'agy' / 'claude').
case "$0" in */agy-start|*/claude-start|*/codex-start|*/opencode-start) ;; *)
  if [ -n "$PS1" ] && [ -z "$AGY_SETUP_RUNNING" ] && [ ! -f "$HOME/.agy-terminal-base-done" ] && [ ! -f "$HOME/.agy-terminal-setup-done" ]; then
    # (Ctrl-C stops the setup, not the rest of the shell's start: its prompt still comes)
    trap : INT
    # (done: a clean screen to start with; not done: what went wrong stays)
    AGY_SETUP_RUNNING=1 /usr/local/bin/term-setup --auto && __agy_fresh=1
    trap - INT
  fi ;;
esac
