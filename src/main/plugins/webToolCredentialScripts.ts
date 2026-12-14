// 运行在隔离执行世界（isolated world）中的登录表单识别、自动填充与提交监听脚本。
// 页面自身的脚本完全无法访问隔离世界中的任何变量或凭据。

export const WEB_TOOL_ISOLATED_WORLD_ID = 9001

const FIND_LOGIN_INPUTS_HELPER = `
function __mvIsVisible(el) {
  if (!el || el.disabled || el.readOnly) return false;
  const style = window.getComputedStyle(el);
  if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 4 && rect.height > 4;
}
function __mvLooksLikeCaptcha(el) {
  const hint = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.autocomplete].filter(Boolean).join(' ');
  return /captcha|verify|vcode|smscode|otp|totp|验证|校验|动态码|短信/i.test(hint);
}
function __mvUserScore(el) {
  const type = (el.type || 'text').toLowerCase();
  if (!['text', 'email', 'tel', 'search', ''].includes(type)) return -1;
  if (__mvLooksLikeCaptcha(el)) return -1;
  const ac = (el.autocomplete || '').toLowerCase();
  if (ac === 'username' || ac === 'email') return 100;
  const hint = [el.name, el.id, el.placeholder, el.getAttribute('aria-label')].filter(Boolean).join(' ');
  if (/user|account|login|email|mail|phone|mobile|tel|uid|emp|member|账号|帐号|用户名|用户|手机|邮箱|工号|登录名/i.test(hint)) return 60;
  if (type === 'email' || type === 'tel') return 40;
  return 10;
}
function __mvCollectDocs() {
  const docs = [document];
  try {
    const frames = document.querySelectorAll('iframe');
    for (const frame of frames) {
      try {
        if (frame.contentDocument && frame.contentWindow) {
          docs.push(frame.contentDocument);
        }
      } catch {
        // Cross-origin iframe: skip safely
      }
    }
  } catch {
    // ignore
  }
  return docs;
}
function __mvFindLoginInputsInDoc(doc) {
  const win = doc.defaultView || window;
  const isVis = (el) => {
    if (!el || el.disabled || el.readOnly) return false;
    const style = win.getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 4 && rect.height > 4;
  };
  const allPwds = Array.from(doc.querySelectorAll('input[type="password"], input[autocomplete="current-password"]'))
    .filter(isVis);
  if (allPwds.length === 0) return { userEl: null, pwdEl: null, doc };
  const pwdEl = allPwds.find((el) => Boolean(el.value)) || allPwds[0];
  const scope = pwdEl.form || pwdEl.closest('[role="form"], form, section, main') || doc;
  const allInputs = Array.from(scope.querySelectorAll('input')).filter(isVis);
  const pwdIdx = allInputs.indexOf(pwdEl);
  const before = pwdIdx >= 0 ? allInputs.slice(0, pwdIdx) : allInputs;
  let best = null;
  let bestScore = -1;
  for (let i = before.length - 1; i >= 0; i--) {
    const el = before[i];
    if (el === pwdEl) continue;
    const score = __mvUserScore(el);
    if (score < 0) continue;
    const weighted = score + (i / Math.max(1, before.length)) * 5;
    if (weighted > bestScore) {
      bestScore = weighted;
      best = el;
    }
  }
  return { userEl: best, pwdEl, doc };
}
function __mvFindLoginInputs() {
  for (const doc of __mvCollectDocs()) {
    const found = __mvFindLoginInputsInDoc(doc);
    if (found.pwdEl) return found;
  }
  return { userEl: null, pwdEl: null, doc: document };
}
`

