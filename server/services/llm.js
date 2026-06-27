/**
 * LLM 通用调用 — 多后端智能切换
 *
 * 优先级: OpenAI API → DeepSeek API → Codex CLI → Claude CLI
 *
 * 配置 (环境变量):
 *   OPENAI_API_KEY    — OpenAI Key
 *   OPENAI_BASE_URL   — 自定义地址 (默认 api.openai.com)
 *   OPENAI_MODEL      — 模型 (默认 gpt-4o)
 *
 *   DEEPSEEK_API_KEY  — DeepSeek Key
 *   DEEPSEEK_MODEL    — 模型 (默认 deepseek-chat)
 *
 * CLI:
 *   codex 或 claude 命令需在 PATH 中
 */

const { spawn } = require('child_process');

async function chatCompletion(promptOrMessages, opts = {}) {
  // 支持字符串 prompt 或 messages 数组
  const messages = typeof promptOrMessages === 'string'
    ? [{ role: 'user', content: promptOrMessages }]
    : promptOrMessages;

  const provider = opts.provider || 'auto';

  // 强制指定模型
  if (provider === 'openai') {
    if (process.env.OPENAI_API_KEY) {
      return await _callAPI(messages, process.env.OPENAI_API_KEY, process.env.OPENAI_BASE_URL || 'https://api.openai.com', process.env.OPENAI_MODEL || 'gpt-4o', opts);
    }
    // 无 API Key → 走 Codex CLI（唯一可用通道）
    return await _callCLI('codex', promptFromMessages(messages));
  }
  if (provider === 'deepseek' && process.env.DEEPSEEK_API_KEY) {
    return await _callAPI(messages, process.env.DEEPSEEK_API_KEY, 'https://api.deepseek.com', process.env.DEEPSEEK_MODEL || 'deepseek-chat', { ...opts, useProxy: false });
  }

  // Auto: 按优先级
  if (process.env.OPENAI_API_KEY) {
    try { return await _callAPI(messages, process.env.OPENAI_API_KEY, process.env.OPENAI_BASE_URL || 'https://api.openai.com', process.env.OPENAI_MODEL || 'gpt-4o', opts); }
    catch (e) { console.warn('[llm] OpenAI failed:', e.message); }
  }

  if (process.env.DEEPSEEK_API_KEY) {
    try { return await _callAPI(messages, process.env.DEEPSEEK_API_KEY, 'https://api.deepseek.com', process.env.DEEPSEEK_MODEL || 'deepseek-chat', opts); }
    catch (e) { console.warn('[llm] DeepSeek failed:', e.message); }
  }

  // CLI fallback: convert messages to a single prompt
  const prompt = promptFromMessages(messages);
  try { return await _callCLI('codex', prompt); }
  catch (e) { console.warn('[llm] Codex failed:', e.message); }

  return await _callCLI('claude', prompt);
}

// ── 辅助 ──────────────────────────────────

/** 从 Codex auth.json 读取 access_token（ChatGPT 账号的 API 凭证） */
function _getCodexAccessToken() {
  try {
    const os = require('os');
    const authPath = require('path').join(os.homedir(), '.codex', 'auth.json');
    const auth = JSON.parse(require('fs').readFileSync(authPath, 'utf8'));
    const token = auth?.tokens?.access_token;
    if (token && Date.now() < _jwtExp(token) * 1000) return token;
    return null;
  } catch (_) { return null; }
}

function _jwtExp(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString('utf8'));
    return payload.exp || 0;
  } catch (_) { return 0; }
}

function promptFromMessages(messages) {
  return messages.map(m => m.role + ': ' + m.content).join('\n\n');
}

// ── API (OpenAI 兼容) ──────────────────────

/**
 * 调用 OpenAI 兼容 API
 * @param {boolean} [opts.useProxy] - 是否走 HTTP_PROXY 代理（仅海外 API 需要）
 */
async function _callAPI(messages, apiKey, baseUrl, model, opts) {
  const useProxy = opts?.useProxy !== false && (process.env.HTTPS_PROXY || process.env.HTTP_PROXY);
  const body = JSON.stringify({
    model,
    messages,
    temperature: opts?.temperature || 0.3,
    max_tokens: opts?.maxTokens || 2000,
  });

  // 如果不能直连（需要代理），用 https 模块 + 代理 agent
  if (useProxy) {
    const https = require('https');
    const { HttpsProxyAgent } = require('https-proxy-agent');
    const proxyUrl = process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
    const url = new URL(`${baseUrl}/v1/chat/completions`);

    const reqOpts = {
      hostname: url.hostname,
      port: url.port || 443,
      path: url.pathname + url.search,
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'Host': url.hostname,
      },
      agent: new HttpsProxyAgent(proxyUrl),
      timeout: opts?.timeout || 60000,
    };

    return new Promise((resolve, reject) => {
      const req = https.request(reqOpts, (res) => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => {
          if (res.statusCode !== 200) {
            reject(new Error(model + ' API ' + res.statusCode + ': ' + data.slice(0, 200)));
          } else {
            try { resolve(JSON.parse(data).choices?.[0]?.message?.content || ''); }
            catch (e) { reject(new Error('API parse error: ' + data.slice(0, 100))); }
          }
        });
      });
      req.on('error', reject);
      req.on('timeout', () => { req.destroy(); reject(new Error('API timeout')); });
      req.write(body);
      req.end();
    });
  }

  // 直连模式（国内 API 如 DeepSeek）
  const res = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
    },
    body,
    signal: AbortSignal.timeout(opts?.timeout || 60000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(model + ' API ' + res.status + ': ' + errText.slice(0, 200));
  }

  const json = await res.json();
  return json.choices?.[0]?.message?.content || '';
}

// ── CLI (Codex / Claude) ──────────────────

function _callCLI(command, prompt, timeout = 90000) {
  return new Promise((resolve, reject) => {
    const cmd = process.platform === 'win32' ? command + '.cmd' : command;
    const safePrompt = prompt.length > 6000 ? prompt.substring(0, 6000) : prompt;

    let args, useStdin;
    if (command === 'codex') {
      // codex v0.137+ exec，降低推理强度以加速响应
      args = ['exec', '--dangerously-bypass-approvals-and-sandbox', '--skip-git-repo-check', '--ephemeral', '-c', 'model_reasoning_effort=medium'];
      useStdin = true;
    } else {
      args = ['--print', '--permission-mode', 'bypassPermissions', safePrompt];
      useStdin = false;
    }

    const child = spawn(cmd, args, {
      stdio: useStdin ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe'],
      timeout,
      shell: true,
      env: {
        ...process.env,
        // 传递代理设置给 CLI 子进程（codex 需要代理才能连 OpenAI）
        ...(process.env.HTTP_PROXY && { HTTP_PROXY: process.env.HTTP_PROXY }),
        ...(process.env.HTTPS_PROXY && { HTTPS_PROXY: process.env.HTTPS_PROXY }),
      },
    });

    let stdout = '', stderr = '';
    child.stdout.on('data', c => stdout += c);
    child.stderr.on('data', c => stderr += c);

    // codex: 写入 prompt 到 stdin 然后关闭
    if (useStdin) {
      child.stdin.write(safePrompt);
      child.stdin.end();
    }

    child.on('close', code => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(command + ' exit ' + code + ': ' + stderr.slice(0, 100)));
    });

    child.on('error', err => {
      if (err.code === 'ENOENT') reject(new Error(command + ' CLI not found'));
      else reject(err);
    });
  });
}

module.exports = { chatCompletion };
