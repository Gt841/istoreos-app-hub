#!/bin/sh
# Lucky STUN 助手 - 卸载脚本
# 用法: uninstall.sh [--keep|--purge]
#   --keep   仅卸载程序，保留 /etc/stunlink 数据（默认）
#   --purge  卸载程序并删除 /etc/stunlink 数据
# 环境变量 STUNLINK_UNINSTALL_DELAY 可延迟执行秒数（Web 内触发时用于先返回响应）

MODE="${1:---keep}"
case "$MODE" in
	--keep|--purge) ;;
	*)
		echo "用法: $0 [--keep|--purge]" >&2
		exit 2
		;;
esac

# 先把自己复制到 /tmp 再执行：安装包被删除后脚本自身也可能一起消失
SELF="$0"
case "$SELF" in
	/tmp/stunlink-uninstall.sh) ;;
	*)
		if [ -f "$SELF" ] && cp -f "$SELF" /tmp/stunlink-uninstall.sh 2>/dev/null; then
			chmod 755 /tmp/stunlink-uninstall.sh 2>/dev/null
			STUNLINK_UNINSTALL_DELAY="${STUNLINK_UNINSTALL_DELAY:-0}" \
				exec /bin/sh /tmp/stunlink-uninstall.sh "$MODE"
		fi
		;;
esac

DELAY="${STUNLINK_UNINSTALL_DELAY:-0}"
case "$DELAY" in
	''|*[!0-9]*) DELAY=0 ;;
esac
[ "$DELAY" -gt 0 ] && sleep "$DELAY"

# 停止服务并取消开机自启
if [ -x /etc/init.d/stunlink ]; then
	/etc/init.d/stunlink stop >/dev/null 2>&1
	/etc/init.d/stunlink disable >/dev/null 2>&1
fi

# 直接读包数据库判断是否安装：apk-tools 3 已移除 apk info -e，不能依赖它
pkg_installed() {
	name="$1"
	if [ -f /lib/apk/db/installed ] && grep -q "^P:$name\$" /lib/apk/db/installed 2>/dev/null; then
		return 0
	fi
	if [ -f /usr/lib/opkg/status ] && grep -q "^Package: $name\$" /usr/lib/opkg/status 2>/dev/null; then
		return 0
	fi
	return 1
}

pkg_remove() {
	name="$1"
	pkg_installed "$name" || return 0
	if command -v apk >/dev/null 2>&1; then
		apk del "$name" >/dev/null 2>&1 || apk del --force-broken-world "$name" >/dev/null 2>&1
	elif command -v opkg >/dev/null 2>&1; then
		opkg remove "$name" >/dev/null 2>&1
	fi
}

# 先移除元数据包，再移除主包
pkg_remove app-meta-stunlink
pkg_remove luci-app-stunlink

# apk-tools 3 会保留被用户改过的 /etc 文件，这里兜底清理服务脚本与自启链接
if ! pkg_installed luci-app-stunlink; then
	if [ -f /etc/init.d/stunlink ]; then
		/etc/init.d/stunlink stop >/dev/null 2>&1
		/etc/init.d/stunlink disable >/dev/null 2>&1
		rm -f /etc/init.d/stunlink
	fi
	rm -f /etc/rc.d/S96stunlink /etc/rc.d/K10stunlink /etc/config/stunlink
	# 兜底结束残留进程（路径写死，避免误杀）
	pgrep -f /usr/lib/stunlink/server.py >/dev/null 2>&1 && \
		killall -q -9 -f /usr/lib/stunlink/server.py 2>/dev/null
	# 运行时生成的 __pycache__ / static 会让包目录残留，一并清掉
	[ -d /usr/lib/stunlink ] && rm -rf /usr/lib/stunlink
fi

# 只删除仍指向本应用清单的登记链接，避免误删其他应用
drop_link() {
	link="$1"
	target="$2"
	[ -L "$link" ] || return 0
	[ "$(readlink "$link" 2>/dev/null)" = "$target" ] && rm -f "$link"
}
drop_link /usr/share/linkease/apps.d/25-stunlink.json /usr/share/stunlink/stunlink-plugin.json
drop_link /usr/share/linkeasefull/desktop-apps.d/25-stunlink.json /usr/share/stunlink/stunlink-plugin.json

# 仅在 --purge 时清除数据，路径写死并做存在性检查
if [ "$MODE" = "--purge" ]; then
	[ -d /etc/stunlink ] && rm -rf /etc/stunlink
	# 包已被移除但清单/图标残留时一并清理
	[ -d /usr/share/stunlink ] && rm -rf /usr/share/stunlink
fi

# 清理 LuCI 缓存，保证菜单项立即消失
rm -f /tmp/luci-indexcache /tmp/luci-indexcache.* 2>/dev/null
rm -rf /tmp/luci-modulecache 2>/dev/null

# 自身副本与临时标记
rm -f /tmp/stunlink-uninstall.sh /tmp/stunlink-cgi-restart 2>/dev/null

exit 0