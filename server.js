const express = require('express');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const { initDatabase } = require('./database');

const app = express();
const PORT = process.env.PORT || 3000;

// On Vercel the FS is read-only except /tmp. Use /tmp for uploads in production.
const IS_VERCEL = !!process.env.VERCEL;
const uploadsDir = IS_VERCEL ? '/tmp/uploads' : path.join(__dirname, 'uploads');
const publicDir = path.join(__dirname, 'public');

// Ensure uploads dir exists (safe on both local and Vercel /tmp)
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

// Create a default avatar SVG placeholder
const defaultAvatarPath = path.join(uploadsDir, 'default-avatar.svg');
if (!fs.existsSync(defaultAvatarPath)) {
  const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">
  <rect width="120" height="120" fill="#e0e0e0"/>
  <circle cx="60" cy="45" r="22" fill="#9e9e9e"/>
  <ellipse cx="60" cy="110" rx="38" ry="30" fill="#9e9e9e"/>
</svg>`;
  fs.writeFileSync(defaultAvatarPath, svgContent);
}

// Middleware
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Cookie parser (simple implementation using built-in)
app.use((req, res, next) => {
  const cookieHeader = req.headers.cookie;
  req.cookies = {};
  if (cookieHeader) {
    cookieHeader.split(';').forEach(cookie => {
      const parts = cookie.trim().split('=');
      if (parts.length >= 2) {
        const key = parts[0].trim();
        const value = parts.slice(1).join('=').trim();
        req.cookies[key] = decodeURIComponent(value);
      }
    });
  }
  next();
});

// Serve static files
app.use(express.static(publicDir));
app.use('/uploads', express.static(uploadsDir));

// API Routes
const authRoutes = require('./routes/auth');
const studentRoutes = require('./routes/student');
const adminRoutes = require('./routes/admin');

app.use('/api/auth', authRoutes);
app.use('/api/student', studentRoutes);
app.use('/api/admin', adminRoutes);

// HTML Page Routes
app.get('/', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.get('/login', (req, res) => {
  res.sendFile(path.join(publicDir, 'login.html'));
});

app.get('/student', (req, res) => {
  res.sendFile(path.join(publicDir, 'student.html'));
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(publicDir, 'admin.html'));
});

app.get('/gate', (req, res) => {
  res.sendFile(path.join(publicDir, 'gate.html'));
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found.' });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error.' });
});

// Initialize database then start server (only when run directly, not on Vercel import)
initDatabase().then(() => {
  if (require.main === module) {
    app.listen(PORT, () => {
      console.log(`\n========================================`);
      console.log(`  Hostel Gatepass System`);
      console.log(`  Server running on http://localhost:${PORT}`);
      console.log(`========================================`);
      console.log(`  Pages:`);
      console.log(`    Login:    http://localhost:${PORT}/login`);
      console.log(`    Student:  http://localhost:${PORT}/student`);
      console.log(`    Admin:    http://localhost:${PORT}/admin`);
      console.log(`    Gate:     http://localhost:${PORT}/gate`);
      console.log(`========================================\n`);
    });
  }
}).catch(err => {
  console.error('Failed to initialize database:', err);
  process.exit(1);
});

module.exports = app;
