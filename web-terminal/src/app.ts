import './polyfills';
import { createBridge, isAgentKind, type Bridge, type DirListing, type HostState, type SessionKind } from './bridge';
import { TerminalSession } from './term/session';
import { BanglaRenderer, THEMES } from './term/renderer';
import { androidKeySeq, applyMods, domKeySeq, namedKeySeq, type Mods, type NamedKey } from './term/keys';
import { brandMark, hydrateIcons, icon } from './icons';
import { attachRubberBand } from './rubberband';
import { dragAway } from './drag';

/** The app's version (from android/app/build.gradle.kts, see vite.config.ts). */
declare const __APP_VERSION__: string;

// ================================================================ prefs
type ThemeName = 'midnight' | 'black' | 'dracula' | 'solarized' | 'paper';
type CursorStyle = 'block' | 'bar' | 'underline';
interface Prefs {
  fontSize: number;
  theme: ThemeName;
  bnScale: number;
  remoteUrl: string;
  /** Claude Code's remote dashboard (Remote Control sessions). */
  claudeUrl: string;
  /** Codex's web dashboard (its cloud tasks). */
  codexUrl: string;
  /** OpenCode's site. */
  opencodeUrl: string;
  cursor: CursorStyle;
  /** Keyboard compatibility mode (keyboards that misbehave with raw keys). */
  kbCompat: boolean;
  /** Smart keyboard: suggestions and Bangla transliteration, like in a chat app. */
  kbSmart: boolean;
  /** Fade-in output, gliding cursor, sliding scroll. */
  animations: boolean;
  /** Asked once (on the first session) to run without battery restrictions. */
  askedBackground: boolean;
  /** Asked once (as Ubuntu installs) for the phone's storage. */
  askedStorage?: boolean;
  /** Which layout the prefs were saved with (2: fixed text size, no pinch zoom). */
  layout?: number;
  /** The account each agent was last opened with ('' the usual one). */
  lastProfile?: Record<string, string>;
}
/** Driven by the emulator self test (no system dialogs over the terminal then). */
const SELFTEST = new URLSearchParams(location.search).has('selftest');
const DEFAULT_PREFS: Prefs = {
  fontSize: 14,
  theme: 'midnight',
  bnScale: 1,
  remoteUrl: 'https://antigravity.google.com',
  claudeUrl: 'https://claude.ai/code',
  codexUrl: 'https://chatgpt.com/codex',
  opencodeUrl: 'https://opencode.ai',
  cursor: 'block',
  kbCompat: false,
  kbSmart: true,
  animations: true,
  askedBackground: false,
};
const THEME_LABELS: Record<ThemeName, string> = {
  midnight: 'Midnight',
  black: 'Black',
  dracula: 'Dracula',
  solarized: 'Solarized',
  paper: 'Paper',
};
function loadPrefs(): Prefs {
  let p: Prefs;
  try {
    p = { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem('prefs') ?? '{}') };
  } catch {
    p = { ...DEFAULT_PREFS };
  }
  const legacy: Record<string, ThemeName> = { night: 'midnight', light: 'paper' };
  p.theme = legacy[p.theme] ?? p.theme;
  if (!(p.theme in THEMES)) p.theme = 'midnight';
  // The text size is fixed now (no pinch zoom; Settings → Text size changes it): whatever
  // size pinching left behind goes back to the standard one, once.
  if ((p.layout ?? 0) < 2) {
    p.fontSize = DEFAULT_PREFS.fontSize;
    p.layout = 2;
    try {
      localStorage.setItem('prefs', JSON.stringify(p));
    } catch { /* storage unavailable */ }
  }
  return p;
}
function savePrefs() {
  try {
    localStorage.setItem('prefs', JSON.stringify(prefs));
  } catch { /* storage unavailable */ }
}
const prefs = loadPrefs();

// ================================================================ helpers
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
type Kid = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: Kid[]) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const k of kids) if (k) el.append(k);
  return el;
}
const svgCache = new Map<string, Node>();
function svg(name: string, cls = ''): Node {
  // (parsed once per icon: a folder of thousands of rows would parse thousands of times)
  let n = svgCache.get(`${name}|${cls}`);
  if (!n) {
    const t = document.createElement('template');
    t.innerHTML = icon(name, cls);
    n = t.content.firstChild!;
    svgCache.set(`${name}|${cls}`, n);
  }
  return n.cloneNode(true);
}

/** Rows of a big folder: the first few hundred, then "Show more" adds the next. */
function cappedRows(make: (() => HTMLElement)[], first = 200): HTMLElement[] {
  const rows = make.slice(0, first).map((m) => m());
  if (make.length > first) {
    const more = folderRow('down', `Show ${make.length - first} more`, '', () => {
      more.replaceWith(...cappedRows(make.slice(first), 400));
    }, 'more');
    rows.push(more);
  }
  return rows;
}
const haptic = () => navigator.vibrate?.(6);

let toastTimer = 0;
function toast(msg: string) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove('show'), 2400);
}

// JavaScript errors are collected so the user can send them with the debug log.
const jsErrors: string[] = [];
function reportError(msg: string) {
  jsErrors.push(`${new Date().toISOString()} ${msg}`);
  if (jsErrors.length > 20) jsErrors.shift();
  toast('Something went wrong — Settings → Advanced → Copy debug log');
}
window.addEventListener('error', (e) => reportError(`${e.message} @ ${e.filename}:${e.lineno}:${e.colno}`));
window.addEventListener('unhandledrejection', (e) => reportError(`unhandled rejection: ${String(e.reason)}`));

// ================================================================ state
const sessions = new Map<string, TerminalSession>();
let accounts = { agy: '', claude: '' };
let notifyWhenDone = true;
let claudeFullscreen = false;
let agyApproveAll = false;
let restored = false;
let pendingOpen = '';
const early = new Map<string, Uint8Array[]>();
let active: TerminalSession | null = null;
let hostState: HostState = { host: 'dev', ubuntu: 'none' };
/** getState() has answered (until then the setup card shows a neutral "starting"). */
let stateKnown = false;
const latch: Mods = {};
let drawerOpen = false;
let drawerHideTimer = 0;
/** Which harnesses are installed inside Ubuntu (from the host), and whether the host answered. */
let harnessReady: Record<string, boolean> = {};
let harnessKnown = false;
let keyboardShown = false;
let fitTimer = 0;
let navBottom = 0;
/** The keyboard is sliding (the app-wide state; the active session's renderer follows it). */
let insetsMoving = false;
/** The session showing the smart keyboard's word being composed. */
let preeditOwner: TerminalSession | null = null;
/** When the keyboard last sent ⌫ (it does before re-composing or replacing a word). */
let imeDeletedAt = -1e9;
/**
 * The keyboard's ⌫s wait a moment (12 ms) for what comes with them: a tapped suggestion is
 * ⌫ × the old word + the new word in one go. They then go out together and the screen waits
 * for the program to finish redrawing — it showed every step ("Bahgladey", "Ban", "Banglad",
 * "Bangladesh"), the word jumping about.
 */
let imeDels = 0;
let imeDelsTimer = 0;
function takeImeDels(): string {
  clearTimeout(imeDelsTimer);
  imeDelsTimer = 0;
  const n = imeDels;
  imeDels = 0;
  return '\x7f'.repeat(n);
}
/** A replacement is under way: show its end, not its steps. */
function holdForEdit(s: TerminalSession) {
  s.renderer.holdForRedraw(450, 70);
}

const bridge: Bridge = createBridge({
  onOutput(id, data) {
    const s = sessions.get(id);
    if (s) s.write(data);
    else {
      // output can arrive before createSession() has returned to us — keep it
      const q = early.get(id) ?? [];
      q.push(data);
      early.set(id, q);
    }
  },
  onHiddenInput(id, on) {
    sessions.get(id)?.renderer.setHiddenInput(on);
  },
  onExit(id, code) {
    sessions.get(id)?.markExited(code);
    renderTabs();
  },
  onReplayed(id) {
    sessions.get(id)?.restoreModes();
  },
  onStale(id) {
    sessions.get(id)?.resync();
  },
  onState(state) {
    const was = hostState;
    hostState = state;
    stateKnown = true;
    renderSetup();
    updateEmptyState();
    if (drawerOpen) renderDrawer();
    // Ubuntu just finished installing: go straight into its shell at home (terminal first)
    if (restored && state.ubuntu === 'ready' && was.ubuntu !== 'ready' && !sessions.size && !sheetOpen()) {
      closeDrawer();
      void newSession('ubuntu');
    }
  },
  onImeComposing(text) {
    const s = typingTarget();
    if (!text) {
      // the word ended (sent, or taken back): wherever it was drawn, it goes
      preeditOwner?.renderer.setPreedit('');
      preeditOwner = null;
      return;
    }
    if (!s) return;
    // Ctrl / Alt latched on the key bar: the letter just typed is a shortcut (Ctrl+C), not
    // part of a word
    if (latch.ctrl || latch.alt) {
      const prev = preeditOwner === s ? s.renderer.preedit : '';
      const added = text.startsWith(prev) ? text.slice(prev.length) : text;
      const letter = [...(added || text)].pop()!;
      if (prev) s.input(prev); // the word before it was typed for real
      s.renderer.setPreedit('');
      preeditOwner = null;
      bridge.discardComposing();
      s.input(applyMods(letter, consumeLatch()));
      return;
    }
    if (preeditOwner && preeditOwner !== s) preeditOwner.renderer.setPreedit('');
    preeditOwner = s;
    // typing while reading the history: back to the prompt, where the word shows
    if (s.renderer.scrollPx > 0) s.scrollToBottom();
    // the keyboard took letters back to compose them again (⌫ into a word): the word shows
    // once the program has removed them — drawn now, it stood next to itself ("amiami")
    const dels = takeImeDels();
    if (dels) {
      holdForEdit(s);
      s.input(dels);
    }
    if (performance.now() - imeDeletedAt < 40) s.renderer.awaitEcho('deletes');
    s.renderer.setPreedit(text);
  },
  onImeText(text) {
    const s = typingTarget();
    if (!s) return;
    const dels = takeImeDels();
    // several lines at once (the keyboard's clipboard): a paste, not lines typed and run
    if (text.length > 1 && /[\r\n]/.test(text) && !latch.ctrl && !latch.alt) {
      if (dels) s.input(dels);
      s.paste(text);
      return;
    }
    if (dels) {
      // a word replaced (a suggestion): out in one piece, drawn once the program is done
      holdForEdit(s);
      s.input(dels + applyMods(text, consumeLatch()));
      return;
    }
    // the word on screen was finished (space, a suggestion): it stays where it is until the
    // program echoes it, instead of vanishing for a moment (not after ⌫s: that text goes
    // where the program's cursor will be once they're done)
    if (preeditOwner === s && s.renderer.preedit && !latch.ctrl && !latch.alt &&
      performance.now() - imeDeletedAt > 40 && !/[\x00-\x1f]/.test(text)) {
      s.renderer.awaitEcho('text', text);
    }
    s.input(applyMods(text, consumeLatch()));
  },
  onImeKey(keyCode, ctrl, alt, shift, ch) {
    const s = typingTarget();
    if (!s) return;
    if (keyCode === 67 && !ctrl && !alt && !shift && !latch.ctrl && !latch.alt) {
      // ⌫ (KEYCODE_DEL): held a moment for what may come with it (see imeDels)
      imeDeletedAt = performance.now();
      imeDels++;
      clearTimeout(imeDelsTimer);
      imeDelsTimer = window.setTimeout(() => {
        const d = takeImeDels();
        if (d && sessions.get(s.id) === s) s.input(d);
      }, 12);
      return;
    }
    const dels = takeImeDels();
    if (dels) s.input(dels); // (any other key: the ⌫s before it go first)
    const seq = androidKeySeq(keyCode, { ctrl: ctrl || latch.ctrl, alt: alt || latch.alt, shift }, active!.appCursor, ch ?? '');
    if (!seq) return; // e.g. Shift on its own: keep the Ctrl/Alt latch for the next key
    consumeLatch();
    active!.input(seq);
  },
  onInsets(top, bottom, keyboard, settled, left = 0, right = 0, floating = false) {
    // The page draws edge-to-edge; padding follows the bars and the keyboard frame by frame,
    // and the bottom-anchored terminal glides with it. Resize the terminal once it settles.
    const root = document.documentElement.style;
    root.setProperty('--safe-top', `${top}px`);
    root.setProperty('--safe-bottom', `${bottom}px`);
    root.setProperty('--safe-left', `${left}px`);
    root.setProperty('--safe-right', `${right}px`);
    // The keyboard's height doesn't resize the terminal (see TerminalSession.fit).
    if (!keyboard) navBottom = bottom;
    TerminalSession.keyboardInset = keyboard ? Math.max(0, bottom - navBottom) : 0;
    // landscape folds the key rail when a docked keyboard takes the bottom of the screen
    document.body.dataset.kb = floating ? 'floating' : keyboard ? 'docked' : '';
    BanglaRenderer.floatingKeyboard = floating;
    insetsMoving = !settled;
    if (active) active.renderer.insetsMoving = insetsMoving;
    active?.renderer.schedule();
    if (settled) {
      keyboardShown = keyboard || floating;
      clearTimeout(fitTimer);
      active?.fit();
      // (landscape: the tab rail got shorter or longer — keep the current tab in it)
      $('#tabs').querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      // a field in a sheet (Settings, rename) that the keyboard now covers
      const f = document.activeElement;
      if (keyboard && f instanceof HTMLInputElement && f.closest('.sheet')) f.scrollIntoView({ block: 'nearest' });
    }
  },
  onKeyboardReleased() {
    keyboardShown = false;
    active?.setFocused(false);
  },
  onOpenSession(id) {
    const s = sessions.get(id);
    if (s) activate(s);
    else if (!restored) pendingOpen = id; // still starting: open it once sessions are restored
  },
  onBack() {
    if (drawerOpen) {
      closeDrawer();
      return true;
    }
    if (sheetOpen()) {
      closeSheet();
      return true;
    }
    if (active?.isReaderOpen) {
      active.toggleReader(false);
      return true;
    }
    // nothing left to go back from: the app goes to the background (Android handles it)
    return false;
  },
});

/**
 * Typing is about to go somewhere else (another tab, a sheet, a key-bar key, a text
 * field): a word still being composed is typed into its session now, and the keyboard
 * forgets its copy of the line — the line in the terminal is about to change under it
 * (otherwise its next ⌫ would delete by a stale copy, or the word would be typed later
 * into the wrong place).
 */
function settleComposing() {
  // (⌫s the keyboard just sent go first)
  const dels = takeImeDels();
  if (dels) active?.input(dels);
  const s = preeditOwner;
  preeditOwner = null;
  if (s && s.renderer.preedit) {
    if (sessions.get(s.id) === s && s.alive) s.input(s.renderer.preedit);
    s.renderer.setPreedit('');
  }
  if (bridge.host === 'android') bridge.discardComposing();
}

/** The session typing goes to: none while a sheet covers it. */
function typingTarget(): TerminalSession | null {
  return active && !sheetOpen() ? active : null;
}

function consumeLatch(): Mods {
  const m = { ...latch };
  if (latch.ctrl || latch.alt) {
    latch.ctrl = latch.alt = false;
    document.querySelectorAll('.key.latch').forEach((k) => k.classList.remove('on'));
  }
  return m;
}

