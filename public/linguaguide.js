import { icon } from './icons.js';
import { escapeHTML as e } from './html.js';

const avatar = () => `<span class="tutor-avatar">${icon('spark')}</span>`;
const button = (label, action, extra = '', cls = 'btn btn-ghost') => `<button type="button" class="${cls}" data-guide="${action}" ${extra}>${label}</button>`;
const dateTime = value => new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const time = value => new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fresh = () => ({ id: crypto.randomUUID(), revision: 0, title: 'New conversation' });

export class LinguaGuide {
  constructor(root, options) {
    this.root = root;
    Object.assign(this, options);
    this.reset();
    root.innerHTML = `<button type="button" class="guide-launcher" id="guide-launcher" data-guide="toggle" aria-controls="guide-panel"></button>
      <section id="guide-panel" class="guide-panel" aria-labelledby="guide-heading" aria-hidden="true" inert></section>`;
    this.launcher = root.querySelector('#guide-launcher');
    this.panel = root.querySelector('#guide-panel');
    root.addEventListener('click', event => this.click(event).catch(error => this.showError(error)));
    root.addEventListener('submit', event => this.submit(event).catch(error => this.showError(error)));
    root.addEventListener('input', ({ target }) => {
      if (target.id === 'guide-message') this.draft = target.value;
      if (target.id === 'guide-query') this.query = target.value;
    });
    root.addEventListener('keydown', event => {
      if (event.key === 'Enter' && event.target.id === 'guide-message' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        event.target.form.requestSubmit();
      }
      if (event.key === 'Escape' && this.opened) { event.preventDefault(); this.close(); }
    });
    this.render();
  }

  reset() {
    this.opened = false;
    this.current = fresh();
    this.messages = [];
    this.draft = '';
    this.query = '';
    this.history = null;
    this.manage = null;
    this.before = null;
    this.pending = null;
    this.failed = null;
    this.error = null;
    this.restored = false;
    this.loading = false;
  }

  setUser(userId) {
    if (this.userId === userId) return;
    this.userId = userId;
    this.reset();
    this.render();
  }

  remember() {
    if (!this.userId) return;
    const key = `linguaguide:${this.userId}`;
    if (this.current.revision) localStorage.setItem(key, this.current.id);
    else localStorage.removeItem(key);
  }

  close() {
    this.opened = false;
    this.launcher.focus();
    this.render();
  }

  async open() {
    this.opened = true;
    if (!this.userId || this.restored || this.loading) { this.render('guide-message'); return; }
    await this.read(async () => {
      const user = this.userId;
      const remembered = localStorage.getItem(`linguaguide:${this.userId}`);
      if (remembered) {
        try {
          await this.load(remembered);
          if (this.userId === user) this.restored = true;
          return;
        } catch (error) {
          if (error.code !== 'GUIDE_NOT_FOUND') throw error;
        }
      }
      if (this.userId !== user) return;
      const { conversations } = await this.api('/api/guide/conversations');
      if (this.userId !== user) return;
      const id = conversations[0]?.id;
      if (id) {
        try { await this.load(id); }
        catch (error) { if (error.code !== 'GUIDE_NOT_FOUND') throw error; }
      }
      if (this.userId === user) this.restored = true;
    });
    if (this.opened) this.root.querySelector('#guide-message')?.focus();
  }

  async read(operation, options) {
    if (this.loading) return;
    this.loading = true;
    this.error = null;
    const user = this.userId;
    this.render(null, options);
    try { await operation(); }
    catch (error) { if (this.userId === user) this.error = error.message; }
    finally {
      if (this.userId === user) { this.loading = false; this.render(null, options); }
    }
  }

  accept(data) {
    this.current = data.conversation;
    this.messages = data.messages;
    this.before = data.before;
    this.history = null;
    this.remember();
  }

  async load(id) {
    const user = this.userId;
    const data = await this.api(`/api/guide/messages?id=${encodeURIComponent(id)}`);
    if (this.userId !== user) return;
    this.draft = '';
    this.failed = null;
    this.accept(data);
  }

  async list(offset = 0) {
    const user = this.userId;
    const data = await this.api(`/api/guide/conversations?q=${encodeURIComponent(this.query.trim())}&offset=${offset}`);
    if (this.userId !== user) return;
    this.history = { ...data, conversations: [...(offset ? this.history.conversations : []), ...data.conversations] };
  }

