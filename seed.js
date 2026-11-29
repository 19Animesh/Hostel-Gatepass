const bcrypt = require('bcryptjs');
const { initDatabase, getLocalDateString } = require('./database');

async function seed() {
  console.log('\n========================================');
  console.log('  Seeding Hostel Gatepass Database');
  console.log('========================================\n');

  const db = await initDatabase();

  // Clear existing data
  db.exec('DELETE FROM exit_records');
  db.exec('DELETE FROM exit_tokens');
  db.exec('DELETE FROM leave_requests');
  db.exec('DELETE FROM admins');
  db.exec('DELETE FROM students');
  db.exec("DELETE FROM sqlite_sequence WHERE name IN ('students', 'admins', 'leave_requests', 'exit_tokens', 'exit_records')");
  db.exec("INSERT OR IGNORE INTO settings (key, value) VALUES ('require_warden_approval', '1')");

  const studentPassword = bcrypt.hashSync('pass123', 10);
  const adminPassword = bcrypt.hashSync('admin123', 10);

  const students = [
    ['Rahul Sharma', 'CS2024001', studentPassword, 'B.Tech CSE', 'Vardhaman Bhawan', '101', '9876543210'],
    ['Priya Patel', 'CS2024002', studentPassword, 'B.Tech CSE', 'Gayan Bhawan', '205', '9876543211'],
    ['Amit Kumar', 'EC2024001', studentPassword, 'B.Tech ECE', 'Vardhaman Bhawan', '302', '9876543212'],
    ['Sneha Reddy', 'ME2024001', studentPassword, 'B.Tech ME', 'Gayan Bhawan', '108', '9876543213'],
    ['Vikram Singh', 'CS2024003', studentPassword, 'B.Tech CSE', 'Vardhaman Bhawan', '415', '9876543214'],
  ];

  const insertStudent = db.prepare(`
    INSERT INTO students (name, roll_number, password_hash, course, hostel, room_number, parent_mobile)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  for (const s of students) {
    insertStudent.run(...s);
  }
  console.log('5 students created');

  const admins = [
    ['admin', adminPassword, 'Dr. Rajesh Kumar', 'chief_warden'],
    ['warden1', adminPassword, 'Mr. Suresh Verma', 'warden'],
    ['guard1', adminPassword, 'Ramesh', 'security'],
  ];

  const insertAdmin = db.prepare(`
    INSERT INTO admins (username, password_hash, name, role)
    VALUES (?, ?, ?, ?)
  `);

  for (const a of admins) {
    insertAdmin.run(...a);
  }
  console.log('3 admins created');

  const now = new Date();
  const today = getLocalDateString(now);
  const tomorrow = getLocalDateString(new Date(now.getTime() + 86400000));
  const dayAfter = getLocalDateString(new Date(now.getTime() + 2 * 86400000));
  const yesterday = getLocalDateString(new Date(now.getTime() - 86400000));
  const threeDaysAgo = getLocalDateString(new Date(now.getTime() - 3 * 86400000));
  const sevenDaysAgo = getLocalDateString(new Date(now.getTime() - 7 * 86400000));
  const fiveDaysAgo = getLocalDateString(new Date(now.getTime() - 5 * 86400000));

  // 1: Approved request for Rahul (today -> day after, ready for QR generation)
  db.prepare(`
    INSERT INTO leave_requests (student_id, reason, destination, leave_date, return_date, status, approved_by)
    VALUES (1, 'Family function - sister wedding', 'Delhi', ?, ?, 'approved', 1)
  `).run(today, dayAfter);

  // 2: Pending approval for Priya
  db.prepare(`
    INSERT INTO leave_requests (student_id, reason, destination, leave_date, return_date, status)
    VALUES (2, 'Medical appointment with specialist', 'City Hospital', ?, ?, 'pending_approval')
  `).run(tomorrow, tomorrow);

  // 3: Active (currently out on time) for Amit
  const req3 = db.prepare(`
    INSERT INTO leave_requests (student_id, reason, destination, leave_date, return_date, status, approved_by)
    VALUES (3, 'Weekend visit home', 'Jaipur', ?, ?, 'active', 2)
  `).run(today, dayAfter);
  db.prepare(`
    INSERT INTO exit_records (leave_request_id, exit_time, exit_scanned_by, exit_method)
    VALUES (?, ?, 3, 'qr')
  `).run(req3.lastInsertRowid, new Date(now.getTime() - 2 * 3600000).toISOString());

  // 4: Active & Overdue for Vikram (return_date was yesterday)
  const req4 = db.prepare(`
    INSERT INTO leave_requests (student_id, reason, destination, leave_date, return_date, status, approved_by)
    VALUES (5, 'Attending cousin marriage', 'Chandigarh', ?, ?, 'active', 1)
  `).run(threeDaysAgo, yesterday);
  db.prepare(`
    INSERT INTO exit_records (leave_request_id, exit_time, exit_scanned_by, exit_method)
    VALUES (?, ?, 3, 'manual_code')
  `).run(req4.lastInsertRowid, new Date(now.getTime() - 3 * 86400000).toISOString());

  // 5: Completed request for Sneha
  const req5 = db.prepare(`
    INSERT INTO leave_requests (student_id, reason, destination, leave_date, return_date, status, approved_by)
    VALUES (4, 'Personal family work', 'Pune', ?, ?, 'completed', 2)
  `).run(sevenDaysAgo, fiveDaysAgo);
  db.prepare(`
    INSERT INTO exit_records (leave_request_id, exit_time, return_time, exit_scanned_by, return_marked_by, exit_method, return_method)
    VALUES (?, ?, ?, 3, 3, 'qr', 'id_card')
  `).run(
    req5.lastInsertRowid,
    new Date(now.getTime() - 7 * 86400000).toISOString(),
    new Date(now.getTime() - 5 * 86400000).toISOString()
  );

  console.log('5 sample leave requests created');

  console.log('\n========================================');
  console.log('  Login Credentials');
  console.log('========================================');
  console.log('\n  STUDENTS (password: pass123)');
  for (const s of students) {
    console.log(`    ${s[1]} - ${s[0]} (${s[3]}, ${s[4]}, Room ${s[5]})`);
  }
  console.log('\n  ADMINS (password: admin123)');
  for (const a of admins) {
    console.log(`    ${a[0]} - ${a[2]} (${a[3]})`);
  }
  console.log('\n========================================\n');
}

seed().catch(err => {
  console.error('Seed failed:', err);
  process.exit(1);
});
