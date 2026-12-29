#!/bin/sh
# ipv6wl - trim api log by log_days (cron + on change)

. /usr/share/ipv6wl/lib.sh

days=$(ipv6wl_log_days)
case "$days" in ''|*[!0-9]*) days=7 ;; esac
[ "$days" -lt 1 ] 2>/dev/null && days=1

[ -f "$IPV6WL_APILOG" ] || exit 0

cut=$(( $(date +%s) - days * 86400 ))
awk -F'|' -v cut="$cut" '$1 + 0 >= cut' "$IPV6WL_APILOG" > "$IPV6WL_APILOG.tmp" 2>/dev/null && mv "$IPV6WL_APILOG.tmp" "$IPV6WL_APILOG"
logger -t ipv6wl "api log trimmed to ${days}d"
exit 0
