# 开发环境安装记录（2026-11-17）

## 目标栈（来自 AGENTS.md / packageManager）
- Node 20 LTS
- pnpm 10.27.0
- TypeScript 5 / NestJS 10
- Rust（license-native / napi-rs）
- Docker + Compose（本机已具备）

## 已完成（用户空间，无需 sudo）
| 组件 | 版本 | 位置 |
|---|---|---|
| Node.js | v20.19.5 | `~/.local/node`（已写入 `~/.bashrc`） |
| npm | 10.8.2 | 同上 |
| pnpm | 10.27.0 | corepack |
| Rust/cargo | 1.100.0 | `~/.cargo`（USTC 镜像） |
| workspace deps | `pnpm install` 完成 | 仓库根 `node_modules` |
| npm registry | npmmirror | `~/.npmrc` |

## 待本机 sudo 完成
```bash
sudo apt-get install -y build-essential pkg-config
```
缺 `cc/gcc` 时无法本地编译 `packages/license-native` 的 `.node`（当前无 prebuilds）。

装完后：
```bash
pnpm -C packages/license-native build
```

## 验证
```bash
export PATH="$HOME/.local/node/bin:$HOME/.cargo/bin:$PATH"
node -v && pnpm -v && rustc --version
pnpm -C apps/adapter build
```

## 说明
- mock 开发可不启 Redis/PG；签发 license 仍依赖 native 产物。
- 新开终端若找不到 node，执行 `source ~/.bashrc`。