  async ask(message) {
    if (!this.opened) await this.open();
    if (!this.userId) { this.showAuth(); return; }
    if (this.pending || this.loading || this.failed) return;
    this.history = null;
    await this.send(message);
  }

  async send(message, regenerate = null, previous = null) {
    if (this.pending || this.loading || (!message && !regenerate && !previous)) return;
    const user = this.userId;
    const request = previous || { ...this.getPage(), id: this.current.id, revision: this.current.revision,
      requestId: crypto.randomUUID(), message, regenerate };
    const pending = { request, createdAt: new Date().toISOString() };
    this.error = null;
    this.failed = null;
    this.pending = pending;
    this.render(null, { animate: true });
    try {
      const data = await this.api('/api/guide/reply', request);
      if (this.userId !== user || this.pending !== pending) return;
      this.accept(data);
      if (!request.regenerate) this.draft = '';
    } catch (error) {
      if (this.userId !== user || this.pending !== pending) return;
      this.failed = pending;
      if (error.code === 'GUIDE_CHANGED') this.failed.stale = true;
      this.error = error.message;
    } finally {
      if (this.userId === user && this.pending === pending) {
        this.pending = null;
        this.render('guide-message', { animate: true });
      }
    }
  }

  showError(error) {
    this.error = error.message;
    this.render();
  }

  async click(event) {
    const target = event.target.closest('[data-guide]');
    if (!target) return;
    const { guide: action, id, index, route, tool } = target.dataset;
    if (action === 'toggle') { if (this.opened) this.close(); else await this.open(); }
    if (action === 'close') this.close();
    if (action === 'auth') this.showAuth();
    if (action === 'history') {
      if (this.history) { this.history = null; this.error = null; this.render('guide-message'); }
      else { this.history = { conversations: [], nextOffset: null }; await this.read(() => this.list()); }
    }
    if (action === 'more') await this.read(() => this.list(this.history.nextOffset));
    if (action === 'earlier') {
      const user = this.userId;
      await this.read(async () => {
        const data = await this.api(`/api/guide/messages?id=${this.current.id}&before=${this.before}`);
        if (this.userId !== user) return;
        this.messages = [...data.messages, ...this.messages];
        this.before = data.before;
      }, { preserveScroll: true });
    }
    if (action === 'new') {
      this.restored = true; this.current = fresh(); this.before = null; this.messages = []; this.draft = ''; this.failed = null;
      this.history = null; this.manage = null; this.error = null; this.remember(); this.render('guide-message');
    }
    if (action === 'select') await this.read(() => this.load(id));
    if (action === 'start-activity') { if (this.startActivity(target.dataset.kind)) this.close(); }
    if (action === 'navigate') { if (this.openFeature(route, tool)) this.close(); }
    if (action === 'suggest') await this.ask(this.messages.at(-1)?.metadata?.suggestions?.[Number(index)] || target.textContent.trim());
    if (action === 'copy') {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable. Select and copy the message.');
      const message = this.messages.find(item => item.id === id);
      if (message) { await navigator.clipboard.writeText(message.content); this.notify('Response copied.'); }
    }
    if (action === 'regenerate') await this.send('', id);
    if (action === 'retry') await this.send(null, null, this.failed.request);
    if (action === 'reload') await this.read(() => this.load(this.current.id));
    if (action === 'edit-message') { this.draft = this.failed.request.message || this.draft; this.failed = null; this.error = null; this.render('guide-message'); }
    if (action === 'rename' || action === 'delete' || action === 'cancel-manage') {
      this.manage = action === 'cancel-manage' ? null : { action, id };
      this.render(action === 'rename' ? 'guide-title' : null);
    }
  }

  async submit(event) {
    event.preventDefault();
    const form = event.target;
    if (this.pending || this.loading) return;
    if (form.id === 'guide-compose' && !this.failed) await this.send(this.draft.trim());
    if (form.id === 'guide-search') await this.read(() => this.list());
    if (form.id === 'guide-manage') {
      const { id, action } = this.manage;
      const title = new FormData(form).get('title')?.trim();
      const user = this.userId;
      await this.read(async () => {
        const result = await this.api(`/api/guide/${action}`, { id, title });
        if (user !== this.userId) return;
        if (this.current.id === id) {
          if (action === 'rename') this.current = result.conversation;
          else { this.current = fresh(); this.before = null; this.messages = []; this.draft = ''; this.failed = null; }
          this.remember();
        }
        this.manage = null;
        await this.list();
      });
    }
  }

