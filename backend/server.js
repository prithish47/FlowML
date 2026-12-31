/**
 * FlowML – Express Backend Server
 * API + orchestration layer between frontend and Python ML engine.
 */

require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 5000;
const demoOnly = process.env.FLOWML_DEMO_ONLY === '1';
const useLocalDatabase = process.env.FLOWML_DATABASE_MODE === 'local';
const mongoUri = useLocalDatabase
  ? 'mongodb://127.0.0.1:27017/flowml'
  : process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/flowml';
const databaseMode = demoOnly ? 'disabled' : mongoUri.startsWith('mongodb+srv:') ? 'srv' :
  mongoUri.startsWith('mongodb://127.0.0.1:') ? 'local' : 'configured';

function requireDatabase(req, res, next) {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ error: 'The database is unavailable. Try again shortly.' });
  }
  next();
}

app.use(cors());
app.use('/api/replays', require('./routes/replays'));
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok', service: 'flowml-backend', version: '1.0.0',
    databaseMode,
    database: demoOnly ? 'disabled' : mongoose.connection.readyState === 1 ? 'connected' : 'unavailable'
  });
});

// ─── Security Check ─────────────────────────────────────────────────────────
if (!demoOnly && !process.env.JWT_SECRET) {
  console.error('CRITICAL: JWT_SECRET environment variable is not set.');
  process.exit(1);
}

// ─── Middleware ─────────────────────────────────────────────────────────────
if (!demoOnly) {
  const authRoutes = require('./routes/auth');
  const pipelineRoutes = require('./routes/pipelines');
  const executeRoutes = require('./routes/execute');
  const uploadRoutes = require('./routes/upload');
  const generateRoutes = require('./routes/generate');
  const explainRoutes = require('./routes/explain');

  app.use('/api/replays/runs', require('./routes/savedReplays'));
  app.use(express.json({ limit: '10mb' }));

  // ─── Routes ────────────────────────────────────────────────────────────────
  app.use('/api/auth', requireDatabase, authRoutes);
  app.use('/api/pipelines', requireDatabase, pipelineRoutes);
  app.use('/api/execute', executeRoutes);
  app.use('/api/upload', uploadRoutes);
  app.use('/api/generate-pipeline', generateRoutes);
  app.use('/api', explainRoutes);

  // ─── Serve shared schema ──────────────────────────────────────────────────
  app.get('/api/schema', (req, res) => {
    const schemaPath = path.join(__dirname, '..', 'shared', 'pipeline_schema.json');
    res.sendFile(schemaPath);
  });

  // ─── MongoDB Connection ────────────────────────────────────────────────────
  mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 }).then(() => {
    console.log(`MongoDB connected (${databaseMode})`);
  }).catch(error => {
    const code = typeof error.code === 'number' || /^[A-Z0-9_]+$/.test(error.code || '') ? error.code : null;
    console.error(`MongoDB unavailable (${databaseMode}): ${code || error.name}`);
  });
}

app.listen(PORT, () => {
  console.log(`FlowML Backend running on port ${PORT}${demoOnly ? ' (demo only)' : ''}`);
});

module.exports = app;
