#!/bin/sh
# ipv6wl - IPv6 whitelist helper library (busybox ash compatible)
# LuCI app ipv6wl: config parsing, validation, firewall rule generation, JSON helpers

IPV6WL_TMP=/tmp/ipv6wl
IPV6WL_APILOG=$IPV6WL_TMP/api.log
IPV6WL_TOKEN_FILE=/etc/ipv6wl.token
IPV6WL_LOCK=$IPV6WL_TMP/lock
IPV6WL_PROMPT=/usr/share/ipv6wl/ai-prompt.txt
IPV6WL_MAXLOG=500

[ -d "$IPV6WL_TMP" ] || mkdir -p "$IPV6WL_TMP"

# ---------- json helpers ----------

jesc() {
	printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | tr -d '\r\n'
}

# multiline string -> quoted json string ("a\nb")
jqstr() {
	printf '"'
	printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | awk '{ printf "%s\\n", $0 }'
	printf '"'
}

# ---------- config helpers ----------

ipv6wl_enabled()       { local v; v=$(uci -q get ipv6wl.settings.enabled); [ -n "$v" ] || v=1; echo "$v"; }
ipv6wl_api_enabled()   { local v; v=$(uci -q get ipv6wl.settings.api_enabled); [ -n "$v" ] || v=0; echo "$v"; }
ipv6wl_log_days()      { local v; v=$(uci -q get ipv6wl.settings.log_days); [ -n "$v" ] || v=7; echo "$v"; }

ipv6wl_lan_dev() {
	local d
	d=$(uci -q get network.lan.device 2>/dev/null)
	[ -n "$d" ] || d=$(uci -q get network.lan.ifname 2>/dev/null)
	[ -n "$d" ] || d=br-lan
	echo "$d"
}

# current /64 prefix from lan device (e.g. 240e:3b0:1234:5600)
ipv6wl_prefix() {
	local dev addr p
	dev=$(ipv6wl_lan_dev)
	addr=$(ip -6 addr show dev "$dev" scope global 2>/dev/null | awk '/inet6/{print $2}' | grep -vi '^fd' | head -n1)
	[ -n "$addr" ] || addr=$(ip -6 addr show br-lan scope global 2>/dev/null | awk '/inet6/{print $2}' | grep -vi '^fd' | head -n1)
	# fallback: any global address on a non-lo device
	if [ -z "$addr" ]; then
		addr=$(ip -6 addr show scope global 2>/dev/null | awk '/inet6/{print $2}' | grep -vi '^fd' | grep -v '^::' | head -n1)
	fi
	# fallback: delegated prefix from wan6 status
	if [ -z "$addr" ]; then
		p=$(ubus call network.interface.wan6 status 2>/dev/null | jsonfilter -e '@["ipv6-prefix"][0].address' 2>/dev/null | awk -F: '{print $1":"$2":"$3":"$4}')
		[ -n "$p" ] && { echo "$p"; return 0; }
	fi
	[ -n "$addr" ] || return 1
	p=$(echo "${addr%%/*}" | awk -F: 'NF>=4 {print $1":"$2":"$3":"$4}')
	[ -n "$p" ] || return 1
	echo "$p"
}

# ---------- validation / normalisation ----------

# 443,8443 8000-8010 80/90  ->  "443,8443,8000-8010,80-90"  (comma only: no spaces, safe in uci lists)
ipv6wl_norm_ports() {
	local in tok a b out=""
	in=$(printf '%s' "$1" | tr ',' ' ')
	for tok in $in; do
		tok=$(printf '%s' "$tok" | sed 's#/#-#')
		case "$tok" in
			*-*)
				a=${tok%%-*}; b=${tok##*-}
				case "$a" in ''|*[!0-9]*) return 1;; esac
				case "$b" in ''|*[!0-9]*) return 1;; esac
				[ "$a" -ge 1 ] && [ "$b" -le 65535 ] && [ "$a" -le "$b" ] || return 1
				out="$out,$a-$b"
				;;
			*)
				case "$tok" in ''|*[!0-9]*) return 1;; esac
				[ "$tok" -ge 1 ] && [ "$tok" -le 65535 ] || return 1
				out="$out,$tok"
				;;
		esac
	done
	out=${out#,}
	[ -n "$out" ] || return 1
	echo "$out"
}

