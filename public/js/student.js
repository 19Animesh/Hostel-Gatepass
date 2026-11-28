(function () {
  const token = getToken();
  const loginType = getLoginType();
  if (!token || loginType !== 'student') {
    window.location.href = '/login';
    return;
  }

  let profile = null;
  let requests = [];
  let serverToday = getLocalToday();

  // OTP Modal state
  let activeOtpRequestId = null;
  let resendTimerInterval = null;
  let otpExpiryInterval = null;

  // QR Modal state
  let qrCountdownInterval = null;
  let currentQrDataUrl = '';

  const navButtons = document.querySelectorAll('.nav-item[data-section]');
  const sections = {
    dashboard: document.getElementById('section-dashboard'),
    'new-request': document.getElementById('section-new-request'),
    'my-requests': document.getElementById('section-my-requests')
  };

  const leaveDateInput = document.getElementById('req-leave-date');
  const returnDateInput = document.getElementById('req-return-date');
  const leaveForm = document.getElementById('leave-request-form');
  const requestFormError = document.getElementById('request-form-error');
  const submitRequestBtn = document.getElementById('submit-request-btn');

  // OTP Elements
  const otpModal = document.getElementById('otp-modal');
  const otpDigits = Array.from(document.querySelectorAll('#otp-digit-group .otp-digit'));
  const otpError = document.getElementById('otp-error');
  const otpAttemptsInfo = document.getElementById('otp-attempts-info');
  const otpExpiryText = document.getElementById('otp-expiry-text');
  const otpModalDesc = document.getElementById('otp-modal-desc');
  const resendOtpBtn = document.getElementById('resend-otp-btn');
  const verifyOtpBtn = document.getElementById('verify-otp-btn');

  // QR Elements
  const qrModal = document.getElementById('qr-modal');
  const qrImage = document.getElementById('qr-image');
  const qrManualCode = document.getElementById('qr-manual-code');
  const qrExpiryCountdown = document.getElementById('qr-expiry-countdown');

  function switchSection(name) {
    navButtons.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.section === name);
    });
    Object.keys(sections).forEach(key => {
      sections[key].classList.toggle('hidden', key !== name);
    });
  }

  navButtons.forEach(btn => {
    btn.addEventListener('click', () => switchSection(btn.dataset.section));
  });

  document.getElementById('quick-new-request-btn').addEventListener('click', () => switchSection('new-request'));
  document.getElementById('logout-btn').addEventListener('click', logout);
  document.getElementById('refresh-requests-btn').addEventListener('click', loadRequests);

  leaveDateInput.addEventListener('change', () => {
    if (leaveDateInput.value) {
      returnDateInput.min = leaveDateInput.value;
      if (returnDateInput.value && returnDateInput.value < leaveDateInput.value) {
        returnDateInput.value = leaveDateInput.value;
      }
    }
  });

  async function loadProfile() {
    const data = await api('GET', '/api/student/profile');
    profile = data.student;

    document.getElementById('topbar-student-info').textContent = `${profile.name} (${profile.roll_number})`;
    document.getElementById('welcome-heading').textContent = `Welcome, ${profile.name}`;
    document.getElementById('student-meta').textContent =
      `${profile.roll_number} | ${profile.course} | ${profile.hostel} - Room ${profile.room_number}`;

    document.getElementById('req-name').value = profile.name;
    document.getElementById('req-roll').value = profile.roll_number;
    document.getElementById('req-course').value = profile.course;
    document.getElementById('req-hostel-room').value = `${profile.hostel}, Room ${profile.room_number}`;
    document.getElementById('parent-otp-banner').textContent =
      `OTP will be sent to ${profile.parent_mobile_masked}. This number was registered at admission and cannot be edited by the student.`;
  }

  async function loadRequests() {
    const data = await api('GET', '/api/student/requests');
    requests = data.requests || [];
    serverToday = data.today || getLocalToday();
    renderStats();
    renderTables();
  }

  function renderStats() {
    const total = requests.length;
    const approved = requests.filter(r => r.status === 'approved').length;
    const pending = requests.filter(r => r.status === 'pending_otp' || r.status === 'pending_approval').length;
    const active = requests.filter(r => r.status === 'active').length;

    document.getElementById('stat-total').textContent = total;
    document.getElementById('stat-approved').textContent = approved;
    document.getElementById('stat-pending').textContent = pending;
    document.getElementById('stat-active').textContent = active;
  }

  function buildActionHtml(req) {
    if (req.status === 'pending_otp') {
      return `<button type="button" class="btn btn-primary btn-sm" data-action="enter-otp" data-id="${req.id}">Enter OTP</button>`;
    }
    if (req.status === 'approved') {
      if (req.leave_date === serverToday) {
        return `<button type="button" class="btn btn-success btn-sm" data-action="generate-qr" data-id="${req.id}">Generate QR</button>`;
      }
      return `<span class="text-muted">QR available on ${escapeHtml(formatDate(req.leave_date))}</span>`;
    }
    if (req.status === 'rejected' && req.rejected_reason) {
      return `<span class="text-danger">${escapeHtml(req.rejected_reason)}</span>`;
    }
    return '<span class="text-muted">-</span>';
  }

  function renderTables() {
    const recentBody = document.getElementById('recent-requests-body');
    const allBody = document.getElementById('all-requests-body');

    if (requests.length === 0) {
      recentBody.innerHTML = '<tr><td colspan="6" class="empty-state">No leave requests submitted yet.</td></tr>';
      allBody.innerHTML = '<tr><td colspan="8" class="empty-state">No leave requests submitted yet.</td></tr>';
      return;
    }

    const recentRows = requests.slice(0, 5).map(r => `
      <tr>
        <td>${escapeHtml(formatDate(r.created_at))}</td>
        <td>${escapeHtml(formatDate(r.leave_date))}</td>
        <td>${escapeHtml(formatDate(r.return_date))}</td>
        <td>${escapeHtml(r.destination)}</td>
        <td><span class="badge badge-${escapeHtml(r.status)}">${escapeHtml(formatStatusLabel(r.status))}</span></td>
        <td>${buildActionHtml(r)}</td>
      </tr>
    `).join('');
    recentBody.innerHTML = recentRows;

    const allRows = requests.map(r => {
      const timestamps = [];
      if (r.exit_time) timestamps.push(`Out: ${formatDateTime(r.exit_time)}`);
      if (r.return_time) timestamps.push(`In: ${formatDateTime(r.return_time)}`);
      const timeStr = timestamps.length > 0 ? timestamps.join(' | ') : '-';

      return `
        <tr>
          <td>${escapeHtml(formatDate(r.created_at))}</td>
          <td>${escapeHtml(formatDate(r.leave_date))}</td>
          <td>${escapeHtml(formatDate(r.return_date))}</td>
          <td>${escapeHtml(r.destination)}</td>
          <td>${escapeHtml(r.reason)}</td>
          <td><span class="badge badge-${escapeHtml(r.status)}">${escapeHtml(formatStatusLabel(r.status))}</span></td>
          <td>${escapeHtml(timeStr)}</td>
          <td>${buildActionHtml(r)}</td>
        </tr>
      `;
    }).join('');
    allBody.innerHTML = allRows;
  }

  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;

    const action = btn.dataset.action;
    const id = Number(btn.dataset.id);

    if (action === 'enter-otp') {
      const req = requests.find(r => r.id === id);
      openOtpModal(id, {
        parentMobileLastFour: profile ? profile.parent_mobile_masked.slice(-4) : '****',
        otpExpiresAt: req ? req.otp_expires_at : null,
        otpLastSentAt: req ? req.otp_last_sent_at : null,
        attemptsRemaining: req ? Math.max(0, 5 - (req.otp_attempts || 0)) : 5
      });
    } else if (action === 'generate-qr') {
      await handleGenerateQr(id, btn);
    }
  });

  // Submit new leave request
  leaveForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    requestFormError.classList.add('hidden');

    const reason = document.getElementById('req-reason').value.trim();
    const destination = document.getElementById('req-destination').value.trim();
    const leaveDate = leaveDateInput.value;
    const returnDate = returnDateInput.value;

    if (!reason || !destination || !leaveDate || !returnDate) {
      requestFormError.textContent = 'Please fill in all required fields.';
      requestFormError.classList.remove('hidden');
      return;
    }

    submitRequestBtn.disabled = true;
    submitRequestBtn.innerHTML = '<span class="spinner"></span> Submitting...';

    try {
      const data = await api('POST', '/api/student/leave-request', {
        reason,
        destination,
        leaveDate,
        returnDate
      });

      leaveForm.reset();
      leaveDateInput.value = serverToday;
      returnDateInput.min = serverToday;
      if (profile) {
        document.getElementById('req-name').value = profile.name;
        document.getElementById('req-roll').value = profile.roll_number;
        document.getElementById('req-course').value = profile.course;
        document.getElementById('req-hostel-room').value = `${profile.hostel}, Room ${profile.room_number}`;
      }

      await loadRequests();
      showToast('Leave request submitted. Verify parent OTP to proceed.', 'success');
      openOtpModal(data.requestId, {
        parentMobileLastFour: data.parentMobileLastFour,
        otpExpiresAt: data.otpExpiresAt,
        cooldownSeconds: data.cooldownSeconds || 60,
        attemptsRemaining: 5
      });
    } catch (err) {
      requestFormError.textContent = err.message || 'Could not submit leave request.';
      requestFormError.classList.remove('hidden');
    } finally {
      submitRequestBtn.disabled = false;
      submitRequestBtn.textContent = 'Submit Request';
    }
  });

  // OTP Modal Behavior
  function openOtpModal(requestId, opts = {}) {
    activeOtpRequestId = requestId;
    otpError.classList.add('hidden');
    otpDigits.forEach(d => { d.value = ''; });

    const lastFour = opts.parentMobileLastFour || '****';
    otpModalDesc.textContent =
      `A 6-digit OTP has been sent to your parent's registered mobile number (****${lastFour}). Ask your parent to share this OTP with you.`;

    const attempts = opts.attemptsRemaining !== undefined ? opts.attemptsRemaining : 5;
    otpAttemptsInfo.textContent = `Attempts remaining: ${attempts}`;

    startOtpExpiryTimer(opts.otpExpiresAt);

    let cooldown = opts.cooldownSeconds || 0;
    if (!cooldown && opts.otpLastSentAt) {
      const elapsed = Math.floor((Date.now() - new Date(opts.otpLastSentAt).getTime()) / 1000);
      cooldown = Math.max(0, 60 - elapsed);
    }
    startResendCooldown(cooldown);

    otpModal.classList.remove('hidden');
    otpDigits[0].focus();
  }

  function closeOtpModal() {
    otpModal.classList.add('hidden');
    activeOtpRequestId = null;
    clearInterval(resendTimerInterval);
    clearInterval(otpExpiryInterval);
  }

  function startOtpExpiryTimer(expiresAtIso) {
    clearInterval(otpExpiryInterval);
    if (!expiresAtIso) {
      otpExpiryText.textContent = 'Valid for 5 minutes.';
      return;
    }
    const update = () => {
      const diffMs = new Date(expiresAtIso).getTime() - Date.now();
      if (diffMs <= 0) {
        otpExpiryText.textContent = 'OTP expired. Please resend OTP.';
        clearInterval(otpExpiryInterval);
        return;
      }
      const mins = Math.floor(diffMs / 60000);
      const secs = Math.floor((diffMs % 60000) / 1000);
      otpExpiryText.textContent = `OTP valid for ${mins}:${String(secs).padStart(2, '0')}`;
    };
    update();
    otpExpiryInterval = setInterval(update, 1000);
  }

  function startResendCooldown(seconds) {
    clearInterval(resendTimerInterval);
    let remaining = Math.max(0, Math.ceil(seconds));
    if (remaining <= 0) {
      resendOtpBtn.disabled = false;
      resendOtpBtn.textContent = 'Resend OTP';
      return;
    }

    const update = () => {
      if (remaining <= 0) {
        clearInterval(resendTimerInterval);
        resendOtpBtn.disabled = false;
        resendOtpBtn.textContent = 'Resend OTP';
        return;
      }
      resendOtpBtn.disabled = true;
      resendOtpBtn.textContent = `Resend OTP (${remaining}s)`;
      remaining -= 1;
    };
    update();
    resendTimerInterval = setInterval(update, 1000);
  }

  otpDigits.forEach((input, idx) => {
    input.addEventListener('input', (e) => {
      const val = e.target.value.replace(/\D/g, '');
      e.target.value = val.slice(0, 1);
      if (val && idx < otpDigits.length - 1) {
        otpDigits[idx + 1].focus();
      }
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !input.value && idx > 0) {
        otpDigits[idx - 1].focus();
      } else if (e.key === 'Enter') {
        verifyOtpBtn.click();
      }
    });

    input.addEventListener('paste', (e) => {
      e.preventDefault();
      const pasted = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, 6);
      pasted.split('').forEach((ch, i) => {
        if (otpDigits[i]) otpDigits[i].value = ch;
      });
      const focusIdx = Math.min(pasted.length, otpDigits.length - 1);
      otpDigits[focusIdx].focus();
    });
  });

  document.getElementById('otp-modal-close').addEventListener('click', closeOtpModal);

  verifyOtpBtn.addEventListener('click', async () => {
    if (!activeOtpRequestId) return;
    otpError.classList.add('hidden');

    const otp = otpDigits.map(d => d.value).join('');
    if (otp.length !== 6) {
      otpError.textContent = 'Please enter all 6 digits of the OTP.';
      otpError.classList.remove('hidden');
      return;
    }

    verifyOtpBtn.disabled = true;
    verifyOtpBtn.innerHTML = '<span class="spinner"></span> Verifying...';

    try {
      const data = await api('POST', '/api/student/verify-otp', {
        requestId: activeOtpRequestId,
        otp
      });
      closeOtpModal();
      showToast(data.message, 'success');
      await loadRequests();
      switchSection('my-requests');
    } catch (err) {
      otpError.textContent = err.message || 'OTP verification failed.';
      otpError.classList.remove('hidden');
      if (err.data && err.data.attemptsRemaining !== undefined) {
        otpAttemptsInfo.textContent = `Attempts remaining: ${err.data.attemptsRemaining}`;
      }
    } finally {
      verifyOtpBtn.disabled = false;
      verifyOtpBtn.textContent = 'Verify';
    }
  });

  resendOtpBtn.addEventListener('click', async () => {
    if (!activeOtpRequestId) return;
    otpError.classList.add('hidden');
    resendOtpBtn.disabled = true;

    try {
      const data = await api('POST', '/api/student/resend-otp', {
        requestId: activeOtpRequestId
      });
      otpDigits.forEach(d => { d.value = ''; });
      otpDigits[0].focus();
      otpAttemptsInfo.textContent = 'Attempts remaining: 5';
      startOtpExpiryTimer(data.otpExpiresAt);
      startResendCooldown(data.cooldownSeconds || 60);
      showToast('New OTP sent to parent mobile.', 'info');
    } catch (err) {
      otpError.textContent = err.message || 'Could not resend OTP.';
      otpError.classList.remove('hidden');
      if (err.data && err.data.retryAfter) {
        startResendCooldown(err.data.retryAfter);
      } else {
        resendOtpBtn.disabled = false;
      }
    }
  });

  // QR Modal Behavior
  async function handleGenerateQr(requestId, triggerBtn) {
    const origText = triggerBtn.textContent;
    triggerBtn.disabled = true;
    triggerBtn.innerHTML = '<span class="spinner"></span> Generating...';

    try {
      const data = await api('POST', '/api/student/generate-qr', { requestId });
      currentQrDataUrl = data.qrDataUrl;
      qrImage.src = data.qrDataUrl;
      qrManualCode.textContent = data.manualCode;
      startQrCountdown(data.expiresAt);
      qrModal.classList.remove('hidden');
    } catch (err) {
      showToast(err.message || 'Could not generate QR code.', 'error');
    } finally {
      triggerBtn.disabled = false;
      triggerBtn.textContent = origText;
    }
  }

  function startQrCountdown(expiresAtIso) {
    clearInterval(qrCountdownInterval);
    const update = () => {
      const diffMs = new Date(expiresAtIso).getTime() - Date.now();
      if (diffMs <= 0) {
        qrExpiryCountdown.textContent = 'This QR code has expired. Close and generate a new one.';
        qrExpiryCountdown.className = 'mt-2 text-danger';
        clearInterval(qrCountdownInterval);
        return;
      }
      const mins = Math.floor(diffMs / 60000);
      const secs = Math.floor((diffMs % 60000) / 1000);
      qrExpiryCountdown.className = 'mt-2';
      qrExpiryCountdown.textContent = `Valid until ${formatDateTime(expiresAtIso)} (${mins}m ${String(secs).padStart(2, '0')}s remaining)`;
    };
    update();
    qrCountdownInterval = setInterval(update, 1000);
  }

  function closeQrModal() {
    qrModal.classList.add('hidden');
    clearInterval(qrCountdownInterval);
  }

  document.getElementById('qr-modal-close').addEventListener('click', closeQrModal);
  document.getElementById('qr-done-btn').addEventListener('click', closeQrModal);
  document.getElementById('print-qr-btn').addEventListener('click', () => window.print());
  document.getElementById('download-qr-btn').addEventListener('click', () => {
    if (!currentQrDataUrl) return;
    const link = document.createElement('a');
    link.href = currentQrDataUrl;
    link.download = `gatepass-qr-${profile ? profile.roll_number : 'pass'}.png`;
    link.click();
  });

  // Init
  async function init() {
    try {
      await loadProfile();
      await loadRequests();
      leaveDateInput.min = serverToday;
      leaveDateInput.value = serverToday;
      returnDateInput.min = serverToday;
    } catch (err) {
      showToast(err.message || 'Failed to load student dashboard.', 'error');
    }
  }

  init();
})();
