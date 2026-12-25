/**
 * dsh-model-probe — Host half.
 *
 * 这个插件的全部实质都在 Host：浏览器既不知道当前会话真正在用哪条 provider
 * 路由，也不能直接发模型请求。客户端只负责一次点击和一个数字。
 *
 * 探测本身是一次**真实的最小调用** —— 走 `ctx.llm.stream()`，也就是会话自己
 * 走的同一条适配器路径。这比 ping 域名或读 provider 的健康字段都准：它证明的是
 * 「此刻这条路由能不能把话说出来」，包含鉴权、配额、模型可用性和实际排队。
 * 代价是每次点击真的花掉几个 token，所以 `maxTokens` 压到很小。
 *
 * @module dsh-model-probe
 */

/** 路由命名空间。 */
const ROUTE_BASE = '/dsh-model-probe'
const PROBE_ROUTE = `${ROUTE_BASE}/probe`

/** 探测请求正文：一个几乎不产生输出的提示。 */
const PROBE_PROMPT = 'ping'

/**
 * 默认值。可在 profile patch 的行 `config` 里覆盖：
 *
 *   - id: dsh-model-probe
 *     name: dsh-model-probe
 *     config:
 *       timeoutMs: 20000
 *       maxTokens: 8
 */
const DEFAULTS = {
  /** 整次探测的截止时间。超时按「离线」报告，而不是一直转圈。 */
  timeoutMs: 15000,
  /** 输出上限。1 在部分 provider 上会被参数校验拒绝，8 足够小又安全。 */
  maxTokens: 8,
}

/**
 * 接受 `[min, max]` 内的有限数值，否则回退。
 * @param value - 配置值。
 * @param fallback - 默认值。
 * @param min - 含下界。
 * @param max - 含上界。
 * @returns 被接受的数值。
 */
function clampNumber(value, fallback, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(Math.max(value, min), max)
}

/**
 * 把行的 config 强制成有效设置。
 * @param raw - 行 config。
 * @returns 有效设置。
 */
export function normalizeConfig(raw) {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  return {
    timeoutMs: clampNumber(input.timeoutMs, DEFAULTS.timeoutMs, 2000, 120000),
    maxTokens: clampNumber(input.maxTokens, DEFAULTS.maxTokens, 1, 4096),
  }
}

/**
 * 从会话里读出当前实际在用的 provider 路由。
 *
 * 三级回退，因为三处各有盲点：
 *
 *   1. `session.requestHeader().config` —— 会话最近一次请求真正发出去用的路由。
 *      最准，但会话还没发过任何消息时是空的。
 *   2. `modelSelection` 投影 —— 用户在模型选择器里选定的那个，含「已选但尚未
 *      发出请求」的情况。投影 key 由对话域注册，读不到时按缺席处理。
 *   3. 默认模型 —— 全新会话的最后一道兜底。
 *
 * @param ctx - 插件上下文。
 * @param sessionId - 目标会话。
 * @returns `{ provider, model, source }`，全不可用时为 null。
 */
export function resolveSelection(ctx, sessionId) {
  const sessions = ctx.get('sessions')
  const session = sessions !== undefined && typeof sessions.get === 'function' ? sessions.get(sessionId) : undefined

  if (session !== undefined) {
    try {
      const config = session.requestHeader?.()?.config
      if (typeof config?.provider === 'string' && typeof config?.model === 'string') {
        return { provider: config.provider, model: config.model, source: 'request-header' }
      }
    } catch { /* 老会话可能没有请求头，继续回退 */ }

    try {
      const projections = ctx.get('sessionProjections')
      const snapshot = projections !== undefined && typeof projections.snapshot === 'function'
        ? projections.snapshot(session, ['modelSelection'])
        : undefined
      const view = snapshot?.values?.modelSelection
      const selection = view?.next ?? view?.lastUsed
      if (typeof selection?.provider === 'string' && typeof selection?.model === 'string') {
        return { provider: selection.provider, model: selection.model, source: 'model-selection' }
      }
    } catch { /* 投影可能未注册，继续回退 */ }
  }

  try {
    const defaults = ctx.get('agentDefaultModel')
    const selection = defaults !== undefined && typeof defaults.currentSelection === 'function'
      ? defaults.currentSelection()
      : undefined
    const route = selection?.model ?? selection
    if (typeof route?.provider === 'string' && typeof route?.model === 'string') {
      return { provider: route.provider, model: route.model, source: 'default-model' }
    }
  } catch { /* 没有默认模型服务就到此为止 */ }

  return null
}