# 1..4 hex groups, no '::' : "6666" or "a1b2:c3ff:fed4:e5f6"
ipv6wl_norm_suffix() {
	local s g n=0
	s=$(printf '%s' "$1" | tr 'A-F' 'a-f' | sed 's/^:*//')
	[ -n "$s" ] || return 1
	case "$s" in *[!0-9a-f:]*) return 1;; esac
	case "$s" in *::*|*:|-*) return 1;; esac
	OLDIFS=$IFS; IFS=':'
	for g in $s; do
		[ -n "$g" ] || { IFS=$OLDIFS; return 1; }
		[ ${#g} -le 4 ] || { IFS=$OLDIFS; return 1; }
		n=$((n + 1))
	done
	IFS=$OLDIFS
	[ "$n" -ge 1 ] && [ "$n" -le 4 ] || return 1
	echo "$s"
}

# optional source restriction: empty | ipv6 | ipv6/prefixlen
ipv6wl_valid_src() {
	local s="$1" plen
	[ -z "$s" ] && return 0
	case "$s" in *[!0-9a-fA-F:/]*) return 1;; esac
	case "$s" in *:*) ;; *) return 1;; esac
	case "$s" in */*)
		plen=${s#*/}
		case "$plen" in ''|*[!0-9]*) return 1;; esac
		[ "$plen" -ge 1 ] && [ "$plen" -le 128 ] || return 1
		;;
	esac
	return 0
}

# prefix (4 groups) + suffix (1..4 groups) -> full 8-group address, no "::"
# (fw4's dest_ip parser rejects some "::" compressed forms, e.g. ...:9a60::6a5b:7f66:e642:a843)
ipv6wl_full_addr() {
	local p="$1" s="$2" n=1 t out
	t="$s"
	while :; do
		case "$t" in *:*) n=$((n + 1)); t=${t#*:} ;; *) break ;; esac
	done
	out="$s"
	while [ "$n" -lt 4 ]; do
		out="0:$out"
		n=$((n + 1))
	done
	echo "$p:$out"
}

# entry mode|proto|ports  -> normalized mode|proto|ports  (rc 1 if invalid)
ipv6wl_norm_entry() {
	local mode proto ports out=""
	IFS='|' read -r mode proto ports <<EOF
$1
EOF
	case "$mode" in
		allow|block)
			case "$proto" in
				tcp|udp|tcpudp)
					ports=$(ipv6wl_norm_ports "$ports") || return 1
					;;
				icmpv6)
					ports=""
					;;
				*) return 1 ;;
			esac
			;;
		all|deny)
			proto=""
			ports=""
			;;
		*) return 1 ;;
	esac
	printf '%s|%s|%s' "$mode" "$proto" "$ports"
}

# ---------- uci rule helpers ----------

ipv6wl_rule_sections() {
	uci -q show ipv6wl 2>/dev/null | sed -n 's/^ipv6wl\.\([^.=]*\)=rule$/\1/p'
}

ipv6wl_rule_entries() {
	uci -q get "ipv6wl.$1.entry" 2>/dev/null | tr ' ' '\n' | sed '/^$/d'
}

