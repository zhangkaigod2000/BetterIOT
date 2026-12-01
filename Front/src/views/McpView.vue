<template>
  <section class="stack" data-view="mcp">
    <div v-if="!mcp && error" class="empty" data-test="mcp-error">
      <Icon name="alert" />
      <div>{{ tr('读不到 MCP 服务状态：', 'Cannot read the MCP service status: ') }}{{ error }}</div>
      <button class="btn primary" type="button" data-test="mcp-retry" @click="load">{{ tr('重试', 'Retry') }}</button>
    </div>

    <template v-else-if="mcp">
      <!-- MCP 服务：状态与启停 -->
      <div class="card">
        <div class="card-hd">
          <h2><Icon name="terminal" />{{ tr('MCP 服务', 'MCP service') }}</h2>
          <span class="sub mono">POST /api/mcp/control</span>
          <span class="spacer"></span>
          <span class="tag" :class="mcp.running ? 'ok' : 'danger'" data-test="mcp-state">
            <Icon :name="mcp.running ? 'check-circle' : 'x'" extra="ic-sm" />
            <span>{{ mcp.running ? tr('运行中', 'Running') : tr('已停止', 'Stopped') }}</span>
          </span>
        </div>
        <div class="card-bd">
          <div class="grid grid-kpi">
            <div class="kpi">
              <div class="k">{{ tr(`监听端口（主服务 ${mcp.webPort}）`, `Listening port (main service ${mcp.webPort})`) }}</div>
              <div class="v mono" data-test="mcp-port">{{ mcp.port }}</div>
            </div>
            <div class="kpi">
              <div class="k">{{ tr('请求路径', 'Request path') }}</div>
              <div class="v mono" data-test="mcp-path">{{ mcp.path }}</div>
            </div>
            <div class="kpi">
              <div class="k">{{ tr(`工具数（读 ${mcp.readTools} / 写 ${mcp.writeTools}）`, `Tools (read ${mcp.readTools} / write ${mcp.writeTools})`) }}</div>
              <div class="v mono" data-test="mcp-tools-count">{{ mcp.tools }}</div>
            </div>
            <div class="kpi">
              <div class="k">{{ tr('访问鉴权', 'Access auth') }}</div>
              <div class="v" data-test="mcp-auth" style="font-size:var(--fs-20)">{{ authText }}</div>
            </div>
          </div>

          <div class="tbl-sub mono" data-test="mcp-url" style="margin-top:12px">{{ mcp.url }}</div>
          <div class="tbl-sub" style="margin-top:4px">
            {{ tr('JSON-RPC 2.0：initialize / tools/list / tools/call / ping；', 'JSON-RPC 2.0: initialize / tools/list / tools/call / ping; ') }}{{ tr(`启动时间 ${fmt(mcp.startedAt)}，状态更新 ${fmt(mcp.updatedAt)}。`, `started ${fmt(mcp.startedAt)}, status updated ${fmt(mcp.updatedAt)}.`) }}
          </div>

          <div v-if="mcp.error" class="note" style="margin-top:10px" data-test="mcp-start-error">
            <Icon name="alert" />
            <div>{{ tr('启动失败：', 'Start failed: ') }}{{ mcp.error }}</div>
          </div>

          <div class="row" style="margin-top:14px">
            <button class="btn primary" type="button" data-test="mcp-start" :disabled="busy || mcp.running" @click="start">
              <Icon name="play" /><span>{{ busy ? tr('处理中…', 'Working…') : tr('启动 MCP', 'Start MCP') }}</span>
            </button>
            <button class="btn danger" type="button" data-test="mcp-stop" :disabled="busy || !mcp.running" @click="stop">
              <Icon name="stop" /><span>{{ tr('停止 MCP', 'Stop MCP') }}</span>
            </button>
            <button class="btn ghost" type="button" data-test="mcp-test" :disabled="busy || !mcp.running" @click="selfTest">
              <Icon name="wifi" /><span>{{ tr('连通自检', 'Connectivity check') }}</span>
            </button>
            <button class="btn ghost" type="button" data-test="mcp-refresh" @click="load">
              <Icon name="refresh" /><span>{{ tr('刷新', 'Refresh') }}</span>
            </button>
            <span class="spacer"></span>
            <span class="tbl-sub">{{ tr('MCP 与网关主服务分开运行，停掉 MCP 不影响采集', 'MCP runs separately from the gateway main service; stopping MCP does not affect acquisition') }}</span>
          </div>

          <div v-if="testResult" class="note" style="margin-top:12px" data-test="mcp-test-result">
            <Icon :name="testResult.ok ? 'check-circle' : 'alert'" />
            <div v-if="testResult.ok">
              {{ tr(`自检通过：${testResult.tools} 个工具，往返 ${testResult.latencyMs} ms。`, `Check passed: ${testResult.tools} tools, round trip ${testResult.latencyMs} ms.`) }}
            </div>
            <div v-else>{{ tr('自检失败：', 'Check failed: ') }}{{ testResult.error }}</div>
          </div>
        </div>
      </div>

      <!-- 接入参数 -->
      <div class="card">
        <div class="card-hd">
          <h2><Icon name="sliders" />{{ tr('接入参数', 'Connection settings') }}</h2>
          <span class="sub mono">McpPort / McpPath / McpToken → Config.json</span>
        </div>
        <div class="card-bd">
          <div class="grid grid-2e">
            <div class="field" data-field-wrap="McpPort">
              <label for="mcp-port-input">{{ tr('McpPort 监听端口', 'McpPort listening port') }}</label>
              <input id="mcp-port-input" class="input mono" type="number" data-field="McpPort" data-test="field-McpPort" v-model.number="form.port" />
              <span class="hint">{{ tr(`默认 5081；不能与主服务的 ${mcp.webPort} 相同`, `Default 5081; it must not equal the main service port ${mcp.webPort}`) }}</span>
            </div>
            <div class="field" data-field-wrap="McpPath">
              <label for="mcp-path-input">{{ tr('McpPath 请求路径', 'McpPath request path') }}</label>
              <input id="mcp-path-input" class="input mono" type="text" data-field="McpPath" data-test="field-McpPath" v-model="form.path" />
              <span class="hint">{{ tr(`默认 /mcp；客户端把 MCP Server 地址填成 ${clientUrl}`, `Default /mcp; in the client set the MCP Server URL to ${clientUrl}`) }}</span>
            </div>
          </div>

          <div class="field" style="margin-top:14px" data-field-wrap="McpToken">
            <label for="mcp-token-input">{{ tr('McpToken 访问令牌', 'McpToken access token') }}</label>
            <div class="row">
              <input id="mcp-token-input" class="input mono" :type="showToken ? 'text' : 'password'" data-field="McpToken" data-test="field-McpToken" v-model="form.token" :placeholder="tr('留空：MCP 只允许本机访问', 'Leave empty: MCP accepts localhost only')" />
              <button class="btn ghost sm" type="button" data-test="mcp-token-toggle" @click="showToken = !showToken">
                <span>{{ showToken ? tr('隐藏', 'Hide') : tr('显示', 'Show') }}</span>
              </button>
              <button class="btn ghost sm" type="button" data-test="mcp-token-copy" :disabled="!currentToken" @click="copyText(currentToken, tr('MCP 令牌已复制', 'MCP token copied'))">
                <Icon name="copy" /><span>{{ tr('复制当前令牌', 'Copy current token') }}</span>
              </button>
              <button class="btn ghost sm" type="button" data-test="mcp-token-regen" :disabled="busy" @click="regenToken">
                <Icon name="refresh" /><span>{{ tr('重新生成', 'Regenerate') }}</span>
              </button>
              <button class="btn ghost sm" type="button" data-test="mcp-token-clear" :disabled="busy || !currentToken" @click="clearToken">
                <Icon name="trash" /><span>{{ tr('清空', 'Clear') }}</span>
              </button>
            </div>
            <span class="hint" data-test="mcp-token-state">
              <template v-if="currentToken">{{ tr('当前令牌：', 'Current token: ') }}{{ showToken ? currentToken : tr('已隐藏，点“显示”或“复制当前令牌”取用', 'hidden — use “Show” or “Copy current token” to read it') }}{{ tr('。MCP 客户端必须带 X-Mcp-Token 或 Authorization: Bearer 才能连接。', '. An MCP client must send X-Mcp-Token or Authorization: Bearer to connect.') }}</template>
              <template v-else>{{ tr('当前没有令牌，MCP 只允许本机（127.0.0.1 / localhost）访问。要让其它机器或 MCP 客户端连上来，就生成一个令牌。', 'No token is set, so MCP accepts only this machine (127.0.0.1 / localhost). To let other machines or MCP clients connect, generate a token.') }}</template>
            </span>
          </div>

          <div class="row" style="margin-top:10px;gap:18px">
            <label class="switch">
              <input type="checkbox" data-test="mcp-allow-remote" v-model="form.allowRemote" @change="saveAccess" />
              <span class="track"></span>
              <span class="lbl">{{ tr('允许外部访问', 'Allow external access') }}</span>
            </label>
            <span class="tbl-sub">{{ tr('不填令牌时，勾上这项局域网内的机器就能直接连 MCP；不勾就只有本机能连。填了令牌则一律按令牌鉴权，这项不再起作用。', 'Without a token, this switch lets any machine on the LAN connect to MCP; leaving it off keeps access local only. Once a token is set, the token always decides access and this switch no longer matters.') }}</span>
          </div>

          <div class="row" style="margin-top:12px">
            <button class="btn primary" type="button" data-test="mcp-apply" :disabled="busy" @click="apply">
              <Icon name="check" /><span>{{ tr('保存并重启 MCP', 'Save and restart MCP') }}</span>
            </button>
            <span class="spacer"></span>
            <span class="tbl-sub">{{ tr('改端口、路径或令牌都会先停后起，主服务与采集不受影响', 'Changing the port, path or token stops MCP and starts it again; the main service and acquisition are unaffected') }}</span>
          </div>

          <div class="field" style="margin-top:14px">
            <label>{{ tr('客户端接入配置', 'Client connection config') }}</label>
            <pre class="mono tbl-sub" data-test="mcp-client-config" style="white-space:pre-wrap;word-break:break-all;padding:8px 10px;border:1px solid var(--line,#333);border-radius:6px">{{ clientConfig }}</pre>
            <div class="row" style="margin-top:8px">
              <button class="btn ghost sm" type="button" data-test="mcp-config-copy" @click="copyText(clientConfig, tr('接入配置已复制', 'Connection config copied'))">
                <Icon name="copy" /><span>{{ tr('复制这段配置', 'Copy this config') }}</span>
              </button>
              <span class="spacer"></span>
              <span class="tbl-sub">{{ tr('可直接粘进 MCP 客户端的 mcpServers 配置', 'Paste it straight into the mcpServers block of an MCP client') }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 大模型（LLM）配置：助手必须配好一套 LLM 才能使用 -->
      <div class="card">
        <div class="card-hd">
          <h2><Icon name="bot" />{{ tr('大模型（LLM）配置', 'Model (LLM) settings') }}</h2>
          <span class="sub mono">POST /api/assistant/llm/save → Config.json · {{ tr('立即生效', 'effective immediately') }}</span>
          <span class="spacer"></span>
          <span class="tag" :class="assistantReady ? 'ok' : 'danger'" data-test="assistant-state">
            <Icon :name="assistantReady ? 'check-circle' : 'alert'" extra="ic-sm" />
            <span>{{ assistantReady ? tr('助手可用 · ', 'Assistant ready · ') + assistantActiveName : tr('助手未启用', 'Assistant disabled') }}</span>
          </span>
        </div>
        <div class="card-bd">
          <div class="note" :class="assistantReady ? 'info' : ''">
            <Icon :name="assistantReady ? 'info' : 'alert'" />
            <div>
              <template v-if="!assistantReady">
                <b>{{ tr('还没有可用的大模型，右下角的助手暂时不能用。', 'No usable model is configured yet, so the assistant in the lower-right corner is unavailable.') }}</b>{{ tr('新增一套配置，填好「接口地址」与「模型名」，启用并保存后助手才会出现。', 'Add a profile, fill in the “Base URL” and “Model” fields, then enable it and save — only then does the assistant appear.') }}<br />
              </template>
              <template v-else>
                {{ tr(`页面右下角的悬浮球就是助手，现在用的是「${assistantActiveName}」(${assistantActiveModel})，单次请求超时 ${assistantActiveTimeout} 秒。`, `The floating button in the lower-right corner is the assistant; it currently uses “${assistantActiveName}” (${assistantActiveModel}) with a per-request timeout of ${assistantActiveTimeout} s.`) }}<br />
              </template>
              {{ tr('可以同时配多套大模型（OpenAI / DeepSeek / Ollama / vLLM / LM Studio 等，都按 OpenAI 兼容的', 'Several models can be configured at once (OpenAI / DeepSeek / Ollama / vLLM / LM Studio and the like, all called through the OpenAI-compatible') }} <span class="mono">/chat/completions</span>{{ tr(' 调用），勾选其中一套为「当前生效」。每套模型有自己的', 'endpoint), and one of them is marked as “active”. Every model has its own') }}<b>{{ tr(`访问超时（${timeoutMin}-${timeoutMax} 秒）`, `request timeout (${timeoutMin}-${timeoutMax} s)`) }}</b>{{ tr('：本地 Ollama 第一次加载模型较慢，把超时放宽到 120-600 秒即可，慢模型也不会被提前掐断。助手仍保留「备用：本地问答」——不调用大模型，直接走本页列出的', ': the first load of a local Ollama model is slow, so widening the timeout to 120-600 s keeps a slow model from being cut off early. The assistant still keeps the “fallback: local answers” mode, which calls no model and uses the') }} {{ assistantTools }} {{ tr('个 MCP 工具。', 'MCP tools listed on this page directly.') }}
            </div>
          </div>

          <div class="row" style="margin-top:14px">
            <label class="switch">
              <input type="checkbox" data-test="ai-enable" v-model="aiEnable" />
              <span class="track"></span>
              <span class="lbl">{{ tr('启用 AI 助手（AiEnable）', 'Enable the AI assistant (AiEnable)') }}</span>
            </label>
            <span class="spacer"></span>
            <span class="tbl-sub" data-test="assistant-capability">
              {{ tr(`助手可用工具 ${assistantTools} 个（只读 ${assistantRead} / 可写 ${assistantWrite}）· 最多 ${maxProfiles} 套模型 · 对话最多 ${assistantMaxRounds} 轮`, `Assistant tools: ${assistantTools} (read ${assistantRead} / write ${assistantWrite}) · up to ${maxProfiles} model profiles · up to ${assistantMaxRounds} conversation rounds`) }}
            </span>
            <button class="btn primary sm" type="button" data-test="llm-add" :disabled="profiles.length >= maxProfiles" @click="addProfile">
              <Icon name="plus" extra="ic-sm" /><span>{{ tr('新增一套模型', 'Add a model profile') }}</span>
            </button>
          </div>

          <div v-if="!profiles.length" class="empty" data-test="llm-empty">{{ tr('还没有配置任何大模型，助手不可用。点「新增一套模型」开始。', 'No model profile is configured, so the assistant is unavailable. Click “Add a model profile” to start.') }}</div>

          <div v-for="(p, i) in profiles" :key="p.id || ('new' + i)" class="llm-item" :data-test="'llm-item-' + i" :data-active="p.id === activeId ? '1' : '0'">
            <div class="row llm-item-hd">
              <label class="radio" :data-test="'llm-active-' + i" :title="tr('设为当前生效的模型', 'Set this profile as the active model')">
                <input type="radio" name="llm-active" :checked="p.id === activeId" @change="setActive(p)" />
                <span>{{ tr('当前生效', 'Active') }}</span>
              </label>
              <input class="input mono" style="max-width:220px" type="text" data-test="llm-name" v-model="p.name" :placeholder="tr('这套配置的名字', 'Name of this profile')" />
              <select class="select" style="max-width:180px" data-test="llm-provider" v-model="p.provider" @change="applyPreset(p)">
                <option v-for="o in PROVIDERS" :key="o.key" :value="o.key">{{ o.label }}</option>
              </select>
              <label class="switch">
                <input type="checkbox" data-test="llm-enabled" v-model="p.enabled" />
                <span class="track"></span>
                <span class="lbl">{{ tr('启用', 'Enable') }}</span>
              </label>
              <span class="spacer"></span>
              <span v-if="!p.usable" class="tag warn" data-test="llm-usable-hint">{{ p.enabled ? tr('缺地址或模型名', 'Missing URL or model name') : tr('这套已停用', 'This profile is disabled') }}</span>
              <button class="btn ghost sm" type="button" data-test="llm-test" :disabled="busy" @click="testProfile(p)">
                <Icon name="wifi" /><span>{{ testing === rowKey(p) ? tr('测试中…', 'Testing…') : tr('测试连通', 'Test connection') }}</span>
              </button>
              <button class="btn danger sm" type="button" data-test="llm-del" :disabled="busy" @click="removeProfile(i)">
                <Icon name="trash" /><span>{{ tr('删除', 'Delete') }}</span>
              </button>
            </div>

            <div class="grid grid-2e" style="margin-top:12px">
              <div class="field">
                <label>{{ tr('接口地址（BaseUrl）', 'Base URL') }}</label>
                <input class="input mono" type="text" data-test="llm-baseurl" v-model="p.baseUrl" placeholder="http://127.0.0.1:11434/v1" />
                <span class="hint">{{ tr('填到 /v1 即可，也可以直接填到 /chat/completions 为止', 'Fill it in up to /v1, or straight through to /chat/completions') }}</span>
              </div>
              <div class="field">
                <label>{{ tr('模型名（Model）', 'Model name') }}</label>
                <input class="input mono" type="text" data-test="llm-model" v-model="p.model" placeholder="qwen2.5:7b-instruct" />
                <span class="hint">{{ tr('Ollama 用', 'For Ollama use a name from') }} <span class="mono">ollama list</span>{{ tr(' 里的名字；OpenAI 例如 gpt-4o-mini', '; for OpenAI, for example gpt-4o-mini') }}</span>
              </div>
            </div>

            <div class="field">
              <label>{{ tr('接口密钥（ApiKey）', 'API key') }}</label>
              <div class="row">
                <input class="input mono" style="max-width:320px" :type="p.showKey ? 'text' : 'password'" data-test="llm-key" v-model="p.apiKey" :placeholder="tr('本地模型（Ollama / vLLM）可以留空', 'Local models (Ollama / vLLM) can leave this empty')" />
                <button class="btn ghost sm" type="button" data-test="llm-key-toggle" @click="p.showKey = !p.showKey">
                  <span>{{ p.showKey ? tr('隐藏', 'Hide') : tr('显示', 'Show') }}</span>
                </button>
                <button class="btn ghost sm" type="button" data-test="llm-key-copy" :disabled="!p.apiKey" @click="copyText(p.apiKey, tr('这套模型的密钥已复制', 'Model API key copied'))">
                  <Icon name="copy" /><span>{{ tr('复制密钥', 'Copy key') }}</span>
                </button>
                <span class="spacer"></span>
                <span class="tbl-sub mono" data-test="llm-key-state">{{ p.hasKey ? tr('已保存 ', 'Saved ') + p.keyMasked : tr('没有密钥', 'No key') }}</span>
              </div>
            </div>

            <div class="grid grid-kpi">
              <div class="field">
                <label>{{ tr('访问超时（秒）', 'Request timeout (s)') }}</label>
                <input class="input mono" type="number" min="5" max="600" data-test="llm-timeout" v-model.number="p.timeoutSeconds" />
                <span class="hint">{{ tr(`${timeoutMin}-${timeoutMax}；本地模型建议 120 以上`, `${timeoutMin}-${timeoutMax}; 120 or more is recommended for local models`) }}</span>
              </div>
              <div class="field">
                <label>temperature</label>
                <input class="input mono" type="number" min="0" max="2" step="0.1" data-test="llm-temperature" v-model.number="p.temperature" />
                <span class="hint">{{ tr('0-2，配置类问答建议 0.2 以下', '0-2; below 0.2 is recommended for configuration questions') }}</span>
              </div>
              <div class="field">
                <label>max_tokens</label>
                <input class="input mono" type="number" min="1" max="32768" data-test="llm-maxtokens" v-model.number="p.maxTokens" />
                <span class="hint">{{ tr('1-32768，回答长度上限', '1-32768; upper limit on the answer length') }}</span>
              </div>
              <div class="field">
                <label>{{ tr('备注', 'Note') }}</label>
                <input class="input" type="text" data-test="llm-remark" v-model="p.remark" :placeholder="tr('例如：车间那台机器上的 Ollama', 'e.g. the Ollama instance on the workshop machine')" />
                <span class="hint">{{ tr('只显示在这个页面上，不影响调用', 'Shown on this page only; it does not affect the calls') }}</span>
              </div>
            </div>

            <div class="field">
              <label>{{ tr('系统提示词（可留空，留空用助手内置的那段）', 'System prompt (may be left empty; the assistant then uses its built-in one)') }}</label>
              <textarea class="input mono" rows="2" data-test="llm-systemprompt" v-model="p.systemPrompt" :placeholder="tr('例如：回答先给结论再列数据，涉及设备状态必须调用工具', 'e.g. state the conclusion first, then the data; always call a tool for device state')"></textarea>
            </div>

            <div v-if="testResults[rowKey(p)]" class="note" :class="testResults[rowKey(p)].ok ? 'info' : ''" data-test="llm-test-result">
              <Icon :name="testResults[rowKey(p)].ok ? 'check-circle' : 'alert'" />
              <div>
                {{ testResults[rowKey(p)].message }}
                <template v-if="testResults[rowKey(p)].reply"><br />{{ tr('模型回复：', 'Model reply: ') }}{{ testResults[rowKey(p)].reply }}</template>
              </div>
            </div>
          </div>

          <div class="row" style="margin-top:14px">
            <button class="btn primary" type="button" data-test="llm-save" :disabled="busy" @click="saveLlm">
              <Icon name="check" /><span>{{ busy ? tr('保存中…', 'Saving…') : tr('保存全部 LLM 配置', 'Save all LLM settings') }}</span>
            </button>
            <button class="btn ghost" type="button" data-test="llm-reload" :disabled="busy" @click="loadLlm">
              <Icon name="refresh" /><span>{{ tr('重新读取', 'Reload') }}</span>
            </button>
            <span class="spacer"></span>
            <span class="tbl-sub">{{ tr('保存只写 Config.json 的 LLM 部分，立即生效，MCP 与采集都不受影响', 'Saving writes only the LLM section of Config.json and takes effect at once; MCP and acquisition are unaffected') }}</span>
          </div>
          <div v-if="llmError" class="note" style="margin-top:10px" data-test="llm-error">
            <Icon name="alert" /><div>{{ llmError }}</div>
          </div>
        </div>
      </div>

      <!-- 调用日志 -->
      <div class="card">
        <div class="card-hd">
          <h2><Icon name="file-code" />{{ tr('调用日志', 'Call log') }}</h2>
          <span class="sub mono">{{ tr('每次 tools/call 一行 · 按天分文件', 'One line per tools/call · one file per day') }}</span>
          <span class="spacer"></span>
          <div class="row">
            <div class="seg">
              <button :class="{ active: logFilter === 'all' }" data-test="mcp-log-all" @click="setLogFilter('all')">{{ tr('全部', 'All') }}</button>
              <button :class="{ active: logFilter === 'errors' }" data-test="mcp-log-errors" @click="setLogFilter('errors')">{{ tr('仅失败', 'Failures only') }}</button>
            </div>
            <button class="btn ghost sm" data-test="mcp-log-refresh" @click="loadLogs"><Icon name="refresh" /><span>{{ tr('刷新', 'Refresh') }}</span></button>
          </div>
        </div>
        <div class="card-bd">
          <div class="grid grid-2e">
            <div class="field" data-field-wrap="McpLogDays">
              <label for="mcp-logdays-input">{{ tr('McpLogDays 保留天数', 'McpLogDays retention days') }}</label>
              <input id="mcp-logdays-input" class="input mono" type="number" min="1" max="365" data-field="McpLogDays" data-test="field-McpLogDays" v-model.number="form.logDays" />
              <span class="hint">{{ tr('1-365；超出天数的日志文件会被自动删除，默认 10 天', '1-365; log files older than this are deleted automatically, default 10 days') }}</span>
            </div>
            <div class="field">
              <label>{{ tr('日志位置', 'Log location') }}</label>
              <div class="tbl-sub mono" data-test="mcp-log-dir" style="padding:6px 0">{{ logs.dir || mcp.logDir || '—' }}</div>
              <span class="hint">{{ tr(`程序目录下的 McpLogs，每天一个 mcp-call-YYYY-MM-DD.log（当前 ${mcp.logFiles} 个）`, `McpLogs under the program directory, one mcp-call-YYYY-MM-DD.log per day (${mcp.logFiles} at present)`) }}</span>
            </div>
          </div>
          <div class="row" style="margin-top:10px">
            <button class="btn primary" type="button" data-test="mcp-log-save" :disabled="busy" @click="saveLogDays">
              <Icon name="check" /><span>{{ tr('保存保留天数', 'Save retention days') }}</span>
            </button>
            <span class="spacer"></span>
            <span class="tbl-sub">{{ tr('改保留天数不会重启 MCP，采集与已建立的连接都不受影响', 'Changing the retention days does not restart MCP; acquisition and existing connections are unaffected') }}</span>
          </div>

          <div class="table-wrap" data-test="mcp-logs" style="margin-top:14px">
          <table class="tbl">
            <thead>
              <tr>
                <th style="width:170px">{{ tr('时间', 'Time') }}</th>
                <th style="width:110px">{{ tr('来源', 'Source') }}</th>
                <th style="width:170px">{{ tr('工具', 'Tool') }}</th>
                <th>{{ tr('参数 / 结果', 'Arguments / result') }}</th>
                <th style="width:80px">{{ tr('耗时', 'Elapsed') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(e, i) in logs.entries" :key="i" data-test="mcp-log-row" :data-tool="e.tool" :data-ok="e.ok ? '1' : '0'">
                <td class="mono">{{ e.time }}</td>
                <td class="mono">{{ e.source }}<span class="tbl-sub"> {{ e.remote }}</span></td>
                <td>
                  <span class="mono">{{ e.tool }}</span>
                  <span class="tag" :class="e.ok ? 'ok' : 'danger'" style="margin-left:6px">{{ e.ok ? 'ok' : 'err' }}</span>
                </td>
                <td>
                  <span class="mono tbl-sub">{{ e.args }}</span>
                  <div class="tbl-sub">{{ e.message }}</div>
                </td>
                <td class="mono tbl-sub">{{ e.elapsedMs }}ms</td>
              </tr>
            </tbody>
          </table>
          </div>
          <div v-if="!logs.entries.length" class="empty">{{ tr('还没有符合条件的调用记录', 'No matching call records yet') }}</div>
        </div>
      </div>

      <!-- 工具目录 -->
      <div class="card">
        <div class="card-hd">
          <h2><Icon name="file-code" />{{ tr('工具目录', 'Tool catalog') }}</h2>
          <span class="sub mono">GET /api/mcp/tools</span>
          <span class="spacer"></span>
          <div class="row">
            <div class="seg">
              <button :class="{ active: kind === '' }" data-test="mcp-kind-all" @click="kind = ''">{{ tr(`全部 ${tools.length}`, `All ${tools.length}`) }}</button>
              <button :class="{ active: kind === 'read' }" data-test="mcp-kind-read" @click="kind = 'read'">{{ tr(`只读 ${readCount}`, `Read ${readCount}`) }}</button>
              <button :class="{ active: kind === 'write' }" data-test="mcp-kind-write" @click="kind = 'write'">{{ tr(`可写 ${writeCount}`, `Write ${writeCount}`) }}</button>
            </div>
          </div>
        </div>
        <div class="card-bd">
          <div class="table-wrap" data-test="mcp-tools">
          <table class="tbl">
            <thead>
              <tr>
                <th style="width:200px">{{ tr('工具', 'Tool') }}</th>
                <th>{{ tr('作用', 'Purpose') }}</th>
                <th style="width:260px">{{ tr('参数', 'Parameters') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="t in filtered" :key="t.name" data-test="mcp-tool-row" :data-tool="t.name">
                <td>
                  <span class="mono">{{ t.name }}</span>
                  <span class="tag" :class="t.kind === 'write' ? 'primary' : ''" style="margin-left:6px">{{ t.kind === 'write' ? tr('写', 'write') : tr('读', 'read') }}</span>
                </td>
                <td>
                  {{ t.title }}
                  <div class="tbl-sub">{{ t.description }}</div>
                </td>
                <td class="mono tbl-sub">{{ paramText(t) }}</td>
              </tr>
            </tbody>
          </table>
          </div>
          <div v-if="!filtered.length" class="empty">{{ tr('没有符合条件的工具', 'No matching tools') }}</div>
        </div>
      </div>
    </template>

    <div v-else class="empty">{{ tr('正在读取 MCP 服务状态…', 'Reading the MCP service status…') }}</div>
  </section>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import Icon from '../components/Icon.vue'
import { actions, state, toast } from '../store/appStore'
import { fmtDateTime } from '../domain/format'
import { tr } from '../i18n/locale'

const mcp = computed(() => state.mcp)
const tools = computed(() => state.mcpTools)
const logs = computed(() => state.mcpLogs)
const kind = ref('')
const logFilter = ref('all')
const busy = ref(false)
const error = ref('')
const testResult = ref(null)
const showToken = ref(false)
const form = reactive({ port: 5081, path: '/mcp', logDays: 10, token: '', allowRemote: false })

//大模型（LLM）配置：助手必须至少配好一套可用的大模型才能使用（与「水流动力」的做法一致）。
//可以配多套、勾选其中一套为当前生效，每套有自己的访问超时（本地较慢的 Ollama 可以放宽）。
const assistant = computed(() => state.assistant)
const assistantReady = computed(() => !!(assistant.value && assistant.value.enabled))
const assistantTools = computed(() => (assistant.value && assistant.value.tools) || (mcp.value && mcp.value.tools) || 0)
const assistantRead = computed(() => (assistant.value && assistant.value.readTools) || (mcp.value && mcp.value.readTools) || 0)
const assistantWrite = computed(() => (assistant.value && assistant.value.writeTools) || (mcp.value && mcp.value.writeTools) || 0)
const assistantActiveName = computed(() => (assistant.value && assistant.value.llmName) || '')
const assistantActiveModel = computed(() => (assistant.value && assistant.value.model) || '')
const assistantActiveTimeout = computed(() => (assistant.value && assistant.value.timeoutSeconds) || 0)
const assistantMaxRounds = computed(() => (assistant.value && assistant.value.maxRounds) || 4)
const timeoutMin = computed(() => (assistant.value && assistant.value.timeoutRange && assistant.value.timeoutRange.min) || 5)
const timeoutMax = computed(() => (assistant.value && assistant.value.timeoutRange && assistant.value.timeoutRange.max) || 600)
const maxProfiles = computed(() => (assistant.value && assistant.value.maxProfiles) || 12)

//服务商只决定默认地址与模型名（切过去时只在地址为空时填默认值），调用协议都是 OpenAI 兼容
const PROVIDERS = [
  { key: 'openai', label: 'OpenAI', url: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { key: 'deepseek', label: 'DeepSeek', url: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { key: 'ollama', get label() { return tr('Ollama（本地）', 'Ollama (local)') }, url: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b-instruct' },
  { key: 'azure-openai', label: 'Azure OpenAI', url: '', model: '' },
  { key: 'custom', get label() { return tr('其它 OpenAI 兼容服务', 'Other OpenAI-compatible service') }, url: '', model: '' }
]

const aiEnable = ref(false)
const activeId = ref('')
const profiles = reactive([])
const llmError = ref('')
const testing = ref('')
const testResults = reactive({})
let tmpSeq = 0

function blankRow() {
  return {
    _key: 'tmp' + (++tmpSeq), id: '', name: '', provider: 'ollama', baseUrl: '', model: '',
    apiKey: '', showKey: false, timeoutSeconds: 120, temperature: 0.2, maxTokens: 2048,
    systemPrompt: '', enabled: true, remark: '', hasKey: false, keyMasked: '', usable: false
  }
}

//令牌原文来自 /api/mcp/status（后端把 Config.json 里的 McpToken 一并给出），
//这样面板里既能复制，也能重新生成后立刻生效。
const currentToken = computed(() => (mcp.value && mcp.value.token) || '')
const allowRemote = computed(() => !!(mcp.value && mcp.value.allowRemote))
const authText = computed(() => {
  if (currentToken.value) return 'Bearer Token'
  return allowRemote.value ? tr('允许外部访问', 'External access allowed') : tr('仅本机', 'Localhost only')
})
const clientUrl = computed(() => {
  const port = (mcp.value && mcp.value.port) || 5081
  const path = (mcp.value && mcp.value.path) || '/mcp'
  return 'http://' + (window.location.hostname || '127.0.0.1') + ':' + port + path
})
const clientConfig = computed(() => {
  const server = { url: clientUrl.value }
  if (currentToken.value) server.headers = { 'X-Mcp-Token': currentToken.value }
  return JSON.stringify({ mcpServers: { betteriot: server } }, null, 2)
})

const filtered = computed(() => (kind.value ? tools.value.filter((t) => t.kind === kind.value) : tools.value))
const readCount = computed(() => tools.value.filter((t) => t.kind === 'read').length)
const writeCount = computed(() => tools.value.filter((t) => t.kind === 'write').length)

function fmt(v) {
  return v ? fmtDateTime(v) : '—'
}

function paramText(t) {
  const props = (t.inputSchema && t.inputSchema.properties) || {}
  const names = Object.keys(props)
  if (!names.length) return tr('无参数', 'No parameters')
  const required = (t.inputSchema && t.inputSchema.required) || []
  return names.map((n) => (required.includes(n) ? n : n + '?')).join(' · ')
}

function syncForm() {
  if (state.mcp) {
    form.port = state.mcp.port
    form.path = state.mcp.path
    if (state.mcp.logDays) form.logDays = state.mcp.logDays
    form.token = state.mcp.token || ''
    form.allowRemote = !!state.mcp.allowRemote
  }
}

async function load() {
  error.value = ''
  try {
    await actions.loadMcpStatus()
    await actions.loadMcpTools()
    syncForm()
    await loadLogs()
  } catch (e) {
    error.value = String(e.message || e)
  }
  loadLlm()
}

/* ---------- 大模型（LLM）配置：可配多套、选一套生效、每套自己的访问超时 ---------- */
function rowKey(p) {
  return p._key
}

function syncLlm(st) {
  if (!st) return
  aiEnable.value = !!st.assistantEnabled
  activeId.value = st.activeId || ''
  profiles.splice(0, profiles.length)
  ;(st.profiles || []).forEach((p) => {
    profiles.push({
      _key: p.id,
      id: p.id,
      name: p.name || '',
      provider: p.provider || 'custom',
      baseUrl: p.baseUrl || '',
      model: p.model || '',
      apiKey: p.apiKey || '',
      showKey: false,
      timeoutSeconds: p.timeoutSeconds || 60,
      temperature: p.temperature === undefined || p.temperature === null ? 0.7 : p.temperature,
      maxTokens: p.maxTokens || 2048,
      systemPrompt: p.systemPrompt || '',
      enabled: p.enabled !== false,
      remark: p.remark || '',
      hasKey: !!p.hasKey,
      keyMasked: p.keyMasked || '',
      usable: !!p.usable
    })
  })
}

async function loadLlm() {
  llmError.value = ''
  Object.keys(testResults).forEach((k) => delete testResults[k])
  try {
    syncLlm(await actions.loadAssistantStatus())
  } catch (e) {
    llmError.value = tr(`读不到助手状态（${String(e.message || e)}），LLM 配置暂时不能保存。`, `Cannot read the assistant status (${String(e.message || e)}); the LLM settings cannot be saved for now.`)
  }
}

function addProfile() {
  if (profiles.length >= maxProfiles.value) {
    toast('err', tr(`最多只能配 ${maxProfiles.value} 套大模型`, `At most ${maxProfiles.value} model profiles`), tr('可以先删掉不用的那套', 'Delete an unused profile first'))
    return
  }
  profiles.push(blankRow())
}

//切服务商时只在地址为空时填默认值，不覆盖已经手填过的地址
function applyPreset(p) {
  const preset = PROVIDERS.find((o) => o.key === p.provider)
  if (!preset) return
  if (!String(p.baseUrl || '').trim()) p.baseUrl = preset.url
  if (!String(p.model || '').trim()) p.model = preset.model
}

function removeProfile(i) {
  const removed = profiles.splice(i, 1)[0]
  if (removed) delete testResults[removed._key]
  if (removed && removed.id === activeId.value) {
    const next = profiles.find((x) => x.enabled && x.baseUrl && x.model)
    activeId.value = next ? next.id : ''
  }
}

function setActive(p) {
  if (!p.id) {
    toast('info', tr('先保存这套配置', 'Save this profile first'), tr('保存之后才能把它设为当前生效', 'Only a saved profile can be made the active one'))
    return
  }
  activeId.value = p.id
}

function llmPayload() {
  return {
    aiEnable: !!aiEnable.value,
    activeId: activeId.value,
    profiles: profiles.map((p) => ({
      id: p.id || '',
      name: p.name || '',
      provider: p.provider,
      baseUrl: String(p.baseUrl || '').trim(),
      model: String(p.model || '').trim(),
      apiKey: String(p.apiKey || '').trim(),
      timeoutSeconds: Number(p.timeoutSeconds) || 60,
      temperature: Number(p.temperature),
      maxTokens: Number(p.maxTokens) || 2048,
      systemPrompt: p.systemPrompt || '',
      enabled: !!p.enabled,
      remark: p.remark || ''
    }))
  }
}

async function saveLlm() {
  busy.value = true
  llmError.value = ''
  try {
    const res = await actions.saveAssistantLlm(llmPayload())
    syncLlm(res.status)
    const st = res.status || {}
    toast('ok', tr('LLM 配置已保存', 'LLM settings saved'), st.enabled
      ? tr(`助手现在用「${st.llmName}」(${st.model})，单次请求超时 ${st.timeoutSeconds} 秒`, `The assistant now uses “${st.llmName}” (${st.model}) with a per-request timeout of ${st.timeoutSeconds} s`)
      : st.reason || tr('还没有可用的大模型，助手仍不可用', 'No usable model yet, so the assistant is still unavailable'))
  } catch (e) {
    llmError.value = String(e.message || e)
    toast('err', tr('LLM 配置保存失败', 'Failed to save the LLM settings'), llmError.value)
  } finally {
    busy.value = false
  }
}

//已保存的这套带上 id（服务端会用它已保存的密钥），没保存的这套直接按界面上填的内容测
async function testProfile(p) {
  const body = {}
  if (p.id) body.id = p.id
  if (String(p.baseUrl || '').trim()) body.baseUrl = String(p.baseUrl).trim()
  if (String(p.model || '').trim()) body.model = String(p.model).trim()
  if (String(p.apiKey || '').trim()) body.apiKey = String(p.apiKey).trim()
  if (Number(p.timeoutSeconds)) body.timeoutSeconds = Number(p.timeoutSeconds)
  if (p.provider) body.provider = p.provider
  if (!body.baseUrl && !body.id) {
    toast('err', tr('测试连通需要接口地址', 'Testing the connection needs a base URL'), tr('先把地址填上再测', 'Fill in the address before testing'))
    return
  }
  busy.value = true
  testing.value = p._key
  try {
    testResults[p._key] = await actions.testAssistantLlm(body)
  } catch (e) {
    testResults[p._key] = { ok: false, message: String(e.message || e) }
  } finally {
    testing.value = ''
    busy.value = false
  }
}

async function control(action, body, okTitle) {
  busy.value = true
  testResult.value = null
  try {
    const res = await actions.controlMcp(action, body)
    syncForm()
    if (res.ok) {
      toast('ok', okTitle, res.message || '')
      if (action === 'settings') await loadLogs()
    } else {
      error.value = res.error || res.message || ''
      toast('err', tr('MCP 操作失败', 'MCP operation failed'), res.message || res.error || '')
    }
  } catch (e) {
    toast('err', tr('MCP 操作失败', 'MCP operation failed'), String(e.message || e))
  } finally {
    busy.value = false
  }
}

function start() {
  control('start', { port: form.port, path: form.path }, tr('MCP 已启动', 'MCP started'))
}
function stop() {
  control('stop', null, tr('MCP 已停止', 'MCP stopped'))
}
function apply() {
  control('start', { port: form.port, path: form.path, token: form.token }, tr('MCP 已按新的端口、路径与令牌启动', 'MCP restarted with the new port, path and token'))
}

function randomToken() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return 'bi-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function copyText(text, title) {
  try {
    await navigator.clipboard.writeText(text)
    toast('ok', title, '')
  } catch (e) {
    toast('err', tr('复制失败', 'Copy failed'), tr('浏览器不允许写入剪贴板，请手动选中复制', 'The browser will not write to the clipboard; select the text and copy it manually'))
  }
}

function regenToken() {
  form.token = randomToken()
  showToken.value = true
  control('start', { port: form.port, path: form.path, token: form.token }, tr('新的 MCP 令牌已生效', 'The new MCP token is in effect'))
}

function clearToken() {
  form.token = ''
  control('start', { port: form.port, path: form.path, token: '' }, tr('MCP 令牌已清空，现在只允许本机访问', 'The MCP token was cleared; access is now limited to this machine'))
}

//允许外部访问只改每次请求的鉴权判断，后端不会因此重启 MCP，已连接的客户端也不受影响
function saveAccess() {
  control('settings', { allowRemote: form.allowRemote }, form.allowRemote ? tr('MCP 已允许外部访问', 'MCP now allows external access') : tr('MCP 已限制为只允许本机访问', 'MCP is now limited to this machine only'))
}

async function loadLogs() {
  try {
    await actions.loadMcpLogs({ limit: 50, errors: logFilter.value === 'errors' })
  } catch (e) {
    error.value = String(e.message || e)
  }
}

function setLogFilter(next) {
  logFilter.value = next
  loadLogs()
}

function saveLogDays() {
  const days = Number(form.logDays)
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    toast('err', tr('保留天数不合法', 'Invalid retention period'), tr('McpLogDays 必须是 1-365 之间的整数', 'McpLogDays must be an integer between 1 and 365'))
    return
  }
  control('settings', { logDays: days }, tr('日志保留天数已保存', 'Log retention days saved'))
}

async function selfTest() {
  busy.value = true
  testResult.value = null
  try {
    testResult.value = await actions.testMcp()
  } catch (e) {
    testResult.value = { ok: false, error: String(e.message || e) }
  } finally {
    busy.value = false
  }
}

onMounted(load)
</script>

<style scoped>
/* 一套大模型配置 = 一个可折叠的分组卡，多套上下排列 */
.llm-item {
  margin-top: var(--sp-3);
  padding: var(--sp-3) var(--sp-4) var(--sp-4);
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--surface-2);
}
.llm-item[data-active="1"] {
  border-color: rgba(23, 195, 178, .45);
  box-shadow: inset 3px 0 0 var(--primary);
}
.llm-item-hd { gap: var(--sp-2) }
.radio { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fs-13); color: var(--text-sub); cursor: pointer; white-space: nowrap }
.radio input { accent-color: var(--primary); width: 15px; height: 15px; cursor: pointer }
.llm-item .field { margin-bottom: var(--sp-3) }
</style>
