import express from "express";
import helmet from "helmet";
import pg from "pg";
import bcrypt from "bcryptjs";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { registerTelegramWebhook } from "./telegram.js";

const { Pool } = pg;
const app = express();
const PORT = Number(process.env.PORT || 3000);
const DATABASE_URL = process.env.DATABASE_URL?.trim();
const isProduction = process.env.NODE_ENV === "production";
const sessionSecret = process.env.SESSION_SECRET || randomBytes(32).toString("hex");
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const memoryUsers = new Map();
let nextMemoryId = 1;
let pool = null;

if (isProduction && !process.env.SESSION_SECRET) {
  console.warn("SESSION_SECRET is missing; sessions will reset when the service restarts.");
}

if (DATABASE_URL) {
  pool = new Pool({
    connectionString: DATABASE_URL,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ...(process.env.PGSSL === "true" ? { ssl: { rejectUnauthorized: false } } : {})
  });
} else {
  console.warn("DATABASE_URL is not configured. Starting in TEMPORARY in-memory mode; accounts and sessions will be lost when the service restarts.");
}

app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "20kb" }));

const sessionConfig = {
  name: "skpay.sid",
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000
  }
};

if (pool) {
  const PgSession = connectPgSimple(session);
  sessionConfig.store = new PgSession({
    pool,
    tableName: "user_sessions",
    createTableIfMissing: true
  });
}
app.use(session(sessionConfig));

async function initializeDatabase() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
      bonus_points INTEGER NOT NULL DEFAULT 0 CHECK (bonus_points >= 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS users_created_at_idx ON users (created_at DESC)");
}

function publicUser(row) {
  return {
    id: String(row.id),
    email: row.email,
    name: row.display_name,
    role: row.role,
    bonusPoints: row.bonus_points,
    createdAt: row.created_at
  };
}

async function findUserByEmail(email) {
  if (pool) {
    const result = await pool.query("SELECT * FROM users WHERE email = $1", [email]);
    return result.rows[0] || null;
  }
  return memoryUsers.get(email) || null;
}

async function findUserById(id) {
  if (pool) {
    const result = await pool.query(
      "SELECT id, email, display_name, password_hash, role, bonus_points, created_at FROM users WHERE id = $1",
      [id]
    );
    return result.rows[0] || null;
  }
  return [...memoryUsers.values()].find(user => String(user.id) === String(id)) || null;
}

async function createUser({ email, name, passwordHash, role }) {
  if (pool) {
    const result = await pool.query(
      "INSERT INTO users (email, display_name, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id, email, display_name, password_hash, role, bonus_points, created_at",
      [email, name, passwordHash, role]
    );
    return result.rows[0];
  }
  if (memoryUsers.has(email)) {
    const error = new Error("duplicate email");
    error.code = "23505";
    throw error;
  }
  const user = {
    id: nextMemoryId++,
    email,
    display_name: name,
    password_hash: passwordHash,
    role,
    bonus_points: 0,
    created_at: new Date().toISOString()
  };
  memoryUsers.set(email, user);
  return user;
}

app.get("/api/health", async (_req, res) => {
  if (!pool) {
    return res.json({ ok: true, database: "not_configured", mode: "temporary_memory", warning: "Accounts are not persistent until PostgreSQL is connected." });
  }
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true, database: "connected", mode: "postgres" });
  } catch (error) {
    console.error("Health check database error:", error);
    res.status(503).json({ ok: false, database: "unavailable" });
  }
});

app.post("/api/auth/register", async (req, res) => {
  try {
    const name = String(req.body?.name || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    if (name.length < 2 || name.length > 40) return res.status(400).json({ error: "Имя должно содержать от 2 до 40 символов." });
    if (!/^[^\s@]+@[^\s@]+\\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: "Укажи корректный email." });
    if (password.length < 8 || password.length > 72) return res.status(400).json({ error: "Пароль должен содержать от 8 до 72 символов." });

    const passwordHash = await bcrypt.hash(password, 12);
    const role = process.env.ADMIN_EMAIL && email === process.env.ADMIN_EMAIL.trim().toLowerCase() ? "admin" : "user";
    const user = await createUser({ email, name, passwordHash, role });
    req.session.userId = String(user.id);
    req.session.save(error => {
      if (error) return res.status(500).json({ error: "Не удалось создать сессию. Попробуй ещё раз." });
      res.status(201).json({ user: publicUser(user) });
    });
  } catch (error) {
    if (error?.code === "23505") return res.status(409).json({ error: "Аккаунт с таким email уже существует." });
    console.error("Registration error:", error);
    res.status(500).json({ error: "Не удалось зарегистрироваться. Попробуй позже." });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    const user = await findUserByEmail(email);
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: "Неверный email или пароль." });
    }
    req.session.regenerate(error => {
      if (error) return res.status(500).json({ error: "Не удалось создать сессию." });
      req.session.userId = String(user.id);
      req.session.save(saveError => {
        if (saveError) return res.status(500).json({ error: "Не удалось сохранить сессию." });
        res.json({ user: publicUser(user) });
      });
    });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ error: "Не удалось войти. Попробуй позже." });
  }
});

app.get("/api/auth/me", async (req, res) => {
  if (!req.session.userId) return res.json({ user: null });
  try {
    const user = await findUserById(req.session.userId);
    if (!user) {
      req.session.destroy(() => {});
      return res.json({ user: null });
    }
    res.json({ user: publicUser(user) });
  } catch (error) {
    console.error("Session lookup error:", error);
    res.status(500).json({ error: "Не удалось загрузить профиль." });
  }
});

app.post("/api/auth/logout", (req, res) => {
  req.session.destroy(error => {
    if (error) return res.status(500).json({ error: "Не удалось выйти из аккаунта." });
    res.clearCookie("skpay.sid", { httpOnly: true, secure: isProduction, sameSite: "lax" });
    res.json({ ok: true });
  });
});

registerTelegramWebhook(app);

app.use("/api", (_req, res) => res.status(404).json({ error: "API endpoint not found." }));
app.use(express.static(path.resolve(__dirname, "../dist")));
app.get("*", (_req, res) => res.sendFile(path.resolve(__dirname, "../dist/index.html")));

initializeDatabase()
  .then(() => app.listen(PORT, "0.0.0.0", () => {
    console.log(`SkPay server listening on ${PORT} (${pool ? "PostgreSQL" : "temporary memory mode"})`);
  }))
  .catch(error => {
    console.error("Database initialization failed:", error);
    process.exit(1);
  });

process.on("SIGTERM", async () => {
  if (pool) await pool.end();
  process.exit(0);
});
