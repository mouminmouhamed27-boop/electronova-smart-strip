const path = require('path');
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const swaggerUi = require('swagger-ui-express');
const swaggerDocument = require('./docs/swagger.json');
const apiRoutes = require('./routes');
const oauthRoutes = require('./routes/oauth.routes');
const errorHandler = require('./middlewares/errorHandler');
const mqttService = require('./services/mqttService');
const keepAliveService = require('./services/keepAliveService');
const smartnestBridge = require('./services/smartnestBridgeService');
const voiceService = require('./services/voiceService');

const app = express();

// Trust reverse proxy headers (required for Render.com / Railway + express-rate-limit)
app.set('trust proxy', 1);

// Security & Middlewares
app.use(cors({ origin: '*' }));
// Allow larger JSON bodies strictly on voice endpoints (for inline mic audio base64 clips)
app.use('/api/voice', express.json({ limit: '4mb' }));
app.use(express.json({
  limit: '100kb',
  verify: (req, _res, buf) => {
    if (req.originalUrl && req.originalUrl.startsWith('/api/assistants/alexa')) {
      req.rawBody = buf.toString('utf8');
    }
  }
}));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));

// Lightweight healthcheck for Railway / cron-job.org / UptimeRobot monitors
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'ElectroNova Full-Stack',
    mqttConnected: mqttService.isConnected,
    connectionMode: mqttService.getConnectionMode(),
    deviceId: mqttService.deviceId,
    assistants: {
      ...smartnestBridge.getStatus(),
      directEnabled: true
    },
    voice: voiceService.getStatus(),
    uptimeSec: Math.round(process.uptime()),
    keepAlive: keepAliveService.getStatus(),
    timestamp: new Date().toISOString()
  });
});

// Direct OAuth 2.0 Account Linking for Google Home & Amazon Alexa
app.use('/oauth', oauthRoutes);

// Serve Static Frontend Assets (never cache HTML; always revalidate JS/CSS with ETag)
app.use(express.static(path.join(__dirname, '../public'), {
  etag: true,
  lastModified: true,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    } else if (/\.(?:js|css|json)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    }
  }
}));

// Interactive Swagger / OpenAPI 3.0 Documentation UI & Raw Spec JSON
app.get(['/openapi.json', '/api-docs/openapi.json'], (_req, res) => {
  res.json(swaggerDocument);
});
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument, {
  customSiteTitle: 'ElectroNova API Documentation | Al-Azhar Engineering',
  swaggerOptions: { url: '/api-docs/openapi.json' }
}));

// Rate limiter for API safety
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 mins
  max: 1000,
  message: { success: false, message: 'Too many requests, please try again later.' }
});
app.use('/api', limiter);

// API Endpoints
app.use('/api', apiRoutes);

// JSON 404 handler for unknown /api routes (instead of HTML fallback)
app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    message: `API endpoint not found: ${req.method} ${req.originalUrl}`
  });
});

// Fallback to frontend index.html for client routes
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/api-docs') || req.path.startsWith('/oauth')) {
    return next();
  }
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

// Error handling middleware
app.use(errorHandler);

module.exports = app;
