import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';
import { randomBytes, createHash, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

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


const scrypt = promisify(scryptCallback);
const SESSION_DAYS = 30;
const authAttempts = new Map();

app.set('trust proxy', 1);

function authRateLimit(req, res, next) {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const entry = authAttempts.get(key);

  if (authAttempts.size > 5000) authAttempts.clear();

  if (entry && now - entry.start < 15 * 60 * 1000 && entry.count >= 10) {
    return res.status(429).json({ error: 'Too many attempts. Try again later.' });
  }

  if (!entry || now - entry.start >= 15 * 60 * 1000) {
    authAttempts.set(key, { start: now, count: 1 });
  } else {
    entry.count++;
  }

  next();
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function getSessionToken(req) {
  const cookies = (req.headers.cookie || '').split(';');
  const item = cookies.find(value => value.trim().startsWith('areanleh_session='));
  return item ? item.trim().slice('areanleh_session='.length) : null;
}

function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie',
    'areanleh_session=' + token +
    '; HttpOnly; Path=/; SameSite=Lax; Max-Age=' +
    (SESSION_DAYS * 24 * 60 * 60) + secure
  );
}

function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie',
    'areanleh_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0' + secure
  );
}

async function createSession(userId, res) {
  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000);

  await pool.query(
    'INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3)',
    [userId, hashToken(token), expires]
  );

  setSessionCookie(res, token);
}

app.post('/api/auth/register', authRateLimit, async (req, res) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!/^[a-z0-9_]{3,24}$/.test(username)) {
      return res.status(400).json({
        error: 'Username must be 3–24 characters using letters, numbers or underscores.'
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }

    if (password.length < 10 || password.length > 128) {
      return res.status(400).json({ error: 'Password must be 10 to 128 characters.' });
    }

    const salt = randomBytes(16).toString('hex');
    const derived = await scrypt(password, salt, 64);
    const passwordHash = salt + ':' + Buffer.from(derived).toString('hex');

    const result = await pool.query(
      'INSERT INTO users (username, email, password_hash) VALUES ($1, $2, $3) RETURNING id, username, email, plan, created_at',
      [username, email, passwordHash]
    );

    const user = result.rows[0];
    await createSession(user.id, res);

    res.status(201).json({ user });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({
        error: 'That username or email is already registered.'
      });
    }
    console.error('Registration error:', error.message);
    res.status(500).json({ error: 'Could not create account. Please try again.' });
  }
});

app.post('/api/auth/login', authRateLimit, async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    const result = await pool.query(
      'SELECT id, username, email, password_hash, plan, created_at FROM users WHERE email = $1',
      [email]
    );

    if (!result.rows.length) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const user = result.rows[0];
    const parts = user.password_hash.split(':');

    if (parts.length !== 2) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const storedHash = Buffer.from(parts[1], 'hex');
    const actualHash = Buffer.from(await scrypt(password, parts[0], 64));

    if (storedHash.length !== actualHash.length ||
        !timingSafeEqual(storedHash, actualHash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    await createSession(user.id, res);
    delete user.password_hash;
    res.json({ user });
  } catch (error) {
    console.error('Login error:', error.message);
    res.status(500).json({ error: 'Could not log in. Please try again.' });
  }
});

app.get('/api/auth/me', async (req, res) => {
  try {
    const token = getSessionToken(req);
    if (!token) return res.json({ user: null });

    const result = await pool.query(
      'SELECT u.id, u.username, u.email, u.plan, u.created_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > NOW()',
      [hashToken(token)]
    );

    res.json({ user: result.rows[0] || null });
  } catch (error) {
    console.error('Session check error:', error.message);
    res.status(503).json({ error: 'Could not verify session.' });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  try {
    const token = getSessionToken(req);
    if (token) {
      await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
    }
    clearSessionCookie(res);
    res.json({ success: true });
  } catch (error) {
    console.error('Logout error:', error.message);
    res.status(500).json({ error: 'Could not log out.' });
  }
});


// Cloud Chat History API
async function getCloudUser(req) {
  const token = getSessionToken(req);
  if (!token) return null;

  const result = await pool.query(
    'SELECT u.id FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > NOW()',
    [hashToken(token)]
  );
  return result.rows[0] || null;
}

app.get('/api/conversations', async (req, res) => {
  try {
    const user = await getCloudUser(req);
    if (!user) return res.status(401).json({ error: 'Please log in.' });

    const result = await pool.query(
      'SELECT c.client_id, c.title, c.updated_at, m.role, m.content FROM conversations c LEFT JOIN messages m ON m.conversation_id = c.id WHERE c.user_id = $1 AND c.client_id IS NOT NULL ORDER BY c.updated_at DESC, m.created_at ASC',
      [user.id]
    );

    const chats = new Map();
    for (const row of result.rows) {
      if (!chats.has(row.client_id)) {
        chats.set(row.client_id, {
          id: row.client_id,
          title: row.title,
          updatedAt: row.updated_at,
          messages: []
        });
      }
      if (row.role && row.content !== null) {
        chats.get(row.client_id).messages.push({
          role: row.role,
          content: row.content
        });
      }
    }
    res.json({ conversations: [...chats.values()] });
  } catch (error) {
    console.error('Cloud history read:', error.message);
    res.status(500).json({ error: 'Could not load cloud history.' });
  }
});

app.post('/api/conversations/sync', async (req, res) => {
  try {
    const user = await getCloudUser(req);
    if (!user) return res.status(401).json({ error: 'Please log in.' });

    const chats = req.body?.conversations;
    if (!Array.isArray(chats) || chats.length > 50) {
      return res.status(400).json({ error: 'Invalid conversation list.' });
    }

    let total = 0;
    for (const chat of chats) {
      if (!chat || typeof chat.id !== 'string' ||
          !/^[a-zA-Z0-9_-]{1,80}$/.test(chat.id) ||
          typeof chat.title !== 'string' || chat.title.length > 100 ||
          !Array.isArray(chat.messages) || chat.messages.length > 200) {
        return res.status(400).json({ error: 'Invalid conversation data.' });
      }
      for (const message of chat.messages) {
        if (!message || !['user', 'assistant'].includes(message.role) ||
            typeof message.content !== 'string' || message.content.length > 20000) {
          return res.status(400).json({ error: 'Invalid message data.' });
        }
        total += message.content.length;
        if (total > 5000000) {
          return res.status(413).json({ error: 'History is too large.' });
        }
      }
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const chat of chats) {
        const result = await client.query(
          'INSERT INTO conversations (user_id, client_id, title, updated_at) VALUES ($1, $2, $3, NOW()) ON CONFLICT (user_id, client_id) WHERE client_id IS NOT NULL DO UPDATE SET title = EXCLUDED.title, updated_at = NOW() RETURNING id',
          [user.id, chat.id, chat.title]
        );
        const conversationId = result.rows[0].id;
        await client.query('DELETE FROM messages WHERE conversation_id = $1', [conversationId]);

        if (chat.messages.length) {
          await client.query(
            'INSERT INTO messages (conversation_id, role, content) SELECT $1, item.role, item.content FROM jsonb_to_recordset($2::jsonb) AS item(role TEXT, content TEXT)',
            [conversationId, JSON.stringify(chat.messages)]
          );
        }
      }
      await client.query('COMMIT');
      res.json({ success: true, synced: chats.length });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('Cloud history sync:', error.message);
    res.status(500).json({ error: 'Could not sync cloud history.' });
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
