(function () {
  let activeTab = 'student';

  const tabBtns = document.querySelectorAll('.tab-btn');
  const identifierLabel = document.getElementById('identifier-label');
  const identifierInput = document.getElementById('identifier');
  const passwordInput = document.getElementById('password');
  const loginForm = document.getElementById('login-form');
  const loginError = document.getElementById('login-error');
  const submitBtn = document.getElementById('login-submit');

  // Redirect if already authenticated
  const existingToken = getToken();
  const existingType = getLoginType();
  const existingUser = getUser();
  if (existingToken && existingUser) {
    if (existingType === 'student') {
      window.location.href = '/student';
      return;
    }
    if (existingType === 'admin') {
      window.location.href = existingUser.role === 'security' ? '/gate' : '/admin';
      return;
    }
  }

  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.tab;
      tabBtns.forEach(b => {
        const isSelected = b.dataset.tab === activeTab;
        b.classList.toggle('active', isSelected);
        b.setAttribute('aria-selected', String(isSelected));
      });

      if (activeTab === 'student') {
        identifierLabel.textContent = 'Roll Number';
        identifierInput.placeholder = 'e.g. CS2024001';
      } else {
        identifierLabel.textContent = 'Username';
        identifierInput.placeholder = 'e.g. admin, warden1, guard1';
      }

      loginError.classList.add('hidden');
      identifierInput.focus();
    });
  });

  // Check URL query parameters for preselected role (e.g. /login?role=admin)
  const urlParams = new URLSearchParams(window.location.search);
  const requestedRole = urlParams.get('role');
  if (requestedRole === 'admin' || requestedRole === 'security') {
    const adminBtn = document.querySelector('.tab-btn[data-tab="admin"]');
    if (adminBtn) adminBtn.click();
  } else if (requestedRole === 'student') {
    const studentBtn = document.querySelector('.tab-btn[data-tab="student"]');
    if (studentBtn) studentBtn.click();
  }

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginError.classList.add('hidden');

    const identifier = identifierInput.value.trim();
    const password = passwordInput.value;

    if (!identifier || !password) {
      loginError.textContent = 'Please enter both credentials.';
      loginError.classList.remove('hidden');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="spinner"></span> Signing in...';

    try {
      const data = await api('POST', '/api/auth/login', {
        identifier,
        password,
        loginType: activeTab
      });

      setToken(data.token);
      setUser(data.user, data.loginType);

      if (data.loginType === 'student') {
        window.location.href = '/student';
      } else if (data.user.role === 'security') {
        window.location.href = '/gate';
      } else {
        window.location.href = '/admin';
      }
    } catch (err) {
      loginError.textContent = err.message || 'Login failed.';
      loginError.classList.remove('hidden');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Login';
    }
  });
})();
