// 运行在隔离执行世界（isolated world）中的登录表单识别、自动填充与提交监听脚本。
// 页面自身的脚本完全无法访问隔离世界中的任何变量或凭据。

export const WEB_TOOL_ISOLATED_WORLD_ID = 9001

const FIND_LOGIN_INPUTS_HELPER = `
function __mvIsClippedToZero(el, doc, win) {
  let parent = el ? el.parentElement : null;
  while (parent && parent !== doc.body && parent !== doc.documentElement) {
    try {
      const style = win.getComputedStyle(parent);
      if (style && (style.overflow === 'hidden' || style.overflowY === 'hidden' || style.overflowX === 'hidden' || style.overflow === 'clip')) {
        const pr = parent.getBoundingClientRect();
        if (pr.width < 12 || pr.height < 12) return true;
      }
    } catch {
      // ignore
    }
    parent = parent.parentElement;
  }
  return false;
}
function __mvIsInputVisible(el, doc, win, allowReadOnly) {
  if (!el || el.disabled) return false;
  if (!allowReadOnly && el.readOnly) return false;
  if (typeof el.checkVisibility === 'function') {
    try {
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    } catch {
      // fall through
    }
  }
  const style = win.getComputedStyle(el);
  if (!style || style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity || '1') <= 0.01) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 12) return false;
  const vw = win.innerWidth || 0;
  const vh = win.innerHeight || 0;
  if (vw > 0 && vh > 0) {
    // Reject off-screen anti-autofill decoy inputs (e.g. left: -9999px)
    if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= vw || rect.top >= vh) return false;
  }
  if (__mvIsClippedToZero(el, doc, win)) return false;
  return true;
}
function __mvCollectInputsDeep(root) {
  const out = [];
  if (!root) return out;
  const stack = [root];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) continue;
    if (cur.nodeType === 1) {
      if (cur.tagName === 'INPUT') {
        out.push(cur);
        continue;
      }
      if (cur.shadowRoot) {
        stack.push(cur.shadowRoot);
      }
    }
    const children = cur.children;
    if (children && children.length > 0) {
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push(children[i]);
      }
    }
  }
  return out;
}
function __mvLooksLikeCaptcha(el) {
  const hint = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.autocomplete].filter(Boolean).join(' ');
  return /captcha|verify|vcode|smscode|otp|totp|验证|校验|动态码|短信/i.test(hint);
}
function __mvLooksLikePasswordText(el) {
  const type = (el.type || 'text').toLowerCase();
  if (type === 'password') return true;
  const ac = (el.autocomplete || '').toLowerCase();
  if (ac === 'current-password') return true;
  if (type !== 'text') return false;
  if (__mvLooksLikeCaptcha(el)) return false;
  const hint = [el.name, el.id, el.placeholder, el.getAttribute('aria-label')].filter(Boolean).join(' ');
  return /(^|[^a-z])(password|passwd|pwd)([^a-z]|$)|登录密码|输入密码|密码/i.test(hint);
}
function __mvUserScore(el) {
  const type = (el.type || 'text').toLowerCase();
  if (!['text', 'email', 'tel', 'search', ''].includes(type)) return -1;
  if (__mvLooksLikeCaptcha(el) || __mvLooksLikePasswordText(el)) return -1;
  const ac = (el.autocomplete || '').toLowerCase();
  if (ac === 'username' || ac === 'email') return 100;
  const hint = [el.name, el.id, el.placeholder, el.getAttribute('aria-label')].filter(Boolean).join(' ');
  if (/user|account|login|email|mail|phone|mobile|tel|uid|emp|member|账号|帐号|用户名|用户|手机|邮箱|工号|登录名/i.test(hint)) return 60;
  if (type === 'email' || type === 'tel') return 40;
  return 10;
}
function __mvCollectDocs() {
  const docs = [];
  const seen = new Set();
  const stack = [document];
  while (stack.length > 0 && docs.length < 32) {
    const doc = stack.pop();
    if (!doc || seen.has(doc)) continue;
    seen.add(doc);
    docs.push(doc);
    try {
      const frames = doc.querySelectorAll('iframe');
      for (const frame of frames) {
        try {
          if (frame.contentDocument && frame.contentWindow) {
            stack.push(frame.contentDocument);
          }
        } catch {
          // Cross-origin iframe: skip safely
        }
      }
    } catch {
      // ignore
    }
  }
  return docs;
}
function __mvPickBestPwd(candidates) {
  if (candidates.length === 0) return null;
  const scored = candidates.map((el, idx) => {
    let score = 0;
    if ((el.type || '').toLowerCase() === 'password') score += 50;
    if ((el.autocomplete || '').toLowerCase() === 'current-password') score += 20;
    if (el.value) score += 15;
    if (!el.readOnly) score += 10;
    if (el.tabIndex < 0) score -= 40;
    const rect = el.getBoundingClientRect();
    if (rect.width >= 100 && rect.height >= 24) score += 10;
    return { el, score, idx };
  });
  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored[0].el;
}
function __mvFindLoginInputsInDoc(doc) {
  const win = doc.defaultView || window;
  const allDocInputs = __mvCollectInputsDeep(doc.body || doc.documentElement);
  let pwdCandidates = allDocInputs.filter(
    (el) => ((el.type || '').toLowerCase() === 'password' || (el.autocomplete || '').toLowerCase() === 'current-password') &&
      __mvIsInputVisible(el, doc, win, false)
  );
  // Fallback 1: support anti-autofill password inputs that stay readonly until focus
  if (pwdCandidates.length === 0) {
    pwdCandidates = allDocInputs.filter(
      (el) => ((el.type || '').toLowerCase() === 'password' || (el.autocomplete || '').toLowerCase() === 'current-password') &&
        __mvIsInputVisible(el, doc, win, true)
    );
  }
  // Fallback 2: password input toggled to type="text" (show-password active)
  if (pwdCandidates.length === 0) {
    pwdCandidates = allDocInputs.filter(
      (el) => __mvLooksLikePasswordText(el) && __mvIsInputVisible(el, doc, win, true)
    );
  }
  const pwdEl = __mvPickBestPwd(pwdCandidates);
  if (!pwdEl) return { userEl: null, pwdEl: null, doc };
  const scope =
    pwdEl.form ||
    (pwdEl.closest && pwdEl.closest('[role="form"], form, .el-form, .ant-form, [class*="login"], dialog, [role="dialog"], section, main')) ||
    doc.body ||
    doc;
  const allInputs = __mvCollectInputsDeep(scope).filter((el) => __mvIsInputVisible(el, doc, win, true));
  const pwdIdx = allInputs.indexOf(pwdEl);
  const before = pwdIdx >= 0 ? allInputs.slice(0, pwdIdx) : allInputs;
  let best = null;
  let bestScore = -1;
  for (let i = before.length - 1; i >= 0; i--) {
    const el = before[i];
    if (el === pwdEl) continue;
    const score = __mvUserScore(el);
    if (score < 0) continue;
    const weighted = score + (i / Math.max(1, before.length)) * 5 - (el.tabIndex < 0 ? 30 : 0);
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
    ${FIND_LOGIN_INPUTS_HELPER}
    const state = globalThis.__mvCredState || (globalThis.__mvCredState = {
      username: '',
      password: '',
      submitted: false,
      userTyped: false,
      updatedAt: 0
    });
    function isNonSubmitControl(target, userEl, pwdEl) {
      if (!target) return true;
      const hint = [
        target.getAttribute && target.getAttribute('aria-label'),
        target.getAttribute && target.getAttribute('title'),
        target.name,
        target.id,
        typeof target.className === 'string' ? target.className : '',
        (target.textContent || '').trim().slice(0, 24)
      ].filter(Boolean).join(' ');
      if (/eye|show-?pass|hide-?pass|toggle-?pass|visible|invisible|clear|reset|captcha|verify|vcode|sms|otp|forgot|register|signup|close|cancel|显示|隐藏|清除|清空|重置|验证码|刷新|忘记密码|注册|取消|关闭/i.test(hint)) {
        return true;
      }
      // Ignore small suffix/icon buttons inside the password or username input wrapper (e.g. eye toggle / clear x)
      const pwdWrap = pwdEl && pwdEl.parentElement;
      const userWrap = userEl && userEl.parentElement;
      if ((pwdWrap && pwdWrap.contains(target)) || (userWrap && userWrap.contains(target))) {
        return true;
      }
      if (target.tagName === 'A') {
        const txt = (target.textContent || '').trim();
        if (!/^(登录|登入|登陆|立即登录|安全登录|解锁|解锁控制台|提交|确认|sign\\s*in|log\\s*in|login|unlock|submit)$/i.test(txt)) return true;
      }
      return false;
    }
    function snapshot(markSubmitted, isUserInput) {
      const { userEl, pwdEl } = __mvFindLoginInputs();
      if (!pwdEl) return;
      const pwd = typeof pwdEl.value === 'string' ? pwdEl.value : '';
      const user = userEl && typeof userEl.value === 'string' ? userEl.value.trim() : '';
      if (isUserInput) {
        state.userTyped = true;
      }
      if (pwd) {
        state.password = pwd;
        state.username = user;
        state.updatedAt = Date.now();
        if (markSubmitted) {
          state.submitted = true;
        }
      }
    }
    function bindDoc(doc) {
      if (!doc || doc.__mvCredBound) return;
      doc.__mvCredBound = true;
      doc.addEventListener('input', (e) => snapshot(false, Boolean(e && e.isTrusted)), true);
      doc.addEventListener('change', (e) => snapshot(false, Boolean(e && e.isTrusted)), true);
      doc.addEventListener('submit', () => snapshot(true, false), true);
      doc.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        const { userEl, pwdEl } = __mvFindLoginInputs();
        if (!pwdEl) return;
        const scope = pwdEl.form || (pwdEl.closest && pwdEl.closest('[role="form"], form, .el-form, .ant-form, [class*="login"]'));
        const t = e.target;
        if (t === pwdEl || t === userEl || (scope && t && scope.contains(t))) {
          snapshot(true, false);
        }
      }, true);
      doc.addEventListener('click', (e) => {
        const raw = e.target;
        if (!raw || !raw.closest) return;
        let target = raw.closest('button, input[type="submit"], input[type="button"], [role="button"], a');
        if (!target) {
          const customBtn = raw.closest('div, span, p, li, label');
          if (customBtn) {
            const txt = (customBtn.textContent || '').trim();
            if (/^(登录|登入|登陆|立即登录|安全登录|解锁|解锁控制台|提交|sign\\s*in|log\\s*in|login|unlock|submit)$/i.test(txt)) {
              target = customBtn;
            }
          }
        }
        if (!target) return;
        const { userEl, pwdEl } = __mvFindLoginInputs();
        if (!pwdEl) return;
        if (isNonSubmitControl(target, userEl, pwdEl)) return;
        snapshot(true, false);
      }, true);
    }
    globalThis.__mvCredWatcherInstalled = true;
    for (const doc of __mvCollectDocs()) bindDoc(doc);
    return true;
  })();`
}

