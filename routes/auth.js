const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { getDb } = require('../database');
const { authenticateToken, JWT_SECRET } = require('../middleware/auth');

const router = express.Router();

/**
 * POST /api/auth/login
 * Login for students and admins.
 * Body: { identifier, password, loginType: 'student' | 'admin' }
 */
router.post('/login', async (req, res) => {
  try {
    const db = await getDb();
    const { identifier, password, loginType } = req.body;

    if (!identifier || !password || !loginType) {
      return res.status(400).json({ error: 'identifier, password, and loginType are required.' });
    }

    if (!['student', 'admin'].includes(loginType)) {
      return res.status(400).json({ error: 'loginType must be "student" or "admin".' });
    }

    let user = null;
    let tokenPayload = {};

    if (loginType === 'student') {
      user = db.prepare('SELECT * FROM students WHERE roll_number = ?').get(identifier.trim().toUpperCase());
      if (!user) {
        return res.status(401).json({ error: 'Invalid roll number or password.' });
      }

      const validPassword = bcrypt.compareSync(password, user.password_hash);
      if (!validPassword) {
        return res.status(401).json({ error: 'Invalid roll number or password.' });
      }

      tokenPayload = {
        id: user.id,
        role: 'student',
        rollNumber: user.roll_number
      };
    } else {
      user = db.prepare('SELECT * FROM admins WHERE username = ?').get(identifier);
      if (!user) {
        return res.status(401).json({ error: 'Invalid username or password.' });
      }

      const validPassword = bcrypt.compareSync(password, user.password_hash);
      if (!validPassword) {
        return res.status(401).json({ error: 'Invalid username or password.' });
      }

      tokenPayload = {
        id: user.id,
        role: user.role,
        username: user.username
      };
    }

    const token = jwt.sign(tokenPayload, JWT_SECRET, { expiresIn: '24h' });

    // Set httpOnly cookie
    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 24 * 60 * 60 * 1000 // 24 hours
    });

    // Build user info (exclude sensitive fields)
    const userInfo = loginType === 'student'
      ? { id: user.id, name: user.name, rollNumber: user.roll_number, course: user.course, hostel: user.hostel, roomNumber: user.room_number, photoPath: user.photo_path }
      : { id: user.id, name: user.name, username: user.username, role: user.role };

    return res.json({
      message: 'Login successful.',
      token,
      user: userInfo,
      loginType
    });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * POST /api/auth/logout
 * Clear auth cookie.
 */
router.post('/logout', (req, res) => {
  res.clearCookie('token');
  return res.json({ message: 'Logged out.' });
});

/**
 * GET /api/auth/me
 * Return current authenticated user info.
 */
router.get('/me', authenticateToken, async (req, res) => {
  try {
    const db = await getDb();
    if (req.user.role === 'student') {
      const student = db.prepare(
        'SELECT id, name, roll_number, course, hostel, room_number, photo_path FROM students WHERE id = ?'
      ).get(req.user.id);
      if (!student) return res.status(404).json({ error: 'User not found.' });
      return res.json({
        loginType: 'student',
        user: {
          id: student.id,
          name: student.name,
          rollNumber: student.roll_number,
          course: student.course,
          hostel: student.hostel,
          roomNumber: student.room_number,
          photoPath: student.photo_path
        }
      });
    } else {
      const admin = db.prepare(
        'SELECT id, name, username, role FROM admins WHERE id = ?'
      ).get(req.user.id);
      if (!admin) return res.status(404).json({ error: 'User not found.' });
      return res.json({
        loginType: 'admin',
        user: admin
      });
    }
  } catch (err) {
    console.error('Auth me error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

module.exports = router;