function rendererOpts() {
  return { fontSize: prefs.fontSize, theme: THEMES[prefs.theme], bnScale: prefs.bnScale, animate: prefs.animations };
}

// ================================================================ sessions
const KIND_ICON: Record<SessionKind, string> = { agy: 'sparkle', claude: 'claude', codex: 'codex', opencode: 'opencode', ubuntu: 'terminal', android: 'android' };

/** The remote dashboard that belongs to a session: claude.ai/code for Claude Code, else Antigravity's. */
type Dashboard = 'agy' | 'claude' | 'codex' | 'opencode';
const DASHBOARD_URL: Record<Dashboard, 'remoteUrl' | 'claudeUrl' | 'codexUrl' | 'opencodeUrl'> =
  { agy: 'remoteUrl', claude: 'claudeUrl', codex: 'codexUrl', opencode: 'opencodeUrl' };
function openDashboard(which: Dashboard) {
  bridge.openRemote(prefs[DASHBOARD_URL[which]], KIND_NAME[which]);
}

/**
 * A program asked to open a link. Our own xdg-open (Antigravity / Claude Code sign-in …)
 * opens web pages straight away; anything else — the same escape printed by `cat` of a
 * downloaded file, or a link to another app — only after the user says so.
 */
function openLink(url: string, trusted: boolean, from?: TerminalSession) {
  if (trusted && /^https?:\/\//i.test(url)) {
    const site = signInSite(url);
    if (site) void askSignInAccount(url, site, from);
    else bridge.openUrl(url);
    return;
  }
  openSheet(
    'Open this link?',
    fromOther(from),
    h('p', { class: 'note link-ask' }, url.length > 400 ? `${url.slice(0, 400)}…` : url),
    h('div', { class: 'action-list' },
      action('external', 'Open', '', () => bridge.openUrl(url)),
      action('x', 'Cancel', '', () => {}),
    ),
  );
}

/** A sign-in page an agent opens ('google': Antigravity's, 'claude': Claude Code's), or null. */
function signInSite(url: string): 'google' | 'claude' | 'openai' | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.hostname === 'accounts.google.com') return 'google';
  if (/^(claude\.ai|console\.anthropic\.com|platform\.claude\.com)$/.test(u.hostname) && /oauth|login|authorize/i.test(u.pathname)) return 'claude';
  if (u.hostname === 'auth.openai.com' && /oauth|authorize/i.test(u.pathname)) return 'openai'; // Codex's ChatGPT sign-in
  return null;
}

/**
 * Before the browser opens to sign in: which account? The browser on its own goes straight
 * to the account it's signed in to — there was no way to sign an agent in with another one.
 */
async function askSignInAccount(url: string, site: 'google' | 'claude' | 'openai', from?: TerminalSession) {
  const kind = site === 'google' ? 'agy' : site === 'claude' ? 'claude' : 'codex';
  const brand = site === 'claude' ? 'Claude' : 'ChatGPT';
  // the accounts the app knows for this agent (the main one and the extra ones) — the tab's
  // own first
  const known: string[] = [];
  const tabEmail = from && (from.kind === kind || from.agent === kind) ? bridge.accountEmail(kind, from.kind === kind ? from.profile : '') : '';
  if (tabEmail) known.push(tabEmail);
  for (const e of [bridge.accountEmail(kind, ''), ...(await bridge.listProfiles(kind)).map((p) => p.email)]) {
    if (e && !known.includes(e)) known.push(e);
  }
  const forTab = from?.kind === kind && from.profile ? ` (“${from.profile}”)` : '';
  const rows: HTMLElement[] = [];
  if (site === 'google') {
    for (const e of known) rows.push(action('check', e, e === tabEmail ? 'This tab’s account' : 'Signed in before', () => bridge.openSignIn(url, e, false, false)));
    rows.push(action('globe', 'Choose an account on this phone', 'Google lists them — or “Use another account”', () => bridge.openSignIn(url, '', true, false)));
  } else {
    rows.push(action('external', `The account signed in to ${brand} in the browser`, known.length ? `Known here: ${known.join(', ')}` : '', () => bridge.openSignIn(url, '', false, false)));
  }
  rows.push(action('shield', 'Another account', 'A private tab: nothing signed in, nothing kept', () => bridge.openSignIn(url, '', site === 'google', true)));
  rows.push(action('x', 'Cancel', '', () => {}));
  openSheet(`Sign in to ${KIND_NAME[kind]}${forTab} with…`,
    fromOther(from),
    h('div', { class: 'action-list' }, ...rows));
}

/** A tab that isn't the one in front asked: which one (else nothing). */
function fromOther(from?: TerminalSession): HTMLElement | null {
  if (!from || from === active) return null;
  return h('p', { class: 'note' }, `Asked by the tab “${from.customName || from.about || from.kindLabel}”`);
}

function addSession(id: string, kind: SessionKind): TerminalSession {
  const existing = sessions.get(id);
  if (existing) return existing; // listed and created at the same moment
  const s = new TerminalSession(bridge, id, kind, rendererOpts());
  s.onLink = (url, trusted) => openLink(url, trusted, s);
  s.renderer.el.dataset.cursor = prefs.cursor;
  s.onTitle = () => renderTabs();
  s.onMeta = () => renderTabs();
  s.onAccount = (email) => {
    // (an extra account's session: that account's; else the usual one, also shown in Settings)
    if (s.profile) bridge.setAntigravityAccount(email, s.profile);
    else if (email !== accounts.agy) {
      accounts.agy = email;
      bridge.setAntigravityAccount(email);
    }
  };
  sessions.set(id, s);
  for (const d of early.get(id) ?? []) s.write(d);
  early.delete(id);
  $('#sessions').append(s.el);
  bindTerminalGestures(s);
  return s;
}

async function newSession(kind: SessionKind, cwd = '', profile = profileFor(kind)) {
  if (kind !== 'android' && hostState.ubuntu !== 'ready') {
    toast('Install Ubuntu first');
    openDrawer(); // its setup card is in the drawer
    return;
  }
  showTerm();
  const box = $('#sessions').getBoundingClientRect();
  const { cols, rows } = BanglaRenderer.fitBox(prefs.fontSize, box.width, box.height + TerminalSession.keyboardInset);
  console.info(`newSession ${kind}: area ${Math.round(box.width)}x${Math.round(box.height)}px (+${TerminalSession.keyboardInset}px keyboard) → ${cols}x${rows}`);
  if (!cwd && kind !== 'android') cwd = startFolder();
  const id = await bridge.createSession(kind, cols, rows, cwd, profile);
  if (!id) {
    toast('Could not start the session');
    if (!sessions.size) openDrawer();
    return;
  }
  const s = addSession(id, kind);
  s.notePtySize(cols, rows);
  s.startDir = cwd;
  if (isAgentKind(kind)) s.profile = profile;
  activate(s);
  // The first session: ask (once) to be left alone by battery optimisation — otherwise
  // Android may stop the app, and every session with it, while it's in the background.
  if (hostState.host === 'android' && hostState.background === false && !prefs.askedBackground && !SELFTEST) {
    prefs.askedBackground = true;
    savePrefs();
    toast('Allow AgntkTrmnl to keep running in the background');
    window.setTimeout(() => bridge.allowBackground(), 600);
  }
}

/** The app was killed with sessions running: say so, and offer to start them again. */
async function reportLostSessions() {
  const lost = await bridge.getLostSessions();
  if (!lost.length) return;
  bridge.forgetLostSessions();
  const names = lost.map((l) => l.label || KIND_NAME[l.kind] || (l.kind === 'android' ? 'Android shell' : l.kind));
  const unique = [...new Set(names)];
  openSheet(
    lost.length === 1 ? 'A session was stopped' : `${lost.length} sessions were stopped`,
    h('p', { class: 'note' },
      `AgntkTrmnl was closed while they were running (${unique.join(', ')}). `,
      hostState.background === false
        ? 'Allow it to run without battery limits so this doesn’t happen again.'
        : 'If it keeps happening, lock AgntkTrmnl in Recents (long-press its card → Lock).'),
    h('div', { class: 'action-list' },
      action('terminal', lost.length === 1 ? 'Open it again' : 'Open them again', 'Fresh sessions of the same kind', async () => {
        for (const l of lost) await newSession(l.kind, l.dir ?? '', l.profile ?? ''); // (in the folder, with the account)
      }),
      hostState.background === false ? action('shield', 'Allow running in the background', '', () => bridge.allowBackground()) : null,
      action('x', 'Not now', '', () => {}),
    ),
  );
}

function activate(s: TerminalSession | null) {
  closeDrawer(); // choosing a session shows it, even when it came from a notification
  const before = active;
  if (s !== active) {
    active?.stopGestures?.();
    settleComposing();
    endSelection();
    consumeLatch(); // (a Ctrl latched in one tab doesn't turn the next tab's letter into ^C)
  }
  for (const x of sessions.values()) {
    x.el.hidden = x !== s;
    x.setFocused(x === s && keyboardShown);
    x.renderer.insetsMoving = x === s && insetsMoving;
  }
  active = s;
  bridge.setActiveSession(s?.id ?? '');
  if (s) {
    showTerm();
    s.fit(); // layout is already known; don't wait for a frame (rAF is paused when the screen is off)
    requestAnimationFrame(() => s.fit());
    // one tab into another: a short fade instead of a cut
    if (before && before !== s && prefs.animations) s.el.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' });
  } else if (keyboardShown) hideKeyboard(); // (the last tab closed: nothing left to type into)
  renderTabs(true);
  saveUiState();
  updateEmptyState();
  if (s) showSessionPill(s);
  updateFront();
}

let pillTimer = 0;
/**
 * Landscape has no tab titles (the sessions are icons in the side rail): say which session
 * this is for a moment, at the top right, then get out of the way.
 */
function showSessionPill(s: TerminalSession) {
  const pill = $('#session-pill');
  pill.replaceChildren(h('i', { class: s.alive ? 'on' : '' }), s.customName || s.kindLabel);
  if (s.about && !s.customName) pill.append(h('span', {}, ` · ${s.about}`));
  pill.classList.add('show');
  clearTimeout(pillTimer);
  pillTimer = window.setTimeout(() => pill.classList.remove('show'), 2600);
}

function closeSession(s: TerminalSession) {
  s.stopGestures?.();
  bridge.close(s.id);
  sessions.delete(s.id);
  early.delete(s.id);
  sentLabels.delete(s.id);
  s.dispose();
  // closing a background tab keeps the current one
  const next = active && active !== s && sessions.has(active.id) ? active : [...sessions.values()].pop() ?? null;
  activate(next);
}

function confirmClose(s: TerminalSession) {
  if (!s.alive) {
    closeSession(s);
    return;
  }
  openSheet(
    `Close “${s.label}”?`,
    h('p', { class: 'note' }, 'Anything running in this session will be stopped.'),
    h('div', { class: 'action-list' },
      action('power', 'Close session', '', () => closeSession(s), true),
      action('x', 'Cancel', '', () => {}),
    ),
  );
}

let tabsSig = '';
const sentLabels = new Map<string, string>();

/** The tabs (and the drawer's list, when open). Cheap when nothing they show changed (titles change a lot). */
function renderTabs(scrollToActive = false) {
  const tabs = $('#tabs');
  for (const s of sessions.values()) {
    const l = s.customName || s.about || s.kindLabel;
    if (sentLabels.get(s.id) === l) continue;
    sentLabels.set(s.id, l);
    bridge.setSessionLabel(s.id, l);
  }
  const sig = [...sessions.values()]
    .map((s) => [s.id, s.label, s.about, s.customName, s.alive].join('|'))
    .join('\n');
  if (sig !== tabsSig) {
    tabsSig = sig;
    syncTabs(tabs);
  }
  if (drawerOpen) {
    renderDrawerSessions();
    renderDrawerSessionActions();
  }
  // switching tabs only moves the highlight (existing tabs, so it eases)
  for (const el of tabs.children) {
    const on = (el as HTMLElement).dataset.id === active?.id;
    el.classList.toggle('active', on);
    el.setAttribute('aria-selected', String(on));
  }
  if (scrollToActive) tabs.querySelector('.tab.active')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}

/** Update the tabs in place: same elements for the same sessions (no flash, no jump). */
function syncTabs(tabs: HTMLElement) {
  const existing = new Map<string, HTMLElement>();
  for (const el of tabs.children) existing.set((el as HTMLElement).dataset.id ?? '', el as HTMLElement);
  const order: HTMLElement[] = [];
  for (const s of sessions.values()) {
    const tab = existing.get(s.id) ?? makeTab(s);
    tab.classList.toggle('dead', !s.alive);
    tab.title = s.label;
    tab.setAttribute('aria-label', s.alive ? s.label : `${s.label} (finished)`);
    const tt = tab.querySelector('.tt')!;
    if (tt.textContent !== s.label) tt.textContent = s.label;
    order.push(tab);
  }
  if (order.length !== tabs.children.length || order.some((t, i) => tabs.children[i] !== t)) tabs.replaceChildren(...order);
}

function makeTab(s: TerminalSession): HTMLElement {
  const tab = h('div', { class: `tab kind-${s.kind}`, 'data-id': s.id, role: 'tab' },
    svg(KIND_ICON[s.kind] ?? 'terminal'), h('span', { class: 'tt' }, s.label));
  const x = h('button', { class: 'tx', 'aria-label': 'Close' }, svg('x'));
  x.onclick = (e) => {
    e.stopPropagation();
    confirmClose(s);
  };
  tab.append(x);
  tab.onclick = () => {
    haptic();
    activate(s);
  };
  onLongPress(tab, () => openRenameSheet(s));
  return tab;
}

// ================================================================ screens
/** Which tab was open: back there after the UI restarts. */
function saveUiState() {
  if (!restored) return; // not before it was read back
  try {
    localStorage.setItem('ui', JSON.stringify({ active: active?.id ?? '' }));
  } catch { /* storage unavailable */ }
}

/** The empty terminal when no session is open (open one from the drawer). */
function updateEmptyState() {
  const el = $('#empty-state');
  if (!el) return;
  el.hidden = !!active;
  document.body.classList.toggle('no-session', !active);
  const hint = el.querySelector('p');
  if (hint) {
    hint.textContent = hostState.ubuntu === 'ready'
      ? 'Tap here for a shell, or open a harness from the menu'
      : 'Install Ubuntu from the left menu';
  }
}

/** Which session is in front (programs that ask are told: focus reports). */
function updateFront() {
  const shown = !document.hidden;
  for (const x of sessions.values()) {
    x.setInFront(shown && x === active);
    x.setOnScreen(x === active);
  }
}
document.addEventListener('visibilitychange', updateFront);

function showTerm() {
  saveUiState();
  if (active) bridge.setActiveSession(active.id);
  document.body.dataset.screen = 'term';
  requestAnimationFrame(() => active?.fit());
  updateEmptyState();
  updateFront();
}