/**
 * 发一次最小调用，量出首块延迟与总耗时。
 *
 * 判据用**首块时间**（TTFT）而不是总耗时：用户感知的「卡不卡」在第一个字到达时
 * 就已经决定了，而总耗时还混着生成长度和网络回流的抖动。两个数都回报，
 * 方便分辨「连不上」和「连上了但很慢」。
 *
 * @param ctx - 插件上下文。
 * @param config - 有效设置。
 * @param selection - `{ provider, model }`。
 * @returns 探测结果。
 */
export async function probeSelection(ctx, config, selection) {
  const llm = ctx.get('llm')
  if (llm === undefined || typeof llm.stream !== 'function') {
    return { online: false, error: 'llm-service-unavailable' }
  }

  const startedAt = Date.now()
  let firstChunkMs = null
  let failure = null
  let finish = null

  try {
    const stream = llm.stream({
      provider: selection.provider,
      model: selection.model,
      messages: [{ role: 'user', content: [{ type: 'text', text: PROBE_PROMPT }] }],
      maxTokens: config.maxTokens,
      signal: AbortSignal.timeout(config.timeoutMs),
    })
    for await (const chunk of stream) {
      if (firstChunkMs === null) firstChunkMs = Date.now() - startedAt
      if (chunk !== null && chunk !== undefined && chunk.type === 'finish') {
        finish = chunk.reason
        if (chunk.reason?.kind === 'error') failure = chunk.reason.failure
      }
    }
  } catch (error) {
    // AbortSignal 的超时和适配器抛出的失败都落到这里；区分开来对用户更有用。
    const aborted = error?.name === 'AbortError' || error?.name === 'TimeoutError'
    failure = {
      code: aborted ? 'TIMEOUT' : 'THREW',
      message: String(error?.message ?? error ?? 'unknown'),
    }
  }

  const totalMs = Date.now() - startedAt
  const online = failure === null

  return {
    online,
    firstChunkMs,
    totalMs,
    finishKind: finish?.kind ?? null,
    error: online ? null : {
      code: failure?.code ?? 'UNKNOWN',
      message: failure?.message ?? 'unknown',
      status: failure?.status ?? null,
    },
  }
}

/**
 * 挂载模型探活插件。
 *
 * @param ctx - 插件上下文。
 * @param rawConfig - 行的 `config`。
 */
export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)

  ctx.inject(['webServer'], (scoped) => {
    /**
     * 信任围栏：只接受本机已认证的客户端。
     *
     * 这个接口会花掉真实的 token，所以和只读接口一样需要这道闸。
     */
    const guard = (req, res) => {
      let connection
      try {
        connection = scoped.get('connection')
      } catch {
        connection = undefined
      }
      if (connection === undefined || typeof connection.requestRejection !== 'function') return false
      const rejection = connection.requestRejection(req)
      if (rejection === undefined) return false
      res.writeHead(rejection)
      res.end()
      return true
    }

    scoped.effect(() => scoped.webServer.register({
      kind: 'exact',
      path: PROBE_ROUTE,
      handler: async (req, res) => {
        if (guard(req, res)) return
        if (req.method !== 'POST') {
          res.writeHead(405, { Allow: 'POST' })
          res.end()
          return
        }

        const body = await readJsonBody(req, 8 * 1024)
        const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : undefined
        if (sessionId === undefined) {
          sendJson(res, 400, { ok: false, online: false, error: 'invalid-body' })
          return
        }

        const selection = resolveSelection(ctx, sessionId)
        if (selection === null) {
          sendJson(res, 200, { ok: true, online: false, error: 'model-unresolved', totalMs: 0 })
          return
        }

        let result
        try {
          result = await probeSelection(ctx, config, selection)
        } catch (error) {
          sendJson(res, 500, { ok: false, online: false, error: 'internal', message: String(error?.message ?? error) })
          return
        }

        sendJson(res, 200, {
          ok: true,
          provider: selection.provider,
          model: selection.model,
          source: selection.source,
          ...result,
        })
      },
    }))
  })
}

/**
 * 读一个带上限的 JSON 请求体。
 * @param req - HTTP 请求。
 * @param limit - 接受的最大字节数。
 * @returns 解析结果，缺失/超限/非法 JSON 时为 undefined。
 */
function readJsonBody(req, limit) {
  return new Promise((resolveBody) => {
    const chunks = []
    let size = 0
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      resolveBody(value)
    }
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        finish(undefined)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        finish(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        finish(undefined)
      }
    })
    req.on('error', () => finish(undefined))
  })
}

/** @returns 一个 JSON 响应。 */
function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(payload))
}
