# stunlink（Lucky STUN 助手）

面向 iStoreOS / OpenWrt 的 Lucky STUN 穿透助手。

## 功能

- 读取 Lucky 的 STUN 穿透结果，按模板组合外网直达地址
- 一键 STUN 配置、一键配置白名单（GeoCN 归属地 + 局域网放行）
- 一键远程桌面：自动创建 STUN 规则与动态域名 A 记录，支持多台电脑、独立开关，删除时同步清理规则与解析
- 配置备份：首次配置后永久保留「最初的备份」，一键脚本执行前自动备份并保留最近 10 份，支持下载 / 恢复
- 访问密码（PBKDF2），忘记密码可在终端执行 `/etc/init.d/stunlink resetpass`

## 包组成

| 包 | 说明 |
| --- | --- |
| `luci-app-stunlink` | 运行包：LuCI 页面（右侧内嵌）、Python 服务、CGI 同源反代、UCI 配置、桌面清单与注册链接 |
| `app-meta-stunlink` | 软件中心元数据与图标，只依赖主包，不安装应用清单 |

## 依赖

- `python3-light`（仅用标准库）
- LuCI 22.03 及以上（JS 视图）

## 入口

- LuCI：`服务 → Lucky STUN 助手`（`/cgi-bin/luci/admin/services/stunlink`）
- 服务：`127.0.0.1:18080`，仅本机监听，经 `/cgi-bin/stunlink/` 反代
- 配置：`/etc/config/stunlink`，数据：`/etc/stunlink`

## 架构

`META_ARCH:=x86_64 aarch64 arm`，包本身 `PKGARCH:=all`（纯脚本）。

## 卸载

应用内「设置 → 卸载」可选择保留或清除数据；命令行等价方式：

```sh
/etc/init.d/stunlink uninstall          # 保留 /etc/stunlink
/etc/init.d/stunlink uninstall --purge  # 一并删除 /etc/stunlink
```

## 测试

已在 iStoreOS 25.12.7（x86_64，内核 6.12）实测：安装、LuCI 内嵌加载、设置访问密码、解锁、STUN/Web 服务读取、一键配置白名单。
