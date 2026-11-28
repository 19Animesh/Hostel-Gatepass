(function () {
  const token = getToken();
  const loginType = getLoginType();
  const user = getUser();

  if (!token || loginType !== 'admin' || !user) {
    window.location.href = '/login';
    return;
  }

  document.getElementById('topbar-gate-info').textContent = `${user.name} (${user.role.replace('_', ' ')})`;
  document.getElementById('logout-btn').addEventListener('click', logout);

  const OFFLINE_CACHE_KEY = 'gatepass_offline_cache';
  const OFFLINE_QUEUE_KEY = 'gatepass_offline_queue';

  const qrTokenInput = document.getElementById('qr-token-input');
  const manualCodeInput = document.getElementById('manual-code-input');
  const verifyExitBtn = document.getElementById('verify-exit-btn');
  const scanError = document.getElementById('scan-error');
  const scanStatusBadge = document.getElementById('scan-status-badge');

  const resultEmpty = document.getElementById('result-empty');
  const resultCard = document.getElementById('result-card');

  const networkStatusText = document.getElementById('network-status-text');
  const offlineCacheInfo = document.getElementById('offline-cache-info');
  const syncOfflineBtn = document.getElementById('sync-offline-btn');

  let currentlyOutList = [];
  let cameraStream = null;
  let cameraScanTimer = null;

  function setScanStatus(label, badgeClass) {
    scanStatusBadge.textContent = label;
    scanStatusBadge.className = `badge ${badgeClass}`;
  }

  function updateNetworkIndicator() {
    const online = navigator.onLine;
    networkStatusText.textContent = online ? 'Online' : 'Offline (Fallback Mode Active)';
    networkStatusText.className = online ? 'text-success' : 'text-danger';
  }

  function getOfflineCache() {
    try {
      return JSON.parse(localStorage.getItem(OFFLINE_CACHE_KEY) || '{"passes":[]}');
    } catch {
      return { passes: [] };
    }
  }

  function getOfflineQueue() {
    try {
      return JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || '[]');
    } catch {
      return [];
    }
  }

  function saveOfflineQueue(q) {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(q));
    updateQueueButton();
  }

  function updateQueueButton() {
    const q = getOfflineQueue();
    if (q.length > 0) {
      syncOfflineBtn.textContent = `Sync Pending Exits (${q.length})`;
      syncOfflineBtn.classList.remove('hidden');
    } else {
      syncOfflineBtn.classList.add('hidden');
    }
  }

  async function refreshOfflineCache() {
    try {
      const data = await api('GET', '/api/admin/gate-offline-cache');
      localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(data));
      offlineCacheInfo.textContent = ` | Cached ${data.passes.length} active pass(es) for offline fallback`;
    } catch {
      const cached = getOfflineCache();
      offlineCacheInfo.textContent = ` | Cached ${cached.passes.length} pass(es) locally`;
    }
  }

  async function syncOfflineQueue() {
    const queue = getOfflineQueue();
    if (queue.length === 0) return;

    const remaining = [];
    let syncedCount = 0;

    for (const item of queue) {
      try {
        await api('POST', '/api/admin/scan', {
          manualCode: item.manualCode,
          offlineExitTime: item.exitTime
        });
        syncedCount += 1;
      } catch (err) {
        if (err.status && err.status >= 400 && err.status < 500) {
          showToast(`Offline code ${item.manualCode}: ${err.message}`, 'warning');
        } else {
          remaining.push(item);
        }
      }
    }

    saveOfflineQueue(remaining);
    if (syncedCount > 0) {
      showToast(`Synced ${syncedCount} offline exit record(s).`, 'success');
      loadCurrentlyOut();
      refreshOfflineCache();
    }
  }

  function showVerificationResult(student, exitTime, methodLabel) {
    resultEmpty.classList.add('hidden');
    resultCard.classList.remove('hidden');

    document.getElementById('res-photo').src = student.photo_path || '/uploads/default-avatar.svg';
    document.getElementById('res-name').textContent = student.name;
    document.getElementById('res-exit-recorded').textContent =
      `Exit recorded at ${formatDateTime(exitTime)} (${methodLabel})`;
    document.getElementById('res-roll').textContent = student.roll_number;
    document.getElementById('res-course').textContent = student.course;
    document.getElementById('res-hostel').textContent = `${student.hostel}, Room ${student.room_number}`;
    document.getElementById('res-destination').textContent = student.destination;
    document.getElementById('res-leave-date').textContent = formatDate(student.leave_date);
    document.getElementById('res-return-date').textContent = formatDate(student.return_date);
    document.getElementById('res-reason').textContent = student.reason;
  }

  function verifyManualCodeOffline(manualCode) {
    const cache = getOfflineCache();
    const match = (cache.passes || []).find(
      p => String(p.manual_code).toUpperCase() === manualCode && new Date(p.expires_at) > new Date()
    );
    if (!match) {
      throw new Error('Offline verification failed: code not found in cached active passes or expired.');
    }

    const queue = getOfflineQueue();
    if (queue.some(q => q.manualCode === manualCode)) {
      throw new Error('This manual code has already been used offline.');
    }

    const exitTime = new Date().toISOString();
    queue.push({ manualCode, exitTime });
    saveOfflineQueue(queue);

    // Mark as consumed in local cache
    cache.passes = cache.passes.filter(p => String(p.manual_code).toUpperCase() !== manualCode);
    localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(cache));

    return { student: match, exitTime };
  }

  async function submitVerification() {
    scanError.classList.add('hidden');
    const qrToken = qrTokenInput.value.trim();
    const manualCode = manualCodeInput.value.trim().toUpperCase();

    if (!qrToken && !manualCode) {
      scanError.textContent = 'Enter or scan a QR token or a 6-character manual code.';
      scanError.classList.remove('hidden');
      setScanStatus('Error', 'badge-rejected');
      return;
    }

    verifyExitBtn.disabled = true;
    verifyExitBtn.innerHTML = '<span class="spinner"></span> Verifying...';
    setScanStatus('Scanning', 'badge-pending_approval');

    try {
      const payload = qrToken ? { token: qrToken } : { manualCode };
      const data = await api('POST', '/api/admin/scan', payload);

      qrTokenInput.value = '';
      manualCodeInput.value = '';
      setScanStatus('Verified', 'badge-active');
      showVerificationResult(data.student, data.exitTime, data.exitMethod === 'qr' ? 'QR Scan' : 'Manual Code');
      showToast('Exit recorded successfully.', 'success');
      loadCurrentlyOut();
      refreshOfflineCache();
    } catch (err) {
      // If network failed and a manual code was provided, try offline fallback cache
      if (!err.status && manualCode) {
        try {
          const offlineRes = verifyManualCodeOffline(manualCode);
          manualCodeInput.value = '';
          setScanStatus('Verified Offline', 'badge-active');
          showVerificationResult(offlineRes.student, offlineRes.exitTime, 'Offline Manual Code - Queued for Sync');
          showToast('Verified offline. Exit queued to sync when internet returns.', 'warning');
          return;
        } catch (offlineErr) {
          scanError.textContent = offlineErr.message;
          scanError.classList.remove('hidden');
          setScanStatus('Error', 'badge-rejected');
          return;
        }
      }

      scanError.textContent = err.message || 'Verification failed.';
      scanError.classList.remove('hidden');
      setScanStatus('Error', 'badge-rejected');
    } finally {
      verifyExitBtn.disabled = false;
      verifyExitBtn.textContent = 'Verify & Record Exit';
    }
  }

  verifyExitBtn.addEventListener('click', submitVerification);

  qrTokenInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitVerification();
    }
  });

  manualCodeInput.addEventListener('input', () => {
    manualCodeInput.value = manualCodeInput.value.toUpperCase();
  });

  manualCodeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitVerification();
    }
  });

  document.getElementById('clear-result-btn').addEventListener('click', () => {
    resultCard.classList.add('hidden');
    resultEmpty.classList.remove('hidden');
    setScanStatus('Idle', 'badge-pending_otp');
  });

  // Camera QR scanning using browser BarcodeDetector when available
  const toggleCameraBtn = document.getElementById('toggle-camera-btn');
  const cameraBox = document.getElementById('camera-box');
  const cameraVideo = document.getElementById('camera-video');

  function stopCamera() {
    clearInterval(cameraScanTimer);
    cameraScanTimer = null;
    if (cameraStream) {
      cameraStream.getTracks().forEach(t => t.stop());
      cameraStream = null;
    }
    cameraBox.classList.add('hidden');
    toggleCameraBtn.textContent = 'Start Camera Scan';
  }

  toggleCameraBtn.addEventListener('click', async () => {
    if (cameraStream) {
      stopCamera();
      return;
    }

    if (!('BarcodeDetector' in window)) {
      showToast('Camera QR detection is not supported in this browser. Paste the token or use Manual Code.', 'warning');
      return;
    }

    try {
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      cameraVideo.srcObject = cameraStream;
      await cameraVideo.play();
      cameraBox.classList.remove('hidden');
      toggleCameraBtn.textContent = 'Stop Camera';

      cameraScanTimer = setInterval(async () => {
        if (!cameraStream || cameraVideo.readyState < 2) return;
        try {
          const barcodes = await detector.detect(cameraVideo);
          if (barcodes.length > 0 && barcodes[0].rawValue) {
            qrTokenInput.value = barcodes[0].rawValue.trim();
            stopCamera();
            submitVerification();
          }
        } catch {
          // Ignore single-frame detection errors
        }
      }, 350);
    } catch (err) {
      stopCamera();
      showToast('Could not access camera: ' + (err.message || 'permission denied'), 'error');
    }
  });

  // QR Image upload decoding
  document.getElementById('qr-file-input').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    if (!('BarcodeDetector' in window)) {
      showToast('Image QR decoding is not supported in this browser. Use Manual Code instead.', 'warning');
      e.target.value = '';
      return;
    }

    try {
      const bitmap = await createImageBitmap(file);
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      const barcodes = await detector.detect(bitmap);
      if (barcodes.length > 0 && barcodes[0].rawValue) {
        qrTokenInput.value = barcodes[0].rawValue.trim();
        await submitVerification();
      } else {
        showToast('No QR code found in the selected image.', 'error');
      }
    } catch (err) {
      showToast('Could not decode QR image.', 'error');
    } finally {
      e.target.value = '';
    }
  });

  // Currently Out + Re-entry
  async function loadCurrentlyOut() {
    try {
      const data = await api('GET', '/api/admin/currently-out');
      currentlyOutList = data.students || [];
      renderCurrentlyOut();
    } catch {
      // Keep existing list if offline
    }
  }

  function renderCurrentlyOut() {
    const q = document.getElementById('out-search-input').value.trim().toLowerCase();
    const filtered = currentlyOutList.filter(s => {
      if (!q) return true;
      return s.name.toLowerCase().includes(q) || s.roll_number.toLowerCase().includes(q);
    });

    const body = document.getElementById('gate-out-body');
    if (filtered.length === 0) {
      body.innerHTML = '<tr><td colspan="6" class="empty-state">No matching students currently out.</td></tr>';
      return;
    }

    body.innerHTML = filtered.map(s => `
      <tr>
        <td>${escapeHtml(s.name)}</td>
        <td>${escapeHtml(s.roll_number)}</td>
        <td>${escapeHtml(s.hostel)} / ${escapeHtml(s.room_number)}</td>
        <td>${escapeHtml(formatDateTime(s.exit_time))}</td>
        <td>${escapeHtml(formatDate(s.return_date))}</td>
        <td><button type="button" class="btn btn-success btn-sm" data-mark-return="${s.request_id}">Mark Returned</button></td>
      </tr>
    `).join('');
  }

  document.getElementById('out-search-input').addEventListener('input', renderCurrentlyOut);
  document.getElementById('refresh-out-btn').addEventListener('click', loadCurrentlyOut);

  document.getElementById('id-return-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('id-card-roll-input');
    const rollNumber = input.value.trim().toUpperCase();
    if (!rollNumber) return;

    const btn = document.getElementById('id-return-btn');
    btn.disabled = true;
    try {
      const data = await api('POST', '/api/admin/mark-returned-by-roll', {
        rollNumber,
        returnMethod: 'id_card'
      });
      input.value = '';
      showToast(`Return recorded for ${data.student.name} (${data.student.roll_number}).`, 'success');
      loadCurrentlyOut();
    } catch (err) {
      showToast(err.message || 'Could not record return.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-mark-return]');
    if (!btn) return;
    const id = btn.dataset.markReturn;
    btn.disabled = true;
    try {
      await api('POST', `/api/admin/mark-returned/${id}`, { returnMethod: 'dashboard' });
      showToast('Student marked as returned.', 'success');
      loadCurrentlyOut();
    } catch (err) {
      showToast(err.message || 'Could not mark returned.', 'error');
      btn.disabled = false;
    }
  });

  document.getElementById('refresh-cache-btn').addEventListener('click', refreshOfflineCache);
  syncOfflineBtn.addEventListener('click', syncOfflineQueue);

  window.addEventListener('online', () => {
    updateNetworkIndicator();
    syncOfflineQueue();
  });
  window.addEventListener('offline', updateNetworkIndicator);

  // Init
  updateNetworkIndicator();
  updateQueueButton();
  refreshOfflineCache();
  loadCurrentlyOut();
  if (navigator.onLine) syncOfflineQueue();
})();