export function buildConsumeSubmittedCredentialScript(): string {
  return `(() => {
    const state = globalThis.__mvCredState;
    if (!state || !state.submitted || !state.password) return null;
    const res = { username: state.username || '', password: state.password };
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
    if (onlyIfEmpty && globalThis.__mvCredState && globalThis.__mvCredState.userTyped) {
      return { filled: false, reason: 'user-typed' };
    }
    if (onlyIfEmpty && pwdEl.value) return { filled: false, reason: 'already-filled' };
    if (onlyIfEmpty && userEl && username && typeof userEl.value === 'string') {
      const existingUser = userEl.value.trim();
      if (existingUser && existingUser !== username) {
        return { filled: false, reason: 'different-user-typed' };
      }
    }
    const win = (doc && doc.defaultView) || window;
    const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')?.set;
    function setVal(el, val, fireBlur) {
      if (!el) return false;
      try {
        el.focus({ preventScroll: true });
      } catch {
        try { el.focus(); } catch {}
      }
      if (el.readOnly && !el.disabled) {
        try { el.readOnly = false; } catch {}
      }
      let inserted = false;
      try {
        if (el.value) {
          if (setter) setter.call(el, '');
          else el.value = '';
        }
        if (typeof el.select === 'function') {
          el.select();
        } else if (typeof el.setSelectionRange === 'function') {
          el.setSelectionRange(0, String(el.value || '').length);
        }
        if (doc && typeof doc.execCommand === 'function') {
          inserted = Boolean(doc.execCommand('insertText', false, val)) && el.value === val;
        }
      } catch {
        inserted = false;
      }
      if (!inserted) {
        if (setter) setter.call(el, val);
        else el.value = val;
        try {
          el.dispatchEvent(new win.InputEvent('input', { bubbles: true, cancelable: false, data: val, inputType: 'insertText' }));
        } catch {
          el.dispatchEvent(new win.Event('input', { bubbles: true }));
        }
      }
      el.dispatchEvent(new win.Event('change', { bubbles: true }));
      if (fireBlur) {
        el.dispatchEvent(new win.Event('blur', { bubbles: true }));
      }
      return el.value === val;
    }
    let filledUsername = false;
    if (userEl && username) {
      filledUsername = setVal(userEl, username, true);
    }
    const filledPassword = setVal(pwdEl, password, !onlyIfEmpty);
    if (!filledPassword) return { filled: false, reason: 'write-failed' };
    if (globalThis.__mvCredState) {
      globalThis.__mvCredState.username = username;
      globalThis.__mvCredState.password = password;
      globalThis.__mvCredState.submitted = false;
      globalThis.__mvCredState.updatedAt = Date.now();
    }
    return { filled: true, filledUsername, filledPassword: true };
  })();`
}
