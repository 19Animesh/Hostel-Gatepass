const express = require('express');
const bcrypt = require('bcryptjs');
const { getDb, getLocalDateString } = require('../database');
const { authenticateToken, requireRole } = require('../middleware/auth');

const router = express.Router();

// All admin routes require admin authentication (warden, security, or chief_warden)
router.use(authenticateToken, requireRole('warden', 'security', 'chief_warden'));

/**
 * GET /api/admin/dashboard-stats
 * Return counts: pending requests, approved, currently out, overdue, totalStudents.
 */
router.get('/dashboard-stats', async (req, res) => {
  try {
    const db = await getDb();
    const today = getLocalDateString();

    const pending = db.prepare(
      "SELECT COUNT(*) as count FROM leave_requests WHERE status = 'pending_approval'"
    ).get().count;

    const approved = db.prepare(
      "SELECT COUNT(*) as count FROM leave_requests WHERE status = 'approved'"
    ).get().count;

    const currentlyOut = db.prepare(`
      SELECT COUNT(*) as count FROM leave_requests lr
      JOIN exit_records er ON er.leave_request_id = lr.id
      WHERE lr.status = 'active' AND er.exit_time IS NOT NULL AND er.return_time IS NULL
    `).get().count;

    const overdue = db.prepare(`
      SELECT COUNT(*) as count FROM leave_requests lr
      JOIN exit_records er ON er.leave_request_id = lr.id
      WHERE lr.status = 'active' AND er.exit_time IS NOT NULL AND er.return_time IS NULL
      AND lr.return_date < ?
    `).get(today).count;

    const totalStudents = db.prepare('SELECT COUNT(*) as count FROM students').get().count;

    return res.json({ pending, approved, currentlyOut, overdue, totalStudents });
  } catch (err) {
    console.error('Dashboard stats error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * GET /api/admin/settings
 */
router.get('/settings', async (req, res) => {
  try {
    const db = await getDb();
    const row = db.prepare("SELECT value FROM settings WHERE key = 'require_warden_approval'").get();
    return res.json({
      requireWardenApproval: !row || row.value === '1'
    });
  } catch (err) {
    console.error('Get settings error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * PUT /api/admin/settings
 * Toggle whether warden approval is required after parent OTP verification.
 */
router.put('/settings', requireRole('warden', 'chief_warden'), async (req, res) => {
  try {
    const db = await getDb();
    const { requireWardenApproval } = req.body;
    const val = requireWardenApproval ? '1' : '0';
    db.prepare(
      "INSERT INTO settings (key, value) VALUES ('require_warden_approval', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).run(val);
    return res.json({ requireWardenApproval: Boolean(requireWardenApproval) });
  } catch (err) {
    console.error('Update settings error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * GET /api/admin/requests
 * Return all leave requests with student info. Filterable by ?status=
 */
router.get('/requests', async (req, res) => {
  try {
    const db = await getDb();
    const { status } = req.query;

    let query = `
      SELECT lr.id, lr.student_id, lr.reason, lr.destination, lr.leave_date, lr.return_date,
             lr.status, lr.approved_by, lr.rejected_reason, lr.created_at,
             s.name as student_name, s.roll_number, s.course, s.hostel, s.room_number, s.photo_path,
             a.name as approved_by_name
      FROM leave_requests lr
      JOIN students s ON s.id = lr.student_id
      LEFT JOIN admins a ON a.id = lr.approved_by
    `;
    const params = [];

    if (status) {
      query += ' WHERE lr.status = ?';
      params.push(status);
    }

    query += ' ORDER BY lr.created_at DESC, lr.id DESC';

    const requests = db.prepare(query).all(...params);
    return res.json({ requests });
  } catch (err) {
    console.error('Admin requests error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * GET /api/admin/currently-out
 * Students currently out (exit_time set, return_time not set).
 */
router.get('/currently-out', async (req, res) => {
  try {
    const db = await getDb();
    const today = getLocalDateString();
    const students = db.prepare(`
      SELECT lr.id as request_id, lr.reason, lr.destination, lr.leave_date, lr.return_date, lr.status,
             s.name, s.roll_number, s.course, s.hostel, s.room_number, s.parent_mobile, s.photo_path,
             er.exit_time, er.exit_method
      FROM leave_requests lr
      JOIN students s ON s.id = lr.student_id
      JOIN exit_records er ON er.leave_request_id = lr.id
      WHERE lr.status = 'active' AND er.exit_time IS NOT NULL AND er.return_time IS NULL
      ORDER BY er.exit_time DESC
    `).all();

    return res.json({ students, today });
  } catch (err) {
    console.error('Currently out error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * GET /api/admin/overdue
 * Students who are out and return_date < today.
 */
router.get('/overdue', async (req, res) => {
  try {
    const db = await getDb();
    const today = getLocalDateString();

    const students = db.prepare(`
      SELECT lr.id as request_id, lr.reason, lr.destination, lr.leave_date, lr.return_date, lr.status,
             s.name, s.roll_number, s.course, s.hostel, s.room_number, s.parent_mobile, s.photo_path,
             er.exit_time
      FROM leave_requests lr
      JOIN students s ON s.id = lr.student_id
      JOIN exit_records er ON er.leave_request_id = lr.id
      WHERE lr.status = 'active' AND er.exit_time IS NOT NULL AND er.return_time IS NULL AND lr.return_date < ?
      ORDER BY lr.return_date ASC
    `).all(today);

    return res.json({ students, today });
  } catch (err) {
    console.error('Overdue error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * POST /api/admin/approve/:id
 * Approve a pending_approval request.
 */
router.post('/approve/:id', requireRole('warden', 'chief_warden'), async (req, res) => {
  try {
    const db = await getDb();
    const { id } = req.params;

    const request = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
    if (!request) {
      return res.status(404).json({ error: 'Leave request not found.' });
    }

    if (request.status !== 'pending_approval') {
      return res.status(400).json({ error: `Cannot approve request with status "${request.status}".` });
    }

    db.prepare(
      "UPDATE leave_requests SET status = 'approved', approved_by = ? WHERE id = ?"
    ).run(req.user.id, id);

    return res.json({ message: 'Leave request approved.', requestId: Number(id) });
  } catch (err) {
    console.error('Approve error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * POST /api/admin/reject/:id
 * Reject a leave request.
 * Body: { reason }
 */
router.post('/reject/:id', requireRole('warden', 'chief_warden'), async (req, res) => {
  try {
    const db = await getDb();
    const { id } = req.params;
    const { reason } = req.body;

    const request = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
    if (!request) {
      return res.status(404).json({ error: 'Leave request not found.' });
    }

    if (!['pending_approval', 'approved'].includes(request.status)) {
      return res.status(400).json({ error: `Cannot reject request with status "${request.status}".` });
    }

    db.prepare(
      "UPDATE leave_requests SET status = 'rejected', rejected_reason = ? WHERE id = ?"
    ).run(reason ? reason.trim() : null, id);

    return res.json({ message: 'Leave request rejected.', requestId: Number(id) });
  } catch (err) {
    console.error('Reject error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * GET /api/admin/gate-offline-cache
 * Returns active unexpired exit passes for today so the gate panel can verify
 * manual fallback codes offline if the internet fails at the gate.
 */
router.get('/gate-offline-cache', async (req, res) => {
  try {
    const db = await getDb();
    const today = getLocalDateString();
    const nowIso = new Date().toISOString();

    const passes = db.prepare(`
      SELECT et.manual_code, et.expires_at, et.leave_request_id,
             s.name, s.roll_number, s.course, s.hostel, s.room_number, s.photo_path,
             lr.leave_date, lr.return_date, lr.reason, lr.destination
      FROM exit_tokens et
      JOIN leave_requests lr ON lr.id = et.leave_request_id
      JOIN students s ON s.id = lr.student_id
      WHERE et.used = 0
        AND lr.status = 'approved'
        AND lr.leave_date = ?
        AND et.expires_at > ?
    `).all(today, nowIso);

    return res.json({ passes, syncedAt: nowIso });
  } catch (err) {
    console.error('Offline cache error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * POST /api/admin/scan
 * Scan QR token or manual verification code at the gate.
 * Body: { token } or { manualCode, offlineExitTime? }
 */
router.post('/scan', async (req, res) => {
  try {
    const db = await getDb();
    const rawToken = req.body.token ? String(req.body.token).trim() : '';
    const rawManualCode = req.body.manualCode ? String(req.body.manualCode).trim().toUpperCase() : '';
    const offlineExitTime = req.body.offlineExitTime || null;

    if (!rawToken && !rawManualCode) {
      return res.status(400).json({ error: 'Either QR token or manual code is required.' });
    }

    let exitToken = null;
    let method = 'qr';

    if (rawToken) {
      exitToken = db.prepare('SELECT * FROM exit_tokens WHERE token = ?').get(rawToken);
    } else {
      exitToken = db.prepare(
        'SELECT * FROM exit_tokens WHERE manual_code = ? ORDER BY id DESC LIMIT 1'
      ).get(rawManualCode);
      method = 'manual_code';
    }

    if (!exitToken) {
      return res.status(404).json({ error: 'Invalid token or manual code. No matching exit pass found.' });
    }

    if (exitToken.used) {
      return res.status(400).json({ error: 'This exit pass has already been used and is no longer valid.' });
    }

    const request = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(exitToken.leave_request_id);
    if (!request || request.status !== 'approved') {
      return res.status(400).json({ error: 'Leave request is not in approved state.' });
    }

    const exitTimeDate = offlineExitTime ? new Date(offlineExitTime) : new Date();
    if (isNaN(exitTimeDate.getTime())) {
      return res.status(400).json({ error: 'Invalid exit timestamp.' });
    }

    if (new Date(exitToken.expires_at) < exitTimeDate) {
      return res.status(400).json({ error: 'This exit pass has expired. Student must generate a new QR pass.' });
    }

    const exitTimestamp = exitTimeDate.toISOString();

    db.prepare(
      'UPDATE exit_tokens SET used = 1, used_at = ? WHERE id = ?'
    ).run(exitTimestamp, exitToken.id);

    db.prepare(`
      INSERT INTO exit_records (leave_request_id, exit_time, exit_scanned_by, exit_method)
      VALUES (?, ?, ?, ?)
    `).run(exitToken.leave_request_id, exitTimestamp, req.user.id, method);

    db.prepare("UPDATE leave_requests SET status = 'active' WHERE id = ?").run(exitToken.leave_request_id);

    const details = db.prepare(`
      SELECT s.name, s.roll_number, s.course, s.hostel, s.room_number, s.photo_path,
             lr.id as request_id, lr.leave_date, lr.return_date, lr.reason, lr.destination
      FROM leave_requests lr
      JOIN students s ON s.id = lr.student_id
      WHERE lr.id = ?
    `).get(exitToken.leave_request_id);

    return res.json({
      message: 'Exit recorded successfully.',
      exitTime: exitTimestamp,
      exitMethod: method,
      student: details
    });
  } catch (err) {
    console.error('Scan error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * POST /api/admin/mark-returned/:id
 * Mark a student as returned by leave_request_id.
 */
router.post('/mark-returned/:id', async (req, res) => {
  try {
    const db = await getDb();
    const { id } = req.params;
    const returnMethod = req.body && req.body.returnMethod === 'id_card' ? 'id_card' : 'dashboard';

    const request = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
    if (!request) {
      return res.status(404).json({ error: 'Leave request not found.' });
    }

    if (request.status !== 'active') {
      return res.status(400).json({ error: `Cannot mark return for request with status "${request.status}".` });
    }

    const exitRecord = db.prepare(
      'SELECT * FROM exit_records WHERE leave_request_id = ? AND return_time IS NULL'
    ).get(id);

    if (!exitRecord) {
      return res.status(400).json({ error: 'No active exit record found for this request.' });
    }

    const returnTime = new Date().toISOString();

    db.prepare(
      'UPDATE exit_records SET return_time = ?, return_marked_by = ?, return_method = ? WHERE id = ?'
    ).run(returnTime, req.user.id, returnMethod, exitRecord.id);

    db.prepare("UPDATE leave_requests SET status = 'completed' WHERE id = ?").run(id);

    return res.json({ message: 'Student marked as returned.', requestId: Number(id), returnTime });
  } catch (err) {
    console.error('Mark returned error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * POST /api/admin/mark-returned-by-roll
 * Re-entry by scanning or entering a student's permanent ID card (roll number).
 * Body: { rollNumber, returnMethod? }
 */
router.post('/mark-returned-by-roll', async (req, res) => {
  try {
    const db = await getDb();
    const rollNumber = (req.body.rollNumber || '').trim().toUpperCase();
    const returnMethod = req.body.returnMethod === 'dashboard' ? 'dashboard' : 'id_card';

    if (!rollNumber) {
      return res.status(400).json({ error: 'Student roll number / ID is required.' });
    }

    const student = db.prepare(
      'SELECT id, name, roll_number, course, hostel, room_number, photo_path FROM students WHERE roll_number = ?'
    ).get(rollNumber);

    if (!student) {
      return res.status(404).json({ error: `No student found with roll number ${rollNumber}.` });
    }

    const activeRow = db.prepare(`
      SELECT lr.id as request_id, lr.leave_date, lr.return_date, lr.destination, er.id as exit_record_id, er.exit_time
      FROM leave_requests lr
      JOIN exit_records er ON er.leave_request_id = lr.id
      WHERE lr.student_id = ? AND lr.status = 'active' AND er.return_time IS NULL
      ORDER BY er.exit_time DESC
      LIMIT 1
    `).get(student.id);

    if (!activeRow) {
      return res.status(400).json({ error: `${student.name} (${student.roll_number}) is not currently marked as out.` });
    }

    const returnTime = new Date().toISOString();

    db.prepare(
      'UPDATE exit_records SET return_time = ?, return_marked_by = ?, return_method = ? WHERE id = ?'
    ).run(returnTime, req.user.id, returnMethod, activeRow.exit_record_id);

    db.prepare("UPDATE leave_requests SET status = 'completed' WHERE id = ?").run(activeRow.request_id);

    return res.json({
      message: 'Return recorded via student ID card.',
      requestId: activeRow.request_id,
      returnTime,
      returnMethod,
      student: {
        ...student,
        leave_date: activeRow.leave_date,
        return_date: activeRow.return_date,
        destination: activeRow.destination,
        exit_time: activeRow.exit_time
      }
    });
  } catch (err) {
    console.error('Mark returned by roll error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * GET /api/admin/students
 * List all students.
 */
router.get('/students', async (req, res) => {
  try {
    const db = await getDb();
    const students = db.prepare(
      'SELECT id, name, roll_number, course, hostel, room_number, parent_mobile, photo_path, created_at FROM students ORDER BY name'
    ).all();

    return res.json({ students });
  } catch (err) {
    console.error('List students error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * POST /api/admin/students
 * Add a new student (warden / chief_warden only).
 * Body: { name, rollNumber, password, course, hostel, roomNumber, parentMobile }
 */
router.post('/students', requireRole('warden', 'chief_warden'), async (req, res) => {
  try {
    const db = await getDb();
    const name = (req.body.name || '').trim();
    const rollNumber = (req.body.rollNumber || '').trim().toUpperCase();
    const password = req.body.password || '';
    const course = (req.body.course || '').trim();
    const hostel = (req.body.hostel || '').trim();
    const roomNumber = (req.body.roomNumber || '').trim();
    const parentMobile = (req.body.parentMobile || '').trim();

    if (!name || !rollNumber || !password || !course || !hostel || !roomNumber || !parentMobile) {
      return res.status(400).json({ error: 'All fields are required: name, rollNumber, password, course, hostel, roomNumber, parentMobile.' });
    }

    const existing = db.prepare('SELECT id FROM students WHERE roll_number = ?').get(rollNumber);
    if (existing) {
      return res.status(409).json({ error: 'A student with this roll number already exists.' });
    }

    const passwordHash = bcrypt.hashSync(password, 10);

    const result = db.prepare(`
      INSERT INTO students (name, roll_number, password_hash, course, hostel, room_number, parent_mobile)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(name, rollNumber, passwordHash, course, hostel, roomNumber, parentMobile);

    return res.status(201).json({
      message: 'Student added successfully.',
      studentId: result.lastInsertRowid
    });
  } catch (err) {
    console.error('Add student error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * GET /api/admin/leave-history
 * Full leave history with exit and return timestamps.
 */
router.get('/leave-history', async (req, res) => {
  try {
    const db = await getDb();
    const history = db.prepare(`
      SELECT lr.id as request_id, lr.reason, lr.destination, lr.leave_date, lr.return_date, lr.status, lr.created_at,
             lr.rejected_reason,
             s.name as student_name, s.roll_number, s.course, s.hostel, s.room_number,
             er.exit_time, er.return_time, er.exit_method, er.return_method, er.notes,
             a1.name as approved_by_name,
             a2.name as exit_scanned_by_name,
             a3.name as return_marked_by_name
      FROM leave_requests lr
      JOIN students s ON s.id = lr.student_id
      LEFT JOIN exit_records er ON er.leave_request_id = lr.id
      LEFT JOIN admins a1 ON a1.id = lr.approved_by
      LEFT JOIN admins a2 ON a2.id = er.exit_scanned_by
      LEFT JOIN admins a3 ON a3.id = er.return_marked_by
      ORDER BY lr.created_at DESC, lr.id DESC
    `).all();

    return res.json({ history });
  } catch (err) {
    console.error('Leave history error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

module.exports = router;
