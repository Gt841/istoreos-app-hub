# ipv6wl — IPv6 白名单

按设备（IPv6 后缀）管理 IPv6 访问白名单的 iStoreOS / OpenWrt 插件。

## 功能

- **白名单管理**：按设备 IPv6 后缀放行/拦截端口（nftables 规则），支持多设备、多规则
- **前缀自动跟随**：PPPoE 重拨前缀变化后自动重写 fw4/nft 规则（`update.sh`，cron 每 5 分钟 + iface hotplug）
- **Web 管理页**：LuCI 菜单 `admin/ipv6wl`（🛡️ IPv6 白名单）
- **HTTP API**：`/cgi-bin/ipv6wl-api`（Bearer token）：`status / rules / neighbors / settings`，写操作 `rules/save / rules/delete / apply / refresh / settings / token/regenerate`
- **在线设备**：ARP/邻居表 + 可选拉取上级网关无线客户端（`ax6000.conf`，via/band/signal）
- **AI 接入**：`/usr/share/ipv6wl/ai-prompt.txt` 给外部 AI 的接口说明（便于生成调用端）

## 包结构

```
apps/ipv6wl/
├── ipv6wl/             # 服务包：脚本 + rpcd + cgi API
├── luci-app-ipv6wl/    # LuCI 页面（menu.d / acl.d / view）
└── app-meta-ipv6wl/    # iStore 商店元数据 + logo（256×256，<50KB）
```

## 依赖

`nftables`、`curl`、`jsonfilter`、`openssl-util`；LuCI 需 `luci-base`。

## 可配置项（uci ipv6wl.settings）

- `enabled` 总开关
- `api_enabled`（默认 **0/关闭**）是否开放 `/cgi-bin/ipv6wl-api`；安装后需在 LuCI 设置里手动打开
- `log_days` 日志保留天数
- `gateway_url`（可选）上级无线网关地址，用于补充无线客户端来源

## 作者 / 许可

- 作者：mki-
- 许可：MIT