export function buildInstallCredentialWatcherScript(): string {
  return `(() => {
    if (globalThis.__mvCredWatcherInstalled) return true;
    globalThis.__mvCredWatcherInstalled = true;
    ${FIND_LOGIN_INPUTS_HELPER}
    const state = (globalThis.__mvCredState = {
      username: '',
      password: '',
      submitted: false,
      updatedAt: 0
    });
    function snapshot(markSubmitted) {
      const { userEl, pwdEl } = __mvFindLoginInputs();
      if (!pwdEl) return;
      const pwd = typeof pwdEl.value === 'string' ? pwdEl.value : '';
      const user = userEl && typeof userEl.value === 'string' ? userEl.value.trim() : '';
      if (pwd) {
        state.password = pwd;
        if (user) state.username = user;
        state.updatedAt = Date.now();
        if (markSubmitted && state.username && state.password) {
          state.submitted = true;
        }
      }
    }
    function bindDoc(doc) {
      if (!doc || doc.__mvCredBound) return;
      doc.__mvCredBound = true;
      doc.addEventListener('input', () => snapshot(false), true);
      doc.addEventListener('change', () => snapshot(false), true);
      doc.addEventListener('submit', () => snapshot(true), true);
      doc.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') snapshot(true);
      }, true);
      doc.addEventListener('click', (e) => {
        const target = e.target && e.target.closest ? e.target.closest('button, input[type="submit"], input[type="button"], [role="button"], a') : null;
        if (target) snapshot(true);
      }, true);
    }
    for (const doc of __mvCollectDocs()) bindDoc(doc);
    return true;
  })();`
}

export function buildConsumeSubmittedCredentialScript(): string {
  return `(() => {
    const state = globalThis.__mvCredState;
    if (!state || !state.submitted || !state.username || !state.password) return null;
    const res = { username: state.username, password: state.password };
    state.submitted = false;
    return res;
  })();`
}

export function buildReadLiveCredentialScript(): string {
  return `(() => {
    ${FIND_LOGIN_INPUTS_HELPER}
    const { userEl, pwdEl } = __mvFindLoginInputs();
    const liveUser = userEl && typeof userEl.value === 'string' ? userEl.value.trim() : '';
    const livePwd = pwdEl && typeof pwdEl.value === 'string' ? pwdEl.value : '';
    if (liveUser || livePwd) {
      return { username: liveUser, password: livePwd };
    }
    const state = globalThis.__mvCredState;
    if (state && Date.now() - (state.updatedAt || 0) <= 20000 && (state.username || state.password)) {
      return { username: state.username || '', password: state.password || '' };
    }
    return { username: '', password: '' };
  })();`
}

export function buildFillCredentialScript(
  username: string,
  password: string,
  onlyIfEmpty: boolean
): string {
  const userJson = JSON.stringify(username)
  const pwdJson = JSON.stringify(password)
  const onlyEmptyJson = JSON.stringify(Boolean(onlyIfEmpty))
  return `(() => {
    ${FIND_LOGIN_INPUTS_HELPER}
    const username = ${userJson};
    const password = ${pwdJson};
    const onlyIfEmpty = ${onlyEmptyJson};
    const { userEl, pwdEl, doc } = __mvFindLoginInputs();
    if (!pwdEl) return { filled: false, reason: 'no-password-field' };
    if (onlyIfEmpty && pwdEl.value) return { filled: false, reason: 'already-filled' };
    const win = (doc && doc.defaultView) || window;
    const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')?.set;
    function setVal(el, val) {
      if (!el) return;
      if (setter) setter.call(el, val);
      else el.value = val;
      el.dispatchEvent(new win.Event('input', { bubbles: true }));
      el.dispatchEvent(new win.Event('change', { bubbles: true }));
    }
    let filledUsername = false;
    if (userEl && username) {
      setVal(userEl, username);
      filledUsername = true;
    }
    setVal(pwdEl, password);
    if (globalThis.__mvCredState) {
      globalThis.__mvCredState.username = username;
      globalThis.__mvCredState.password = password;
      globalThis.__mvCredState.submitted = false;
      globalThis.__mvCredState.updatedAt = Date.now();
    }
    return { filled: true, filledUsername, filledPassword: true };
  })();`
}
