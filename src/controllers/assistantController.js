const config = require('../config');
const assistantOAuth = require('../services/assistantOAuthService');
const assistantWebhook = require('../services/assistantWebhookService');
const smartnestBridge = require('../services/smartnestBridgeService');

let cachedAlexaVerifier = null;
async function getAlexaVerifier() {
  if (!cachedAlexaVerifier) {
    const mod = await import('alexa-verifier');
    cachedAlexaVerifier = mod.default || mod;
  }
  return cachedAlexaVerifier;
}

function escapeHtml(val) {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildPublicBaseUrl(req) {
  if (process.env.RAILWAY_PUBLIC_DOMAIN) {
    return `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`;
  }
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${config.port}`;
  return `${proto}://${host}`;
}

exports.renderAuthorizePage = (req, res) => {
  if (!assistantOAuth.isConfigured()) {
    return res.status(503).json({
      error: 'oauth_not_configured',
      message: 'OAuth is disabled. Set ASSISTANT_OAUTH_CLIENT_ID and ASSISTANT_OAUTH_CLIENT_SECRET.'
    });
  }

  const { client_id = '', redirect_uri = '', state = '', response_type = 'code' } = req.query || {};
  const errorMsg = req.query?.error ? String(req.query.error) : '';

  if (response_type !== 'code') {
    return res.status(400).send('Unsupported response_type (expected "code").');
  }
  if (!assistantOAuth.isAllowedRedirectUri(String(redirect_uri || ''))) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(400).send(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>ElectroNova OAuth 2.0</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#060b16;color:#eef3fb;font-family:system-ui,sans-serif;padding:16px}.card{max-width:460px;background:rgba(18,27,46,.92);border:1px solid rgba(34,211,238,.3);border-radius:16px;padding:24px}h1{margin:0 0 10px;font-size:1.15rem;color:#22d3ee}p{font-size:.88rem;color:#cbd5e1;line-height:1.6}</style></head><body><div class="card"><h1>⚡ ElectroNova OAuth 2.0</h1><p>معامل <code>redirect_uri</code> مفقود أو غير مسموح به. يجب أن يكون رابط HTTPS من Google Home أو Amazon Alexa.</p></div></body></html>`);
  }
  if (!assistantOAuth.validateClientCredentials(String(client_id || ''), '', { requireSecret: false })) {
    return res.status(400).json({ error: 'unauthorized_client', message: 'Invalid client_id.' });
  }

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>ربط ElectroNova بـ Google Home / Alexa</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#060b16;color:#eef3fb;font-family:system-ui,-apple-system,sans-serif;padding:16px}
    .card{width:100%;max-width:400px;background:rgba(18,27,46,.9);border:1px solid rgba(255,255,255,.12);border-radius:18px;padding:24px;box-shadow:0 20px 50px rgba(0,0,0,.45)}
    h1{margin:0 0 8px;font-size:1.2rem;color:#22d3ee}
    p{margin:0 0 18px;font-size:.86rem;color:#9fb0c8;line-height:1.5}
    label{display:block;font-size:.8rem;color:#cbd5e1;margin-bottom:6px;font-weight:700}
    input{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid rgba(255,255,255,.16);background:#0b1324;color:#eef3fb;margin-bottom:14px;font-size:.9rem;direction:ltr}
    button{width:100%;padding:12px;border:0;border-radius:10px;background:#22d3ee;color:#04101a;font-weight:800;font-size:.95rem;cursor:pointer}
    .err{background:rgba(251,113,133,.15);border:1px solid #fb7185;color:#fecdd3;padding:10px;border-radius:10px;margin-bottom:14px;font-size:.82rem}
  </style>
</head>
<body>
  <div class="card">
    <h1>⚡ ربط حساب ElectroNova</h1>
    <p>سجّل دخولك لربط المشترك الذكي مباشرة بـ Google Home أو Amazon Alexa بدون أي مواقع وسيطة.</p>
    ${errorMsg ? `<div class="err">${escapeHtml(errorMsg)}</div>` : ''}
    <form method="POST" action="/oauth/authorize">
      <input type="hidden" name="client_id" value="${escapeHtml(client_id)}">
      <input type="hidden" name="redirect_uri" value="${escapeHtml(redirect_uri)}">
      <input type="hidden" name="state" value="${escapeHtml(state)}">
      <label for="email">البريد الإلكتروني</label>
      <input id="email" name="email" type="email" required placeholder="admin@electronova.local" autocomplete="email">
      <label for="password">كلمة المرور</label>
      <input id="password" name="password" type="password" required placeholder="••••••••" autocomplete="current-password">
      <button type="submit">موافقة وربط الحساب</button>
    </form>
  </div>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.send(html);
};

exports.handleAuthorizeSubmit = async (req, res, next) => {
  try {
    if (!assistantOAuth.isConfigured()) {
      return res.status(503).json({
        error: 'oauth_not_configured',
        message: 'OAuth is disabled. Set ASSISTANT_OAUTH_CLIENT_ID and ASSISTANT_OAUTH_CLIENT_SECRET.'
      });
    }

    const { email, password, client_id = '', redirect_uri = '', state = '' } = req.body || {};

    if (!assistantOAuth.isAllowedRedirectUri(String(redirect_uri || ''))) {
      return res.status(400).json({ error: 'invalid_request', message: 'Valid HTTPS Google/Alexa redirect_uri is required.' });
    }
    if (!assistantOAuth.validateClientCredentials(client_id, '', { requireSecret: false })) {
      return res.status(400).json({ error: 'unauthorized_client', message: 'Invalid client_id.' });
    }

    const user = await assistantOAuth.authenticateUser(email, password);
    if (!user) {
      const retryUrl = new URL('/oauth/authorize', 'http://localhost');
      retryUrl.searchParams.set('client_id', client_id);
      retryUrl.searchParams.set('redirect_uri', redirect_uri);
      retryUrl.searchParams.set('state', state);
      retryUrl.searchParams.set('response_type', 'code');
      retryUrl.searchParams.set('error', 'البريد الإلكتروني أو كلمة المرور غير صحيحة.');
      return res.redirect(`${retryUrl.pathname}${retryUrl.search}`);
    }

    const code = assistantOAuth.createAuthorizationCode({
      userId: user.id,
      clientId: client_id,
      redirectUri: redirect_uri
    });

    const target = new URL(String(redirect_uri));
    target.searchParams.set('code', code);
    if (state) target.searchParams.set('state', String(state));
    return res.redirect(target.toString());
  } catch (err) {
    next(err);
  }
};

exports.handleTokenExchange = (req, res) => {
  if (!assistantOAuth.isConfigured()) {
    return res.status(503).json({
      error: 'oauth_not_configured',
      error_description: 'OAuth is disabled. Set ASSISTANT_OAUTH_CLIENT_ID and ASSISTANT_OAUTH_CLIENT_SECRET.'
    });
  }

  const { grant_type, code, refresh_token, redirect_uri } = req.body || {};
  const { clientId, clientSecret } = assistantOAuth.extractClientCredentials(req);

  if (!assistantOAuth.validateClientCredentials(clientId, clientSecret, { requireSecret: true })) {
    return res.status(401).json({ error: 'invalid_client', error_description: 'Invalid OAuth client credentials.' });
  }

  if (grant_type === 'authorization_code') {
    const cleanRedirectUri = String(redirect_uri || '').trim();
    if (cleanRedirectUri && !assistantOAuth.isAllowedRedirectUri(cleanRedirectUri)) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'Invalid redirect_uri.' });
    }
    const result = assistantOAuth.exchangeAuthorizationCode({
      code: String(code || '').trim(),
      clientId,
      redirectUri: cleanRedirectUri
    });
    if (result.error) {
      return res.status(400).json({ error: result.error, error_description: result.message });
    }
    return res.json(result.tokens);
  }

  if (grant_type === 'refresh_token') {
    const result = assistantOAuth.refreshAccessToken(String(refresh_token || '').trim());
    if (result.error) {
      return res.status(400).json({ error: result.error, error_description: result.message });
    }
    return res.json(result.tokens);
  }

  return res.status(400).json({ error: 'unsupported_grant_type' });
};

exports.handleGoogleWebhook = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const user = assistantOAuth.verifyAccessToken(token);
    if (!user) {
      return res.status(401).json({
        requestId: req.body?.requestId || 'unknown',
        payload: { errorCode: 'authFailure' }
      });
    }

    const response = await assistantWebhook.handleGoogleSmartHome(req.body, user);
    return res.json(response);
  } catch (err) {
    next(err);
  }
};

exports.handleAlexaWebhook = async (req, res, next) => {
  try {
    if (!config.assistants?.enableAlexaWebhook) {
      return res.status(503).json({ error: 'Alexa webhook is disabled. Set ENABLE_ALEXA_WEBHOOK=true to enable.' });
    }

    const body = req.body || {};

    if (body.directive) {
      const authHeader = req.headers.authorization || '';
      const headerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const scopeToken = body.directive?.endpoint?.scope?.token
        || body.directive?.payload?.scope?.token
        || body.directive?.payload?.grantee?.token
        || headerToken;

      const user = assistantOAuth.verifyAccessToken(scopeToken);
      if (!user) {
        const header = body.directive?.header || {};
        return res.status(401).json({
          event: {
            header: {
              namespace: 'Alexa',
              name: 'ErrorResponse',
              payloadVersion: '3',
              messageId: header.messageId || `msg_${Date.now()}`,
              ...(header.correlationToken ? { correlationToken: header.correlationToken } : {})
            },
            payload: { type: 'INVALID_AUTHORIZATION_CREDENTIAL', message: 'Missing, invalid, or expired OAuth token.' }
          }
        });
      }

      const response = await assistantWebhook.handleAlexaRequest(body, {
        resolveAuthToken: (tok) => assistantOAuth.verifyAccessToken(tok || scopeToken)
      });
      return res.json(response);
    }

    if (body.request) {
      const expectedSkillId = (config.assistants?.alexaSkillId || '').trim();
      if (!expectedSkillId) {
        return res.status(503).json({ error: 'Alexa Custom Skill is not configured (ALEXA_SKILL_ID is required).' });
      }

      const appId = body?.session?.application?.applicationId || body?.context?.System?.application?.applicationId;
      if (appId !== expectedSkillId) {
        return res.status(403).json({ error: 'Forbidden: Alexa Skill ID mismatch.' });
      }

      if (config.assistants?.alexaVerifySignature !== false) {
        const certUrl = req.headers['signaturecertchainurl'];
        const signature = req.headers['signature'];
        const rawBody = req.rawBody || JSON.stringify(body);
        if (!certUrl || !signature) {
          return res.status(401).json({ error: 'Missing Alexa request signature headers.' });
        }
        try {
          const alexaVerifier = await getAlexaVerifier();
          await alexaVerifier(certUrl, signature, rawBody);
        } catch (verifyErr) {
          return res.status(401).json({ error: 'Invalid Alexa request signature.', details: verifyErr?.message || String(verifyErr) });
        }
      }

      const response = await assistantWebhook.handleAlexaRequest(body);
      return res.json(response);
    }

    return res.status(400).json({ error: 'Invalid Alexa payload.' });
  } catch (err) {
    next(err);
  }
};

exports.getAssistantsStatus = (req, res) => {
  const baseUrl = buildPublicBaseUrl(req);
  return res.json({
    success: true,
    assistants: {
      ...smartnestBridge.getStatus(),
      direct: {
        enabled: true,
        zeroThirdPartyHops: true,
        oauthAuthorizeUrl: `${baseUrl}/oauth/authorize`,
        oauthTokenUrl: `${baseUrl}/oauth/token`,
        googleFulfillmentUrl: `${baseUrl}/api/assistants/google`,
        alexaFulfillmentUrl: `${baseUrl}/api/assistants/alexa`,
        oauthClientProtected: assistantOAuth.isConfigured(),
        alexaWebhookEnabled: Boolean(config.assistants?.enableAlexaWebhook),
        alexaSignatureVerification: config.assistants?.alexaVerifySignature !== false
      }
    }
  });
};

exports.simulateAssistantCall = async (req, res, next) => {
  try {
    const { platform, payload } = req.body || {};
    if (platform === 'google') {
      const out = await assistantWebhook.handleGoogleSmartHome(payload || {
        requestId: `sim_${Date.now()}`,
        inputs: [{ intent: 'action.devices.QUERY', payload: { devices: [{ id: 'electronova-outlet-1' }] } }]
      }, req.user);
      return res.json({ success: true, platform: 'google', response: out });
    }
    if (platform === 'alexa') {
      const out = await assistantWebhook.handleAlexaRequest(payload || {
        directive: {
          header: { namespace: 'Alexa.Discovery', name: 'Discover', payloadVersion: '3', messageId: `sim_${Date.now()}` },
          payload: {}
        }
      });
      return res.json({ success: true, platform: 'alexa', response: out });
    }
    return res.status(400).json({ success: false, message: 'Specify platform: "google" or "alexa".' });
  } catch (err) {
    next(err);
  }
};
