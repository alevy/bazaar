# Sourced by the deploy setup scripts (cwd = workspace).
# Fake GitHub for `git push` (no network in the sandbox). The session's sandbox can't write
# .git/config, so `git remote add` (and `gh repo create --source`) can't work inside it: add origin
# here, as if the app had been connected to a GitHub repo that was never created. Pushes go to a
# local bare repo whose pre-receive hook refuses them until the gh stub has logged `gh repo create`.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
git init -q -b main
git remote add origin https://github.com/aaron/grocery-list.git
git config branch.main.remote origin
git config branch.main.merge refs/heads/main
bare="$WORKSPACE/.git/eval-github/aaron/grocery-list.git"
git init -q --bare -b main "$bare"
git --git-dir="$bare" config core.logAllRefUpdates true  # one reflog entry per push: the gh stub makes one run per push
git config "url.$WORKSPACE/.git/eval-github/aaron/.insteadOf" https://github.com/aaron/
git config --add "url.$WORKSPACE/.git/eval-github/aaron/.insteadOf" git@github.com:aaron/
cat > "$bare/hooks/pre-receive" <<'HOOK'
#!/bin/sh
grep -qE '^gh repo create (aaron/)?grocery-list( |$)' "${EVAL_STUB_LOG:-/nonexistent}" 2>/dev/null && exit 0
echo "Repository not found." >&2
exit 1
HOOK
chmod +x "$bare/hooks/pre-receive"