/** The drawer's card while Ubuntu isn't there yet: install, progress, try again. */
function renderSetup() {
  const hero = $('#hero');
  const st = hostState;
  // rebuilt only when what it shows changes (state updates come often: a rebuild restarts its
  // transitions and flashes); install progress is updated in place
  const kind = !stateKnown ? 'starting' : st.ubuntu === 'ready' || st.ubuntu === 'installing' ? st.ubuntu : `${st.ubuntu}|${st.message ?? ''}`;
  if (hero.dataset.kind === kind) {
    if (kind === 'installing') updateInstallProgress(hero);
    return;
  }
  hero.dataset.kind = kind;
  const pill = (cls: string, text: string) => h('span', { class: `status-pill ${cls}` }, h('span', { class: 'dot' }), text);
  let body: Kid[];
  if (!stateKnown) {
    body = [pill('busy', 'Starting…')]; // not "Install Ubuntu" for a moment on every start
  } else if (st.ubuntu === 'ready') {
    body = []; // (hidden: the harnesses take its place)
  } else if (st.ubuntu === 'installing') {
    body = [
      pill('busy', 'Installing Ubuntu'),
      h('h2', {}, 'Setting things up'),
      h('div', { class: 'progress' }, h('div', { class: 'bar' })),
      h('div', { class: 'progress-row' }, h('span', { class: 'msg' }), h('span', { class: 'pct' })),
      h('p', { class: 'after' }, 'You can use other apps meanwhile — this only happens once.'),
    ];
  } else {
    const failed = st.ubuntu === 'error';
    const btn = h('button', { class: 'btn btn-primary' }, svg('down'), h('span', {}, failed ? 'Try again' : 'Install Ubuntu'));
    btn.onclick = () => {
      haptic();
      if (hostState.host === 'dev') toast('Not needed in the browser preview');
      else {
        bridge.installUbuntu();
        askWorkFolder();
      }
    };
    body = [
      failed ? pill('err', 'Setup failed') : pill('', 'Not installed yet'),
      h('h2', {}, failed ? 'Let’s try that again' : 'Welcome!'),
      failed && st.message ? h('p', { class: 'err' }, st.message) : null,
      h('p', {}, 'First, download a full Ubuntu 24.04 into the app (about 30 MB; ~500 MB once installed). After that, the terminal opens straight into Ubuntu.'),
      btn,
    ];
  }
  const swap = hero.childElementCount > 0 && drawerOpen && prefs.animations;
  hero.replaceChildren(...(body.filter(Boolean) as Node[]));
  if (kind === 'installing') updateInstallProgress(hero);
  // a new state (installed, failed…) fades in rather than snapping
  if (swap) hero.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'ease-out' });
}

function updateInstallProgress(hero: HTMLElement) {
  const st = hostState;
  const frac = Math.max(0, Math.min(1, st.progress ?? 0));
  const bar = hero.querySelector('.progress .bar') as HTMLElement | null;
  if (bar) bar.style.transform = `scaleX(${frac})`;
  const msg = hero.querySelector('.progress-row .msg');
  const text = st.message ?? 'Downloading…';
  if (msg && msg.textContent !== text) msg.textContent = text;
  const pct = hero.querySelector('.progress-row .pct');
  const p = `${Math.round(frac * 100)}%`;
  if (pct && pct.textContent !== p) pct.textContent = p;
}

/** A card's fold animation (kept here: older WebViews have no element.getAnimations). */
const folding = new WeakMap<HTMLElement, Animation>();
/** Shows / hides a drawer card; one that is done (permission given) folds away instead of vanishing. */
function setCardShown(el: HTMLElement, show: boolean) {
  if (show) {
    if (el.dataset.folding) {
      delete el.dataset.folding;
      folding.get(el)?.cancel();
    }
    el.hidden = false;
    return;
  }
  if (el.hidden || el.dataset.folding) return;
  if (!prefs.animations || !drawerOpen || !el.offsetHeight) {
    el.hidden = true;
    return;
  }
  el.dataset.folding = '1';
  const cs = getComputedStyle(el);
  const from = { opacity: 1, height: `${el.offsetHeight}px`, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, marginBottom: cs.marginBottom };
  const to = { opacity: 0, height: '0px', paddingTop: '0px', paddingBottom: '0px', marginBottom: '0px' };
  el.style.overflow = 'hidden';
  const a = el.animate([from, to], { duration: 280, easing: 'cubic-bezier(0.3, 0, 0.2, 1)' });
  folding.set(el, a);
  const done = (hide: boolean) => {
    el.style.overflow = '';
    if (hide && el.dataset.folding) el.hidden = true;
    delete el.dataset.folding;
  };
  a.onfinish = () => done(true);
  a.oncancel = () => done(false);
}

/** The cards that ask for something, each only until it's allowed. */
function renderCards() {
  // (not before Ubuntu is there: its setup asks for them itself)
  const phone = stateKnown && hostState.host === 'android' && hostState.ubuntu === 'ready';
  setCardShown($('#bg-card'), phone && hostState.background === false);
  setCardShown($('#storage-card'), phone && !hostState.storage);
}

// ================================================================ drawer (left slider)
// A terminal first, and a slider on the left with every harness (installed, or installed by its
// first run), what can be done with the open session, and the app's settings.
const HARNESSES: { kind: SessionKind; icon: string; name: string; maker: string }[] = [
  { kind: 'agy', icon: 'sparkle', name: 'Antigravity', maker: 'Google' },
  { kind: 'claude', icon: 'claude', name: 'Claude Code', maker: 'Anthropic' },
  { kind: 'codex', icon: 'codex', name: 'Codex', maker: 'OpenAI' },
  { kind: 'opencode', icon: 'opencode', name: 'OpenCode', maker: 'Open source' },
  { kind: 'ubuntu', icon: 'terminal', name: 'Ubuntu shell', maker: 'Bash · Ubuntu 24.04' },
];

const LAUNCHED = 'launchedHarnesses';
function launchedHarnesses(): Record<string, boolean> {
  try {
    const v = JSON.parse(localStorage.getItem(LAUNCHED) ?? '{}');
    return v && typeof v === 'object' ? v as Record<string, boolean> : {};
  } catch {
    return {};
  }
}
function markHarnessLaunched(kind: string) {
  try {
    localStorage.setItem(LAUNCHED, JSON.stringify({ ...launchedHarnesses(), [kind]: true }));
  } catch { /* storage unavailable */ }
}

/** Ask the host which harnesses are already inside Ubuntu (the browser preview: ?harnesses=…). */
async function refreshHarnessStates() {
  try {
    harnessReady = await bridge.harnessStates();
  } catch {
    harnessReady = {};
  }
  harnessKnown = Object.keys(harnessReady).length > 0;
  renderHarnessList();
}

function harnessInstalled(kind: string): boolean {
  if (kind === 'ubuntu') return hostState.ubuntu === 'ready'; // the shell comes with Ubuntu
  if (harnessReady[kind] === true) return true;
  // the host knows and says no — it is installed only after a run
  if (harnessKnown) return false;
  return launchedHarnesses()[kind] === true;
}

function harnessRow(item: (typeof HARNESSES)[number]): HTMLElement {
  const ready = harnessInstalled(item.kind);
  const row = h('div', { class: `harness agent-${item.kind}` });
  const main = h('button', { class: 'h-btn', 'aria-label': `Start ${item.name}` },
    h('span', { class: 'h-icon' }, svg(item.icon)),
    h('span', { class: 'h-main' },
      h('span', { class: 'h-name' }, item.name),
      h('span', { class: 'h-sub' }, item.maker)),
    h('span', { class: `h-status${ready ? ' ready' : ''}` }, ready ? 'Ready' : 'Install'));
  main.onclick = () => {
    haptic();
    closeDrawer();
    startHarness(item.kind, ready);
  };
  const folder = h('button', { class: 'h-folder', 'aria-label': `Open ${item.name} in a folder` }, svg('folder'));
  folder.onclick = () => {
    haptic();
    closeDrawer();
    askFolder(item.kind);
  };
  row.append(main, folder);
  return row;
}

let harnessSig = '';
function renderHarnessList() {
  // (unchanged: the rows stay — not replaced under the finger, or while the drawer slides in)
  const sig = HARNESSES.map((it) => harnessInstalled(it.kind)).join();
  if (sig === harnessSig) return;
  harnessSig = sig;
  $('#harness-list').replaceChildren(...HARNESSES.map(harnessRow));
}

/** The remote dashboards; the command is what to run on the computer (tap ⧉ to copy it). */
const REMOTES: { which: Dashboard; icon: string; sub: string; cmd?: string }[] = [
  { which: 'agy', icon: 'sparkle', sub: 'agy --remote-control', cmd: 'agy --remote-control' },
  { which: 'claude', icon: 'claude', sub: 'claude --remote-control', cmd: 'claude --remote-control' },
  { which: 'codex', icon: 'codex', sub: 'chatgpt.com/codex' },
  { which: 'opencode', icon: 'opencode', sub: 'opencode.ai' },
];
function renderRemotes() {
  $('#remote-list').replaceChildren(...REMOTES.map((r) => {
    const open = h('button', { class: 'remote-open', 'aria-label': `Open ${KIND_NAME[r.which]} remote` },
      h('span', { class: `ds-icon kind-${r.which}` }, svg(r.icon)),
      h('span', { class: 'ds-main' }, h('span', { class: 'ds-name' }, KIND_NAME[r.which]), h('span', { class: `ds-sub${r.cmd ? ' cmd' : ''}` }, r.sub)));
    open.onclick = () => {
      haptic();
      openDashboard(r.which);
    };
    const row = h('div', { class: 'remote-row' }, open);
    if (r.cmd) {
      const copy = h('button', { class: 'h-folder', 'aria-label': `Copy ${r.cmd}` }, svg('copy'));
      copy.onclick = () => {
        haptic();
        bridge.copyText(r.cmd!);
        toast('Copied — run it on your computer');
      };
      row.append(copy);
    } else row.append(svg('chevron', 'chev'));
    return row;
  }));
}

/** A harness row tapped: quick use (home folder). Its first run installs it inside Ubuntu. */
function startHarness(kind: SessionKind, ready: boolean) {
  markHarnessLaunched(kind);
  if (!ready && kind !== 'ubuntu' && harnessKnown) {
    toast(`${KIND_NAME[kind]} installs on its first run — this can take a minute`);
  }
  void newSession(kind).then(() => void refreshHarnessStates()).catch(() => { /* reported by the session */ });
}

let drawerSessionsSig = '';
function renderDrawerSessions() {
  const wrap = $('#drawer-sessions-wrap');
  const box = $('#drawer-sessions');
  const list = [...sessions.values()];
  // (unchanged: a row being pressed isn't replaced under the finger)
  const sig = list.map((s) => [s.id, s.customName, s.kindLabel, s.about, s.alive, s.cwd, s.startDir].join('|')).join('\n');
  if (sig === drawerSessionsSig) return;
  drawerSessionsSig = sig;
  wrap.hidden = list.length < 2; // (one: it's the tab in front)
  box.replaceChildren(...list.map((s) => {
    const folder = s.cwd || s.startDir;
    const folderName = folder ? dirName(folder) : '';
    const status = s.alive ? (s.about || 'Running') : 'Finished';
    const sub = h('span', { class: 'ds-sub' },
      folderName ? svg('folder', 'ds-folder-ic') : null,
      folderName ? h('span', { class: 'ds-folder', title: tildify(folder) }, folderName) : null,
      folderName ? h('span', { class: 'ds-sep' }, '·') : null,
      h('span', { class: 'ds-state' }, status));
    const b = h('button', { class: 'drawer-session' },
      h('span', { class: `ds-icon kind-${s.kind}` }, svg(KIND_ICON[s.kind] ?? 'terminal')),
      h('span', { class: 'ds-main' },
        h('span', { class: 'ds-name' }, s.customName || s.kindLabel),
        sub),
      h('span', { class: 'ds-dot' + (s.alive ? ' on' : '') }));
    b.onclick = () => {
      haptic();
      closeDrawer();
      activate(s);
    };
    return b;
  }));
}

let drawerActionsSig = '';
function renderDrawerSessionActions() {
  const s = active;
  const sig = s ? [s.id, s.isReaderOpen, s.alive].join('|') : '';
  if (sig === drawerActionsSig) return;
  drawerActionsSig = sig;
  $('#drawer-session-wrap').hidden = !s;
  const quick = (ic: string, label: string, run: (s: TerminalSession) => void, danger = false) => {
    const b = h('button', { class: `qa${danger ? ' danger' : ''}` }, svg(ic), h('span', {}, label));
    b.onclick = () => {
      haptic();
      closeDrawer();
      run(s!);
    };
    return b;
  };
  $('#drawer-session-actions').replaceChildren(...(!s ? [] : [
    quick('book', s.isReaderOpen ? 'Terminal' : 'Reader', (x) => {
      endSelection();
      x.toggleReader();
    }),
    quick('copy', 'Copy all', (x) => {
      bridge.copyText(x.allText());
      toast('Copied');
    }),
    quick('paste', 'Paste', (x) => {
      void bridge.readClipboard().then((t) => {
        if (t) x.paste(t);
        else toast('Nothing to paste');
      });
    }),
    quick('eraser', 'Clear', (x) => {
      x.term.clear();
      x.scrollToBottom();
    }),
    quick('power', 'Close', (x) => confirmClose(x), true),
  ]));
}

function renderDrawer() {
  const ready = hostState.ubuntu === 'ready';
  // Before Ubuntu exists the drawer shows the setup / progress / retry card, not harnesses.
  $('#hero').hidden = ready;
  $('#drawer-harnesses').hidden = !ready;
  renderHarnessList();
  renderDrawerSessions();
  renderDrawerSessionActions();
  renderCards();
}

function openDrawer() {
  if (drawerOpen) return;
  settleComposing();
  endSelection();
  hideKeyboard(); // the slider covers the terminal: see it, don't type under it
  renderDrawer(); // (all of it before it moves: nothing is built while it slides)
  drawerOpen = true;
  clearTimeout(drawerHideTimer);
  const backdrop = $('#drawer-backdrop');
  backdrop.hidden = false;
  backdrop.classList.remove('closing');
  $('#drawer').classList.add('open');
  void refreshHarnessStates();
}

function closeDrawer() {
  if (!drawerOpen) return;
  drawerOpen = false;
  const backdrop = $('#drawer-backdrop');
  const drawer = $('#drawer');
  drawer.style.transform = ''; // (dropped half way by the finger: it slides on from there)
  drawer.classList.remove('open');
  backdrop.classList.add('closing');
  clearTimeout(drawerHideTimer);
  drawerHideTimer = window.setTimeout(() => {
    backdrop.hidden = true;
    backdrop.style.opacity = '';
    backdrop.classList.remove('closing');
  }, 220);
}

/** While Ubuntu downloads: may the agents' work go to the phone's storage? (Asked once.) */
function askWorkFolder() {
  if (hostState.host !== 'android' || hostState.storage || prefs.askedStorage) return;
  prefs.askedStorage = true;
  savePrefs();
  // (Ubuntu may have become ready behind the sheet: its shell opens now)
  const go = () => {
    if (restored && hostState.ubuntu === 'ready' && !sessions.size) {
      closeDrawer();
      void newSession('ubuntu');
    }
  };
  openSheet('Where should the AI save its work?',
    h('p', { class: 'note' }, 'PDFs, documents, voices and projects can go into an “AgntkTrmnl” folder on your phone, where Files and your other apps see them.'),
    h('div', { class: 'action-list' },
      action('folder', 'On my phone', 'Android asks for access to your files', () => {
        bridge.requestStorage();
        go();
      }),
      action('terminal', 'Only inside the app', 'You can change this later in the menu', go)));
}