# save (create or update) a rule.  args: id name suffix src enabled entries("e1;e2;...")
# prints new id on success, error text on stderr + rc != 0
ipv6wl_rule_save() {
	local id="$1" name="$2" suffix="$3" src="$4" enabled="$5" entries="$6"
	local e norm lines base line

	suffix=$(ipv6wl_norm_suffix "$suffix") || { echo "invalid suffix" >&2; return 1; }
	ipv6wl_valid_src "$src" || { echo "invalid src" >&2; return 1; }

	# normalize entries
	lines=""
	OLDIFS=$IFS; IFS=';'
	for e in $entries; do
		IFS=$OLDIFS
		[ -n "$e" ] || continue
		norm=$(ipv6wl_norm_entry "$e") || { IFS=$OLDIFS; echo "invalid entry: $e" >&2; return 1; }
		lines="$lines$norm
"
		IFS=';'
	done
	IFS=$OLDIFS

	[ -n "$name" ] || name="$id"
	[ -n "$name" ] || name="rule"
	[ -n "$enabled" ] || enabled=1
	case "$enabled" in 1|true|on|yes) enabled=1;; *) enabled=0;; esac

	# generate id if empty
	if [ -z "$id" ]; then
		base=$(printf '%s' "$name" | tr 'A-Z' 'a-z' | sed 's/[^a-z0-9]\+/_/g; s/^_*//; s/_*$//')
		[ -n "$base" ] || base="r"
		id="$base"
		[ -n "$(uci -q get ipv6wl.$id)" ] && id="${base}_$(date +%s)"
	fi

	# validate id
	case "$id" in *[!a-zA-Z0-9_]*) echo "invalid id" >&2; return 1;; esac
	[ "$id" = "settings" ] && { echo "invalid id" >&2; return 1; }

	uci -q get "ipv6wl.$id" >/dev/null 2>&1 || uci set "ipv6wl.$id=rule"
	uci -q delete "ipv6wl.$id.entry"
	uci set "ipv6wl.$id.name=$name"
	uci set "ipv6wl.$id.suffix=$suffix"
	uci set "ipv6wl.$id.src=$src"
	uci set "ipv6wl.$id.enabled=$enabled"
	printf '%s' "$lines" > "$IPV6WL_TMP/entries.tmp"
	while IFS= read -r e; do
		[ -n "$e" ] || continue
		uci add_list "ipv6wl.$id.entry=$e"
	done < "$IPV6WL_TMP/entries.tmp"
	uci commit ipv6wl
	echo "$id"
	return 0
}

ipv6wl_rule_delete() {
	local id="$1"
	case "$id" in ''|settings) return 1;; esac
	[ -n "$(uci -q get ipv6wl.$id)" ] || return 1
	uci -q delete "ipv6wl.$id"
	uci commit ipv6wl
	return 0
}

ipv6wl_rule_set_enabled() {
	local id="$1" en="$2"
	uci -q get "ipv6wl.$id" >/dev/null 2>&1 || return 1
	case "$en" in 1|true|on|yes) en=1;; *) en=0;; esac
	uci set "ipv6wl.$id.enabled=$en"
	uci commit ipv6wl
}

# ---------- firewall generation ----------

ipv6wl_map_proto() {
	case "$1" in
		tcp) echo "tcp" ;;
		udp) echo "udp" ;;
		tcpudp) echo "tcp udp" ;;
		icmpv6) echo "icmp" ;;
		*) return 1 ;;
	esac
}

