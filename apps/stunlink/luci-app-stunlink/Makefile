#
# Lucky STUN 助手 - LuCI 应用
#
# This is free software, licensed under the MIT License.
#

include $(TOPDIR)/rules.mk

PKG_VERSION:=1.4.30
PKG_RELEASE:=1
PKG_MAINTAINER:=清蒸牛仔裤
PKG_LICENSE:=MIT

LUCI_TITLE:=Lucky STUN 助手 - STUN 内网穿透 / 动态域名 / Web 服务一键配置
LUCI_DESCRIPTION:=基于 Lucky 的 STUN 穿透助手，提供 STUN 规则与 Web 服务链接查看、一键 STUN 配置、一键远程桌面、GeoCN 省级白名单、配置备份恢复等功能。界面在 LuCI 服务菜单右侧内嵌显示，服务仅监听 127.0.0.1，经 /cgi-bin/stunlink/ 同源反代访问。
LUCI_DEPENDS:=+python3-light +python3-email +python3-urllib +python3-openssl
LUCI_PKGARCH:=all

define Package/luci-app-stunlink/conffiles
/etc/config/stunlink
endef

define Package/luci-app-stunlink/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || {
	sh /usr/share/stunlink/register-desktop.sh 2>/dev/null
	/etc/init.d/stunlink enable 2>/dev/null
	/etc/init.d/stunlink restart 2>/dev/null
	rm -f /tmp/luci-indexcache /tmp/luci-indexcache.* 2>/dev/null
	rm -rf /tmp/luci-modulecache/ 2>/dev/null
}
exit 0
endef

define Package/luci-app-stunlink/prerm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || {
	/etc/init.d/stunlink stop 2>/dev/null
	for dir in /usr/share/linkease/apps.d /usr/share/linkeasefull/desktop-apps.d; do
		link="$$dir/25-stunlink.json"
		if [ -L "$$link" ] && [ "$$(readlink "$$link")" = "/usr/share/stunlink/stunlink-plugin.json" ]; then
			rm -f "$$link"
		fi
	done
}
exit 0
endef

define Package/luci-app-stunlink/postrm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || {
	/etc/init.d/stunlink disable 2>/dev/null
	rm -f /tmp/luci-indexcache /tmp/luci-indexcache.* /tmp/stunlink-cgi-restart 2>/dev/null
	rm -rf /tmp/luci-modulecache/ 2>/dev/null
}
exit 0
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature