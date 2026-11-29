# K.R. Mangalam University - Hostel Gatepass System

A web application for managing student hostel leave requests, parent OTP consent verification, single-use exit QR passes, and gate entry/exit tracking for **K.R. Mangalam University** (**Gayan Bhawan** and **Vardhaman Bhawan**).

## Features

- **Role-Based Portal & Authentication**
  - Landing page (`/`) with separate entry points for Students, Wardens/Admins, and Gate Security.
  - JWT authentication stored in both `localStorage` and `httpOnly` cookies.
- **Student Portal (`/student`)**
  - Roll number and password login with admission-locked student profile (name, roll number, course, hostel, room number, and masked parent mobile).
  - Leave request submission with date validation.
  - 6-digit parent consent OTP (bcrypt-hashed, 5-minute validity, max 5 attempts, 60-second resend cooldown; simulated SMS logged to server console).
  - Day-of-leave single-use Exit QR code containing a 32-byte random hex token (no raw personal data), valid for 1 hour, plus a 6-character manual fallback code.
- **Warden & Admin Dashboard (`/admin`)**
  - Overview metrics (Pending Approvals, Currently Out, Overdue Returns, Total Students) and automatic overdue return alerts.
  - Approve or reject pending leave requests with optional rejection reason.
  - Toggleable approval setting (`Require Warden Approval After Parent OTP`).
  - Live "Currently Out" monitor with 30-second auto-refresh and one-click or ID-card return logging.
  - Filterable, sortable, and paginated leave history.
  - Student registration form for **Vardhaman Bhawan** (Boys Hostel) and **Gayan Bhawan** (Girls Hostel).
- **Gate Scanner (`/gate`)**
  - Supports QR token input, browser camera/image `BarcodeDetector` scanning, and 6-character manual fallback codes.
  - Offline fallback cache (`localStorage`) so security guards can verify manual codes if gate connectivity drops, with automatic sync on reconnect.
  - Re-entry logging via permanent student ID card (roll number) or dashboard button.

## Tech Stack

- **Backend:** Node.js, Express, `sql.js` (SQLite), `bcryptjs`, `jsonwebtoken`, `qrcode`
- **Frontend:** Vanilla HTML, CSS, and JavaScript

## Project Structure

```text
.
├── database.js           # SQLite schema & database wrapper
├── server.js             # Express app & page/API routing
├── seed.js               # Database seeder with sample users & requests
├── middleware/
│   └── auth.js           # JWT & role-based access middleware
├── routes/
│   ├── auth.js           # Login, logout, and session endpoints
│   ├── student.js        # Student profile, leave requests, OTP, QR endpoints
│   └── admin.js          # Admin approvals, gate scan, offline cache, returns
└── public/
    ├── index.html        # Portal selection landing page
    ├── login.html        # Student / Admin login page
    ├── student.html      # Student dashboard
    ├── admin.html        # Warden / Admin dashboard
    ├── gate.html         # Gate scanner & re-entry panel
    ├── favicon.ico       # K.R. Mangalam University favicon
    ├── images/
    │   └── krmu-logo.webp
    ├── css/
    │   └── style.css
    └── js/
        ├── api.js
        ├── login.js
        ├── student.js
        ├── admin.js
        └── gate.js
```

## Setup & Running Locally

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Seed the database**
   ```bash
   npm run seed
   ```

3. **Start the server**
   ```bash
   npm start
   ```
   Or run with Node's file watcher during development:
   ```bash
   npm run dev
   ```

4. Open `http://localhost:3000` in your browser.

## Default Seed Credentials

**Students** (password: `pass123`)
- `CS2024001` — Rahul Sharma (Vardhaman Bhawan, Room 101)
- `CS2024002` — Priya Patel (Gayan Bhawan, Room 205)
- `EC2024001` — Amit Kumar (Vardhaman Bhawan, Room 302)
- `ME2024001` — Sneha Reddy (Gayan Bhawan, Room 108)
- `CS2024003` — Vikram Singh (Vardhaman Bhawan, Room 415)

**Admins & Gate Security** (password: `admin123`)
- `admin` — Dr. Rajesh Kumar (`chief_warden`)
- `warden1` — Mr. Suresh Verma (`warden`)
- `guard1` — Ramesh (`security`)

> **Note:** When a student submits or resends a leave request, the simulated parent SMS OTP is printed in the server terminal.

## API Overview

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/api/auth/login` | Student or admin login |
| `POST` | `/api/auth/logout` | Clear auth cookie |
| `GET` | `/api/auth/me` | Get current authenticated user |
| `GET` | `/api/student/profile` | Student profile with masked parent mobile |
| `GET` | `/api/student/requests` | Student leave requests and timestamps |
| `POST` | `/api/student/leave-request` | Submit leave request and send parent OTP |
| `POST` | `/api/student/verify-otp` | Verify parent consent OTP |
| `POST` | `/api/student/resend-otp` | Resend OTP (60s cooldown) |
| `POST` | `/api/student/generate-qr` | Generate 1-hour single-use exit QR & manual code |
| `GET` | `/api/admin/dashboard-stats` | Counts for pending, approved, out, overdue, students |
| `GET` | `/api/admin/requests` | List leave requests (optional `?status=` filter) |
| `POST` | `/api/admin/approve/:id` | Approve a pending leave request |
| `POST` | `/api/admin/reject/:id` | Reject a leave request |
| `POST` | `/api/admin/scan` | Verify exit QR token or manual code and log exit |
| `GET` | `/api/admin/gate-offline-cache` | Fetch active passes for offline gate fallback |
| `POST` | `/api/admin/mark-returned/:id` | Mark student returned from dashboard |
| `POST` | `/api/admin/mark-returned-by-roll` | Mark student returned via ID card roll number |
| `GET` | `/api/admin/currently-out` | List students currently out |
| `GET` | `/api/admin/overdue` | List students past their expected return date |
| `GET` | `/api/admin/leave-history` | Full leave history with exit/return timestamps |
| `GET` / `POST` | `/api/admin/students` | List or register students |
| `GET` / `PUT` | `/api/admin/settings` | Read or toggle warden approval requirement |
