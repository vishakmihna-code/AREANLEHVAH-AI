import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(express.json({ limit: '20mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const model = process.env.GEMINI_MODEL || 'gemini-3.8-flash';

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL
    ? { rejectUnauthorized: false }
    : undefined,
  max: 5
});

pool.on('error', (error) => {
  console.error('PostgreSQL pool error:', error.message);
});

app.get('/api/status', (_req, res) => {
  res.json({
    name: 'AREANLEHVAH AI',
    configured: Boolean(process.env.GEMINI_API_KEY),
    model
  });
});

// PostgreSQL connection test
app.get('/api/db-status', async (_req, res) => {
  try {
    const result = await pool.query('SELECT NOW() AS time');

    res.json({
      connected: true,
      message: 'PostgreSQL connected successfully',
      time: result.rows[0].time
    });
  } catch (error) {
    console.error('Database connection failed:', error.message);

    res.status(503).json({
      connected: false,
      message: 'Database connection failed'
    });
  }
});

// Gemini AI chat
app.post('/api/chat', async (req, res) => {
  const {
    messages = [],
    mode = 'chat',
    imageData,
    mimeType
  } = req.body || {};

  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({
      error: 'Add a message first.'
    });
  }

  const key = process.env.GEMINI_API_KEY;

  if (!key) {
    return res.status(503).json({
      error: 'Gemini API key is missing.'
    });
  }

  const prompts = {
    chat: 'You are AREANLEHVAH AI, a helpful assistant. Support Malayalam and English.',
    learn: 'You are AREANLEHVAH AI Learning Assistant. Teach step by step with simple examples. Support Malayalam and English.',
    code: 'You are AREANLEHVAH AI Coding Assistant. Write secure, correct code and explain it clearly.',
    math: 'You are AREANLEHVAH AI Math Assistant. Solve carefully and explain the steps.',
    write: 'You are AREANLEHVAH AI Writing Assistant. Help draft, improve and translate writing.'
  };

  const recentMessages = messages.slice(-24);

  const contents = recentMessages
    .filter(m => ['user', 'assistant', 'model'].includes(m.role))
    .map((m, index) => ({
      role: m.role === 'assistant' ? 'model' : m.role,
      parts: [
        { text: String(m.content ?? '') },
        ...(imageData &&
          mimeType?.startsWith('image/') &&
          m.role === 'user' &&
          index === recentMessages.length - 1
          ? [{
              inlineData: {
                mimeType,
                data: imageData
              }
            }]
          : [])
      ]
    }))
    .filter(m => m.parts[0].text.trim());

  if (!contents.length) {
    return res.status(400).json({
      error: 'Add a message first.'
    });
  }

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text: prompts[mode] || prompts.chat
            }]
          },
          contents,
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 1024
          }
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        error: data?.error?.message ||
          'Gemini API returned an error.'
      });
    }

    const reply = data?.candidates?.[0]?.content?.parts
      ?.map(part => part.text || '')
      .join('');

    if (!reply) {
      return res.status(502).json({
        error: 'Gemini returned an empty response.'
      });
    }

    res.json({ reply, model });

  } catch (error) {
    res.status(502).json({
      error: `Could not reach Gemini: ${error.message}`
    });
  }
});

app.get('*', (_req, res) => {
  res.sendFile(
    path.join(__dirname, 'public', 'index.html')
  );
});

const port = Number(process.env.PORT || 3000);

const server = app.listen(port, '0.0.0.0', () => {
  console.log(
    `AREANLEHVAH AI running at http://localhost:${port}`
  );
});

async function shutdown() {
  server.close();
  await pool.end();
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