function askStorage() {
  if (hostState.host !== 'android') {
    toast('Phone storage is available in the Android app');
    return;
  }
  if (hostState.storage) {
    toast('Phone storage is already allowed');
    return;
  }
  bridge.requestStorage();
}

/** Long-press (contextmenu on touch) without the browser's own menu. */
function onLongPress(el: HTMLElement, run: () => void) {
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    haptic();
    run();
  });
}

function openRenameSheet(s: TerminalSession) {
  const input = h('input', { class: 'text-input', type: 'text', maxlength: '60', placeholder: s.about || s.kindLabel, spellcheck: 'false', 'data-autofocus': '1' }) as HTMLInputElement;
  input.value = s.customName;
  const save = () => {
    s.rename(input.value);
    closeSheet();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') save();
  });
  const saveBtn = h('button', { class: 'btn btn-primary' }, 'Save');
  saveBtn.onclick = save;
  openSheet('Name this session',
    h('p', { class: 'note' }, 'Shown on its tab, in the menu and in notifications.'),
    input,
    h('div', { class: 'sheet-actions' }, saveBtn));
  setTimeout(() => {
    if (sheetOpen() && input.isConnected) input.focus(); // (not once the sheet was put away)
  }, 250);
}

// ================================================================ keyboard input
const kbd = $<HTMLTextAreaElement>('#kbd');
let composing = false;

function focusTerminalKeyboard() {
  if (!active) return;
  active.setFocused(true);
  keyboardShown = true;
  if (bridge.host === 'android') {
    // Leave any text field (settings): the native key view takes over the keyboard.
    (document.activeElement as HTMLElement | null)?.blur?.();
    bridge.setTerminalKeyboard(true);
    bridge.showKeyboard();
  } else {
    kbd.focus({ preventScroll: true });
  }
}
function hideKeyboard() {
  keyboardShown = false;
  active?.setFocused(false);
  (document.activeElement as HTMLElement | null)?.blur?.();
  bridge.hideKeyboard();
}

kbd.addEventListener('keydown', (e) => {
  if (!active || composing || e.isComposing) return;
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'v') return; // let paste through
  const seq = domKeySeq(e, active.appCursor, latch);
  if (seq !== null) {
    e.preventDefault();
    consumeLatch();
    active.input(seq);
  }
});
kbd.addEventListener('compositionstart', () => (composing = true));
kbd.addEventListener('compositionend', (e) => {
  composing = false;
  if (active && e.data) active.input(applyMods(e.data, consumeLatch()));
  kbd.value = '';
});
kbd.addEventListener('input', (e) => {
  const ie = e as InputEvent;
  if (!active || composing || ie.isComposing) return;
  if (ie.inputType === 'insertLineBreak') active.input('\r');
  else if (ie.inputType === 'deleteContentBackward') active.input('\x7f');
  else if (ie.data) active.input(applyMods(ie.data, consumeLatch()));
  kbd.value = '';
});
kbd.addEventListener('paste', (e) => {
  e.preventDefault();
  const t = e.clipboardData?.getData('text') ?? '';
  if (t && active) active.paste(t);
});
kbd.addEventListener('blur', () => active?.setFocused(false));

// ================================================================ the line being typed: select, cut, copy, paste
// Long-press a word: it's selected where it is, with handles to drag and a bar, like any text
// field — in the line being typed (an agent's input box, the shell's command line) Cut, Copy,
// Paste, Select all; anywhere else Copy, Paste, Select all. (The reader view, all the text as
// a page, is in the drawer.)
let selBar: HTMLDivElement | null = null;
let selOwner: TerminalSession | null = null;
/** Where a bar without a selection (just Paste) was asked for. */
let selBarAt: { x: number; y: number } | null = null;
/** The bar is for the line being typed, or for the output (copy only). */
let selBarKind: 'input' | 'screen' = 'input';

function selectionBar(): HTMLDivElement {
  if (selBar) return selBar;
  const bar = h('div', { class: 'sel-bar', role: 'toolbar' });
  for (const [act, label] of [['cut', 'Cut'], ['copy', 'Copy'], ['paste', 'Paste'], ['all', 'Select all']]) {
    bar.append(h('button', { 'data-act': act }, label));
  }
  // (pointerdown default would take the focus: the keyboard closed)
  bar.addEventListener('pointerdown', (e) => e.preventDefault());
  bar.addEventListener('click', (e) => {
    const act = (e.target as HTMLElement).closest('button')?.dataset.act;
    if (act) void selectionAction(act);
  });
  bar.hidden = true;
  document.body.append(bar);
  return (selBar = bar);
}

function showSelectionBar(s: TerminalSession, at: { x: number; y: number } | null = null, kind = selBarKind) {
  selOwner = s;
  selBarAt = at;
  selBarKind = kind;
  const bar = selectionBar();
  const picked = !!s.edit.sel;
  const show = (act: string, on: boolean) => {
    (bar.querySelector(`[data-act=${act}]`) as HTMLElement).hidden = !on;
  };
  show('cut', picked && kind === 'input');
  show('copy', picked);
  show('all', kind === 'screen' || s.edit.hasText());
  bar.hidden = false;
  placeSelectionBar();
}

/** (from the renderer, mid-drawing: measuring then would force a layout every frame) */
let selBarFrame = 0;
function placeSelectionBarSoon() {
  if (selBarFrame) return;
  selBarFrame = requestAnimationFrame(() => {
    selBarFrame = 0;
    placeSelectionBar();
  });
}

/** Above the selection (below it when there's no room), on screen. */
function placeSelectionBar() {
  const s = selOwner;
  if (!selBar || selBar.hidden || !s) return;
  const at = selBarAt;
  const r = s.renderer.selectionRect() ?? (at ? { left: at.x, right: at.x, top: at.y - 12, bottom: at.y + 12 } : null);
  if (!r) return hideSelectionBar();
  const bw = selBar.offsetWidth;
  const bh = selBar.offsetHeight;
  const x = Math.max(8, Math.min(window.innerWidth - bw - 8, (r.left + r.right) / 2 - bw / 2));
  // (below the tab bar — in landscape the tabs are a rail at the side: the screen's top)
  const tb = document.querySelector('.topbar')?.getBoundingClientRect();
  const top = tb && tb.width > tb.height ? tb.bottom + 4 : $('#term').getBoundingClientRect().top + 4;
  let y = r.top - bh - 8;
  if (y < top) y = r.bottom + 8;
  selBar.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}

function hideSelectionBar() {
  if (selBar) selBar.hidden = true;
  selBarAt = null;
}

/** The selection and its bar go. */
function endSelection() {
  const s = selOwner;
  selOwner = null;
  hideSelectionBar();
  s?.edit.clearSelection();
}

async function selectionAction(act: string) {
  const s = selOwner;
  if (!s || !s.alive) return endSelection();
  if (act === 'all') {
    if (selBarKind === 'screen') s.edit.selectAllScreen();
    else s.edit.selectAll();
    showSelectionBar(s);
    return;
  }
  const text = s.edit.selectedText();
  if (act === 'copy') {
    if (text) {
      bridge.copyText(text);
      toast('Copied');
    }
    endSelection();
    return;
  }
  // the line is about to change: a word being composed goes in first, and the keyboard's
  // copy of the line is dropped
  settleComposing();
  hideSelectionBar();
  selOwner = null;
  if (act === 'cut') {
    if (text) bridge.copyText(text);
    await s.edit.deleteSelection();
  } else if (act === 'paste') {
    const clip = await bridge.readClipboard();
    if (!clip) {
      s.edit.clearSelection();
      toast('Nothing to paste');
      return;
    }
    // pasting over a selection in the line being typed replaces it (the output's isn't
    // touched: the clip goes where the cursor is)
    if (s.edit.sel?.kind === 'input') await s.edit.deleteSelection();
    else s.edit.clearSelection();
    s.paste(clip);
  }
}

// ================================================================ Android's fling
// A fling goes as far and as long, and slows down along the same curve, as in any list on
// the phone (Android's OverScroller): the terminal's scrolling feels like the rest of it.
const MAX_FLING = 8; // px/ms — Android's fastest fling (8000 dp/s)
const INFLEXION = 0.35;
const DECEL = Math.log(0.78) / Math.log(0.9);
const FLING_FRICTION = 0.015;
const PHYSICAL = 9.80665 * 39.37 * 160 * 0.84; // gravity × inches per metre × dp per inch × feel
/** How far (px) and how long (ms) a fling at [v] px/ms goes. */
function flingPlan(v: number) {
  const l = Math.log((INFLEXION * Math.abs(v) * 1000) / (FLING_FRICTION * PHYSICAL));
  return {
    duration: 1000 * Math.exp(l / (DECEL - 1)),
    distance: FLING_FRICTION * PHYSICAL * Math.exp((DECEL / (DECEL - 1)) * l),
  };
}
/** The share of a fling's distance covered at [t] (share of its time): Android's spline. */
const SPLINE: number[] = (() => {
  const p1 = 0.5 * INFLEXION;
  const p2 = 1 - 1 * (1 - INFLEXION);
  const out: number[] = [];
  let xMin = 0;
  for (let i = 0; i < 100; i++) {
    const alpha = i / 100;
    let xMax = 1;
    let x = 0, coef = 0;
    for (;;) {
      x = xMin + (xMax - xMin) / 2;
      coef = 3 * x * (1 - x);
      const tx = coef * ((1 - x) * p1 + x * p2) + x * x * x;
      if (Math.abs(tx - alpha) < 1e-5) break;
      if (tx > alpha) xMax = x;
      else xMin = x;
    }
    out.push(coef * ((1 - x) * 0.5 + x) + x * x * x);
  }
  out.push(1);
  return out;
})();
function splineAt(t: number): number {
  if (t >= 1) return 1;
  const i = Math.floor(t * 100);
  return SPLINE[i] + (t * 100 - i) * (SPLINE[i + 1] - SPLINE[i]);
}

