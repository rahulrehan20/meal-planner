(() => {
  const form = document.querySelector('#unlockForm');
  const input = document.querySelector('#mpin');
  const button = document.querySelector('#unlockButton');
  const message = document.querySelector('#unlockMessage');
  let lockedUntil = 0;
  let submitting = false;
  let ready = false;
  let checking = false;

  function renderLock() {
    const remaining = Math.max(0, Math.ceil((lockedUntil - Date.now()) / 1000));
    input.disabled = remaining > 0 || submitting;
    button.disabled = !ready || remaining > 0 || submitting;
    button.textContent = submitting ? 'Unlocking…' : ready ? 'Unlock planner' : 'Checking access…';
    if (remaining) {
      const minutes = Math.floor(remaining / 60);
      const seconds = String(remaining % 60).padStart(2, '0');
      message.textContent = `Too many attempts. Try again in ${minutes}:${seconds}.`;
    } else if (lockedUntil) {
      lockedUntil = 0;
      message.textContent = '';
      void checkStatus();
    }
  }

  async function checkStatus() {
    if (checking || submitting) return;
    checking = true;
    try {
      const response = await fetch('auth.php', { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok) throw new Error('Could not check access. Please reload to try again.');
      const result = await response.json();
      if (result.authenticated) {
        window.location.replace('./');
        return;
      }
      ready = true;
      lockedUntil = result.retryAfter > 0 ? Date.now() + result.retryAfter * 1000 : 0;
      message.textContent = result.attemptsRemaining < 3 && !result.retryAfter
        ? `${result.attemptsRemaining} attempt${result.attemptsRemaining === 1 ? '' : 's'} remaining.` : '';
    } catch (error) {
      message.textContent = error.message || 'Could not check access. Please reload.';
    } finally {
      checking = false;
      renderLock();
    }
  }

  input.addEventListener('input', () => {
    input.value = input.value.replace(/[^0-9]/g, '').slice(0, 4);
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!ready || submitting || lockedUntil > Date.now() || !form.reportValidity()) return;
    submitting = true;
    const pin = input.value;
    input.value = '';
    renderLock();
    try {
      const response = await fetch('auth.php', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login', pin }),
      });
      const result = await response.json();
      if (response.ok && result.authenticated) {
        window.location.replace('./');
        return;
      }
      if (result.retryAfter > 0) lockedUntil = Date.now() + result.retryAfter * 1000;
      message.textContent = result.error || 'Could not unlock. Please try again.';
      if (response.status === 401) {
        message.textContent += ` ${result.attemptsRemaining} attempt${result.attemptsRemaining === 1 ? '' : 's'} remaining.`;
      }
    } catch {
      message.textContent = 'Could not connect. Check your connection and try again.';
    } finally {
      submitting = false;
      renderLock();
      if (!input.disabled) input.focus();
    }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void checkStatus(); });
  setInterval(renderLock, 1000);
  void checkStatus();
})();
