#!/bin/sh
# ipv6wl - rebuild firewall rules for the current IPv6 prefix
# usage: update.sh [--force]

. /usr/share/ipv6wl/lib.sh

ipv6wl_apply
exit 0