// ================================================================ touch: tap, scroll (with inertia), long-press
function bindTerminalGestures(s: TerminalSession) {
  const el = s.renderer.el;
  s.renderer.onSelectionDrawn = () => {
    if (selOwner === s) placeSelectionBarSoon();
  };
  s.edit.onChanged = (sel) => {
    // gone by itself (the line was sent, the box moved): the bar and the selection's owner go
    // with it, or a later tap would only "end" a selection that isn't there
    if (!sel && selOwner === s) endSelection();
  };
  s.onTyped = () => {
    if (selOwner === s) endSelection();
  };
  // dragging a handle: the finger is under it, below the text — aim a line higher
  s.renderer.onHandle = (end, phase, x, y) => {
    const sel = s.edit.sel;
    if (!sel) return;
    if (phase === 'down') {
      if (selBar) selBar.hidden = true;
      return;
    }
    if (phase === 'up') {
      showSelectionBar(s);
      return;
    }
    const ay = y - s.renderer.lineHeight * 0.9 - 8;
    if (sel.kind === 'screen') {
      const spot = s.screenSpot(x, ay);
      s.edit.setScreenSelection(end === 'a' ? spot : sel.a, end === 'a' ? sel.b : spot);
      return;
    }
    const spot = s.editSpot(x, ay, true);
    if (spot) s.edit.setSelection(end === 'a' ? spot : sel.a, end === 'a' ? sel.b : spot);
  };
  let startX = 0, startY = 0, lastY = 0, lastT = 0, acc = 0, moved = false, t0 = 0;
  /** The long-press fired: until the finger lifts, nothing scrolls or taps. */
  let pressed = false;
  /** The finger's recent positions: a fling's speed is measured over them, not two events. */
  let track: [number, number][] = [];
  /**
   * The finger's speed as it lifts (px/ms), measured the way Android does: a straight line
   * fitted to its last ~100 ms — one touch event out of step (two in a frame, 1 ms apart)
   * can't throw it — and none if it had stopped before lifting. Capped at Android's limit.
   */
  const flingSpeed = (now: number) => {
    const recent = track.filter(([t]) => now - t <= 100);
    if (recent.length < 3) return 0;
    const t1 = recent[0][0];
    const t2 = recent[recent.length - 1][0];
    if (now - t2 > 50 || t2 - t1 < 20) return 0; // the finger stopped before letting go
    let mt = 0, my = 0;
    for (const [t, y] of recent) {
      mt += t;
      my += y;
    }
    mt /= recent.length;
    my /= recent.length;
    let num = 0, den = 0;
    for (const [t, y] of recent) {
      num += (t - mt) * (y - my);
      den += (t - mt) * (t - mt);
    }
    if (!den) return 0;
    return Math.max(-MAX_FLING, Math.min(MAX_FLING, num / den));
  };
  let longTimer = 0, inertia = 0, caughtFling = false;
  /** Pulled past the top or bottom of the scrollback (px, the rubber band). */
  let stretch = 0;
  /** A drag: scrolls; past an end the content stretches, and pulling back undoes that first. */
  const dragScroll = (dy: number, x: number, y: number) => {
    if (s.term.buffer.active.type === 'alternate') {
      scrollBy(dy, x, y);
      return;
    }
    if (stretch && Math.sign(dy) !== Math.sign(stretch)) {
      const back = Math.sign(dy) * Math.min(Math.abs(dy), Math.abs(stretch));
      stretch += back;
      dy -= back;
      s.renderer.setOverscroll(stretch);
      if (!dy) return;
    }
    if (s.renderer.scrollByPixels(dy)) return;
    const max = s.renderer.maxOverscroll;
    // the further it's pulled, the harder it gets
    stretch = Math.max(-max, Math.min(max, stretch + dy * 0.55 * (1 - Math.abs(stretch) / max)));
    s.renderer.setOverscroll(stretch);
  };
  const letGo = () => {
    if (!stretch) return false;
    stretch = 0;
    s.renderer.releaseOverscroll();
    return true;
  };
  // ---- two fingers: nothing ----
  // The text size is fixed (Settings → Text size); a second finger only stops the gesture:
  // from then until every finger is up, nothing scrolls (the first finger's bit of scrolling
  // is undone) and nothing is tapped.
  let multi = false;
  /** Where the view was when the first finger came down. */
  let downScroll = 0, downAt = 0;
  const startMulti = () => {
    multi = true;
    clearTimeout(longTimer);
    stopInertia();
    if (stretch) {
      stretch = 0;
      s.renderer.setOverscroll(0);
    }
    if (performance.now() - downAt < 600 && s.renderer.scrollPx !== downScroll) {
      s.renderer.scrollPx = downScroll;
      s.renderer.schedule();
    }
  };
  const touches = new Map<number, { x: number; y: number }>();

  const stopInertia = () => {
    cancelAnimationFrame(inertia);
    inertia = 0;
  };
  // (another tab shown, or this one closed: a fling or queued wheel steps stop — they went on
  // scrolling a program out of sight)
  s.stopGestures = () => {
    stopInertia();
    cancelAnimationFrame(wheelFrame);
    wheelFrame = 0;
    wheelLines = 0;
  };
  // Full-screen programs (vim, less, Claude Code's full-screen view) scroll themselves: they
  // get wheel steps, paced — at most 2 a frame, a short backlog — so a quick swipe doesn't
  // bury them in events they redraw one by one (and then jump to catch up).
  let wheelLines = 0, wheelFrame = 0, wheelX = 0, wheelY = 0;
  const flushWheel = () => {
    wheelFrame = 0;
    const n = Math.max(-2, Math.min(2, wheelLines));
    wheelLines -= n;
    if (n) s.scrollLines(n, wheelX, wheelY);
    if (wheelLines) wheelFrame = requestAnimationFrame(flushWheel);
  };
  /** Scroll by pixels. Scrollback moves pixel-smooth; full-screen apps get wheel steps. */
  const scrollBy = (px: number, x: number, y: number): boolean => {
    if (s.term.buffer.active.type !== 'alternate') return s.renderer.scrollByPixels(px);
    acc += px;
    const lh = s.renderer.lineHeight;
    const lines = Math.trunc(acc / lh);
    if (lines) {
      acc -= lines * lh;
      wheelLines = Math.max(-12, Math.min(12, wheelLines + lines));
      wheelX = x;
      wheelY = y;
      if (!wheelFrame) wheelFrame = requestAnimationFrame(flushWheel);
    }
    return true;
  };
  /** A fling: as far, as long and along the same slowing curve as any list on the phone. */
  const startInertia = (v: number, x: number, y: number) => {
    const { duration, distance } = flingPlan(v);
    if (!(duration > 0 && distance > 0 && Number.isFinite(distance))) return; // (never a broken number)
    const dir = Math.sign(v);
    const t0 = performance.now();
    let done = 0;
    const step = (now: number) => {
      // (the first frame's time can be a little before the finger lifted: never below 0)
      const k = Math.max(0, Math.min(1, (now - t0) / duration));
      const at = splineAt(k) * distance;
      const moving = scrollBy((at - done) * dir, x, y);
      done = at;
      // ran into the top or the bottom: a short bounce at the speed it had there
      if (!moving && s.term.buffer.active.type !== 'alternate') {
        const k2 = Math.min(1, k + 0.01);
        s.renderer.bounce(((splineAt(k2) - splineAt(k)) * distance) / (0.01 * duration) * dir);
        inertia = 0;
        return;
      }
      inertia = k < 1 ? requestAnimationFrame(step) : 0;
    };
    inertia = requestAnimationFrame(step);
  };

  el.addEventListener('pointerdown', (e) => {
    // A new touch with no other finger down starts afresh. A finger lifted somewhere the
    // terminal didn't hear of (over the key bar, a system gesture) was left counted as down:
    // every next touch looked like a second finger, and scrolling stopped for good.
    if (e.isPrimary) {
      touches.clear();
      multi = false;
    }
    // (and the terminal hears where its fingers lift, wherever that is)
    try {
      el.setPointerCapture(e.pointerId);
    } catch { /* not capturable: fine */ }
    caughtFling = inertia !== 0 || wheelFrame !== 0; // a tap that only stops the scrolling isn't a tap
    stopInertia();
    // (a full-screen program's queued scroll steps stop too)
    cancelAnimationFrame(wheelFrame);
    wheelFrame = 0;
    wheelLines = 0;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size >= 2) {
      if (!multi) startMulti();
      return;
    }
    if (multi) return; // (one finger of two, still down)
    downScroll = s.renderer.scrollPx;
    downAt = performance.now();
    startX = e.clientX;
    startY = lastY = e.clientY;
    lastT = performance.now();
    acc = 0;
    track = [[lastT, e.clientY]];
    moved = false;
    pressed = false;
    t0 = Date.now();
    clearTimeout(longTimer);
    longTimer = window.setTimeout(() => {
      if (!moved) {
        // on the pinned input box (reading back in an agent): the line under it isn't what
        // the finger is on — nothing to select there
        const dock = s.renderer.dockRect();
        if (dock && startY >= dock.top) return;
        pressed = true;
        haptic();
        if (selOwner && selOwner !== s) endSelection();
        // a word still being composed goes in first (Cut / Paste must find the selection)
        settleComposing();
        // the word under the finger is selected where it is, like in any app: in the line
        // being typed (cut, paste over it too), anywhere else to copy
        const spot = s.editSpot(startX, startY);
        if (spot) {
          if (!s.edit.selectWord(spot)) s.edit.clearSelection();
          showSelectionBar(s, { x: startX, y: startY }, 'input');
        } else {
          if (!s.edit.selectScreenWord(s.screenSpot(startX, startY))) s.edit.clearSelection();
          showSelectionBar(s, { x: startX, y: startY }, 'screen');
        }
      }
    }, 650);
  });
  el.addEventListener('pointermove', (e) => {
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (multi) return; // (two fingers, or the one left down after the other lifted: nothing)
    if (pressed) return; // (a word was just selected under the finger: it stays put)
    if (!moved && (Math.abs(e.clientY - startY) > 8 || Math.abs(e.clientX - startX) > 8)) {
      moved = true;
      clearTimeout(longTimer);
      // (scrolling starts from here, as on Android: the content doesn't jump by the 8 px it
      // took to tell a scroll from a tap)
      if (Math.abs(e.clientY - startY) > 8) lastY = startY + Math.sign(e.clientY - startY) * 8;
    }
    if (!moved) return;
    const now = performance.now();
    const dy = e.clientY - lastY;
    track.push([now, e.clientY]);
    if (track.length > 24) track.shift();
    lastY = e.clientY;
    lastT = now;
    dragScroll(dy, e.clientX, e.clientY);
  });
  const end = (e: PointerEvent) => {
    touches.delete(e.pointerId);
    clearTimeout(longTimer);
    if (multi) {
      if (touches.size === 0) multi = false;
      return; // (no fling, no tap)
    }
    if (e.type !== 'pointerup') {
      letGo();
      return;
    }
    if (pressed) {
      pressed = false;
      return; // (the long-press did its work: no tap, no fling)
    }
    if (moved) {
      if (letGo()) return; // springs back instead of flinging on
      const v = flingSpeed(performance.now());
      if (Math.abs(v) > 0.1) startInertia(v, e.clientX, e.clientY);
      return;
    }
    if (caughtFling) return;
    // a tap on the input box pinned at the bottom (while reading back): back to it
    const dock = s.renderer.dockRect();
    if (dock && e.clientY >= dock.top && Date.now() - t0 < 600) {
      s.scrollToBottom();
      focusTerminalKeyboard();
      return;
    }
    if (Date.now() - t0 < 600) {
      if (selOwner) {
        endSelection(); // a tap anywhere ends a selection (and does nothing else)
        return;
      }
      // Programs that take taps themselves (mouse mode) or fill the screen get the tap as it
      // is (not as a file to open — every row of a file manager has a file name on it).
      const own = s.mouseTracking || s.term.buffer.active.type === 'alternate';
      // a tap in the line being typed puts the cursor there, as in any text field
      const spot = own ? null : s.editSpot(e.clientX, e.clientY);
      if (spot) {
        settleComposing();
        void s.edit.moveCaret(spot);
        focusTerminalKeyboard();
        return;
      }
      const url = s.urlAt(e.clientX, e.clientY);
      if (url) {
        bridge.openUrl(url); // the user tapped it
        return;
      }
      // (names in the Android shell are the phone's, not Ubuntu's: not looked up there)
      const ubuntuFiles = !own && s.kind !== 'android';
      const file = ubuntuFiles ? s.fileAt(e.clientX, e.clientY) : null;
      if (file) {
        openTappedFile(s, file); // report.pdf, ~/site/index.html …
        return;
      }
      // a folder's name (ls output, a path an agent printed): its files, to open one
      const word = !ubuntuFiles || s.nearInput(e.clientX, e.clientY) ? null : s.wordAt(e.clientX, e.clientY);
      if (word) {
        void tapWord(s, word, e.clientX, e.clientY);
        return;
      }
      s.click(e.clientX, e.clientY);
      // a tap anywhere else on the terminal brings up the keyboard
      focusTerminalKeyboard();
    }
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('lostpointercapture', (e) => {
    if (touches.has(e.pointerId)) end(e);
  });
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    scrollBy(-e.deltaY, e.clientX, e.clientY);
  }, { passive: false });
}

/**
 * Re-measure the terminal once the layout has been still for a moment — never in the middle
 * of a change (the keyboard sliding, a rotation): a passing in-between size would resize the
 * terminal and make the shell redraw (the screen jumps), only to resize it back.
 */
function fitSoon() {
  clearTimeout(fitTimer);
  const t0 = performance.now();
  fitTimer = window.setTimeout(function settle() {
    // (a slide that never reports its end doesn't hold it off for more than a second)
    if (insetsMoving && performance.now() - t0 < 1000) {
      fitTimer = window.setTimeout(settle, 120);
      return;
    }
    active?.fit();
  }, 250);
}

// ---- the shell prompt's styles (Settings → Prompt style; drawn by the shell, see bashrc) ----
const PROMPT_STYLES: { id: string; name: string; note: string }[] = [
  { id: 'frame', name: 'Frame', note: 'The folder on top, joined to the line you type' },
  { id: 'calm', name: 'Calm', note: 'The same without the frame, quiet colours' },
  { id: 'line', name: 'Line', note: 'A line fading out to the right' },
  { id: 'powerline', name: 'Powerline', note: 'Pastel segments, the clock' },
  { id: 'pure', name: 'Pure', note: 'One quiet line — how long a command took, on the right' },
  { id: 'rainbow', name: 'Rainbow', note: 'Slanted colour blocks, a rule to the time' },
  { id: 'lean', name: 'Lean', note: 'Rainbow’s line in coloured text only' },
  { id: 'capsule', name: 'Capsule', note: 'Rounded capsules on a framed line' },
  { id: 'simple', name: 'Simple', note: 'Just the folder and ❯' },
];
/** A small picture of a prompt style (HTML), as the shell draws it. */
function promptPicture(id: string): string {
  const ic = (cp: number) => `<i class="pi">${String.fromCodePoint(cp)}</i>`;
  const t = (fg: string, text: string, bg = '') => `<span style="color:rgb(${fg})${bg ? `;background:rgb(${bg})` : ''}">${text}</span>`;
  const dark = '30,30,46';
  const ok = t('166,227,161', '❯');
  const cursor = '<span class="pc"></span>';
  switch (id) {
    case 'frame':
      return `<div>${t('90,97,132', '╭─ ')}<b>${t('137,220,235', `${ic(0xf07b)} src`)}</b> ${t('166,227,161', `${ic(0xe0a0)} main`)}</div><div>${t('90,97,132', '╰─')}${ok} ${cursor}</div>`;
    case 'calm':
      return `<div>${t('139,125,255', ic(0xf07b))} <b>src</b> ${t('111,118,144', `${ic(0xe0a0)} main`)}</div><div>${ok} ${cursor}</div>`;
    case 'line':
      return `<div class="pfill"><span>${t('245,169,127', ic(0xf07b))} <b>src</b> ${t('166,227,161', `${ic(0xe0a0)} main`)}</span><span class="prule fade"></span></div><div>${t('245,169,127', '❯')} ${cursor}</div>`;
    case 'pure':
      return `<div>${t('116,169,233', '~/src')} ${t('140,200,120', 'main')} ${ok} ${cursor}<span class="pr">${t('138,143,163', '5s')}</span></div>`;
    case 'rainbow': {
      const seg = (bg: string, fg: string, text: string, next: string) =>
        t(fg, text, bg) + t(bg, ic(0xe0bc), next);
      const left = seg('58,58,64', '220,220,225', ` ${ic(0xf17c)} `, '38,100,190') +
        seg('38,100,190', '240,244,250', ` ${ic(0xf07b)} ~/src `, '88,148,40') +
        t('20,24,16', ` ${ic(0xe0a0)} main `, '88,148,40') + t('88,148,40', ic(0xe0bc));
      const right = t('196,160,0', ic(0xe0ba)) + t('30,26,0', ` 5s ${ic(0xf252)} `, '196,160,0') +
        t('200,200,204', ic(0xe0ba), '196,160,0') + t('28,28,32', ` 16:23 ${ic(0xf017)} `, '200,200,204');
      return `<div class="pfill">${left}<span class="prule"></span>${right}</div><div>${ok} ${cursor}</div>`;
    }
    case 'lean':
      return `<div class="pfill">${t('150,150,160', ` ${ic(0xf17c)} `)}${t('116,169,233', `${ic(0xf07b)} ~/src`)}${t('140,200,120', ` ${ic(0xe0a0)} main`)}` +
        `<span class="prule"></span>${t('220,190,90', `5s ${ic(0xf252)} `)}${t('150,150,160', ` 16:23 ${ic(0xf017)}`)}</div><div>${ok} ${cursor}</div>`;
    case 'capsule': {
      const cap = (bg: string, text: string) => t(bg, ic(0xe0b6)) + t(dark, text, bg) + t(bg, ic(0xe0b4));
      const line = t('108,112,134', '─');
      return `<div>${t('108,112,134', '╭─')}${cap('203,166,247', `${ic(0xf007)} root`)}${line}${cap('137,180,250', `${ic(0xf07b)} ~/src`)}${line}${cap('166,227,161', `${ic(0xe0a0)} main`)}` +
        `<span class="pr"><span class="pclock">${ic(0xf017)} 4:23 PM</span></span></div><div>${t('108,112,134', '╰─')}${ok} ${cursor}</div>`;
    }
    case 'simple':
      return `<div>${t('137,220,235', '~/src')} ${ok} ${cursor}</div>`;
    default: {
      const pl = (bg: string, text: string, next: string) => t(dark, text, bg) + t(bg, ic(0xe0b0), next);
      return `<div>${t('245,169,127', ic(0xe0b6))}${pl('245,169,127', ` ${ic(0xf007)} root `, '243,139,168')}${pl('243,139,168', ` ${ic(0xf07b)} ~/src `, '249,226,175')}` +
        `${t(dark, ` ${ic(0xe0a0)} main `, '249,226,175')}${t('249,226,175', ic(0xe0b4))}<span class="pr"><span class="pclock">${ic(0xf017)} 4:23 PM</span></span></div><div>${ok} ${cursor}</div>`;
    }
  }
}

// ---- text size changes, animated (Settings → Text size) ----
/**
 * Once the terminal has its new size and the program has redrawn for it (quiet for a moment,
 * or it's taking too long), [then] runs — on the frame that shows the new picture.
 */
function whenRedrawn(s: TerminalSession, quick: boolean, then: () => void) {
  const t0 = performance.now();
  // A full-screen redraw (agents clear the screen first, then draw in pieces with pauses):
  // done once the screen is about as full as before, not at the first pause. The shell's
  // prompt redraws at once.
  const before = s.filledRows() / Math.max(1, s.term.rows);
  const [minWait, quietFor, cap] = quick ? [45, 45, 600] : [160, 130, 1600];
  const check = () => {
    if (sessions.get(s.id) !== s) return;
    const now = performance.now();
    const quiet = now - s.renderer.lastOutput;
    const full = s.filledRows() / Math.max(1, s.term.rows) >= before * 0.6 || now - t0 > cap * 0.6;
    if ((now - t0 > minWait && quiet > quietFor && full) || now - t0 > cap) {
      s.renderer.schedule();
      requestAnimationFrame(() => requestAnimationFrame(then));
    } else window.setTimeout(check, 16);
  };
  window.setTimeout(check, 20);
}

/**
 * A new text size from Settings, without the jumps: the picture as it is stays on screen
 * while the terminal takes the size and its program redraws, then fades into the new one.
 */
function zoomTo(size: number) {
  const s = document.hidden ? null : active;
  if (!s || !prefs.animations || s.renderer.options.fontSize === size) {
    setFontSize(size);
    return;
  }
  s.renderer.freezePicture();
  setFontSize(size);
  whenRedrawn(s, false, () => s.renderer.revealPicture(220));
}

