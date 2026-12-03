import express from "express";
import helmet from "helmet";
import pg from "pg";
import bcrypt from "bcryptjs";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

const { Pool } = pg;
const app = express();
const PORT = Number(process.env.PORT || 3000);
const DATABASE_URL = process.env.DATABASE_URL;
const isProduction = process.env.NODE_ENV === "production";
const sessionSecret = process.env.SESSION_SECRET || randomBytes(32).toString("hex");
if (isProduction && !process.env.SESSION_SECRET) console.warn("SESSION_SECRET is missing; sessions will reset when the service restarts. Set a persistent secret in Railway.");
const __dirname = path.dirname(fileURLToPath(import.meta.url));

if (!DATABASE_URL) {
  console.error("DATABASE_URL is missing. Add the Railway Postgres reference to the SkPay service.");
  process.exit(1);
}

const pool = new Pool({
  connectionString: DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  ...(process.env.PGSSL === "true" ? { ssl: { rejectUnauthorized: false } } : {})
});

app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "20kb" }));

const PgSession = connectPgSimple(session);
app.use(session({
  store: new PgSession({
    pool,
    tableName: "user_sessions",
    createTableIfMissing: true
  }),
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
}));

async function initializeDatabase() {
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

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: "Требуется вход в аккаунт." });
  next();
}

app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true, database: "connected" });
  } catch {
    res.status(503).json({ ok: false, database: "unavailable" });
  }
});

app.post("/api/auth/register", async (req, res) => {
  try {
    const name = String(req.body?.name || "").trim();
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    if (name.length < 2 || name.length > 40) return res.status(400).json({ error: "Имя должно содержать от 2 до 40 символов." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: "Укажи корректный email." });
    if (password.length < 8 || password.length > 72) return res.status(400).json({ error: "Пароль должен содержать от 8 до 72 символов." });

    const passwordHash = await bcrypt.hash(password, 12);
    const role = process.env.ADMIN_EMAIL && email === process.env.ADMIN_EMAIL.trim().toLowerCase() ? "admin" : "user";
    const result = await pool.query(
      "INSERT INTO users (email, display_name, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id, email, display_name, role, bonus_points, created_at",
      [email, name, passwordHash, role]
    );
    req.session.userId = String(result.rows[0].id);
    req.session.save(error => {
      if (error) return res.status(500).json({ error: "Не удалось создать сессию. Попробуй ещё раз." });
      res.status(201).json({ user: publicUser(result.rows[0]) });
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
    const result = await pool.query("SELECT * FROM users WHERE email = $1", [email]);
    const user = result.rows[0];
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
    const result = await pool.query(
      "SELECT id, email, display_name, role, bonus_points, created_at FROM users WHERE id = $1",
      [req.session.userId]
    );
    if (!result.rows[0]) {
      req.session.destroy(() => {});
      return res.json({ user: null });
    }
    res.json({ user: publicUser(result.rows[0]) });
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

app.use("/api", (_req, res) => res.status(404).json({ error: "API endpoint not found." }));
app.use(express.static(path.resolve(__dirname, "../dist")));
app.get("*", (_req, res) => res.sendFile(path.resolve(__dirname, "../dist/index.html")));

initializeDatabase()
  .then(() => app.listen(PORT, "0.0.0.0", () => console.log(`SkPay server listening on ${PORT}`)))
  .catch(error => {
    console.error("Database initialization failed:", error);
    process.exit(1);
  });

process.on("SIGTERM", async () => {
  await pool.end();
  process.exit(0);
});
