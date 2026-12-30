#!/bin/sh
# 幂等登记桌面入口：apps.d 为主登记，desktop-apps.d 为旧版兼容入口。
# 只创建指向本应用清单的软链，绝不覆盖用户文件或其他应用的登记。
root="${IPKG_INSTROOT:-}"
target=/usr/share/stunlink/stunlink-plugin.json
for dir in /usr/share/linkease/apps.d /usr/share/linkeasefull/desktop-apps.d; do
	link="$root$dir/25-stunlink.json"
	mkdir -p "$root$dir" 2>/dev/null
	if [ -L "$link" ]; then
		[ "$(readlink "$link" 2>/dev/null)" = "$target" ] || continue
	elif [ -e "$link" ]; then
		continue
	fi
	ln -sfn "$target" "$link" 2>/dev/null
done
exit 0
