# dsh-model-probe

[English](README.md) | 中文

在输入框工具行左侧加一个「探活」控件：点一下，对**当前会话选中的模型**发一次最小请求，告诉你它是否在线、第一个响应块要等多久。

## 用法

点一下按钮。

- 灰点 **探活** —— 还没测
- 黄点 **检测中…** —— 请求已发出，等首个响应块
- 绿点 **42 ms** —— 在线，数字是首块延迟
- 红点 **离线** —— 没有回包；鼠标悬停看具体原因（超时 / 适配器报错 / 路由未注册）

## 它到底测了什么

不是 ping 域名，也不是读 provider 的健康字段——而是用 `ctx.llm.stream()` 走**会话自己那条适配器路由**发一次真实调用（`maxTokens: 8`）。这证明的是「此刻这条路由能不能把话说出来」，包含鉴权、配额、模型可用性和实际排队。代价是每次点击真的花掉几个 token。

延迟用**首块时间（TTFT）**而不是总耗时：用户感觉到的卡顿在第一个字到达时就已经决定了，总耗时还混着生成长度和网络回流的抖动。

## 模型是怎么取的

三级回退，因为三处各有盲点：

1. `session.requestHeader().config` —— 会话最近一次请求实际用的路由。最准，但会话还没发过消息时为空。
2. `modelSelection` 投影 —— 用户在模型选择器里选定的那个，覆盖「已选但尚未发出请求」。
3. `agentDefaultModel.currentSelection()` —— 全新会话的最后兜底。

三者都拿不到时返回 `model-unresolved`，界面显示离线并说明原因，而不是假装测了一个模型。

## 安装

```powershell
# 通过 plugin_manager 的 install_bundle 安装，或：
$dsh = "E:\deepseek\resources\runtime\cli\bin\dsh.cmd"
& $dsh plugin --profile desktop add "E:\path\to\dsh-model-probe"
```

（desktop profile 须在 DSH 完全退出时用 CLI 操作；也可以在 DSH 里禁用再启用该 bundle 让它立即加载。）

## 配置

超时和输出上限可在 profile patch 的行 `config` 里改：

```yaml
- insert:
    - id: dsh-model-probe
      name: dsh-model-probe
      config:
        timeoutMs: 20000
        maxTokens: 8
```

`timeoutMs` 是整次探测的截止时间（2000–120000），`maxTokens` 是这次调用的输出上限（1–4096）。**注意**：部分 provider 会拒绝 `max_tokens: 1`，默认值 8 是折中。

## 兼容性

`dsh.client.platform = "web"`，Host 半零运行时依赖，Node ≥ 20（用到 `AbortSignal.timeout`）。控件只依赖 `slots` 服务；`locale`、`sessions`、`llm`、`sessionProjections`、`agentDefaultModel` 全部按可选服务读取，缺席时逐级降级而不是让 slot 条目崩掉。

## 许可

MIT。