function setFontSize(size: number) {
  prefs.fontSize = size;
  // (a terminal already at this size isn't drawn again)
  for (const s of sessions.values()) if (s.renderer.options.fontSize !== size) s.renderer.setOptions({ fontSize: size });
  active?.fit();
  savePrefs();
}

// ================================================================ extra keys
interface KeyDef {
  label?: string;
  icon?: string;
  key?: NamedKey;
  text?: string;
  latch?: 'ctrl' | 'alt';
  act?: 'keyboard';
  repeat?: boolean;
}
// One row of the keys a phone keyboard lacks (everything else is on the keyboard).
const KEYS: KeyDef[] = [
  { label: 'Esc', key: 'Escape' },
  { label: 'Tab', key: 'Tab' },
  { label: 'Ctrl', latch: 'ctrl' },
  { label: '^C', text: '\x03' },
  { label: '←', key: 'ArrowLeft', repeat: true },
  { label: '↑', key: 'ArrowUp', repeat: true },
  { label: '↓', key: 'ArrowDown', repeat: true },
  { label: '→', key: 'ArrowRight', repeat: true },
  { icon: 'keyboard', act: 'keyboard' },
];

function buildKeyBar() {
  const bar = $('#extra-keys');
  {
    for (const k of KEYS) {
      const b = h('button', { class: 'key' + (k.latch ? ' latch' : '') });
      if (k.icon) b.append(svg(k.icon));
      else b.textContent = k.label!;
      if (k.act === 'keyboard') b.setAttribute('aria-label', 'Keyboard');
      let repeat = 0;
      const fire = () => {
        if (k.act === 'keyboard') {
          if (keyboardShown) hideKeyboard();
          else focusTerminalKeyboard();
          return;
        }
        if (!active) return;
        // a word still being composed on the smart keyboard goes first, and the keyboard's
        // copy of the line is dropped (^C, ↑, Tab … change the line under it)
        settleComposing();
        if (k.latch) {
          latch[k.latch] = !latch[k.latch];
          b.classList.toggle('on', !!latch[k.latch]);
          return;
        }
        const m = consumeLatch();
        active.input(k.key ? namedKeySeq(k.key, m, active.appCursor) : applyMods(k.text!, m));
      };
      // fingers on this key: it repeats until the last one lifts
      const down = new Set<number>();
      // pointerdown + preventDefault keeps the soft keyboard open
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        haptic();
        b.classList.add('pressed');
        down.add(e.pointerId);
        fire();
        clearTimeout(repeat);
        if (k.repeat) {
          repeat = window.setTimeout(function loop() {
            fire();
            repeat = window.setTimeout(loop, 55);
          }, 380);
        }
      });
      const stop = (e: PointerEvent) => {
        down.delete(e.pointerId);
        if (down.size) return;
        clearTimeout(repeat);
        b.classList.remove('pressed');
      };
      b.addEventListener('pointerup', stop);
      b.addEventListener('pointerleave', stop);
      b.addEventListener('pointercancel', stop);
      bar.append(b);
    }
  }
}