# prints desired rules: TARGET|PROTO|ADDR|PORTS|SRC|NAME   (order per device: deny, block, all, allow)
ipv6wl_render() {
	local prefix="$1" r name suffix src addr mode proto ports target p e
	ipv6wl_rule_sections > "$IPV6WL_TMP/sections.tmp"
	while IFS= read -r r; do
		[ -n "$r" ] || continue
		[ "$(uci -q get "ipv6wl.$r.enabled")" = "1" ] || continue
		name=$(uci -q get "ipv6wl.$r.name"); [ -n "$name" ] || name="$r"
		name=$(printf '%s' "$name" | tr ' ' '_')
		suffix=$(ipv6wl_norm_suffix "$(uci -q get "ipv6wl.$r.suffix")") || continue
		src=$(uci -q get "ipv6wl.$r.src")
		ipv6wl_valid_src "$src" || src=""
		addr=$(ipv6wl_full_addr "$prefix" "$suffix")
		ipv6wl_rule_entries "$r" > "$IPV6WL_TMP/ents.tmp"

		for pass in deny block all allow; do
			while IFS= read -r e; do
				[ -n "$e" ] || continue
				mode=${e%%|*}
				[ "$mode" = "$pass" ] || continue
				proto=${e#*|}; proto=${proto%%|*}
				ports=${e##*|}
				case "$mode" in
					deny)
						printf 'DROP||%s||%s|ipv6wl:%s\n' "$addr" "$src" "$name"
						;;
					all)
						printf 'ACCEPT||%s||%s|ipv6wl:%s\n' "$addr" "$src" "$name"
						;;
					block|allow)
						target=DROP; [ "$mode" = "allow" ] && target=ACCEPT
						if [ "$proto" = "icmpv6" ]; then
							printf '%s|icmp|%s||%s|ipv6wl:%s\n' "$target" "$addr" "$src" "$name"
						else
							p=$(ipv6wl_map_proto "$proto") || continue
							ports=$(ipv6wl_norm_ports "$ports") || continue
							printf '%s|%s|%s|%s|%s|ipv6wl:%s\n' "$target" "$p" "$addr" "$(printf '%s' "$ports" | tr ',' ' ')" "$src" "$name"
						fi
						;;
				esac
			done < "$IPV6WL_TMP/ents.tmp"
		done
	done < "$IPV6WL_TMP/sections.tmp"
}

ipv6wl_lock() {
	local i=0
	while ! mkdir "$IPV6WL_LOCK" 2>/dev/null; do
		i=$((i + 1))
		if [ "$i" -ge 100 ]; then
			rm -rf "$IPV6WL_LOCK"
			mkdir "$IPV6WL_LOCK" 2>/dev/null
			break
		fi
		usleep 100000 2>/dev/null || sleep 1
	done
}

ipv6wl_unlock() { rmdir "$IPV6WL_LOCK" 2>/dev/null; }

# rebuild uci firewall rules from ipv6wl config. idempotent (signature check).
ipv6wl_apply() {
	local enabled prefix sig oldsig r sec n=0 target proto addr ports src name fwchanged=0

	ipv6wl_lock
	enabled=$(ipv6wl_enabled)
	prefix=$(ipv6wl_prefix)
	[ -n "$prefix" ] || prefix=$(uci -q get ipv6wl.settings.prefix)

	if [ "$enabled" = "1" ] && [ -n "$prefix" ]; then
		ipv6wl_render "$prefix" > "$IPV6WL_TMP/rules.new"
	else
		: > "$IPV6WL_TMP/rules.new"
		[ "$enabled" = "1" ] && logger -t ipv6wl "no IPv6 prefix found (lan=$(ipv6wl_lan_dev))"
	fi

	sig=$(md5sum "$IPV6WL_TMP/rules.new" | awk '{print $1}')
	oldsig=$(uci -q get ipv6wl.settings.sig)
	if [ "$sig" = "$oldsig" ]; then
		# rules unchanged, but keep cached prefix fresh so the UI shows it
		if [ -n "$prefix" ] && [ "$(uci -q get ipv6wl.settings.prefix)" != "$prefix" ]; then
			uci set "ipv6wl.settings.prefix=$prefix"
			uci set "ipv6wl.settings.updated=$(date +%s)"
			uci commit ipv6wl
		fi
		ipv6wl_unlock
		return 0
	fi

	# delete our old firewall sections
	for r in $(uci -q show firewall 2>/dev/null | sed -n 's/^firewall\.\(ipv6wl_[^=]*\)=rule$/\1/p'); do
		uci -q delete "firewall.$r"
	done

	while IFS='|' read -r target proto addr ports src name; do
		[ -n "$target" ] || continue
		n=$((n + 1))
		sec="ipv6wl_$n"
		uci -q delete "firewall.$sec"
		uci set "firewall.$sec=rule"
		uci set "firewall.$sec.name=$name"
		uci set "firewall.$sec.src=wan"
		uci set "firewall.$sec.dest=lan"
		uci set "firewall.$sec.family=ipv6"
		[ -n "$proto" ] && uci set "firewall.$sec.proto=$proto"
		uci set "firewall.$sec.dest_ip=$addr"
		[ -n "$ports" ] && uci set "firewall.$sec.dest_port=$ports"
		[ -n "$src" ] && uci set "firewall.$sec.src_ip=$src"
		uci set "firewall.$sec.target=$target"
	done < "$IPV6WL_TMP/rules.new"
	uci commit firewall

	uci set "ipv6wl.settings.sig=$sig"
	uci set "ipv6wl.settings.updated=$(date +%s)"
	[ -n "$prefix" ] && uci set "ipv6wl.settings.prefix=$prefix"
	uci commit ipv6wl

	/etc/init.d/firewall restart >/dev/null 2>&1 || fw4 restart >/dev/null 2>&1
	logger -t ipv6wl "applied $n firewall rule(s), prefix=${prefix:-none}"
	ipv6wl_unlock
	return 0
}

