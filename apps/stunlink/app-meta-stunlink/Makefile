#
# Lucky STUN 助手 - iStore 软件中心元数据
#
# This is free software, licensed under the MIT License.
#

include $(TOPDIR)/rules.mk

PKG_VERSION:=1.4.30
PKG_RELEASE:=1

META_TITLE:=Lucky STUN 助手
META_TITLE.en:=Lucky STUN Assistant
META_DESCRIPTION:=基于 Lucky 的 STUN 内网穿透助手，一键配置 STUN 规则与动态域名，支持一键远程桌面、省级白名单、配置备份恢复与外网直达链接。
META_DESCRIPTION.en:=A Lucky-based STUN NAT traversal assistant: one-click STUN and DDNS setup, one-click RDP, province-level whitelist, backup and restore.
META_AUTHOR:=清蒸牛仔裤
META_DEPENDS:=+luci-app-stunlink
META_ARCH:=x86_64 aarch64 arm
META_TAGS:=network service
META_LUCI_ENTRY:=/cgi-bin/luci/admin/services/stunlink
META_WEBSITE:=https://lucky666.cn/

include ../../meta.mk

# call BuildPackage - OpenWrt buildroot signature