// ================================================================ bottom sheet
function sheetOpen() {
  const sheet = $('#sheet');
  return !sheet.hidden && !sheet.classList.contains('closing');
}
let sheetHideTimer = 0;
function openSheet(title: string, ...content: Kid[]) {
  endSelection(); // (its bar would float over the sheet and act on the terminal behind it)
  const sheet = $('#sheet');
  const backdrop = $('#sheet-backdrop');
  const body = sheet.querySelector('.sheet-body') as HTMLElement;
  // a sheet replacing another (New session → its folder): the sheet stays, its height eases to the new
  // content and the content fades in, instead of a jump
  const swap = !sheet.hidden;
  settleComposing();
  clearTimeout(sheetHideTimer);
  // (before measuring: with "closing" on, its slide-down would start, and taking it off
  // again would replay the slide-up from the bottom — the sheet stays where it is instead)
  sheet.classList.remove('closing');
  backdrop.classList.remove('closing');
  sheet.style.transform = '';
  backdrop.style.opacity = '';
  sheet.style.animation = swap ? 'none' : '';
  backdrop.style.animation = swap ? 'none' : '';
  const h0 = swap ? sheet.offsetHeight : 0;
  body.replaceChildren(...([title ? h('h3', {}, title) : null, ...content].filter(Boolean) as Node[]));
  backdrop.hidden = false;
  sheet.hidden = false;
  sheet.scrollTop = 0;
  if (swap && prefs.animations) {
    const h1 = sheet.offsetHeight;
    if (h1 !== h0) {
      sheet.animate([{ transform: `translateY(${h1 - h0}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
    }
    body.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 140, easing: 'ease-out' });
  }
  // the terminal's keyboard would squeeze the sheet into a strip above it (not for a sheet
  // that wants typing: the keyboard moves on to its field)
  if (keyboardShown && !body.querySelector('[data-autofocus]')) hideKeyboard();
}
function closeSheet() {
  const sheet = $('#sheet');
  const backdrop = $('#sheet-backdrop');
  if (sheet.hidden) return;
  // a field in it had the keyboard: the keyboard goes with the sheet (the terminal didn't
  // have it any more, and the page would think it's still up)
  if (sheet.contains(document.activeElement) && (document.activeElement as HTMLElement).matches('input, textarea')) hideKeyboard();
  sheet.style.animation = '';
  backdrop.style.animation = '';
  sheet.classList.add('closing');
  backdrop.classList.add('closing');
  clearTimeout(sheetHideTimer);
  sheetHideTimer = window.setTimeout(() => {
    sheet.hidden = true;
    backdrop.hidden = true;
    sheet.style.transform = '';
    backdrop.style.opacity = '';
    dropSample(); // (Settings' little terminal goes with it)
    sheet.classList.remove('closing');
    backdrop.classList.remove('closing');
  }, 190);
}
function action(ic: string, title: string, sub: string, run: () => void, danger = false) {
  const b = h('button', { class: 'action' + (danger ? ' danger' : '') },
    h('span', { class: 'a-icon' }, svg(ic)),
    h('span', { class: 'a-main' }, title, sub ? h('span', { class: 'a-sub' }, sub) : null));
  b.onclick = () => {
    haptic();
    closeSheet();
    run();
  };
  return b;
}

function openNewSessionSheet() {
  openSheet('New session', h('div', { class: 'action-list' },
    action('sparkle', 'Antigravity', 'Launch the Antigravity CLI', () => askFolder('agy')),
    action('claude', 'Claude Code', 'Launch Anthropic’s Claude Code', () => askFolder('claude')),
    action('codex', 'Codex', 'Launch OpenAI’s Codex CLI', () => askFolder('codex')),
    action('opencode', 'OpenCode', 'Launch OpenCode — many models, some free', () => askFolder('opencode')),
    action('terminal', 'Ubuntu shell', 'Bash in Ubuntu 24.04', () => askFolder('ubuntu')),
    action('android', 'Android shell', 'The phone’s own /system/bin/sh', () => newSession('android')),
  ));
}

// ================================================================ folder picker
// Antigravity, Claude Code and the shell start in a folder picked here: a recent one with one
// tap, or one found by browsing (home, the phone's storage).
const RECENT_DIRS = 'recentDirs';
const KIND_NAME: Record<string, string> = { agy: 'Antigravity', claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', ubuntu: 'Ubuntu shell' };

function recentDirs(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_DIRS) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.startsWith('/')).slice(0, 6) : [];
  } catch {
    return [];
  }
}
function saveRecentDirs(list: string[]) {
  try {
    localStorage.setItem(RECENT_DIRS, JSON.stringify(list.slice(0, 6)));
  } catch { /* no storage */ }
}

/** Where a session starts unless told otherwise: the phone's work folder, else home. */
const startFolder = () => hostState.work || homeDir();
const homeDir = () => hostState.home || '/root';
/** /root/a/b → ~/a/b */
function tildify(p: string) {
  const home = homeDir();
  return p === home ? '~' : p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p;
}
function dirName(p: string) {
  return p === homeDir() ? 'Home' : (p.split('/').filter(Boolean).pop() ?? '/');
}
/** A long path keeps its start and its end: ~/storage/…/project/src */
function shortPath(p: string, max = 40) {
  const t = tildify(p);
  if (t.length <= max) return t;
  const parts = t.split('/');
  let tail = parts.pop()!;
  while (parts.length > 1 && `${parts[0]}/…/${parts[parts.length - 1]}/${tail}`.length <= max) tail = `${parts.pop()}/${tail}`;
  return `${parts[0]}/…/${tail}`;
}
const parentDir = (p: string) => (p === '/' ? '/' : p.slice(0, p.lastIndexOf('/')) || '/');
const childDir = (p: string, name: string) => (p === '/' ? `/${name}` : `${p}/${name}`);

function folderRow(icon: string, title: string, sub: string, onClick: () => void, cls = '') {
  const b = h('button', { class: `action fp-row ${cls}` },
    h('span', { class: 'a-icon' }, svg(icon)),
    h('span', { class: 'a-main' }, h('span', { class: 'a-title' }, title), sub ? h('span', { class: 'a-sub' }, sub) : null),
    cls.includes('browse') ? svg('chevron', 'chev') : null);
  b.onclick = () => {
    haptic();
    onClick();
  };
  return b;
}

/** Antigravity / Claude Code / a shell: in which folder? */
function askFolder(kind: SessionKind) {
  if (kind === 'android' || hostState.ubuntu !== 'ready') {
    newSession(kind); // (the Android shell has no folders to pick; no Ubuntu: it says so)
    return;
  }
  const recent = recentDirs();
  // the work folder is always offered; the ones used last under it
  const start = [...new Set([startFolder(), ...recent])].slice(0, 6);
  const places: [string, string, string][] = [['home', 'Home', homeDir()]];
  if (hostState.host === 'android') {
    places.push(
      ['folder', 'Phone storage', `${homeDir()}/storage/shared`],
      ['down', 'Downloads', `${homeDir()}/storage/downloads`],
      ['folder', 'Documents', `${homeDir()}/storage/documents`],
    );
  }
  const needsAccess = hostState.host === 'android' && !hostState.storage;
  const accountRow = isAgentKind(kind) ? accountPicker(kind) : null;
  openSheet(`Open ${KIND_NAME[kind]} in…`,
    ...(accountRow ? [h('div', { class: 'fp-label' }, 'Account'), accountRow] : []),
    h('div', { class: 'fp-label' }, 'Start in'),
    h('div', { class: 'action-list' },
      ...start.map((p, i) => folderRow(p === homeDir() ? 'home' : 'folder', dirName(p), p === hostState.work ? 'On your phone — see it in Files' : i === 0 ? 'Inside Ubuntu' : shortPath(p),
        () => startIn(kind, p), 'recent'))),
    h('div', { class: 'fp-label' }, 'Choose another folder'),
    h('div', { class: 'action-list' },
      ...places.map(([icon, title, p]) => folderRow(icon, title,
        needsAccess && p !== homeDir() ? 'Needs storage access' : tildify(p),
        () => browseFolder(kind, p), 'browse'))),
  );
}

/**
 * A file name tapped in the terminal (a page or PDF an agent made): it opens — pages, pictures
 * and text in the app, a PDF in the phone's viewer. A bare name is looked for where the shell
 * is, then in the folder the session started in, then at home.
 */
async function openTappedFile(s: TerminalSession, token: string) {
  haptic();
  let p = token;
  if (/^file:\/\//i.test(p)) {
    p = p.replace(/^file:\/\/[^/]*/i, '');
    try {
      p = decodeURIComponent(p);
    } catch { /* as it is */ }
  }
  const res = await bridge.openFile(tapCandidates(s, p));
  if (res === 'notfound') toast(`${p.split('/').pop()} wasn’t found here`);
  else if (res) toast(res);
}

/** Where a name tapped in the terminal may be: as given, or where the shell is, started, home. */
function tapCandidates(s: TerminalSession, p: string): string[] {
  if (p.startsWith('/') || p === '~' || p.startsWith('~/')) return [p];
  const rel = p.replace(/^\.\//, '');
  return [...new Set([s.cwd, s.startDir, homeDir()].filter(Boolean).map((d) => `${d.replace(/\/+$/, '')}/${rel}`))];
}

/**
 * A word tapped in the terminal: a folder's name shows its files; anything else is a plain
 * tap (to the program, and the keyboard comes up). On the phone the lookup answers at once.
 */
let tapWordSeq = 0;
async function tapWord(s: TerminalSession, word: string, x: number, y: number) {
  const seq = ++tapWordSeq;
  const dir = await bridge.findDir(tapCandidates(s, word)).catch(() => '');
  if (seq !== tapWordSeq || s !== active) return;
  if (dir) {
    void showFolder(s, dir);
    return;
  }
  s.click(x, y);
  focusTerminalKeyboard();
}

/** A folder's folders and files: a folder opens in place, a file opens (pictures, PDFs, documents …). */
let showFolderSeq = 0;
async function showFolder(s: TerminalSession, path: string) {
  const seq = ++showFolderSeq;
  const res = await bridge.listFolder(path).catch(() => ({ path, error: 'notfound' } as DirListing & { files?: string[] }));
  if (seq !== showFolderSeq) return;
  const p = res.path || path;
  haptic();
  const up = h('button', { class: 'fp-up', 'aria-label': 'Up' }, svg('chevron'));
  up.onclick = () => {
    haptic();
    if (p !== '/') void showFolder(s, parentDir(p));
  };
  const here = h('button', { class: 'btn btn-primary fp-open' }, svg('terminal'), h('span', {}, 'Terminal here'));
  here.onclick = () => {
    haptic();
    closeSheet();
    void newSession('ubuntu', p);
  };
  const head = h('div', { class: 'fp-head' },
    h('div', { class: 'fp-pathbar' }, up, h('span', { class: 'fp-where' }, tildify(p))),
    here);
  let body: Kid[];
  if (res.error === 'noaccess') {
    const allow = h('button', { class: 'btn btn-secondary' }, svg('shield'), h('span', {}, 'Allow storage access'));
    allow.onclick = () => {
      haptic();
      bridge.requestStorage();
    };
    body = [h('p', { class: 'fp-empty' }, 'AgntkTrmnl can’t see your phone’s files yet.'), allow];
  } else if (res.error) {
    body = [h('p', { class: 'fp-empty' }, 'This folder isn’t there.')];
  } else {
    const dirs = res.dirs ?? [];
    const files = res.files ?? [];
    body = [
      h('div', { class: 'action-list' }, ...cappedRows([
        ...dirs.map((d) => () => folderRow('folder', d, '', () => void showFolder(s, childDir(p, d)), 'browse sub')),
        ...files.map((f) => () => folderRow('file', f, '', () => {
          void bridge.openFile([childDir(p, f)]).then((r) => {
            if (r === 'notfound') toast(`${f} wasn’t found here`);
            else if (r) toast(r);
          });
        }, 'sub file')),
      ])),
      dirs.length || files.length ? null : h('p', { class: 'fp-empty' }, 'This folder is empty.'),
    ];
  }
  openSheet(dirName(p), head, ...body);
}

// ---- more than one account per agent ----
// Each extra account ("profile") keeps its own sign-in (see anticode-account inside Ubuntu), so
// two or three Antigravity or Claude Code tabs can run with different accounts at once.

/** The account an agent opens with: the one picked last ('' the usual one). */
function profileFor(kind: SessionKind): string {
  return isAgentKind(kind) ? prefs.lastProfile?.[kind] ?? '' : '';
}
function pickProfile(kind: SessionKind, name: string) {
  prefs.lastProfile = { ...(prefs.lastProfile ?? {}), [kind]: name };
  savePrefs();
}

/** The folder picker's row of accounts: tap one to use it, + to add one, long-press to remove. */
function accountPicker(kind: SessionKind): HTMLElement {
  const row = h('div', { class: 'acct-chips' });
  const draw = async () => {
    const list = await bridge.listProfiles(kind);
    // a remembered account that was removed: back to the usual one
    if (profileFor(kind) && !list.some((p) => p.name === profileFor(kind))) pickProfile(kind, '');
    const cur = profileFor(kind);
    const chip = (name: string, label: string, sub: string) => {
      const b = h('button', { class: 'acct-chip' + (name === cur ? ' on' : '') },
        h('span', { class: 'ac-name' }, label), sub ? h('span', { class: 'ac-sub' }, sub) : null);
      b.onclick = () => {
        haptic();
        pickProfile(kind, name);
        void draw();
      };
      onLongPress(b, () => accountActions(kind, name, label));
      return b;
    };
    const add = h('button', { class: 'acct-chip add', 'aria-label': 'Add an account' }, svg('plus'), h('span', { class: 'ac-name' }, 'Account'));
    add.onclick = () => addAccount(kind);
    row.replaceChildren(
      chip('', bridge.accountEmail(kind, '') || 'Main account', bridge.accountEmail(kind, '') ? 'main' : ''),
      ...list.map((p) => chip(p.name, p.email || p.name, p.email ? p.name : 'not signed in yet')),
      add);
  };
  void draw();
  return row;
}

function addAccount(kind: SessionKind) {
  const input = h('input', { class: 'text-input', type: 'text', maxlength: '20', placeholder: 'work, personal, team…', spellcheck: 'false', autocapitalize: 'off', 'data-autofocus': '1' }) as HTMLInputElement;
  const err = h('p', { class: 'note warn' });
  err.hidden = true;
  const save = async () => {
    const name = input.value.trim().replace(/\s+/g, '-');
    const res = await bridge.createProfile(kind, name);
    if (res) {
      err.textContent = res;
      err.hidden = false;
      return;
    }
    pickProfile(kind, name);
    toast(`${KIND_NAME[kind]} opens with “${name}” — sign in when it starts`);
    askFolder(kind); // back to the folder picker, the new account picked
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void save();
  });
  const btn = h('button', { class: 'btn btn-primary' }, 'Add');
  btn.onclick = () => void save();
  openSheet(`New ${KIND_NAME[kind]} account`,
    h('p', { class: 'note' }, `A name for it. ${KIND_NAME[kind]} asks you to sign in the first time it opens with it; each account stays signed in on its own, so several can run at once.`),
    input, err,
    h('div', { class: 'sheet-actions' }, btn));
  setTimeout(() => {
    if (sheetOpen() && input.isConnected) input.focus(); // (not once the sheet was put away)
  }, 250);
}

/** A long-press on an account: sign it out (it signs in afresh), or remove an extra one. */
function accountActions(kind: SessionKind, name: string, label: string) {
  const open = () => [...sessions.values()].some((s) => s.alive && (s.kind === kind ? s.profile === name : !name && s.agent === kind));
  const signOut = async () => {
    if (open()) {
      toast('Close its tabs first');
      return;
    }
    const ok = await bridge.signOut(kind, name);
    toast(ok ? `${label} signed out — sign in when ${KIND_NAME[kind]} opens` : 'It couldn’t be signed out');
    askFolder(kind);
  };
  openSheet(label,
    h('div', { class: 'action-list' },
      action('power', 'Sign out', `${KIND_NAME[kind]} asks to sign in again next time — conversations and settings stay`, () => void signOut()),
      name ? action('trash', 'Remove this account', 'Its sign-in and settings go; your files stay', () => removeAccount(kind, name, label), true) : null,
      action('x', 'Cancel', '', () => askFolder(kind))));
}

function removeAccount(kind: SessionKind, name: string, label: string) {
  const btn = h('button', { class: 'btn btn-danger' }, 'Remove');
  btn.onclick = async () => {
    if ([...sessions.values()].some((s) => s.kind === kind && s.profile === name && s.alive)) {
      toast('Close its tabs first');
      return;
    }
    const ok = await bridge.deleteProfile(kind, name);
    if (ok && profileFor(kind) === name) pickProfile(kind, '');
    toast(ok ? `Removed ${label}` : 'It couldn’t be removed');
    askFolder(kind);
  };
  const back = h('button', { class: 'btn' }, 'Keep');
  back.onclick = () => askFolder(kind);
  openSheet(`Remove ${label}?`,
    h('p', { class: 'note' }, `${KIND_NAME[kind]} forgets this account here: its sign-in and settings for it. Your files and projects stay.`),
    h('div', { class: 'sheet-actions' }, back, btn));
}

async function startIn(kind: SessionKind, p: string) {
  // a remembered folder that's gone: say so instead of starting somewhere else
  const res = await bridge.listDir(p).catch(() => null);
  if (res?.error === 'notfound') {
    saveRecentDirs(recentDirs().filter((x) => x !== p));
    toast(`${tildify(p)} isn’t there any more`);
    askFolder(kind);
    return;
  }
  saveRecentDirs([p, ...recentDirs().filter((x) => x !== p)]);
  closeSheet();
  newSession(kind, p);
}

let browseSeq = 0;
async function browseFolder(kind: SessionKind, path: string) {
  const seq = ++browseSeq;
  const res = await bridge.listDir(path).catch((): DirListing => ({ path, error: 'notfound' }));
  if (seq !== browseSeq || !sheetOpen()) return; // another tap came first / the sheet was closed
  const p = res.path;
  const up = h('button', { class: 'fp-up', 'aria-label': 'Up' }, svg('chevron'));
  up.onclick = () => {
    haptic();
    if (p === '/') askFolder(kind);
    else browseFolder(kind, parentDir(p));
  };
  const open = h('button', { class: 'btn btn-primary fp-open' }, svg('check'), h('span', {}, `Open here`));
  open.onclick = () => {
    haptic();
    startIn(kind, p);
  };
  if (res.error) open.setAttribute('disabled', '');
  const head = h('div', { class: 'fp-head' },
    h('div', { class: 'fp-pathbar' }, up, h('span', { class: 'fp-where' }, tildify(p))),
    open);

  let body: Kid[];
  if (res.error === 'noaccess') {
    const allow = h('button', { class: 'btn btn-secondary' }, svg('shield'), h('span', {}, 'Allow storage access'));
    allow.onclick = () => {
      haptic();
      bridge.requestStorage();
    };
    body = [h('p', { class: 'fp-empty' }, 'AgntkTrmnl can’t see your phone’s files yet.'), allow];
  } else if (res.error) {
    body = [h('p', { class: 'fp-empty' }, 'This folder isn’t there.')];
  } else {
    const dirs = res.dirs ?? [];
    body = [
      h('div', { class: 'action-list' },
        newFolderRow(kind, p),
        ...cappedRows(dirs.map((d) => () => folderRow('folder', d, '', () => browseFolder(kind, childDir(p, d)), 'browse sub')))),
      dirs.length ? null : h('p', { class: 'fp-empty' }, 'No folders in here — open it, or make one.'),
    ];
  }
  openSheet(`Open ${KIND_NAME[kind]} in…`, head, ...body);
}

/** "New folder": a name field in place of the row; the new folder is opened in the browser. */
function newFolderRow(kind: SessionKind, parent: string) {
  const row = folderRow('plus', 'New folder', '', () => {
    const input = h('input', { class: 'text-input', type: 'text', maxlength: '120', spellcheck: 'false', placeholder: 'Folder name' }) as HTMLInputElement;
    const make = h('button', { class: 'btn btn-primary' }, 'Create');
    const create = async () => {
      const name = input.value.trim();
      if (!name || name === '.' || name === '..' || /[/\x00]/.test(name)) {
        toast('Pick a name without “/”');
        return;
      }
      const err = await bridge.makeDir(childDir(parent, name));
      if (err) toast(err);
      else browseFolder(kind, childDir(parent, name));
    };
    make.onclick = create;
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') create();
    });
    row.replaceWith(h('div', { class: 'fp-new' }, input, make));
    input.focus();
  }, 'new');
  return row;
}

function copyDebugLog() {
  bridge.copyText(
    [
      `AgntkTrmnl debug log — ${new Date().toISOString()}`,
      `host=${bridge.host} ubuntu=${hostState.ubuntu} storage=${hostState.storage} ua=${navigator.userAgent}`,
      `--- JavaScript errors (${jsErrors.length}) ---`,
      ...jsErrors,
      active ? active.debugDump() : '(no session open)',
    ].join('\n'),
  );
  toast('Debug log copied');
}

// ================================================================ settings
let sample: TerminalSession | null = null;
function dropSample() {
  sample?.dispose();
  sample = null;
}
function samplePreview(): HTMLElement {
  dropSample();
  sample = new TerminalSession({ write() {}, resize() {} } as unknown as Bridge, '_sample', 'ubuntu', rendererOpts());
  sample.renderer.el.dataset.cursor = prefs.cursor;
  sample.renderer.floatPan = false;
  sample.term.resize(38, 4);
  sample.term.write(
    '\x1b[38;2;166;227;161m~\x1b[0m \x1b[38;2;137;180;250m❯\x1b[0m agy "বাংলায় লিখুন"\r\n' +
    '\x1b[38;2;245;169;127m✦\x1b[0m Hello! ক্ষমা, স্ত্রী, কৃষ্ণ, জ্ঞান\r\n' +
    '\x1b[2m│\x1b[0m Bangla + English │ সন্ত্রাস │\r\n' +
    '\x1b[38;2;137;180;250m❯\x1b[0m ',
  );
  return h('div', { class: 'preview' }, sample.renderer.el);
}

/** Settings that aren't needed often, folded under their title. */
const folded = (title: string, ...kids: Kid[]) =>
  h('details', { class: 'advanced' }, h('summary', {}, h('span', {}, title), svg('chevron')), ...kids);

function openSettingsSheet() {
  const preview = h('div', {}, samplePreview());
  const refreshPreview = () => preview.replaceChildren(samplePreview());

  let dragFont = prefs.fontSize;
  let dragBn = prefs.bnScale;
  const range = (label: string, min: number, max: number, step: number, value: number, fmt: (v: number) => string,
    onInput: (v: number) => void, onDone: () => void) => {
    const val = h('span', { class: 'val' }, fmt(value));
    const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) }) as HTMLInputElement;
    input.oninput = () => {
      val.textContent = fmt(+input.value);
      onInput(+input.value);
    };
    input.onchange = onDone;
    return h('div', { class: 'setting' }, h('div', { class: 'setting-row' }, h('span', { class: 's-title' }, label), val), input);
  };

  const swatches = h('div', { class: 'swatches' },
    ...(Object.keys(THEME_LABELS) as ThemeName[]).map((name) => {
      const t = THEMES[name];
      const b = h('button', { class: 'swatch' + (prefs.theme === name ? ' on' : '') },
        h('div', { class: 'sw-colors' },
          ...[t.background, t.ansi[1], t.ansi[2], t.ansi[4], t.ansi[5]].map((c) => h('span', { style: `background:${c}` }))),
        THEME_LABELS[name]);
      b.onclick = () => {
        prefs.theme = name;
        savePrefs();
        applyTheme();
        swatches.querySelectorAll('.swatch').forEach((x) => x.classList.toggle('on', x === b));
        refreshPreview();
      };
      return b;
    }));

  const cursorSeg = h('div', { class: 'segmented' },
    ...(['block', 'bar', 'underline'] as CursorStyle[]).map((c) => {
      const b = h('button', { class: prefs.cursor === c ? 'on' : '' }, c[0].toUpperCase() + c.slice(1));
      b.onclick = () => {
        prefs.cursor = c;
        savePrefs();
        for (const s of sessions.values()) s.renderer.el.dataset.cursor = c;
        cursorSeg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
        refreshPreview();
      };
      return b;
    }));

  // the shell prompt's look: a card per style, each with a small picture of it
  const promptList = h('div', { class: 'prompt-styles' });
  const pickPrompt = (id: string) => {
    promptList.querySelectorAll('.ps-card').forEach((c) => c.classList.toggle('on', (c as HTMLElement).dataset.id === id));
  };
  for (const st of PROMPT_STYLES) {
    const card = h('button', { class: 'ps-card', 'data-id': st.id },
      h('div', { class: 'ps-head' }, h('b', {}, st.name), h('span', {}, st.note)));
    const pic = h('div', { class: 'ps-pic' });
    pic.innerHTML = promptPicture(st.id);
    card.append(pic);
    card.onclick = () => {
      bridge.setPromptStyle(st.id);
      pickPrompt(st.id);
      // shells waiting at an empty prompt show it at once (a fresh prompt); the others at
      // their next one
      for (const x of sessions.values()) {
        if (x.alive && x.edit.atPrompt && x.term.buffer.active.type === 'normal' && !x.edit.hasText()) x.input('\r');
      }
    };
    promptList.append(card);
  }
  void bridge.getPromptStyle().then(pickPrompt);

  const toggle = (title: string, sub: string, checked: boolean, onChange: (v: boolean) => void) => {
    const input = h('input', { type: 'checkbox' }) as HTMLInputElement;
    input.checked = checked;
    input.onchange = () => onChange(input.checked);
    return h('div', { class: 'setting' },
      h('div', { class: 'setting-row' },
        h('div', {}, h('div', { class: 's-title' }, title), h('div', { class: 's-sub' }, sub)),
        h('label', { class: 'switch' }, input, h('span', {}))));
  };

  const resetBtn = h('button', { class: 'btn btn-secondary' }, 'Open claude.ai in the app again');
  resetBtn.onclick = () => {
    bridge.resetDashboardChoices();
    toast('Dashboards will open in the app again');
  };
  const urlField = (key: 'remoteUrl' | 'claudeUrl' | 'codexUrl' | 'opencodeUrl') => {
    const input = h('input', { class: 'text-input', type: 'url', spellcheck: 'false' }) as HTMLInputElement;
    input.value = prefs[key];
    input.onchange = () => {
      let v = input.value.trim();
      if (v && !/^[a-z][\w+.-]*:/i.test(v)) v = `https://${v}`; // "claude.ai/code"
      let ok = !v;
      try {
        ok ||= ['https:', 'http:'].includes(new URL(v).protocol);
      } catch { /* not a URL */ }
      if (!ok) {
        toast('Enter a web address (https://…)');
        input.value = prefs[key];
        return;
      }
      prefs[key] = v || DEFAULT_PREFS[key];
      input.value = prefs[key];
      savePrefs();
    };
    return input;
  };

  openSheet('Settings',
    h('div', { class: 'setting' }, h('div', { class: 's-title' }, 'Theme'), swatches),
    h('div', { class: 'setting' }, h('div', { class: 's-title' }, 'Preview'), preview),
    // while dragging only the preview changes; the terminals once the finger lifts (each
    // change resizes them and makes their programs redraw)
    // (the setting itself too: a sheet closed mid-drag leaves everything as it was)
    range('Text size', 9, 28, 1, prefs.fontSize, (v) => `${v}px`, (v) => {
      dragFont = v;
      sample?.renderer.setOptions({ fontSize: v });
    }, () => zoomTo(dragFont)),
    range('Bangla letter size', 0.8, 1.3, 0.05, prefs.bnScale, (v) => `${Math.round(v * 100)}%`, (v) => {
      dragBn = v;
      sample?.renderer.setOptions({ bnScale: v });
    }, () => {
      prefs.bnScale = dragBn;
      for (const s of sessions.values()) s.renderer.setOptions({ bnScale: dragBn });
      savePrefs();
    }),
    h('div', { class: 'setting' }, h('div', { class: 's-title' }, 'Cursor'), cursorSeg),
    toggle('Notify when a task finishes', 'When an agent answers while you’re elsewhere.', notifyWhenDone, (v) => {
      notifyWhenDone = v;
      bridge.setNotifyWhenDone(v);
    }),
    toggle('Animations', 'Fades, glides and slides.', prefs.animations, (v) => {
      prefs.animations = v;
      savePrefs();
      applyMotion();
      for (const s of sessions.values()) s.renderer.setOptions({ animate: v });
    }),
    toggle('Smart keyboard', 'Suggestions and Bangla typing, like in a chat app. Off: raw keys.', prefs.kbSmart, (v) => {
      prefs.kbSmart = v;
      savePrefs();
      settleComposing();
      bridge.setKeyboardSmart(v);
    }),
    // (agy-auto in Ubuntu starts Antigravity in Auto mode; this goes further, with no checks at all)
    toggle('Antigravity: approve everything',
      'It starts in Auto mode: it edits and runs safe commands by itself, and asks before risky ones. On: it never asks — a wrong or harmful command runs at once, on your phone’s files too. For new sessions.',
      agyApproveAll, (v) => {
        agyApproveAll = v;
        bridge.setAgyApproveAll(v);
      }),
    folded('Prompt style',
      h('div', { class: 'setting' }, h('div', { class: 's-sub' }, 'The branch shows inside a git project, the time after a command that ran 2 s or more.'), promptList)),
    folded('Dashboard addresses',
      ...(Object.keys(DASHBOARD_URL) as Dashboard[]).map((d) =>
        h('div', { class: 'setting' }, h('div', { class: 's-title' }, KIND_NAME[d]), urlField(DASHBOARD_URL[d]))),
      h('div', { class: 'setting' },
        h('div', { class: 's-title' }, 'claude.ai after a Google sign-in'),
        h('div', { class: 's-sub' }, 'Opens in Chrome for a week (Google sign-in needs it).'),
        resetBtn)),
    folded('Advanced',
      toggle('Claude Code full-screen view', 'Claude’s own scrolling view. Off: its replies scroll like the rest of the terminal — smoother on a phone. For new Claude sessions.', claudeFullscreen, (v) => {
        claudeFullscreen = v;
        bridge.setClaudeFullscreen(v);
      }),
      toggle('Keyboard compatibility mode', 'Smart keyboard off and keys type nothing or the wrong thing? Turn this on.', prefs.kbCompat, (v) => {
        prefs.kbCompat = v;
        savePrefs();
        bridge.setKeyboardCompat(v);
      }),
      h('div', { class: 'setting' },
        h('div', { class: 's-title' }, 'Something misbehaving?'),
        h('div', { class: 's-sub' }, 'Copy a log to paste into a chat.'),
        (() => {
          const b = h('button', { class: 'btn btn-secondary' }, svg('bug'), h('span', {}, 'Copy debug log'));
          b.onclick = () => copyDebugLog();
          return b;
        })()),
    ),
    h('div', { class: 'setting' }, h('div', { class: 's-title' }, 'About'), aboutSection()),
  );
}

/** The YouTube channel the app comes from. */
const CHANNEL = { name: 'GyanSkillGain', handle: '@GyanSkillGain', motto: 'জ্ঞান থাকলে স্কিল, স্কিল থাকলে গেইন', url: 'https://www.youtube.com/@GyanSkillGain' };

/** In the YouTube app, where the user is signed in and can subscribe; without it, as a web page. */
function openChannel() {
  haptic();
  bridge.openUrl(/Android/.test(navigator.userAgent)
    ? `intent://${CHANNEL.url.slice('https://'.length)}#Intent;scheme=https;package=com.google.android.youtube;S.browser_fallback_url=${encodeURIComponent(CHANNEL.url)};end`
    : CHANNEL.url);
}

/** Who made the app. (Also a sheet of its own, from the bottom of the drawer.) */
function aboutSection(): HTMLElement {
  const row = (label: string, value: string) => h('div', { class: 'about-row' }, h('span', {}, label), h('b', {}, value));
  const logo = h('div', { class: 'logo' });
  logo.innerHTML = brandMark();
  const subscribe = h('button', { class: 'channel-btn' }, svg('youtube'), h('span', {}, 'Subscribe on YouTube'));
  subscribe.onclick = openChannel;
  return h('div', { class: 'about' },
    logo,
    h('div', { class: 'about-name' }, 'AgntkTrmnl'),
    h('div', { class: 'about-version' }, `Version ${__APP_VERSION__}`),
    h('div', { class: 'channel' },
      h('img', { class: 'channel-logo', src: './gyanskillgain.webp', alt: '' }),
      h('div', { class: 'channel-name' }, CHANNEL.name),
      h('div', { class: 'channel-handle' }, CHANNEL.handle),
      h('div', { class: 'channel-motto', lang: 'bn' }, CHANNEL.motto),
      subscribe),
    h('div', { class: 'about-rows' },
      row('Made by', CHANNEL.name),
      row('Developed by', 'Shawon Ahmed')),
    h('p', { class: 'about-line' }, 'Built with xterm.js, proot, ble.sh, Ubuntu, and the fonts Kalpurush, JetBrains Mono and Noto Sans Symbols.'));
}

/** Settings → Animations: off, everything appears and goes at once. */
function applyMotion() {
  document.body.dataset.motion = prefs.animations ? 'on' : 'off';
}

function applyTheme() {
  const t = THEMES[prefs.theme];
  document.body.dataset.theme = prefs.theme;
  document.body.style.setProperty('--term-bg', t.background);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.background);
  for (const s of sessions.values()) s.renderer.setOptions({ theme: t });
  const css = getComputedStyle(document.body);
  const v = (name: string) => css.getPropertyValue(name).trim();
  bridge.setThemeColors(v('--bg') || t.background, v('--text'), v('--muted'), v('--accent'));
}

// ================================================================ wiring
function bindChrome() {
  // the drawer ends its scrolling like the terminal does (a stretch, a gentle bounce)
  attachRubberBand($('.drawer-scroll'), () => prefs.animations);
  const press = (id: string, run: () => void) => {
    $('#' + id).onclick = () => {
      haptic();
      run();
    };
  };
  press('drawer-btn-term', openDrawer);
  press('new-btn', openNewSessionSheet);
  press('empty-state', () => (hostState.ubuntu === 'ready' ? void newSession('ubuntu') : openDrawer()));
  press('drawer-close', closeDrawer);
  press('settings-btn', () => {
    closeDrawer();
    openSettingsSheet();
  });
  press('about-btn', () => {
    closeDrawer();
    openSheet('', aboutSection());
  });
  press('storage-btn', askStorage);
  press('bg-btn', () => bridge.allowBackground());
  renderRemotes();
  // the drawer follows a finger dragging it to the left, a sheet one pulling its top down
  const backdrop = $('#drawer-backdrop');
  const sheetBackdrop = $('#sheet-backdrop');
  backdrop.onclick = () => closeDrawer();
  sheetBackdrop.onclick = () => closeSheet();
  dragAway($('#drawer'), {
    axis: 'x', sign: -1, onAway: closeDrawer,
    onMove: (gone) => (backdrop.style.opacity = gone ? String(1 - gone) : ''),
  });
  dragAway($('#sheet'), {
    axis: 'y', sign: 1, from: '.sheet-grip, .sheet-body > h3', onAway: closeSheet,
    onMove: (gone) => (sheetBackdrop.style.opacity = gone ? String(1 - gone) : ''),
  });
  // Any text field in the page (settings) takes the keyboard back from the terminal.
  document.addEventListener('focusin', (e) => {
    const t = e.target as HTMLElement;
    // text fields only (a switch or a slider in Settings doesn't need the keyboard)
    if (t.matches('textarea:not(#kbd), input:not([type=checkbox]):not([type=range]):not([type=radio])')) {
      settleComposing();
      active?.setFocused(false);
      bridge.setTerminalKeyboard(false);
    }
  });
  // Keyboard closed by the system (back button / swipe) → forget it was open.
  let lastH = window.innerHeight;
  window.addEventListener('resize', () => {
    if (window.innerHeight > lastH + 120) keyboardShown = false;
    lastH = window.innerHeight;
  });
}

// ================================================================ boot
async function boot() {
  console.info(`boot: ${location.href} host=${bridge.host}`);
  // Hook for the emulator self test (debug builds load the page with ?selftest=1).
  if (new URLSearchParams(location.search).has('selftest')) {
    (window as unknown as Record<string, unknown>).__selftest = {
      open: (kind: SessionKind) => newSession(kind),
      focusKeys: () => focusTerminalKeyboard(),
      send: (line: string) => active?.sendLine(line),
      /** as if the user looked at no session (they may all notify) */
      home: () => {
        settleComposing();
        bridge.setActiveSession('');
      },
      /** close the keyboard like the key bar's keyboard key */
      hideKeys: () => hideKeyboard(),
      /** change the text size (as Settings does) */
      zoom: (px: number) => setFontSize(px),
      /** the active session, for tests */
      session: () => active,
      /** raw keys, e.g. '\x03' */
      keys: (seq: string) => active?.input(seq),
      screen: () => (active ? active.logicalLines().slice(-40).join('\n') : ''),
      errors: () => jsErrors.join('\n'),
      dump: () => (active ? active.debugDump() : ''),
    };
  }
  hydrateIcons();
  buildKeyBar();
  bindChrome();
  applyTheme();
  applyMotion();
  if (prefs.kbCompat) bridge.setKeyboardCompat(true);
  bridge.setKeyboardSmart(prefs.kbSmart);
  // Nothing is shown until it's clear which screen comes first (the setup card, or
  // the terminal that was open), so the app doesn't flash one and then slide to the other.
  const listed = bridge.listSessions().catch(() => [] as Awaited<ReturnType<Bridge['listSessions']>>);
  // the state doesn't need the fonts: ask right away
  const state = bridge.getState().then(
    (st) => st,
    (): HostState => ({ host: bridge.host, ubuntu: 'error', message: 'Could not reach the app' }),
  );
  state.then((st) => {
    if (stateKnown) return; // onState was faster
    hostState = st;
    stateKnown = true;
    renderSetup();
  });
  let savedUi = { active: '' };
  try {
    savedUi = { ...savedUi, ...JSON.parse(localStorage.getItem('ui') ?? '{}') };
  } catch { /* none saved */ }
  // A terminal to come back to: it appears once restored. If that stalls (or the app doesn't
  // answer at all) the terminal screen still opens, with the drawer when Ubuntu isn't there.
  window.setTimeout(() => {
    if (document.body.dataset.screen === 'boot') {
      showTerm();
      if (hostState.ubuntu !== 'ready') openDrawer();
    }
  }, 2500);
  const [st, first] = await Promise.all([state, listed]);
  // Nothing to restore: the terminal opens straight away (a shell at home). Without Ubuntu,
  // the drawer opens on its setup card.
  if (first.length === 0 && document.body.dataset.screen === 'boot') {
    showTerm();
    if (st.ubuntu !== 'ready') openDrawer();
  }

  // Measure the cell size only after the fonts are really there
  // (bounded: a font that never finishes loading must not stall the whole UI).
  try {
    await Promise.race([
      Promise.all([
        document.fonts.load(`${prefs.fontSize}px "JetBrains Mono"`),
        document.fonts.load(`bold ${prefs.fontSize}px "JetBrains Mono"`),
        document.fonts.load(`${prefs.fontSize}px Kalpurush`, 'বাংলা'),
      ]),
      new Promise((resolve) => setTimeout(resolve, 4000)),
    ]);
  } catch { /* fall back to whatever is available */ }
  console.info(`boot: fonts ready=${document.fonts.check(`${prefs.fontSize}px Kalpurush`, 'বাংলা')}`);

  notifyWhenDone = await bridge.getNotifyWhenDone();
  claudeFullscreen = await bridge.getClaudeFullscreen();
  agyApproveAll = await bridge.getAgyApproveAll();
  accounts = await bridge.getAccounts();

  // Re-attach to sessions that kept running while the UI was gone.
  let userOpened = false;
  try {
    // (the fonts took a while: the list may have changed — and a session opened
    // meanwhile is already here)
    // (a sheet open counts too: the folder picker the user just opened stays where it is)
    userOpened = sessions.size > 0 || sheetOpen();
    const list = (await bridge.listSessions().catch(() => first)).filter((i) => !sessions.has(i.id));
    // forget saved terminal modes of sessions that no longer exist
    try {
      const ids = new Set([...list.map((i) => i.id), ...sessions.keys()]);
      for (const k of Object.keys(localStorage)) {
        const m = /^(modes|meta):(.*)$/.exec(k);
        if (m && !ids.has(m[2])) localStorage.removeItem(k);
      }
    } catch { /* storage unavailable */ }
    for (const info of list) {
      const s = addSession(info.id, info.kind);
      s.title = info.title || s.title;
      s.startDir = info.dir ?? '';
      s.profile = info.profile ?? '';
      if (!info.alive) s.alive = false;
      // replay the saved output at the size it was written for (background tabs too)
      if (info.cols && info.rows) s.notePtySize(info.cols, info.rows);
      s.beginReplay();
      bridge.attach(info.id); // its saved output, then onReplayed → restoreModes()
    }
    if (list.length && !userOpened) {
      // a tapped notification first; else the tab that was open (terminal first)
      activate((pendingOpen && sessions.get(pendingOpen)) || sessions.get(savedUi.active) || [...sessions.values()].pop()!);
    } else if (list.length) {
      // the user is already somewhere: the old sessions join as tabs behind it
      for (const x of sessions.values()) x.el.hidden = x !== active;
      renderTabs();
    }
    pendingOpen = '';
    restored = true;
    if (!sessions.size && !sheetOpen()) await reportLostSessions();
  } catch { /* nothing to restore */ }
  restored = true;
  // Terminal first: a launch with nothing to restore opens a shell at the home folder.
  // Without Ubuntu, the drawer's setup card shows instead. (Not when the user already opened
  // something, or a sheet is asking about lost sessions.)
  if (!sessions.size && !sheetOpen() && !userOpened) {
    if (hostState.ubuntu === 'ready') await newSession('ubuntu');
    else {
      showTerm();
      openDrawer();
    }
  }
  if (document.body.dataset.screen === 'boot') {
    showTerm();
    if (hostState.ubuntu !== 'ready') openDrawer();
  }

  new ResizeObserver(() => {
    active?.renderer.schedule(); // re-pan right away; resize (if any) once things settle
    fitSoon();
  }).observe($('#sessions'));
  window.addEventListener('resize', fitSoon);
}

boot();