# ---------- json payload builders ----------

ipv6wl_fw_state() {
	if nft list table inet fw4 >/dev/null 2>&1; then echo running; else echo stopped; fi
}

ipv6wl_status_json() {
	local fw enabled prefix updated
	fw=$(ipv6wl_fw_state)
	enabled=$(ipv6wl_enabled)
	prefix=$(uci -q get ipv6wl.settings.prefix)
	updated=$(uci -q get ipv6wl.settings.updated); [ -n "$updated" ] || updated=0
	printf '{"firewall":"%s","enabled":%s,"prefix":"%s","updated":%s,"api_enabled":%s,"log_days":%s}' \
		"$fw" "$([ "$enabled" = "1" ] && echo true || echo false)" \
		"$(jesc "$prefix")" "$updated" \
		"$([ "$(ipv6wl_api_enabled)" = "1" ] && echo true || echo false)" \
		"$(ipv6wl_log_days)"
}

ipv6wl_rules_json() {
	local prefix r name suffix src enabled addr out="" ents e mode proto ports enabled_j
	prefix=$(uci -q get ipv6wl.settings.prefix)
	ipv6wl_rule_sections > "$IPV6WL_TMP/sections.tmp"
	while IFS= read -r r; do
		[ -n "$r" ] || continue
		name=$(uci -q get "ipv6wl.$r.name")
		suffix=$(uci -q get "ipv6wl.$r.suffix")
		src=$(uci -q get "ipv6wl.$r.src")
		enabled=$(uci -q get "ipv6wl.$r.enabled"); [ -n "$enabled" ] || enabled=1
		enabled_j=false; [ "$enabled" = "1" ] && enabled_j=true
		addr=""
		[ -n "$prefix" ] && addr="$prefix::$suffix"

		ents=""
		ipv6wl_rule_entries "$r" > "$IPV6WL_TMP/ents.tmp"
		while IFS= read -r e; do
			[ -n "$e" ] || continue
			mode=${e%%|*}
			proto=${e#*|}; proto=${proto%%|*}
			ports=${e##*|}
			ents="$ents${ents:+,}{\"mode\":\"$mode\",\"proto\":\"$proto\",\"ports\":\"$(jesc "$ports")\"}"
		done < "$IPV6WL_TMP/ents.tmp"

		out="$out${out:+,}{\"id\":\"$r\",\"name\":\"$(jesc "$name")\",\"suffix\":\"$(jesc "$suffix")\",\"src\":\"$(jesc "$src")\",\"enabled\":$enabled_j,\"address\":\"$(jesc "$addr")\",\"entries\":[$ents]}"
	done < "$IPV6WL_TMP/sections.tmp"
	printf '{"rules":[%s]}' "$out"
}

ipv6wl_neighbors_json() {
	local prefix out="" ip mac name suf ipv4 comment seen="|"
	prefix=$(uci -q get ipv6wl.settings.prefix)
	ip -6 neigh show dev "$(ipv6wl_lan_dev)" 2>/dev/null | awk '
		{
			mac = ""
			for (i = 1; i <= NF; i++) if ($i == "lladdr") mac = $(i + 1)
			if (mac != "" && $1 ~ /:/) print $1 " " mac
		}' > "$IPV6WL_TMP/neigh.tmp"

	# static dhcp hosts:  mac <tab> ip <tab> name <tab> comment
	uci -q show dhcp 2>/dev/null | sed -n "s/^dhcp\.\([^.]*\)\.\(mac\|ip\|name\|comment\)='\(.*\)'\$/\1|\2|\3/p" | awk -F'|' '
		{ v[$1, $2] = $3; sec[$1] = 1 }
		END { for (s in sec) printf "%s\t%s\t%s\t%s\n", v[s, "mac"], v[s, "ip"], v[s, "name"], v[s, "comment"] }' > "$IPV6WL_TMP/hosts.tmp"

	# candidates: mac <tab> suffix <tab> ip
	: > "$IPV6WL_TMP/cand.tmp"
	while read -r ip mac; do
		[ -n "$ip" ] || continue
		case "$ip" in fe80*|fd*|ff*) continue ;; esac
		[ -n "$prefix" ] || continue
		case "$ip" in "$prefix":*) suf=${ip#"$prefix":} ;; *) continue ;; esac
		suf=$(printf '%s' "$suf" | sed 's/^:*//')
		[ -n "$suf" ] || suf="0"
		printf '%s\t%s\t%s\n' "$mac" "$suf" "$ip" >> "$IPV6WL_TMP/cand.tmp"
	done < "$IPV6WL_TMP/neigh.tmp"

	# one row per device (mac). Prefer the DHCPv6-style suffix (no ':'), it is
	# stable; SLAAC / privacy suffixes (with ':') rotate over time.
	awk -F'\t' '
		{
			m = $1
			if (!(m in best)) { best[m] = $2; bestip[m] = $3 }
			else if (index(best[m], ":") > 0 && index($2, ":") == 0) { best[m] = $2; bestip[m] = $3 }
		}
		END { for (m in best) printf "%s\t%s\t%s\n", m, best[m], bestip[m] }' "$IPV6WL_TMP/cand.tmp" > "$IPV6WL_TMP/neigh2.tmp"

	while read -r mac suf ip; do
		[ -n "$mac" ] || continue
		name=$(awk -v m="$mac" 'tolower($2) == tolower(m) { print $4; exit }' /tmp/dhcp.leases 2>/dev/null)
		ipv4=$(awk -v m="$mac" 'tolower($2) == tolower(m) { print $3; exit }' /tmp/dhcp.leases 2>/dev/null)
		comment=$(awk -F'\t' -v m="$mac" 'tolower($1) == tolower(m) { print $4; exit }' "$IPV6WL_TMP/hosts.tmp" 2>/dev/null)
		[ -n "$ipv4" ] || ipv4=$(awk -F'\t' -v m="$mac" 'tolower($1) == tolower(m) { print $2; exit }' "$IPV6WL_TMP/hosts.tmp" 2>/dev/null)
		[ -n "$name" ] || name=$(awk -F'\t' -v m="$mac" 'tolower($1) == tolower(m) { print $3; exit }' "$IPV6WL_TMP/hosts.tmp" 2>/dev/null)
		[ "$name" = "*" ] && name=""
		out="$out${out:+,}{\"name\":\"$(jesc "$name")\",\"comment\":\"$(jesc "$comment")\",\"mac\":\"$(jesc "$mac")\",\"ip\":\"$(jesc "$ip")\",\"ipv4\":\"$(jesc "$ipv4")\",\"suffix\":\"$(jesc "$suf")\",\"online\":true}"
		echo "$mac" >> "$IPV6WL_TMP/seen.tmp"
	done < "$IPV6WL_TMP/neigh2.tmp"

	# every static dhcp host without a neighbor entry (offline / no IPv6 yet)
	while read -r hmac hip hname hcomment; do
		[ -n "$hmac" ] || continue
		grep -qix "$hmac" "$IPV6WL_TMP/seen.tmp" 2>/dev/null && continue
		out="$out${out:+,}{\"name\":\"$(jesc "$hname")\",\"comment\":\"$(jesc "$hcomment")\",\"mac\":\"$(jesc "$hmac")\",\"ip\":\"\",\"ipv4\":\"$(jesc "$hip")\",\"suffix\":\"\",\"online\":false}"
	done < "$IPV6WL_TMP/hosts.tmp"
	printf '{"neighbors":[%s]}' "$out"
}

ipv6wl_logs_json() {
	local out="" line epoch ts ip method path code note
	[ -f "$IPV6WL_APILOG" ] || { printf '{"logs":[]}'; return; }
	tail -n 50 "$IPV6WL_APILOG" | awk '{ l[NR] = $0 } END { for (i = NR; i > 0; i--) print l[i] }' > "$IPV6WL_TMP/logs.tmp"
	while IFS='|' read -r epoch ts ip method path code note; do
		[ -n "$epoch" ] || continue
		out="$out${out:+,}{\"epoch\":$epoch,\"time\":\"$(jesc "$ts")\",\"ip\":\"$(jesc "$ip")\",\"method\":\"$(jesc "$method")\",\"path\":\"$(jesc "$path")\",\"code\":\"$(jesc "$code")\",\"note\":\"$(jesc "$note")\"}"
	done < "$IPV6WL_TMP/logs.tmp"
	printf '{"logs":[%s]}' "$out"
}

# ---------- token ----------

ipv6wl_token() {
	local t=""
	[ -f "$IPV6WL_TOKEN_FILE" ] && t=$(cat "$IPV6WL_TOKEN_FILE" 2>/dev/null)
	if [ -z "$t" ]; then
		t=$(ipv6wl_regen_token)
	fi
	echo "$t"
}

ipv6wl_regen_token() {
	local t
	t="ipv6wl_$(head -c 32 /dev/urandom | md5sum | cut -d' ' -f1)"
	printf '%s' "$t" > "$IPV6WL_TOKEN_FILE"
	chmod 600 "$IPV6WL_TOKEN_FILE" 2>/dev/null
	echo "$t"
}

# ---------- ai prompt ----------

ipv6wl_ai_prompt_json() {
	local base tok text
	base="$1"
	tok=$(ipv6wl_token)
	tok=$(jesc "$tok")
	text=$(sed -e "s#{{BASE}}#$base#g" -e "s#{{TOKEN}}#$tok#g" -e "s#{{PREFIX}}#$(uci -q get ipv6wl.settings.prefix)#g" "$IPV6WL_PROMPT" 2>/dev/null)
	[ -n "$text" ] || text="(prompt template missing)"
	printf '{"text":%s}' "$(jqstr "$text")"
}

# ---------- api log ----------

ipv6wl_apilog() { # $1=method $2=path $3=code $4=note
	local ip
	ip="${REMOTE_ADDR:-127.0.0.1}"
	printf '%s|%s|%s|%s|%s|%s|%s\n' "$(date +%s)" "$(date '+%Y-%m-%d %H:%M:%S')" \
		"$ip" "$1" "$2" "$3" "$(printf '%s' "$4" | tr -d '|\r\n')" >> "$IPV6WL_APILOG"
	# cap lines
	local n
	n=$(wc -l < "$IPV6WL_APILOG" 2>/dev/null)
	[ -n "$n" ] || n=0
	if [ "$n" -gt "$IPV6WL_MAXLOG" ]; then
		tail -n "$IPV6WL_MAXLOG" "$IPV6WL_APILOG" > "$IPV6WL_APILOG.tmp" && mv "$IPV6WL_APILOG.tmp" "$IPV6WL_APILOG"
	fi
}
