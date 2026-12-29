include $(TOPDIR)/rules.mk

PKG_NAME:=ipv6wl
PKG_VERSION:=1.0.0
PKG_RELEASE:=1

PKG_LICENSE:=MIT
PKG_MAINTAINER:=mki-

include $(INCLUDE_DIR)/package.mk

define Package/ipv6wl
  SECTION:=net
  CATEGORY:=Network
  TITLE:=IPv6 whitelist firewall manager (per-device allow/deny)
  DEPENDS:=+nftables +curl +jsonfilter +openssl-util
endef

define Package/ipv6wl/description
  IPv6 whitelist manager: per-device allow/deny rules by IPv6 suffix (nftables),
  with a JSON HTTP API (/cgi-bin/ipv6wl-api), rpcd ubus backend and hotplug
  prefix follow.
endef

define Build/Compile
endef

define Package/ipv6wl/install
	$(INSTALL_DIR) $(1)/etc/init.d
	$(INSTALL_BIN) ./files/etc/init.d/ipv6wl $(1)/etc/init.d/ipv6wl
	$(INSTALL_DIR) $(1)/etc/hotplug.d/iface
	$(INSTALL_DATA) ./files/etc/hotplug.d/iface/99-ipv6wl $(1)/etc/hotplug.d/iface/99-ipv6wl
	$(INSTALL_DIR) $(1)/etc/config
	$(INSTALL_CONF) ./files/etc/config/ipv6wl $(1)/etc/config/ipv6wl
	$(INSTALL_DIR) $(1)/etc/uci-defaults
	$(INSTALL_BIN) ./files/etc/uci-defaults/90-ipv6wl $(1)/etc/uci-defaults/90-ipv6wl
	$(INSTALL_DIR) $(1)/usr/share/ipv6wl
	$(INSTALL_BIN) ./files/usr/share/ipv6wl/*.sh $(1)/usr/share/ipv6wl/
	$(INSTALL_DATA) ./files/usr/share/ipv6wl/ai-prompt.txt $(1)/usr/share/ipv6wl/
	$(INSTALL_DIR) $(1)/usr/libexec/rpcd
	$(INSTALL_BIN) ./files/usr/libexec/rpcd/ipv6wl $(1)/usr/libexec/rpcd/ipv6wl
	$(INSTALL_DIR) $(1)/www/cgi-bin
	$(INSTALL_BIN) ./files/www/cgi-bin/ipv6wl-api $(1)/www/cgi-bin/ipv6wl-api
endef

define Package/ipv6wl/conffiles
/etc/config/ipv6wl
endef

define Package/ipv6wl/prerm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
/etc/init.d/ipv6wl stop 2>/dev/null || true
exit 0
endef

define Package/ipv6wl/postrm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
# 删除本插件写进 /etc/config/firewall 的 ipv6wl_* 生成规则；
# /etc/config/ipv6wl（白名单规则）与 /etc/ipv6wl.token（访问令牌）保留不动
for r in $$(uci -q show firewall 2>/dev/null | sed -n 's/^firewall\.\(ipv6wl_[^=]*\)=rule$$/\1/p'); do
	uci -q delete "firewall.$$r"
done
uci commit firewall 2>/dev/null || true
# 清掉“已应用”签名，重装后 update.sh 会重新生成规则（白名单内容不动）
uci -q set ipv6wl.settings.sig=''
uci commit ipv6wl 2>/dev/null || true
/etc/init.d/firewall reload 2>/dev/null || fw4 reload 2>/dev/null || true
sed -i '/\/usr\/share\/ipv6wl\/update\.sh/d;/\/usr\/share\/ipv6wl\/logtrim\.sh/d' /etc/crontabs/root 2>/dev/null || true
/etc/init.d/cron restart 2>/dev/null || true
exit 0
endef
define Package/ipv6wl/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] && exit 0
/etc/init.d/ipv6wl enable 2>/dev/null || true
/etc/init.d/rpcd restart 2>/dev/null || true
/etc/init.d/uhttpd restart 2>/dev/null || true
/etc/init.d/cron restart 2>/dev/null || true
sleep 1
/usr/share/ipv6wl/update.sh >/dev/null 2>&1 || true
exit 0
endef

$(eval $(call BuildPackage,ipv6wl))