  render(focus, { preserveScroll = false, animate = false } = {}) {
    const active = this.root.contains(document.activeElement) ? document.activeElement : null;
    const activeId = focus || active?.id;
    const activeAction = !activeId && active?.dataset.guide;
    const activeItem = active?.dataset.id;
    const selection = active && active.id === activeId && typeof active.selectionStart === 'number'
      ? [active.selectionStart, active.selectionEnd] : null;
    const oldLog = this.root.querySelector('.guide-log');
    const previousHeight = oldLog?.scrollHeight || 0;
    const previousScroll = oldLog?.scrollTop || 0;
    const previousMessages = animate && new Set(Array.from(oldLog?.querySelectorAll('[data-message]') ?? [], item => item.dataset.message));
    const disabled = this.loading || this.pending ? 'disabled' : '';
    this.launcher.setAttribute('aria-label', `${this.opened ? 'Close' : 'Open'} LinguaGuide`);
    this.launcher.setAttribute('aria-expanded', String(this.opened));
    this.launcher.innerHTML = `${icon(this.opened ? 'close' : 'chat')}<span class="guide-tooltip" aria-hidden="true">LinguaGuide</span>`;
    this.panel.toggleAttribute('data-open', this.opened);
    this.panel.setAttribute('aria-hidden', String(!this.opened));
    this.panel.inert = !this.opened;
    this.panel.innerHTML = `      <header class="guide-header">${avatar()}<div><h2 id="guide-heading">LinguaGuide</h2><p>${e(this.history ? 'Conversation history' : this.current.title)}</p></div>
      ${this.userId ? button('History', 'history', `aria-pressed="${Boolean(this.history)}" ${disabled}`) : ''}
      ${button(icon('close'), 'close', 'aria-label="Close LinguaGuide"', 'icon-button')}</header>
      ${this.error ? `<div class="guide-error" role="alert">${e(this.error)}${this.failed ? `<div>${this.failed.stale ? button('Reload conversation', 'reload') : button('Retry', 'retry')}${button('Back to message', 'edit-message')}</div>` : ''}</div>` : ''}
      ${this.loading ? '<div class="guide-loading" role="status"><span class="spinner" aria-hidden="true"></span>Loading conversation…</div>' : ''}
      ${this.userId ? this.history ? this.historyView(disabled) : this.chatView(disabled) : '<div class="guide-guest"><p>Find a language tool, get help with the current page, and save your conversations.</p>' + button('Sign in or create an account', 'auth', '', 'btn') + '</div>'}`;
    const log = this.root.querySelector('.guide-log');
    if (log) {
      if (preserveScroll) log.scrollTop = previousScroll + log.scrollHeight - previousHeight;
      else if (animate && oldLog && this.opened && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        for (const item of log.querySelectorAll('[data-message]')) {
          if (!previousMessages.has(item.dataset.message)) item.classList.add('guide-message-enter');
        }
        log.scrollTop = previousScroll;
        log.scrollTo({ top: log.scrollHeight, behavior: 'smooth' });
      } else log.scrollTop = log.scrollHeight;
    }
    const next = (activeId && document.getElementById(activeId)) || (activeAction && [...this.root.querySelectorAll('[data-guide]')].find(item => item.dataset.guide === activeAction && item.dataset.id === activeItem));
    if (next && this.opened) {
      next.focus({ preventScroll: true });
      if (selection) next.setSelectionRange(...selection);
    }
  }

