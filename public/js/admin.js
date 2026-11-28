(function () {
  const token = getToken();
  const loginType = getLoginType();
  const user = getUser();

  if (!token || loginType !== 'admin' || !user) {
    window.location.href = '/login';
    return;
  }

  const canApprove = user.role === 'warden' || user.role === 'chief_warden';

  document.getElementById('topbar-admin-info').textContent = `${user.name} (${user.role.replace('_', ' ')})`;
  document.getElementById('logout-btn').addEventListener('click', logout);

  if (!canApprove) {
    document.getElementById('nav-pending').classList.add('hidden');
    document.getElementById('nav-students').classList.add('hidden');
    document.getElementById('nav-settings').classList.add('hidden');
  }

  const navButtons = document.querySelectorAll('.nav-item[data-section]');
  const sections = {
    overview: document.getElementById('section-overview'),
    pending: document.getElementById('section-pending'),
    'currently-out': document.getElementById('section-currently-out'),
    history: document.getElementById('section-history'),
    students: document.getElementById('section-students'),
    settings: document.getElementById('section-settings')
  };

  let allHistory = [];
  let historySort = { key: 'leave_date', dir: 'desc' };
  let historyPage = 1;
  const PAGE_SIZE = 20;
  let requireWardenApproval = true;

  function switchSection(name) {
    if (!sections[name]) return;
    navButtons.forEach(btn => btn.classList.toggle('active', btn.dataset.section === name));
    Object.keys(sections).forEach(k => sections[k].classList.toggle('hidden', k !== name));

    if (name === 'overview') loadOverview();
    if (name === 'pending') loadPending();
    if (name === 'currently-out') loadCurrentlyOut();
    if (name === 'history') loadHistory();
    if (name === 'students') loadStudents();
    if (name === 'settings') loadSettings();
  }

  navButtons.forEach(btn => {
    btn.addEventListener('click', () => switchSection(btn.dataset.section));
  });

  document.querySelectorAll('.stat-card[data-jump]').forEach(card => {
    card.addEventListener('click', () => {
      const target = card.dataset.jump;
      if (target === 'pending' && !canApprove) return;
      if (target === 'students' && !canApprove) return;
      switchSection(target);
    });
  });

  document.getElementById('refresh-overview-btn').addEventListener('click', loadOverview);
  document.getElementById('refresh-pending-btn').addEventListener('click', loadPending);
  document.getElementById('refresh-history-btn').addEventListener('click', loadHistory);

  function calculateDaysOverdue(returnDateStr, todayStr) {
    const ret = new Date(`${returnDateStr}T00:00:00`);
    const tod = new Date(`${todayStr}T00:00:00`);
    const diff = Math.floor((tod.getTime() - ret.getTime()) / 86400000);
    return diff > 0 ? diff : 0;
  }

  async function loadOverview() {
    try {
      const [stats, overdueData, reqData] = await Promise.all([
        api('GET', '/api/admin/dashboard-stats'),
        api('GET', '/api/admin/overdue'),
        api('GET', '/api/admin/requests')
      ]);

      document.getElementById('stat-pending').textContent = stats.pending;
      document.getElementById('stat-out').textContent = stats.currentlyOut;
      const overdueEl = document.getElementById('stat-overdue');
      overdueEl.textContent = stats.overdue;
      overdueEl.classList.toggle('danger', stats.overdue > 0);
      document.getElementById('stat-students').textContent = stats.totalStudents || 0;

      const overduePanel = document.getElementById('overdue-alert-panel');
      const overdueBody = document.getElementById('overdue-alert-body');
      const overdueList = overdueData.students || [];
      const today = overdueData.today || getLocalToday();

      if (overdueList.length > 0) {
        overduePanel.classList.remove('hidden');
        overdueBody.innerHTML = overdueList.map(s => {
          const days = calculateDaysOverdue(s.return_date, today);
          return `
            <tr>
              <td>${escapeHtml(s.name)}</td>
              <td>${escapeHtml(s.roll_number)}</td>
              <td>${escapeHtml(s.hostel)} - ${escapeHtml(s.room_number)}</td>
              <td>${escapeHtml(s.parent_mobile)}</td>
              <td>${escapeHtml(formatDate(s.return_date))}</td>
              <td><span class="badge badge-overdue">${days} day${days === 1 ? '' : 's'}</span></td>
              <td><button type="button" class="btn btn-primary btn-sm" data-mark-return="${s.request_id}">Mark Returned</button></td>
            </tr>
          `;
        }).join('');
      } else {
        overduePanel.classList.add('hidden');
        overdueBody.innerHTML = '';
      }

      const recent = (reqData.requests || []).slice(0, 10);
      const recentBody = document.getElementById('recent-activity-body');
      if (recent.length === 0) {
        recentBody.innerHTML = '<tr><td colspan="6" class="empty-state">No leave requests found.</td></tr>';
      } else {
        recentBody.innerHTML = recent.map(r => `
          <tr>
            <td>${escapeHtml(r.student_name)}</td>
            <td>${escapeHtml(r.roll_number)}</td>
            <td>${escapeHtml(r.destination)}</td>
            <td>${escapeHtml(formatDate(r.leave_date))}</td>
            <td>${escapeHtml(formatDate(r.return_date))}</td>
            <td><span class="badge badge-${escapeHtml(r.status)}">${escapeHtml(formatStatusLabel(r.status))}</span></td>
          </tr>
        `).join('');
      }
    } catch (err) {
      showToast(err.message || 'Failed to load overview.', 'error');
    }
  }

  async function loadPending() {
    if (!canApprove) return;
    try {
      const data = await api('GET', '/api/admin/requests?status=pending_approval');
      const list = data.requests || [];
      const body = document.getElementById('pending-body');

      if (list.length === 0) {
        body.innerHTML = '<tr><td colspan="8" class="empty-state">No requests waiting for approval.</td></tr>';
        return;
      }

      body.innerHTML = list.map(r => `
        <tr data-row-id="${r.id}">
          <td>${escapeHtml(r.student_name)}</td>
          <td>${escapeHtml(r.roll_number)}</td>
          <td>${escapeHtml(r.course)}</td>
          <td>${escapeHtml(r.destination)}</td>
          <td>${escapeHtml(formatDate(r.leave_date))}</td>
          <td>${escapeHtml(formatDate(r.return_date))}</td>
          <td>${escapeHtml(r.reason)}</td>
          <td>
            <div class="action-buttons">
              <button type="button" class="btn btn-success btn-sm" data-approve="${r.id}">Approve</button>
              <button type="button" class="btn btn-danger btn-sm" data-reject-toggle="${r.id}">Reject</button>
            </div>
            <div class="inline-reject-box hidden" data-reject-box="${r.id}">
              <input type="text" class="form-control" placeholder="Reason for rejection" data-reject-reason="${r.id}">
              <button type="button" class="btn btn-danger btn-sm" data-reject-confirm="${r.id}">Confirm</button>
            </div>
          </td>
        </tr>
      `).join('');
    } catch (err) {
      showToast(err.message || 'Failed to load pending approvals.', 'error');
    }
  }

  async function loadCurrentlyOut() {
    try {
      const data = await api('GET', '/api/admin/currently-out');
      const list = data.students || [];
      const today = data.today || getLocalToday();
      const body = document.getElementById('currently-out-body');

      if (list.length === 0) {
        body.innerHTML = '<tr><td colspan="7" class="empty-state">No students are currently out.</td></tr>';
        return;
      }

      body.innerHTML = list.map(s => {
        const isOverdue = s.return_date < today;
        const days = isOverdue ? calculateDaysOverdue(s.return_date, today) : 0;
        const statusBadge = isOverdue
          ? `<span class="badge badge-overdue">Overdue (${days}d)</span>`
          : '<span class="badge badge-ontime">On Time</span>';

        return `
          <tr>
            <td>${escapeHtml(s.name)}</td>
            <td>${escapeHtml(s.roll_number)}</td>
            <td>${escapeHtml(s.hostel)} / ${escapeHtml(s.room_number)}</td>
            <td>${escapeHtml(formatDateTime(s.exit_time))}</td>
            <td>${escapeHtml(formatDate(s.return_date))}</td>
            <td>${statusBadge}</td>
            <td><button type="button" class="btn btn-primary btn-sm" data-mark-return="${s.request_id}">Mark Returned</button></td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      showToast(err.message || 'Failed to load currently out list.', 'error');
    }
  }

  document.getElementById('quick-return-roll-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('quick-return-roll');
    const rollNumber = input.value.trim().toUpperCase();
    if (!rollNumber) return;

    try {
      const data = await api('POST', '/api/admin/mark-returned-by-roll', {
        rollNumber,
        returnMethod: 'id_card'
      });
      input.value = '';
      showToast(`${data.student.name} (${data.student.roll_number}) marked returned.`, 'success');
      loadCurrentlyOut();
      loadOverview();
    } catch (err) {
      showToast(err.message || 'Could not mark student returned.', 'error');
    }
  });

  // Leave History with filter, sort, pagination
  async function loadHistory() {
    try {
      const data = await api('GET', '/api/admin/leave-history');
      allHistory = data.history || [];
      historyPage = 1;
      renderHistory();
    } catch (err) {
      showToast(err.message || 'Failed to load leave history.', 'error');
    }
  }

  function getFilteredHistory() {
    const search = document.getElementById('history-search').value.trim().toLowerCase();
    const status = document.getElementById('history-status').value;
    const fromDate = document.getElementById('history-from').value;
    const toDate = document.getElementById('history-to').value;

    const filtered = allHistory.filter(item => {
      if (status && item.status !== status) return false;
      if (fromDate && item.leave_date < fromDate) return false;
      if (toDate && item.leave_date > toDate) return false;
      if (search) {
        const hay = `${item.student_name} ${item.roll_number} ${item.destination}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      const va = a[historySort.key] || '';
      const vb = b[historySort.key] || '';
      if (va < vb) return historySort.dir === 'asc' ? -1 : 1;
      if (va > vb) return historySort.dir === 'asc' ? 1 : -1;
      return 0;
    });

    return filtered;
  }

  function renderHistory() {
    const filtered = getFilteredHistory();
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (historyPage > totalPages) historyPage = totalPages;

    const start = (historyPage - 1) * PAGE_SIZE;
    const slice = filtered.slice(start, start + PAGE_SIZE);
    const body = document.getElementById('history-body');

    if (slice.length === 0) {
      body.innerHTML = '<tr><td colspan="7" class="empty-state">No matching records found.</td></tr>';
    } else {
      body.innerHTML = slice.map(r => `
        <tr>
          <td>${escapeHtml(r.student_name)}</td>
          <td>${escapeHtml(r.roll_number)}</td>
          <td>${escapeHtml(formatDate(r.leave_date))}</td>
          <td>${escapeHtml(formatDate(r.return_date))}</td>
          <td>${escapeHtml(r.exit_time ? formatDateTime(r.exit_time) : '-')}</td>
          <td>${escapeHtml(r.return_time ? formatDateTime(r.return_time) : '-')}</td>
          <td><span class="badge badge-${escapeHtml(r.status)}">${escapeHtml(formatStatusLabel(r.status))}</span></td>
        </tr>
      `).join('');
    }

    const showingStart = total === 0 ? 0 : start + 1;
    const showingEnd = Math.min(start + PAGE_SIZE, total);
    document.getElementById('history-page-info').textContent =
      `Showing ${showingStart}-${showingEnd} of ${total} (Page ${historyPage} of ${totalPages})`;
    document.getElementById('history-prev-btn').disabled = historyPage <= 1;
    document.getElementById('history-next-btn').disabled = historyPage >= totalPages;
  }

  ['history-search', 'history-status', 'history-from', 'history-to'].forEach(id => {
    document.getElementById(id).addEventListener('input', () => {
      historyPage = 1;
      renderHistory();
    });
  });

  document.getElementById('history-clear-filters').addEventListener('click', () => {
    document.getElementById('history-search').value = '';
    document.getElementById('history-status').value = '';
    document.getElementById('history-from').value = '';
    document.getElementById('history-to').value = '';
    historyPage = 1;
    renderHistory();
  });

  document.getElementById('history-prev-btn').addEventListener('click', () => {
    if (historyPage > 1) {
      historyPage -= 1;
      renderHistory();
    }
  });

  document.getElementById('history-next-btn').addEventListener('click', () => {
    historyPage += 1;
    renderHistory();
  });

  document.querySelectorAll('#section-history th.sortable').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (historySort.key === key) {
        historySort.dir = historySort.dir === 'asc' ? 'desc' : 'asc';
      } else {
        historySort.key = key;
        historySort.dir = 'asc';
      }
      renderHistory();
    });
  });

  // Manage Students
  const addStudentForm = document.getElementById('add-student-form');
  const addStudentError = document.getElementById('add-student-error');

  document.getElementById('toggle-add-student-btn').addEventListener('click', () => {
    addStudentForm.classList.toggle('hidden');
  });

  document.getElementById('cancel-add-student-btn').addEventListener('click', () => {
    addStudentForm.classList.add('hidden');
    addStudentForm.reset();
    addStudentError.classList.add('hidden');
  });

  async function loadStudents() {
    if (!canApprove) return;
    try {
      const data = await api('GET', '/api/admin/students');
      const list = data.students || [];
      const body = document.getElementById('students-body');

      if (list.length === 0) {
        body.innerHTML = '<tr><td colspan="6" class="empty-state">No students registered.</td></tr>';
        return;
      }

      body.innerHTML = list.map(s => `
        <tr>
          <td>${escapeHtml(s.name)}</td>
          <td>${escapeHtml(s.roll_number)}</td>
          <td>${escapeHtml(s.course)}</td>
          <td>${escapeHtml(s.hostel)}</td>
          <td>${escapeHtml(s.room_number)}</td>
          <td>****${escapeHtml(String(s.parent_mobile || '').slice(-4))}</td>
        </tr>
      `).join('');
    } catch (err) {
      showToast(err.message || 'Failed to load students.', 'error');
    }
  }

  addStudentForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    addStudentError.classList.add('hidden');

    const payload = {
      name: document.getElementById('stu-name').value.trim(),
      rollNumber: document.getElementById('stu-roll').value.trim().toUpperCase(),
      password: document.getElementById('stu-password').value,
      course: document.getElementById('stu-course').value.trim(),
      hostel: document.getElementById('stu-hostel').value.trim(),
      roomNumber: document.getElementById('stu-room').value.trim(),
      parentMobile: document.getElementById('stu-parent').value.trim()
    };

    const submitBtn = document.getElementById('add-student-submit');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Saving...';

    try {
      await api('POST', '/api/admin/students', payload);
      addStudentForm.reset();
      addStudentForm.classList.add('hidden');
      showToast('Student added successfully.', 'success');
      await loadStudents();
    } catch (err) {
      addStudentError.textContent = err.message || 'Could not add student.';
      addStudentError.classList.remove('hidden');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Save Student';
    }
  });

  // Settings
  const settingBtn = document.getElementById('toggle-approval-setting-btn');

  async function loadSettings() {
    if (!canApprove) return;
    try {
      const data = await api('GET', '/api/admin/settings');
      requireWardenApproval = Boolean(data.requireWardenApproval);
      renderSettingBtn();
    } catch (err) {
      showToast(err.message || 'Failed to load settings.', 'error');
    }
  }

  function renderSettingBtn() {
    settingBtn.textContent = requireWardenApproval ? 'Enabled (Click to Disable)' : 'Disabled (Click to Enable)';
    settingBtn.className = requireWardenApproval ? 'btn btn-primary' : 'btn btn-secondary';
  }

  settingBtn.addEventListener('click', async () => {
    settingBtn.disabled = true;
    try {
      const data = await api('PUT', '/api/admin/settings', {
        requireWardenApproval: !requireWardenApproval
      });
      requireWardenApproval = Boolean(data.requireWardenApproval);
      renderSettingBtn();
      showToast(
        requireWardenApproval
          ? 'Warden approval is now required after parent OTP.'
          : 'Requests will now approve automatically after parent OTP.',
        'success'
      );
    } catch (err) {
      showToast(err.message || 'Could not update setting.', 'error');
    } finally {
      settingBtn.disabled = false;
    }
  });

  // Delegated row actions
  document.addEventListener('click', async (e) => {
    const approveBtn = e.target.closest('button[data-approve]');
    if (approveBtn) {
      const id = approveBtn.dataset.approve;
      approveBtn.disabled = true;
      try {
        await api('POST', `/api/admin/approve/${id}`);
        showToast('Leave request approved.', 'success');
        const row = approveBtn.closest('tr');
        if (row) row.remove();
        loadOverview();
      } catch (err) {
        showToast(err.message || 'Could not approve request.', 'error');
        approveBtn.disabled = false;
      }
      return;
    }

    const rejectToggle = e.target.closest('button[data-reject-toggle]');
    if (rejectToggle) {
      const id = rejectToggle.dataset.rejectToggle;
      const box = document.querySelector(`[data-reject-box="${id}"]`);
      if (box) box.classList.toggle('hidden');
      return;
    }

    const rejectConfirm = e.target.closest('button[data-reject-confirm]');
    if (rejectConfirm) {
      const id = rejectConfirm.dataset.rejectConfirm;
      const input = document.querySelector(`[data-reject-reason="${id}"]`);
      const reason = input ? input.value.trim() : '';
      rejectConfirm.disabled = true;
      try {
        await api('POST', `/api/admin/reject/${id}`, { reason });
        showToast('Leave request rejected.', 'info');
        const row = rejectConfirm.closest('tr');
        if (row) row.remove();
        loadOverview();
      } catch (err) {
        showToast(err.message || 'Could not reject request.', 'error');
        rejectConfirm.disabled = false;
      }
      return;
    }

    const returnBtn = e.target.closest('button[data-mark-return]');
    if (returnBtn) {
      const id = returnBtn.dataset.markReturn;
      returnBtn.disabled = true;
      try {
        await api('POST', `/api/admin/mark-returned/${id}`, { returnMethod: 'dashboard' });
        showToast('Student marked as returned.', 'success');
        await Promise.all([loadCurrentlyOut(), loadOverview()]);
      } catch (err) {
        showToast(err.message || 'Could not mark returned.', 'error');
        returnBtn.disabled = false;
      }
    }
  });

  // Auto-refresh Currently Out every 30 seconds
  setInterval(() => {
    if (!sections['currently-out'].classList.contains('hidden')) {
      loadCurrentlyOut();
    }
  }, 30000);

  loadOverview();
})();
