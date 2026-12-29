#!/bin/sh
set -eu
pattern='BEGIN [A-Z ]*PRIVATE KEY|AKIA[A-Z0-9]{16}|gh[pousr]_[A-Za-z0-9]{30,}|sk-[A-Za-z0-9_-]{20,}|(password|api[_-]?key|secret|access[_-]?token)[[:space:]]*[:=]|call transcript|voice memo transcript|private call|tel:|mailto:|<script[^>]+src="https?://|googletagmanager|google-analytics|mixpanel|segment\.io|facebook\.net|sendBeacon'
if git grep -nEI "$pattern" -- . ':!tests/privacy.sh'; then
  exit 1
else
  test "$?" -eq 1
fi
if git ls-files | grep -E '(^|/)\.env($|\.)'; then exit 1; fi
echo 'PASS · 0 secret, private-call, tracker or environment-file matches'
