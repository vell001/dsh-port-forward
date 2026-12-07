# dsh-port-forward

在 [DeepSeek Harness](https://github.com/deepseek-ai/dsh) 的右栏管理 `ssh -L` 端口转发：把远程机器的端口带到本机，行为类似 VS Code 的端口转发。

![preview](docs/preview.svg)

## 本机访问范围

每条转发都可以独立选择本机监听地址：

| 选项 | 监听地址 | 含义 |
| --- | --- | --- |
| 远程访问（**默认**） | `0.0.0.0` | 局域网内其他设备也能访问这个本机端口 |
| 仅本机 | `127.0.0.1` | 只有本机能访问 |

默认是**远程访问**，与 VS Code 的端口转发默认行为一致。如果只是自己调试，选「仅本机」更安全。

## 本机端口自动生成

「本机端口」默认是**自动**模式：默认和远程端口一致，自动检测本机是否被占用，被占用就 `+1` 往下找，直到找到没被占用的端口（`8080` → `8081` → `8082` …）。

占用判断是真实的 `listen()` 探测，按这条转发自己的监听地址来测；其他转发已占用的端口也会被跳过。手动输入端口会退出自动模式，点「自动」可以随时回到自动模式。

## 功能

- 添加 / 编辑 / 删除转发，校验端口范围与本机端口冲突；本机端口留空时自动生成
- 启动 / 停止单条转发；启动后会探测本机端口是否真的开始监听
- 「探测远程端口」列出远程机器正在监听的端口，一键填入
- 可选「DSH 启动时自动开始」
- 机器来自 dsh-remote 的机器列表（`$DSH_HOME/remote-workspaces/machines.json`），也可以直接填写 SSH 别名 / 主机

## 安装

在 DSH 插件管理页安装，或手动放进插件目录：

```bash
cd ~/.dsh/profiles/web/node_modules
git clone https://github.com/vell001/dsh-port-forward.git
```

然后在 设置 → 插件 里启用 `dsh-port-forward`，右栏会出现「端口转发」标签页。

## 说明

- 隧道是真实的 `ssh -L` 子进程，所以 `~/.ssh/config` 里的别名、密钥、agent、ProxyJump 都照常生效
- 状态保存在 `$DSH_HOME/port-forwards.json`
- 密码登录的机器需要本机有 `sshpass`（密码只通过 `SSHPASS` 环境变量传入，不出现在命令行里）；否则请改用密钥或 SSH agent
- 本机端口被占用时 ssh 会报 `Could not request local forwarding.`；用「自动」模式可以避开被占用的端口

## 许可

[MIT](LICENSE)