  historyView(disabled) {
    const { conversations, nextOffset } = this.history;
    const selected = conversations.find(item => item.id === this.manage?.id);
    return `<div class="guide-history"><div class="guide-history-tools">
      <form id="guide-search"><input id="guide-query" name="q" maxlength="120" placeholder="Search conversations" aria-label="Search conversations" value="${e(this.query)}"><button class="icon-button" aria-label="Search" ${disabled}>${icon('search')}</button></form>
      ${button('New', 'new', `aria-label="New conversation" ${disabled}`)}
      </div>${selected ? `<form id="guide-manage">
        ${this.manage.action === 'rename' ? `<label for="guide-title">Conversation name</label><input required maxlength="100" id="guide-title" name="title" value="${e(selected.title)}">` : `<p>Delete “${e(selected.title)}” and its messages?</p>`}
        <div><button class="btn btn-light" ${disabled}>${this.manage.action === 'rename' ? 'Save name' : 'Delete conversation'}</button>${button('Cancel', 'cancel-manage', disabled)}</div></form>` : ''}
      <ul>${conversations.map(item => `<li><button type="button" class="guide-history-item" data-guide="select" data-id="${e(item.id)}" ${disabled}><strong>${e(item.title)}</strong><time datetime="${e(item.updatedAt)}">${e(dateTime(item.updatedAt))}</time></button><div class="guide-history-actions">${button('Rename', 'rename', `data-id="${e(item.id)}" ${disabled}`)}${button('Delete', 'delete', `data-id="${e(item.id)}" ${disabled}`)}</div></li>`).join('')}</ul>
      ${!conversations.length && !this.loading ? `<p class="small muted">${this.query ? 'No conversations match your search.' : 'Your saved conversations will appear here.'}</p>` : ''}
      ${nextOffset !== null ? button('Load more conversations', 'more', disabled) : ''}</div>`;
  }

  chatView(disabled) {
    const pending = this.pending || this.failed;
    const messages = pending?.request.message ? [...this.messages, { id: pending.request.requestId, role: 'user',
      content: pending.request.message, createdAt: pending.createdAt }] : this.messages;
    const latest = this.messages.at(-1);
    const suggestions = !messages.length ? ['How do I use this page?', 'Help me practise a language', 'Show my learning progress'] : latest?.metadata?.suggestions || [];
    return `<div class="guide-log" role="log" aria-label="Conversation" aria-live="polite">
      ${this.before !== null ? button('Load earlier messages', 'earlier', disabled) : ''}
      ${!messages.length && !this.loading ? '<div class="guide-welcome"><h3>How can I help?</h3><p>Ask about this page, find a tool, or tell me what you’d like to practise.</p></div>' : ''}
      ${messages.map(item => {
        const user = item.role === 'user';
        const action = item.metadata?.action;
        const activity = item === latest ? item.metadata?.activity : null;
        const key = user ? item.id : `${item.id}:${item.updatedAt}`;
        return `<article class="guide-message ${user ? 'guide-user' : 'guide-assistant'}" data-message="${e(key)}">${user ? '' : avatar()}<div class="guide-bubble">
          <div class="guide-message-meta"><span><strong>${user ? 'You' : 'LinguaGuide'}</strong>${item.language ? ` · ${e(item.language)}` : ''}</span><time datetime="${e(item.createdAt)}" title="${e(dateTime(item.createdAt))}">${e(time(item.createdAt))}</time></div>
          <div class="guide-text" dir="auto">${e(item.content)}</div>
          ${action ? button(`Open Feature · ${e(action.name)} ${icon('arrow')}`, 'navigate', `data-route="${e(action.route)}" data-tool="${e(action.tool || '')}"`, 'btn btn-light') : ''}
          ${activity ? button('Create practice activity', 'start-activity', `data-kind="${e(activity)}"`, 'btn btn-light') : ''}
          ${!user ? `<div class="guide-message-actions">${button('Copy', 'copy', `data-id="${e(item.id)}"`)}${item === latest && !this.failed ? button('Regenerate', 'regenerate', `data-id="${e(item.id)}" ${disabled}`) : ''}</div>` : ''}
          </div></article>`;
      }).join('')}
      ${this.pending ? '<div class="guide-typing" role="status"><span aria-hidden="true"></span><span aria-hidden="true"></span><span aria-hidden="true"></span> LinguaGuide is typing</div>' : ''}
      ${!pending && suggestions.length ? `<div class="guide-suggestions">${suggestions.map((suggestion, index) => button(e(suggestion), 'suggest', `data-index="${index}" ${disabled}`, 'btn btn-light')).join('')}</div>` : ''}
      </div><form class="guide-compose" id="guide-compose"><textarea id="guide-message" name="guideMessage" aria-label="Message LinguaGuide" placeholder="Message LinguaGuide" rows="2" maxlength="4000" required ${disabled || this.failed ? 'readonly' : ''}>${e(this.draft)}</textarea>
      <button type="submit" class="btn" aria-label="${this.pending ? 'Sending message' : 'Send message'}" ${disabled || this.failed ? 'disabled' : ''}>${this.pending ? '<span class="spinner" aria-hidden="true"></span>' : icon('send')}</button></form>`;
  }
}
