const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { getDb, getLocalDateString } = require('../database');
const { authenticateToken, requireRole } = require('../middleware/auth');

const router = express.Router();

// All student routes require student authentication
router.use(authenticateToken, requireRole('student'));

/**
 * GET /api/student/profile
 * Return student profile with partially masked parent mobile.
 */
router.get('/profile', async (req, res) => {
  try {
    const db = await getDb();
    const student = db.prepare(
      'SELECT id, name, roll_number, course, hostel, room_number, parent_mobile, photo_path, created_at FROM students WHERE id = ?'
    ).get(req.user.id);

    if (!student) {
      return res.status(404).json({ error: 'Student not found.' });
    }

    const mobile = student.parent_mobile;
    student.parent_mobile_masked = '****' + mobile.slice(-4);
    delete student.parent_mobile;

    return res.json({ student });
  } catch (err) {
    console.error('Profile error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * GET /api/student/requests
 * Return all leave requests for the logged-in student with exit records.
 */
router.get('/requests', async (req, res) => {
  try {
    const db = await getDb();
    const requests = db.prepare(`
      SELECT lr.id, lr.student_id, lr.reason, lr.destination, lr.leave_date, lr.return_date,
             lr.status, lr.approved_by, lr.rejected_reason, lr.created_at,
             lr.otp_expires_at, lr.otp_attempts, lr.otp_last_sent_at,
             er.exit_time, er.return_time, er.exit_method, er.return_method, er.notes,
             et.expires_at as token_expires_at, et.used as token_used
      FROM leave_requests lr
      LEFT JOIN exit_records er ON er.leave_request_id = lr.id
      LEFT JOIN exit_tokens et ON et.leave_request_id = lr.id
      WHERE lr.student_id = ?
      ORDER BY lr.created_at DESC, lr.id DESC
    `).all(req.user.id);

    return res.json({ requests, today: getLocalDateString() });
  } catch (err) {
    console.error('Requests error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * POST /api/student/leave-request
 * Create a new leave request and send parent consent OTP.
 * Body: { reason, destination, leaveDate, returnDate }
 */
router.post('/leave-request', async (req, res) => {
  try {
    const db = await getDb();
    const reason = (req.body.reason || '').trim();
    const destination = (req.body.destination || '').trim();
    const leaveDate = (req.body.leaveDate || '').trim();
    const returnDate = (req.body.returnDate || '').trim();

    if (!reason || !destination || !leaveDate || !returnDate) {
      return res.status(400).json({ error: 'Reason, destination, leave date, and return date are required.' });
    }

    if (reason.length < 3) {
      return res.status(400).json({ error: 'Please provide a valid reason for leave.' });
    }

    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    if (!datePattern.test(leaveDate) || !datePattern.test(returnDate)) {
      return res.status(400).json({ error: 'Dates must be in YYYY-MM-DD format.' });
    }

    const today = getLocalDateString();
    if (leaveDate < today) {
      return res.status(400).json({ error: 'Leave date must be today or later.' });
    }
    if (returnDate < leaveDate) {
      return res.status(400).json({ error: 'Return date must be on or after leave date.' });
    }

    const student = db.prepare('SELECT parent_mobile FROM students WHERE id = ?').get(req.user.id);
    if (!student) {
      return res.status(404).json({ error: 'Student not found.' });
    }

    // Generate 6-digit OTP
    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpHash = bcrypt.hashSync(otp, 10);
    const otpExpiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const otpLastSentAt = new Date().toISOString();

    const result = db.prepare(`
      INSERT INTO leave_requests (student_id, reason, destination, leave_date, return_date, status, otp_hash, otp_expires_at, otp_last_sent_at)
      VALUES (?, ?, ?, ?, ?, 'pending_otp', ?, ?, ?)
    `).run(req.user.id, reason, destination, leaveDate, returnDate, otpHash, otpExpiresAt, otpLastSentAt);

    const parentMobileLastFour = student.parent_mobile.slice(-4);
    console.log(`\n========================================`);
    console.log(`[SMS SIMULATION] OTP for Leave Request #${result.lastInsertRowid}`);
    console.log(`Sent to parent mobile: ****${parentMobileLastFour}`);
    console.log(`OTP: ${otp}`);
    console.log(`Valid for 5 minutes.`);
    console.log(`========================================\n`);

    return res.status(201).json({
      requestId: result.lastInsertRowid,
      message: 'Leave request created. OTP sent to parent mobile.',
      parentMobileLastFour,
      otpExpiresAt,
      cooldownSeconds: 60
    });
  } catch (err) {
    console.error('Leave request error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * POST /api/student/verify-otp
 * Verify parent consent OTP for a leave request.
 * Body: { requestId, otp }
 */
router.post('/verify-otp', async (req, res) => {
  try {
    const db = await getDb();
    const { requestId, otp } = req.body;

    if (!requestId || !otp) {
      return res.status(400).json({ error: 'Request ID and OTP are required.' });
    }

    const request = db.prepare(
      'SELECT * FROM leave_requests WHERE id = ? AND student_id = ?'
    ).get(requestId, req.user.id);

    if (!request) {
      return res.status(404).json({ error: 'Leave request not found.' });
    }

    if (request.status !== 'pending_otp') {
      return res.status(400).json({ error: 'OTP verification is not pending for this request.' });
    }

    if (request.otp_attempts >= 5) {
      return res.status(429).json({ error: 'Maximum OTP attempts exceeded. Please resend OTP.' });
    }

    if (!request.otp_expires_at || new Date(request.otp_expires_at) < new Date()) {
      return res.status(400).json({ error: 'OTP has expired. Please resend OTP.' });
    }

    const isValid = bcrypt.compareSync(String(otp).trim(), request.otp_hash);

    if (!isValid) {
      db.prepare('UPDATE leave_requests SET otp_attempts = otp_attempts + 1 WHERE id = ?').run(requestId);
      const remaining = Math.max(0, 5 - (request.otp_attempts + 1));
      return res.status(400).json({
        error: remaining > 0 ? `Invalid OTP. ${remaining} attempt(s) remaining.` : 'Invalid OTP. Maximum attempts reached; please resend OTP.',
        attemptsRemaining: remaining
      });
    }

    // Check if warden approval is required
    const setting = db.prepare("SELECT value FROM settings WHERE key = 'require_warden_approval'").get();
    const requireApproval = !setting || setting.value === '1';
    const nextStatus = requireApproval ? 'pending_approval' : 'approved';

    db.prepare(
      'UPDATE leave_requests SET status = ?, otp_hash = NULL WHERE id = ?'
    ).run(nextStatus, requestId);

    return res.json({
      message: requireApproval
        ? 'Parent consent verified. Request submitted for warden approval.'
        : 'Parent consent verified. Gatepass approved automatically.',
      status: nextStatus
    });
  } catch (err) {
    console.error('Verify OTP error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * POST /api/student/resend-otp
 * Resend OTP with 60-second cooldown.
 * Body: { requestId }
 */
router.post('/resend-otp', async (req, res) => {
  try {
    const db = await getDb();
    const { requestId } = req.body;

    if (!requestId) {
      return res.status(400).json({ error: 'Request ID is required.' });
    }

    const request = db.prepare(
      'SELECT * FROM leave_requests WHERE id = ? AND student_id = ?'
    ).get(requestId, req.user.id);

    if (!request) {
      return res.status(404).json({ error: 'Leave request not found.' });
    }

    if (request.status !== 'pending_otp') {
      return res.status(400).json({ error: 'Cannot resend OTP for this request.' });
    }

    if (request.otp_last_sent_at) {
      const lastSent = new Date(request.otp_last_sent_at).getTime();
      const diff = (Date.now() - lastSent) / 1000;
      if (diff < 60) {
        const wait = Math.ceil(60 - diff);
        return res.status(429).json({
          error: `Please wait ${wait} seconds before resending OTP.`,
          retryAfter: wait
        });
      }
    }

    const student = db.prepare('SELECT parent_mobile FROM students WHERE id = ?').get(req.user.id);

    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpHash = bcrypt.hashSync(otp, 10);
    const otpExpiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const otpLastSentAt = new Date().toISOString();

    db.prepare(`
      UPDATE leave_requests
      SET otp_hash = ?, otp_expires_at = ?, otp_last_sent_at = ?, otp_attempts = 0
      WHERE id = ?
    `).run(otpHash, otpExpiresAt, otpLastSentAt, requestId);

    const parentMobileLastFour = student.parent_mobile.slice(-4);
    console.log(`\n========================================`);
    console.log(`[SMS SIMULATION] OTP Resent for Leave Request #${requestId}`);
    console.log(`Sent to parent mobile: ****${parentMobileLastFour}`);
    console.log(`OTP: ${otp}`);
    console.log(`Valid for 5 minutes.`);
    console.log(`========================================\n`);

    return res.json({
      message: 'OTP resent to parent mobile.',
      parentMobileLastFour,
      otpExpiresAt,
      cooldownSeconds: 60
    });
  } catch (err) {
    console.error('Resend OTP error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

/**
 * POST /api/student/generate-qr
 * Generate a 1-hour single-use exit QR containing a random token (no personal data).
 * Body: { requestId }
 */
router.post('/generate-qr', async (req, res) => {
  try {
    const db = await getDb();
    const { requestId } = req.body;

    if (!requestId) {
      return res.status(400).json({ error: 'Request ID is required.' });
    }

    const request = db.prepare(
      'SELECT * FROM leave_requests WHERE id = ? AND student_id = ?'
    ).get(requestId, req.user.id);

    if (!request) {
      return res.status(404).json({ error: 'Leave request not found.' });
    }

    if (request.status !== 'approved') {
      return res.status(400).json({ error: 'QR code can only be generated for approved requests.' });
    }

    const today = getLocalDateString();
    if (request.leave_date !== today) {
      return res.status(400).json({ error: 'Exit QR code can only be generated on the day of leave.' });
    }

    const existingToken = db.prepare(
      'SELECT * FROM exit_tokens WHERE leave_request_id = ?'
    ).get(requestId);

    if (existingToken && !existingToken.used && new Date(existingToken.expires_at) > new Date()) {
      const qrDataUrl = await QRCode.toDataURL(existingToken.token, { width: 300, margin: 2 });
      return res.json({
        qrDataUrl,
        manualCode: existingToken.manual_code,
        expiresAt: existingToken.expires_at
      });
    }

    if (existingToken) {
      db.prepare('DELETE FROM exit_tokens WHERE leave_request_id = ?').run(requestId);
    }

    const token = crypto.randomBytes(32).toString('hex');
    const manualCode = crypto.randomBytes(3).toString('hex').toUpperCase();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    db.prepare(`
      INSERT INTO exit_tokens (leave_request_id, token, manual_code, expires_at)
      VALUES (?, ?, ?, ?)
    `).run(requestId, token, manualCode, expiresAt);

    const qrDataUrl = await QRCode.toDataURL(token, { width: 300, margin: 2 });

    return res.json({ qrDataUrl, manualCode, expiresAt });
  } catch (err) {
    console.error('Generate QR error:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

module.exports = router;
