/* ProofLoop — zero-build single-page UI */
(() => {
  'use strict';

  const I18N = window.PL_I18N;
  const t = (key, vars) => I18N.t(key, vars);
  const statusLabel = (key) => t(`status.${key}`);
  const langCode = () => (I18N.lang === 'zh' ? 'zh-CN' : 'en-US');

  const STATUS_ORDER = ['supported', 'disputed', 'unsupported', 'unverified', 'pending'];
  const STAGE_ORDER = ['architect', 'research_a', 'research_b', 'research_c', 'red_team', 'audit', 'review'];
  const PIPE_AGENTS = [
    { name: 'Request Architect', nameKey: 'agents.requestArchitect', stage: 'architect', roleKey: 'agents.requestArchitectRole' },
    { name: 'Researcher A', nameKey: 'agents.researcherA', stage: 'research_a', roleKey: 'agents.researcherARole' },
    { name: 'Search Supervisor', nameKey: 'agents.searchSupervisor', stage: 'research_a', activityOnly: true, roleKey: 'agents.searchSupervisorRole' },
    { name: 'Researcher B', nameKey: 'agents.researcherB', stage: 'research_b', roleKey: 'agents.researcherBRole' },
    { name: 'Researcher C', nameKey: 'agents.researcherC', stage: 'research_c', roleKey: 'agents.researcherCRole' },
    { name: 'Red Team', nameKey: 'agents.redTeam', stage: 'red_team', roleKey: 'agents.redTeamRole' },
    { name: 'Evidence Auditor', nameKey: 'agents.evidenceAuditor', stage: 'audit', roleKey: 'agents.evidenceAuditorRole' },
    { name: 'Decision Reviewer', nameKey: 'agents.decisionReviewer', stage: 'review', roleKey: 'agents.decisionReviewerRole' },
    { name: 'Research Writer', nameKey: 'agents.researchWriter', stage: 'review', roleKey: 'agents.researchWriterRole' },
  ];
  const SECTION_TITLE_KEYS = {
    'Researcher A · Market & user needs': 'agents.researcherALabel',
    'Researcher B · Competitors & alternatives': 'agents.researcherBLabel',
    'Researcher C · Primary sources & technical evidence': 'agents.researcherCLabel',
    'Red Team': 'agents.redTeam',
  };
  const SCREENS = ['request', 'room', 'audit', 'review', 'evolution'];
  const IS_WECHAT = /MicroMessenger/i.test((typeof navigator !== 'undefined' && navigator.userAgent) || '');
  // On the Render app this meta value is empty, so API calls stay on the same
  // origin. The GitHub Pages copy sets it to the Render API URL.
  const API_BASE = (() => {
    const meta = document.querySelector('meta[name="proofloop-api-base"]');
    return ((meta && meta.content) || '').trim().replace(/\/+$/, '');
  })();
  const TRASH_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';

  const state = {
    health: null,
    // 'checking' | 'ready' | 'waking' | 'unreachable': state of the API connection.
    server: 'checking',
    submitWakeNotice: null,
    jobs: [],
    jobsTotal: 0,
    jobId: null,
    runId: null,
    data: null,
    tab: 'request',
    auditFilter: 'all',
    docs: [],
    pollTimer: null,
    polling: false,
    followLatest: true,
    priorContext: null,
  };

  const pendingDeletes = new Set();
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  // ---------- Helpers ----------
  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }
  function clip(value, max) {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  }
  function safeUrl(url) {
    const text = String(url ?? '').trim();
    return /^https?:\/\//i.test(text) ? text : '';
  }
  function isDemoSource(url) {
    return /^https?:\/\/(www\.)?example\.(com|org)(\/|$)/i.test(String(url ?? ''));
  }
  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return ''; }
  }
  function fmtClock(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleTimeString(langCode(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }
  function fmtDateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d) ? String(iso) : d.toLocaleString(langCode(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function fmtDay(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d) ? String(iso) : d.toLocaleDateString(langCode(), { year: 'numeric', month: 'short', day: 'numeric' });
  }
  function statusBadge(status, label) {
    const key = String(status || 'pending').toLowerCase();
    return `<span class="badge ${esc(key)}">${esc(label || statusLabel(key))}</span>`;
  }
  function typeTag(type) {
    const key = ['fact', 'inference', 'hypothesis'].includes(type) ? type : 'inference';
    return `<span class="type-tag ${key}">${esc(t(`type.${key}`))}</span>`;
  }
  function agentDisplayName(name) {
    return I18N.localizeAgentName(name);
  }
  function sectionTitle(title) {
    const key = SECTION_TITLE_KEYS[title];
    return key ? t(key) : (title || t('room.findingFallback'));
  }
  function toast(message) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => { el.hidden = true; }, 4200);
  }
  function tableCells(line) {
    let text = line.trim();
    if (text.startsWith('|')) text = text.slice(1);
    if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1);
    return text.replace(/\\\|/g, '\u0000').split('|').map((cell) => cell.replace(/\u0000/g, '|').trim());
  }
  function parseTableLines(lines, start) {
    if (start + 1 >= lines.length || !lines[start].includes('|') || !lines[start + 1].includes('|')) return null;
    const header = tableCells(lines[start]);
    const sep = tableCells(lines[start + 1]);
    if (header.length < 2 || sep.length !== header.length) return null;
    if (!sep.every((cell) => /^:?-{2,}:?$/.test(cell))) return null;
    const rows = [];
    let i = start + 2;
    while (i < lines.length && lines[i].trim().includes('|')) {
      const cells = tableCells(lines[i]);
      if (!cells.some(Boolean)) { i += 1; break; }
      rows.push(cells);
      i += 1;
    }
    return { header, rows, nextIndex: i };
  }
  function mdToHtml(md) {
    if (!md) return '';
    const inline = (s) => s
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    const lines = esc(String(md)).replace(/\r\n/g, '\n').split('\n');
    let html = '';
    let listOpen = false;
    const closeList = () => { if (listOpen) { html += '</ul>'; listOpen = false; } };
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const line = raw.trim();
      if (!line) { closeList(); continue; }
      const heading = line.match(/^(#{1,4})\s+(.*)$/);
      if (heading) {
        closeList();
        const level = Math.min(4, heading[1].length + 1);
        html += `<h${level}>${inline(heading[2])}</h${level}>`;
        continue;
      }
      const parsedTable = parseTableLines(lines, i);
      if (parsedTable) {
        closeList();
        const headerHtml = parsedTable.header.map((cell) => `<th>${inline(cell)}</th>`).join('');
        const bodyHtml = parsedTable.rows.map((cells) => {
          const row = parsedTable.header.map((_, idx) => cells[idx] || '');
          if (cells.length > parsedTable.header.length && row.length) {
            row[row.length - 1] = [row[row.length - 1], ...cells.slice(parsedTable.header.length)].filter(Boolean).join(' ');
          }
          return `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`;
        }).join('');
        html += `<div class="table-wrap"><table><thead><tr>${headerHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`;
        i = parsedTable.nextIndex - 1;
        continue;
      }
      if (/^[-*•]\s+/.test(line)) {
        if (!listOpen) { html += '<ul>'; listOpen = true; }
        html += `<li>${inline(line.replace(/^[-*•]\s+/, ''))}</li>`;
        continue;
      }
      if (/^\d+[.)]\s+/.test(line)) {
        if (!listOpen) { html += '<ul>'; listOpen = true; }
        html += `<li>${inline(line.replace(/^\d+[.)]\s+/, ''))}</li>`;
        continue;
      }
      closeList();
      if (/^(-{3,}|_{3,})$/.test(line)) { html += '<hr>'; continue; }
      html += `<p>${inline(line)}</p>`;
    }
    closeList();
    return html;
  }
  function apiPath(path) {
    return /^https?:\/\//i.test(path) ? path : `${API_BASE}${path}`;
  }
  // Render Free instances sleep after 15 minutes with no requests. The next
  // request wakes the instance in about a minute. While it wakes, Render can
  // answer 502/503/504 without CORS headers, so a cross-origin fetch fails
  // with a network error. Retry safe (GET) requests until the server answers.
  const WAKE_DELAYS_MS = [2000, 3000, 4000, 5000, 6000, 8000, 10000, 10000, 12000, 15000, 15000, 15000];
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let wakePromise = null;
  function isWakeError(err) {
    return Boolean(err && err.waking);
  }
  function noteWakeError(error) {
    // A request failed like a sleeping server. Check the server in the
    // background and show the wake-up banner if it is starting.
    if (state.server !== 'ready' || wakePromise || !isWakeError(error)) return;
    markWaking();
    connectServer();
  }
  async function api(path, options = {}) {
    // Send Content-Type only with a body. A plain GET is then a simple
    // cross-origin request, so the browser skips a preflight round trip.
    const opts = {
      ...options,
      headers: { ...(options.body != null ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) },
    };
    let res;
    try {
      res = await fetch(apiPath(path), opts);
    } catch (_) {
      const error = new Error(t('api.unreachable'));
      error.network = true;
      error.waking = true;
      noteWakeError(error);
      throw error;
    }
    let body = null;
    try { body = await res.json(); } catch (_) { body = null; }
    if (!res.ok) {
      const detail = body && body.detail;
      let message = t('api.requestFailed', { status: res.status });
      if (typeof detail === 'string') message = I18N.errorMessage(detail);
      else if (Array.isArray(detail)) message = detail.map((item) => I18N.errorMessage(item.msg || JSON.stringify(item))).join('; ');
      else if (body && body.message) message = body.message;
      const error = new Error(message);
      error.status = res.status;
      // A gateway error page with no JSON body (Render's wake-up 502) means
      // the server is not up yet. A JSON error from the app (for example a
      // 502 from the answer writer) is a normal request error.
      if ([502, 503, 504].includes(res.status) && !body) error.waking = true;
      noteWakeError(error);
      throw error;
    }
    return body;
  }
  async function getWithWake(path, onRetry) {
    let lastError;
    for (let attempt = 0; attempt <= WAKE_DELAYS_MS.length; attempt += 1) {
      try {
        return await api(path);
      } catch (err) {
        lastError = err;
        if (!isWakeError(err) || attempt === WAKE_DELAYS_MS.length) break;
        if (onRetry) onRetry();
        await sleep(WAKE_DELAYS_MS[attempt]);
      }
    }
    throw lastError;
  }
  function closeSidebar() { $('#sidebar')?.classList.remove('open'); }

  // ---------- Sidebar / header / stepper ----------
  function renderHealth() {
    const dot = $('#mode-dot');
    const text = $('#mode-text');
    const engine = $('#engine-text');
    if (!dot || !text || !engine) return;
    if (state.server === 'checking' || state.server === 'waking' || !state.health) {
      const waiting = state.server === 'checking' || state.server === 'waking';
      dot.className = waiting ? 'dot demo' : 'dot';
      text.textContent = t(waiting ? 'health.waking' : 'health.unreachable');
      engine.textContent = t(waiting ? 'health.wakingHint' : (API_BASE ? 'health.checkConnection' : 'health.checkServer'));
      return;
    }
    const h = state.health;
    dot.className = `dot ${h.live_ready ? 'live' : 'demo'}`;
    text.textContent = h.live_ready ? t('health.liveReady') : t('health.demoMode');
    const shortModel = (name) => String(name || '').split('/').pop();
    const providerLabel = (name) => (name === 'serper' ? 'Serper (Google)' : name === 'webz' ? 'Webz.io' : 'Exa');
    const searchLabel = (h.search_providers || []).map(providerLabel).join(' + ') || t('health.searchDefault');
    engine.textContent = h.live_ready
      ? `NVIDIA ${shortModel(h.model)} → ${shortModel(h.fallback_model)} · ${searchLabel}`
      : t('health.offlineHint');
  }

  function syncStartButton() {
    const btn = $('#start-btn');
    if (!btn || btn.dataset.busy === '1') return;
    btn.disabled = state.server !== 'ready';
  }

  function renderServerBanner() {
    const el = $('#server-banner');
    if (!el) return;
    if (state.server === 'ready' || state.server === 'checking') {
      el.className = 'server-banner';
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    el.hidden = false;
    if (state.server === 'waking') {
      el.className = 'server-banner waking';
      el.innerHTML = `<span class="server-dot" aria-hidden="true"></span><span class="server-text">${esc(t('server.waking'))}</span>`;
      return;
    }
    el.className = 'server-banner unreachable';
    el.innerHTML = `<span class="server-text">${esc(t('server.unreachable'))}</span><button type="button" class="btn btn-small btn-secondary" id="server-retry-btn">${esc(t('server.retry'))}</button>`;
    const retry = $('#server-retry-btn', el);
    if (retry) retry.addEventListener('click', () => { markWaking(); connectServer(); });
  }

  function renderServerState() {
    renderHealth();
    renderServerBanner();
    syncStartButton();
  }

  function updateModeOptions() {
    const select = $('#mode');
    if (!select) return;
    const h = state.health;
    const autoOpt = select.querySelector('option[value="auto"]');
    const liveOpt = select.querySelector('option[value="live"]');
    if (h && h.live_ready) {
      const shortModel = (name) => String(name || '').split('/').pop();
      autoOpt.textContent = t('mode.autoLive', { model: shortModel(h.model) });
      liveOpt.disabled = false;
      liveOpt.textContent = t('mode.live', {
        model: shortModel(h.model),
        fallback: shortModel(h.fallback_model),
      });
    } else if (h) {
      autoOpt.textContent = t('mode.demoNow');
      liveOpt.disabled = true;
      liveOpt.textContent = t('mode.liveUnavailable');
    }
  }

  function renderSidebar() {
    const list = $('#job-list');
    if (!list) return;
    const clearBtn = $('#clear-history-btn');
    if (clearBtn) clearBtn.hidden = !state.jobs.length;
    if (!state.jobs.length) {
      list.innerHTML = `<div class="sidebar-empty">${t('sidebar.empty')}</div>`;
      return;
    }
    list.innerHTML = state.jobs.map((job) => {
      const run = job.latest_run || {};
      const status = run.status || job.status || 'queued';
      const mode = job.mode === 'live' ? t('sidebar.modeLive') : t('sidebar.modeDemo');
      const active = job.id === state.jobId ? ' active' : '';
      const final = job.final;
      const activeJob = job.status === 'running' || job.status === 'queued';
      const failedFinal = Boolean(final && final.outcome === 'failed' && final.run_status === 'failed');
      let dotStatus = status;
      if (activeJob) dotStatus = job.status;
      else if (final) dotStatus = final.goal_met ? 'completed' : (failedFinal ? 'failed' : 'timed_out');
      else if (job.status === 'failed') dotStatus = 'failed';
      const metaStatus = final
        ? (final.goal_met ? t('sidebar.goalMet') : t('sidebar.bestResult'))
        : (activeJob && job.auto_continue ? `${statusLabel(job.status)} · ${t('sidebar.autoSuffix')}` : statusLabel(status));
      const followMark = job.is_follow_up ? '<span class="job-thread-mark" aria-hidden="true">↳</span> ' : '';
      const metaParts = [`v${job.versions_count}`, mode, metaStatus];
      if (job.is_follow_up) metaParts.unshift(t('sidebar.followUp'));
      const deleteTitle = clip(job.title || job.question || job.id, 90);
      return `<div class="job-row">
        <button type="button" class="job-item${active}" data-job-id="${esc(job.id)}">
          <span class="job-status ${esc(dotStatus)}" aria-hidden="true"></span>
          <span class="job-text"><span class="job-title">${followMark}${esc(job.title || job.question)}</span>
          <span class="job-meta">${esc(metaParts.join(' · '))}</span></span>
        </button>
        <button type="button" class="job-delete" data-delete-job-id="${esc(job.id)}" aria-label="${esc(t('sidebar.deleteJobAria', { title: deleteTitle }))}" title="${esc(t('sidebar.deleteJob'))}">${TRASH_ICON}</button>
      </div>`;
    }).join('');
  }

  function renderHeader() {
    const data = state.data;
    const eyebrowMap = {
      request: 'header.eyebrowRequest',
      room: 'header.eyebrowRoom',
      audit: 'header.eyebrowAudit',
      review: 'header.eyebrowReview',
      evolution: 'header.eyebrowEvolution',
    };
    $('#eyebrow').textContent = eyebrowMap[state.tab] ? t(eyebrowMap[state.tab]) : 'ProofLoop';
    const banner = $('#demo-banner');
    if (data && state.tab !== 'request') {
      $('#page-title').textContent = data.job.title || data.version.raw_request.slice(0, 90);
      const run = data.run;
      const job = data.job || {};
      const final = job.final;
      const isLatest = job.latest_run_id === run.id;
      const autoText = job.auto_continue && !final ? ` · ${t('header.autoContinue')}` : '';
      $('#page-subtitle').textContent = `${t('final.requestV', { n: data.version.version_no })} · ${run.mode === 'live' ? t('header.liveResearch') : t('header.demoWalkthrough')} · ${statusLabel(run.status)}${autoText}`;
      const failedFinal = Boolean(final && final.outcome === 'failed' && final.run_status === 'failed');
      const finalBadge = final
        ? `<span class="badge ${final.goal_met ? 'completed' : (failedFinal ? 'failed' : 'timed_out')}">${final.goal_met ? t('header.badgeGoalMet') : (failedFinal ? t('header.badgeRunFailed') : t('header.badgeBest'))}</span>`
        : '';
      $('#topbar-meta').innerHTML = [
        `<span class="badge mode-badge ${esc(run.mode)}">${run.mode === 'live' ? t('sidebar.modeLive') : t('sidebar.modeDemo')}</span>`,
        `<span class="pill">v${data.version.version_no}</span>`,
        `<span class="badge ${esc(run.status)}">${esc(statusLabel(run.status))}</span>`,
        finalBadge,
        (job.auto_continue && !final && !isLatest) ? `<span class="pill">${t('sidebar.latestRunning')}</span>` : '',
      ].join('');
      if (run.mode === 'demo') {
        banner.hidden = false;
        banner.innerHTML = t('header.demoBanner');
      } else {
        banner.hidden = true;
        banner.innerHTML = '';
      }
    } else {
      $('#page-title').textContent = t('topbar.title');
      $('#page-subtitle').textContent = t('topbar.subtitle');
      $('#topbar-meta').innerHTML = '';
      banner.hidden = true;
      banner.innerHTML = '';
    }
    const contextEl = $('#context-banner');
    if (contextEl) {
      const jobInfo = (data && state.tab !== 'request' && data.job) || null;
      if (jobInfo && jobInfo.parent_job_id) {
        const turns = Number((data.version || {}).context_turns) || 0;
        contextEl.hidden = false;
        contextEl.innerHTML = `<span class="context-tag">${esc(t('context.followUpTag'))}</span>`
          + (jobInfo.parent_question ? `<span class="context-text">${esc(t('context.followUpTo'))} ${esc(clip(jobInfo.parent_question, 160))}</span>` : '')
          + (turns ? `<span class="context-meta">${esc(t('context.turnsUsed', { n: turns }))}</span>` : '');
      } else {
        contextEl.hidden = true;
        contextEl.innerHTML = '';
      }
    }
  }

  function renderStepper() {
    const stepper = $('#stepper');
    if (!stepper) return;
    stepper.hidden = !state.data;
    if (!state.data) return;
    $$('.step', stepper).forEach((btn) => {
      const active = btn.dataset.tab === state.tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-current', active ? 'page' : 'false');
    });
  }

  function renderRequestSummary() {
    const el = $('#selected-job-summary');
    if (!el) return;
    const latest = state.jobs && state.jobs[0];
    if (!latest || !latest.latest_run_id) { el.innerHTML = ''; return; }
    const run = latest.latest_run || {};
    const mode = latest.mode === 'live' ? t('sidebar.modeLive') : t('sidebar.modeDemo');
    el.innerHTML = `<div class="resume-card">
      <div><strong>${esc(latest.title || latest.question)}</strong>
      <span>${esc(t('summary.latestCycle', { version: latest.versions_count, status: statusLabel(run.status || latest.status), mode }))}</span></div>
      <button type="button" class="btn btn-small btn-secondary" id="resume-latest">${esc(t('summary.openLatest'))}</button>
    </div>`;
    $('#resume-latest').addEventListener('click', () => openRun(latest.latest_run_id, 'room'));
  }

  function renderRequestScreen() {
    SCREENS.forEach((name) => { const el = $(`#screen-${name}`); if (el) el.hidden = name !== 'request'; });
    renderRequestSummary();
  }

  function returnToRequestTab() {
    // WeChat keeps the old page alive and reopens it without a reload. If the
    // page resumes on another tab, show the request tab again.
    if (state.tab === 'request') return;
    setTab('request');
    refreshJobs().then(() => {
      if (state.tab === 'request') renderRequestSummary();
    });
  }

  function setTab(tab) {
    if (!SCREENS.includes(tab)) return;
    if (tab !== 'request' && !state.data) { toast(t('toast.openFirst')); return; }
    state.tab = tab;
    renderHeader();
    renderStepper();
    SCREENS.forEach((name) => { const el = $(`#screen-${name}`); if (el) el.hidden = name !== tab; });
    if (tab === 'room') renderRoom();
    else if (tab === 'audit') renderAudit();
    else if (tab === 'review') renderReview();
    else if (tab === 'evolution') renderEvolution();
    else renderRequestSummary();
    closeSidebar();
    window.scrollTo(0, 0);
  }

  function renderAll() {
    renderSidebar();
    renderHeader();
    renderStepper();
    SCREENS.forEach((name) => { const el = $(`#screen-${name}`); if (el) el.hidden = name !== state.tab; });
    if (state.tab === 'room') renderRoom();
    else if (state.tab === 'audit') renderAudit();
    else if (state.tab === 'review') renderReview();
    else if (state.tab === 'evolution') renderEvolution();
    else renderRequestSummary();
  }

  // ---------- Research Room ----------
  function stageLabel(run) {
    if (run.status === 'timed_out') return t('stage.timeLimitPartial');
    if (run.status === 'completed') return t('stage.complete');
    if (run.status === 'failed') return t('stage.failed');
    if (run.status === 'queued') return t('stage.queued');
    const key = `stage.${run.stage}`;
    const label = t(key);
    return label === key ? (run.stage || '') : label;
  }

  function deriveAgents(data) {
    const currentStage = data.run.stage;
    const currentIndex = STAGE_ORDER.indexOf(currentStage);
    const complete = data.run.status === 'completed' || currentStage === 'complete';
    const failed = data.run.status === 'failed';
    const doneByEvent = {};
    const lastByAgent = {};
    for (const ev of data.events || []) {
      lastByAgent[ev.agent] = ev;
      if (['spec', 'findings', 'critical_review', 'audit', 'decision', 'answer'].includes(ev.kind)) doneByEvent[ev.agent] = true;
    }
    const researchStages = ['research_a', 'research_b', 'research_c', 'red_team'];
    return PIPE_AGENTS.map((agent) => {
      const index = STAGE_ORDER.indexOf(agent.stage);
      let status = 'waiting';
      if (agent.activityOnly) {
        if (lastByAgent[agent.name] || complete) status = 'done';
        else if (!failed && researchStages.includes(currentStage)) status = 'active';
      } else if (complete || doneByEvent[agent.name]) status = 'done';
      else if (failed && index === currentIndex) status = 'failed';
      else if (currentIndex >= 0 && index < currentIndex) status = 'done';
      else if (currentIndex >= 0 && index === currentIndex) status = 'active';
      const last = lastByAgent[agent.name];
      return { ...agent, status, message: last ? last.message : t(agent.roleKey) };
    });
  }

  const FINAL_LABEL_KEYS = {
    goal_met: 'final.labelGoalMet',
    time_limit: 'final.labelTimeLimit',
    cycle_limit: 'final.labelCycleLimit',
    no_improvement: 'final.labelNoImprovement',
    stopped: 'final.labelStopped',
    failed: 'final.labelFailed',
  };

  function rewriteButtonLabel(final) {
    const answerLang = final.answer_language || '';
    if (answerLang && answerLang !== I18N.lang) {
      return I18N.lang === 'zh' ? t('final.rewriteZh') : t('final.rewriteEn');
    }
    return t('final.rewrite');
  }

  function followupFormHtml() {
    return `<form class="followup-form" data-followup-form novalidate>
      <label class="field">
        <span class="field-label">${esc(t('context.askTitle'))} <span class="hint">${esc(t('context.askHint'))}</span></span>
        <textarea rows="2" name="followup" placeholder="${esc(t('context.askPlaceholder'))}"></textarea>
      </label>
      <div class="proposal-actions followup-actions">
        <button type="submit" class="btn btn-small btn-primary">${esc(t('context.askButton'))}</button>
        <button type="button" class="btn btn-small btn-secondary" data-followup-restart hidden>${esc(t('context.startAsNew'))}</button>
      </div>
      <p class="form-error" role="alert" hidden></p>
    </form>`;
  }

  function followupCardHtml(job, run) {
    // Jobs with auto-continue off have no final card. Offer the follow-up box
    // once a cycle has finished so the thread can still continue.
    if (!job || job.final || !run) return '';
    if (!['completed', 'timed_out'].includes(run.status)) return '';
    return `<section class="card followup-card" aria-label="${esc(t('context.askTitle'))}">${followupFormHtml()}</section>`;
  }

  function finalCardHtml(final, currentRunId, mode, showRewrite = false) {
    if (!final) return '';
    const fc = final.counts || {};
    const viewingFinal = final.run_id === currentRunId;
    const failedRun = final.run_status === 'failed';
    const finalClass = final.goal_met ? 'met' : (failedRun ? 'failed' : 'not-met');
    const finalBadge = final.goal_met ? t('final.goalMet') : (failedRun ? t('final.failed') : t('final.bestSoFar'));
    const finalEyebrow = final.goal_met ? t('final.eyebrowGoal') : t('final.eyebrowBest');
    const labelKey = FINAL_LABEL_KEYS[final.outcome];
    const finalLabel = labelKey ? t(labelKey) : (final.label || t('final.title'));
    const metaBits = [`<span>${esc(t('final.requestV', { n: final.version_no ?? '—' }))}</span>`];
    if (Number(fc.total)) {
      metaBits.push(`<span>${esc(t('final.supportedOf', { supported: Number(fc.supported) || 0, total: Number(fc.total) }))}</span>`);
      metaBits.push(`<span>${esc(t('final.sources', { n: Number(fc.sources) || 0 }))}</span>`);
    }
    if (final.goal_met && final.confidence) metaBits.push(`<span>${esc(t('final.confidence', { n: Math.round(Number(final.confidence) * 100) }))}</span>`);
    if (final.time_limit_minutes) metaBits.push(`<span>${esc(t('final.timeLimitMin', { n: final.time_limit_minutes }))}</span>`);
    const headline = final.answer_headline || final.verdict_headline || '';
    const answerMd = final.answer_markdown || final.executive_summary || '';
    const langMismatch = Boolean(final.answer_language && final.answer_language !== I18N.lang);
    const rewriteReady = Boolean(
      showRewrite && mode === 'live' && final.run_id
      && ['completed', 'timed_out'].includes(final.run_status) && Number(fc.supported) > 0
    );
    const demoMismatch = langMismatch && mode === 'demo';
    const rewriteButton = rewriteReady
      ? `<div class="proposal-actions"><button type="button" class="btn btn-small ${langMismatch ? 'btn-primary' : 'btn-secondary'}" data-rewrite-answer="${esc(final.run_id)}">${esc(rewriteButtonLabel(final))}</button></div>`
      : '';
    const followupReady = !failedRun && Boolean(headline || answerMd);
    const followupHtml = followupReady ? followupFormHtml() : '';
    return `<section class="card final-card ${finalClass}" aria-label="${esc(t('final.aria'))}">
      <div class="final-top">
        <div><div class="eyebrow">${esc(finalEyebrow)}</div><h2>${esc(finalLabel)}</h2></div>
        <span class="badge ${final.goal_met ? 'completed' : (failedRun ? 'failed' : 'timed_out')}">${esc(finalBadge)}</span>
      </div>
      <div class="final-meta">${metaBits.join('')}</div>
      ${langMismatch && rewriteReady ? `<p class="final-lang-note">${esc(t('final.answerInOther'))}</p>${rewriteButton}` : ''}
      ${demoMismatch ? `<p class="final-lang-note">${esc(t('final.demoInOther'))}</p>` : ''}
      ${headline ? `<h3 class="final-headline">${esc(headline)}</h3>` : ''}
      ${answerMd ? `<div class="markdown final-summary">${mdToHtml(answerMd)}</div>` : ''}
      ${final.assessment && !final.answer_markdown ? `<div class="assessment-box"><strong>${esc(t('final.assessment'))}</strong>${esc(final.assessment)}</div>` : ''}
      ${final.note ? `<p class="final-note">${esc(final.note)}</p>` : ''}
      ${!langMismatch && rewriteReady ? rewriteButton : ''}
      ${!viewingFinal ? `<div class="proposal-actions"><button type="button" class="btn btn-small btn-primary" data-open-final="${esc(final.run_id)}">${esc(t('final.openCycle'))}</button></div>` : ''}
      ${followupHtml}
    </section>`;
  }

  function bindFinalCardActions(root) {
    $$('[data-open-final]', root).forEach((btn) => btn.addEventListener('click', () => openRun(btn.dataset.openFinal, 'room')));
    $$('[data-followup-form]', root).forEach((form) => form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const job = (state.data && state.data.job) || {};
      const textarea = form.querySelector('textarea');
      const errorEl = form.querySelector('.form-error');
      const button = form.querySelector('button[type="submit"]');
      const restartBtn = form.querySelector('[data-followup-restart]');
      const question = (textarea.value || '').trim();
      if (!question) {
        errorEl.hidden = false;
        errorEl.textContent = t('context.errorEmpty');
        textarea.focus();
        return;
      }
      if (button.disabled) return;
      const oldText = button.textContent;
      button.disabled = true;
      button.textContent = t('context.starting');
      errorEl.hidden = true;
      try {
        const res = await api('/api/jobs', {
          method: 'POST',
          body: JSON.stringify({
            question,
            mode: job.mode === 'live' ? 'live' : 'demo',
            parent_job_id: job.id,
            auto_continue: state.health ? state.health.auto_continue !== false : true,
            time_limit_minutes: (state.health && state.health.time_limit_minutes) || 15,
            language: I18N.lang,
          }),
        });
        toast(t('context.toastStarted'));
        await refreshJobs();
        await openRun(res.run_id, 'room');
      } catch (err) {
        errorEl.hidden = false;
        errorEl.textContent = err.message || t('context.errorStart');
        button.disabled = false;
        button.textContent = oldText;
        if (err.status === 404) {
          // The parent job is gone from the server (for example, the server restarted
          // and cleared its database). Keep the typed question and offer to start it
          // as a new research with the same request details and earlier Q&A context.
          if (restartBtn) restartBtn.hidden = false;
          await refreshJobs();
        }
      }
    }));
    $$('[data-followup-restart]', root).forEach((btn) => btn.addEventListener('click', () => {
      const form = btn.closest('[data-followup-form]');
      const question = ((form && form.querySelector('textarea'))?.value || '').trim();
      if (!question) return;
      const data = state.data || {};
      const version = data.version || {};
      const job = data.job || {};
      const final = job.final || {};
      const decision = (data.report && data.report.decision) || {};
      const answerMarkdown = final.answer_markdown || decision.answer_markdown
        || final.executive_summary || decision.executive_summary || '';
      const answerHeadline = final.answer_headline || decision.answer_headline
        || final.verdict_headline || decision.verdict_headline || '';
      const prior = job.question && (answerMarkdown || answerHeadline)
        ? [{
          question: job.question,
          answer_headline: answerHeadline,
          answer_markdown: String(answerMarkdown).slice(0, 4000),
          outcome: job.outcome || final.outcome || '',
          language: final.answer_language || decision.answer_language || '',
        }]
        : null;
      resetWorkspace();
      fillRequestForm({
        question,
        background: version.background || '',
        constraints: version.constraints || '',
        exclusions: version.exclusions || '',
        success_criteria: version.success_criteria || '',
      });
      state.priorContext = prior;
      renderAll();
      showFormError(t('context.restartNotice'));
      $('#question')?.focus();
      window.scrollTo(0, 0);
    }));
    $$('[data-rewrite-answer]', root).forEach((btn) => btn.addEventListener('click', async () => {
      const oldText = btn.textContent;
      btn.disabled = true;
      btn.textContent = t('final.rewriting');
      try {
        const next = await api(`/api/runs/${encodeURIComponent(btn.dataset.rewriteAnswer)}/answer`, {
          method: 'POST',
          body: JSON.stringify({ language: I18N.lang }),
        });
        state.data = next;
        state.runId = next.run.id;
        state.jobId = next.job.id;
        renderAll();
        refreshJobs();
        toast(t('final.rewriteToast'));
      } catch (err) {
        btn.disabled = false;
        btn.textContent = oldText;
        toast(err.message || t('final.rewriteError'));
      }
    }));
  }

  function renderRoom() {
    const root = $('#screen-room');
    const data = state.data;
    if (!data) { root.innerHTML = ''; return; }
    const run = data.run;
    const counts = data.counts || {};
    const decision = (data.report && data.report.decision) || {};
    const sections = (data.report && data.report.sections) || [];
    const agents = deriveAgents(data);
    const events = [...(data.events || [])].reverse().slice(0, 24);
    const sources = data.sources || [];
    const job = data.job || {};
    const final = job.final || null;

    let statusHint = t('room.hintWaiting');
    if (run.status === 'running') statusHint = t('room.hintRunning');
    else if (run.status === 'timed_out') statusHint = t('room.hintTimedOut');
    else if (run.status === 'completed') statusHint = t('room.hintCompleted');
    else if (run.status === 'failed') statusHint = t('room.hintFailed');

    const finalHtml = finalCardHtml(final, run.id, job.mode, true);
    const followupCard = followupCardHtml(job, run);

    const autoMeta = (job.auto_continue && !final && job.deadline_at)
      ? `<span class="auto-pill">${esc(t('room.autoPill', {
        limit: job.time_limit_minutes,
        left: Math.max(0, Math.ceil((Number(job.deadline_at) * 1000 - Date.now()) / 60000)),
      }))}</span>`
      : '';

    const agentsHtml = agents.map((agent, index) => `<div class="agent-card ${agent.status}">
      <div class="agent-top"><span class="agent-index">${String(index + 1).padStart(2, '0')}</span><span class="agent-state">${esc(t(`agentState.${agent.status}`))}</span></div>
      <div class="agent-name">${esc(t(agent.nameKey))}</div>
      <div class="agent-role">${esc(t(agent.roleKey))}</div>
      <div class="agent-msg">${esc(clip(I18N.eventMessage(agent.message), 150))}</div>
    </div>`).join('');

    const sectionsHtml = sections.map((section) => `<div class="section-block">
      <div class="section-head"><h3>${esc(sectionTitle(section.title || section.researcher))}</h3>
      <span class="count-pill">${esc(t('room.claimSourceCount', { claims: Number(section.claims || 0), sources: Number(section.sources || 0) }))}</span></div>
      <div class="markdown">${mdToHtml(section.body || '')}</div>
    </div>`).join('') || `<div class="empty-state"><strong>${esc(t('room.noFindingsTitle'))}</strong>${esc(t('room.noFindingsBody'))}</div>`;

    const eventsHtml = events.map((ev) => {
      const results = Array.isArray(ev.data && ev.data.results) ? ev.data.results.slice(0, 3) : [];
      const links = results.map((item) => {
        const url = safeUrl(item.url);
        return url ? `<a class="event-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(item.title || hostOf(url))}</a>` : '';
      }).join('');
      return `<div class="event ${esc(ev.kind)}">
        <div class="event-time">${esc(fmtClock(ev.created_at))}</div>
        <div><div class="event-agent">${esc(agentDisplayName(ev.agent))}</div>
        <div class="event-msg">${esc(I18N.eventMessage(ev.message))}</div>
        ${links ? `<div class="event-links">${links}</div>` : ''}</div>
      </div>`;
    }).join('') || `<div class="empty-state"><strong>${esc(t('room.noActivityTitle'))}</strong>${esc(t('room.noActivityBody'))}</div>`;

    const sourcesHtml = sources.map((source) => {
      const url = safeUrl(source.url);
      const title = esc(source.title || source.domain || source.url || t('room.sourceFallback'));
      const titleHtml = url
        ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${title}</a>`
        : `<span class="source-title">${title}</span>`;
      return `<div class="source-item">
        ${titleHtml}
        <div class="source-meta"><span>${esc(source.domain || hostOf(source.url))}</span><span>· ${esc(agentDisplayName(source.researcher) || t('room.researchFallback'))}</span>${source.published_at ? `<span>· ${esc(fmtDay(source.published_at))}</span>` : ''}${isDemoSource(source.url) ? `<span class="demo-tag">${esc(t('room.demoSource'))}</span>` : ''}</div>
        ${source.snippet ? `<div class="source-snippet">${esc(clip(source.snippet, 180))}</div>` : ''}
      </div>`;
    }).join('') || `<div class="empty-state"><strong>${esc(t('room.noSourcesTitle'))}</strong>${esc(t('room.noSourcesBody'))}</div>`;

    root.innerHTML = `
      <div class="card run-card">
        <div class="run-head">
          <div><div class="eyebrow">${esc(t('room.researchCycle', { n: data.version.version_no }))}${run.mode === 'demo' ? esc(t('room.syntheticDemo')) : ''}</div>
            <h2>${esc(stageLabel(run))}</h2>
            <p class="small muted">${esc(statusHint)}</p></div>
          <div class="run-percent"><span>${Number(run.progress) || 0}%</span><small>${esc(statusLabel(run.status))}</small></div>
        </div>
        <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Number(run.progress) || 0}"><div class="progress-bar" style="width:${Number(run.progress) || 0}%"></div></div>
        ${run.error ? `<div class="alert error">${esc(run.error)}</div>` : ''}
        <div class="run-meta">
          ${autoMeta}
          <span>${esc(t('room.sources', { n: Number(counts.sources) || 0 }))}</span>
          ${Number(counts.pending) > 0
            ? `<span>${esc(t('room.pendingClaims', { n: Number(counts.pending) }))}</span>`
            : `<span>${esc(t('room.claims', { n: Number(counts.total) || 0 }))}</span>
          <span>${esc(t('room.supportedCount', { n: Number(counts.supported) || 0 }))}</span>
          <span>${esc(t('room.disputedCount', { n: Number(counts.disputed) || 0 }))}</span>
          <span>${esc(t('room.unsupportedCount', { n: Number(counts.unsupported) || 0 }))}</span>
          <span>${esc(t('room.unverifiedCount', { n: Number(counts.unverified) || 0 }))}</span>`}
        </div>
      </div>

      ${finalHtml}
      ${followupCard}

      <div class="agent-grid" aria-label="${esc(t('room.agentPipelineAria'))}">${agentsHtml}</div>

      <div class="room-grid">
        <section class="card findings-card"><h2>${esc(t('room.intermediateFindings'))}</h2>${sectionsHtml}</section>
        <section class="card activity-card"><h2>${esc(t('room.activity'))}</h2><div class="event-list">${eventsHtml}</div></section>
      </div>

      <section class="card sources-card"><h2>${esc(t('room.sourcesRetrieved', { n: sources.length }))}</h2><div class="source-list">${sourcesHtml}</div></section>
    `;
    bindFinalCardActions(root);
  }

  // ---------- Evidence Audit ----------
  function renderAudit() {
    const root = $('#screen-audit');
    const data = state.data;
    if (!data) { root.innerHTML = ''; return; }
    const counts = data.counts || {};
    const claims = data.claims || [];
    const filter = state.auditFilter || 'all';
    const filtered = filter === 'all' ? claims : claims.filter((claim) => claim.status === filter);
    const filterKeys = ['all', ...STATUS_ORDER.filter((key) => key !== 'pending' || (counts.pending || 0) > 0)];

    const claimCard = (claim) => {
      const source = claim.source;
      const sourceUrl = source ? safeUrl(source.url) : '';
      const sourceName = source ? (source.title || source.domain || t('room.sourceFallback')) : '';
      const sourceLine = source
        ? `<div class="source-line"><span class="muted">${esc(t('audit.source'))}</span>${sourceUrl ? `<a href="${esc(sourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(sourceName)} ↗</a>` : `<span>${esc(sourceName)}</span>`}<span class="muted">· ${esc(source.domain || '')}${source.published_at ? ` · ${esc(fmtDay(source.published_at))}` : ''}</span>${isDemoSource(source.url) ? `<span class="demo-tag">${esc(t('room.demoSource'))}</span>` : ''}</div>`
        : `<div class="source-line"><span class="muted">${esc(t('audit.noSource'))}</span></div>`;
      const quote = claim.quote
        ? `<blockquote class="quote">“${esc(claim.quote)}”</blockquote>`
        : `<div class="no-quote">${esc(t('audit.noQuote'))}</div>`;
      return `<article class="card claim-card">
        <div class="claim-top">
          <div class="claim-tags">${statusBadge(claim.status)}${typeTag(claim.claim_type)}<span class="claim-agent">${esc(agentDisplayName(claim.researcher) || t('audit.researcherFallback'))}</span></div>
          <div class="claim-meta"><span>#${claim.id}</span><span>${esc(t('audit.importance', { value: claim.importance || '—' }))}</span><span>${esc(t('audit.modelConfidence', { n: Math.round((claim.confidence || 0) * 100) }))}</span></div>
        </div>
        <div class="claim-text">${esc(claim.text)}</div>
        ${quote}
        ${sourceLine}
        <div class="note ${esc(claim.status)}"><span class="note-label">${esc(t('audit.auditor'))}</span> ${esc(claim.verification_note ? I18N.noteMessage(claim.verification_note) : t('audit.notAudited'))}</div>
      </article>`;
    };

    let listHtml;
    if (!claims.length) {
      listHtml = `<div class="empty-state"><strong>${esc(t('audit.noClaimsTitle'))}</strong>${esc(t('audit.noClaimsBody'))}</div>`;
    } else if (!filtered.length) {
      listHtml = `<div class="empty-state"><strong>${esc(t('audit.noFilteredTitle'))}</strong>${esc(t('audit.noFilteredBody'))}</div>`;
    } else {
      listHtml = filtered.map(claimCard).join('');
    }

    const finalHtml = finalCardHtml((data.job || {}).final, data.run.id, (data.job || {}).mode, true);
    root.innerHTML = `
      ${finalHtml}
      ${followupCardHtml(data.job, data.run)}
      <div class="card audit-head">
        <div class="card-head">
          <div><div class="eyebrow">${esc(t('audit.step'))}</div><h2>${esc(t('audit.title'))}</h2></div>
          <button type="button" class="btn btn-small btn-secondary" data-goto="review">${esc(t('audit.gotoReview'))}</button>
        </div>
        <p class="lede">${esc(t('audit.lede'))}</p>
        <div class="stat-row">
          ${['supported', 'disputed', 'unsupported', 'unverified'].map((key) => `<button type="button" class="stat-card ${key} ${filter === key ? 'active' : ''}" data-filter="${key}"><span class="stat-num">${Number(counts[key]) || 0}</span><span class="stat-label">${esc(statusLabel(key))}</span></button>`).join('')}
        </div>
        <div class="filter-row">
          ${filterKeys.map((key) => `<button type="button" class="filter-btn ${filter === key ? 'active' : ''}" data-filter="${key}">${esc(key === 'all' ? t('audit.allClaims', { n: claims.length }) : `${statusLabel(key)} (${Number(counts[key]) || 0})`)}</button>`).join('')}
        </div>
      </div>
      <div class="claim-list">${listHtml}</div>
      <details class="legend">
        <summary>${esc(t('audit.legendSummary'))}</summary>
        <ul>
          <li>${t('audit.legendSupported')}</li>
          <li>${t('audit.legendDisputed')}</li>
          <li>${t('audit.legendUnsupported')}</li>
          <li>${t('audit.legendUnverified')}</li>
        </ul>
        <p class="small muted" style="margin-top:8px">${esc(t('audit.legendNote'))}</p>
      </details>
    `;

    $$('[data-filter]', root).forEach((btn) => btn.addEventListener('click', () => {
      state.auditFilter = btn.dataset.filter;
      renderAudit();
    }));
    $$('[data-goto]', root).forEach((btn) => btn.addEventListener('click', () => setTab(btn.dataset.goto)));
    bindFinalCardActions(root);
  }

  // ---------- Critical Review ----------
  function renderReview() {
    const root = $('#screen-review');
    const data = state.data;
    if (!data) { root.innerHTML = ''; return; }
    const counts = data.counts || {};
    const report = data.report || {};
    const decision = report.decision || {};
    const critical = report.critical_review || {};
    const hasDecision = Boolean(decision.verdict_headline);
    const hasCritical = Boolean(critical.summary || (critical.counter_evidence || []).length || (critical.gaps || []).length);

    let verdictHtml;
    if (hasDecision) {
      const satisfied = Boolean(decision.objective_satisfied);
      const timedOut = Boolean(decision._timed_out) || data.run.status === 'timed_out';
      const reasons = decision.revision_reasons || [];
      const confidence = Math.round((decision.confidence || 0) * 100);
      const hasProposal = Boolean(data.proposal && data.proposal.status === 'proposed');
      const verdictBadge = satisfied ? t('review.objectiveSatisfied') : (timedOut ? t('review.timedOutPartial') : t('review.anotherCycle'));
      verdictHtml = `<article class="card verdict-card">
        <div class="verdict-top">
          <span class="eyebrow" style="margin:0">${esc(t('review.decisionVerdict'))}</span>
          <span class="badge ${satisfied ? 'satisfied' : (timedOut ? 'timed_out' : 'needs-work')}">${esc(verdictBadge)}</span>
          <span class="confidence-note">${esc(timedOut ? t('review.reviewStoppedTimeLimit') : t('review.reviewerConfidence', { n: confidence }))}</span>
        </div>
        <h2>${esc(decision.verdict_headline)}</h2>
        <div class="markdown">${mdToHtml(decision.executive_summary || '')}</div>
        ${decision.assessment ? `<div class="assessment-box"><strong>${esc(t('review.evidenceAssessment'))}</strong>${esc(decision.assessment)}</div>` : ''}
        ${reasons.length ? `<div class="reasons-box"><h3>${esc(t('review.whyAnotherCycle'))}</h3><ol>${reasons.map((reason) => `<li>${esc(reason)}</li>`).join('')}</ol></div>` : ''}
        <div class="verdict-actions">
          <span class="basis-line">${esc(t('review.basis', {
            supported: Number(counts.supported) || 0,
            disputed: Number(counts.disputed) || 0,
            unsupported: Number(counts.unsupported) || 0,
            unverified: Number(counts.unverified) || 0,
          }))}</span>
          <button type="button" class="btn btn-small ${hasProposal ? 'btn-primary' : 'btn-secondary'}" data-goto="evolution">${esc(hasProposal ? t('review.reviewProposedRevision') : t('review.openEvolution'))}</button>
        </div>
      </article>`;
    } else {
      verdictHtml = `<div class="empty-state" style="margin-bottom:18px"><strong>${esc(t('review.verdictPendingTitle'))}</strong>${esc(t('review.verdictPendingBody'))}</div>`;
    }

    const counter = critical.counter_evidence || [];
    const disputes = critical.disputes || [];
    const competitors = critical.competitors || [];
    const gaps = critical.gaps || [];
    const failedAssumptions = critical.failed_assumptions || [];
    const unresolved = Array.from(new Set([...(decision.unresolved_questions || []), ...(critical.unresolved_questions || [])]));

    const counterHtml = counter.length ? counter.map((item) => {
      const url = safeUrl(item.source_url);
      const link = url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(item.source_title || hostOf(url))} ↗</a>` : `<span class="muted small">${esc(t('review.noLinkedSource'))}</span>`;
      return `<div class="counter-item">
        <div class="counter-head"><span class="claim-text" style="margin:0">${esc(item.statement || t('review.counterFallback'))}</span>${item.verified ? `<span class="badge supported">${esc(t('review.quoteVerified'))}</span>` : `<span class="badge unverified">${esc(t('review.notVerified'))}</span>`}</div>
        ${item.quote ? `<blockquote class="quote">“${esc(item.quote)}”</blockquote>` : ''}
        <div class="source-line">${link}${isDemoSource(item.source_url) ? `<span class="demo-tag">${esc(t('room.demoSource'))}</span>` : ''}</div>
        <div class="note ${item.verified ? 'supported' : 'unverified'}">${esc(item.verification_note ? I18N.noteMessage(item.verification_note) : '')}</div>
      </div>`;
    }).join('') : `<div class="empty-state"><strong>${esc(t('review.noCounterTitle'))}</strong>${esc(t('review.noCounterBody'))}</div>`;

    const disputesHtml = disputes.length ? `<div class="dispute-list">${disputes.map((item) => {
      const url = safeUrl(item.source_url);
      return `<div class="counter-item">
        <div class="counter-head"><span class="claim-text" style="margin:0">${esc(item.claim_text || t('review.disputeFallback', { id: item.claim_id }))}</span><span class="badge disputed">${esc(t('review.disputed'))}</span></div>
        <div class="small" style="color:#4d5a52;margin-bottom:6px">${esc(item.reason || '')}</div>
        ${item.quote ? `<blockquote class="quote">“${esc(item.quote)}”</blockquote>` : ''}
        ${url ? `<div class="source-line"><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(item.source_title || hostOf(url))} ↗</a>${isDemoSource(url) ? `<span class="demo-tag">${esc(t('room.demoSource'))}</span>` : ''}</div>` : ''}
      </div>`;
    }).join('')}</div>` : `<p class="small muted">${esc(t('review.noDisputes'))}</p>`;

    const competitorsHtml = competitors.length ? `<div class="competitor-list">${competitors.map((item) => {
      const url = safeUrl(item.url);
      return `<div class="competitor-item"><div class="competitor-name">${esc(item.name)}</div><div class="competitor-offer">${esc(item.offering || '')}</div>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(hostOf(url))} ↗</a>${isDemoSource(url) ? ` <span class="demo-tag">${esc(t('room.demoSource'))}</span>` : ''}` : ''}</div>`;
    }).join('')}</div>` : `<div class="empty-state"><strong>${esc(t('review.noCompetitorsTitle'))}</strong>${esc(t('review.noCompetitorsBody'))}</div>`;

    const listHtml = (items, emptyText) => (items && items.length
      ? `<ul class="simple-list">${items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>`
      : `<p class="small muted">${esc(emptyText)}</p>`);

    const finalHtml = finalCardHtml((data.job || {}).final, data.run.id, (data.job || {}).mode, true);
    const evaluation = report.evaluation || {};
    const hasEvaluation = Boolean(evaluation.reason || evaluation.runs_compared);
    let evaluationHtml = '';
    if (hasEvaluation) {
      const firstRun = Number(evaluation.runs_compared || 1) < 2;
      const improved = evaluation.improved;
      const improvedLabel = firstRun
        ? t('review.firstRun')
        : (improved ? t('review.improved') : t('review.notImproved'));
      const improvedClass = firstRun ? 'unverified' : (improved ? 'satisfied' : 'needs-work');
      const continues = Boolean(evaluation.continue_research);
      const newEvidence = evaluation.new_evidence || [];
      const repeated = evaluation.repeated || [];
      evaluationHtml = `<article class="card evaluation-card">
        <div class="verdict-top">
          <span class="eyebrow" style="margin:0">${esc(t('review.evalEyebrow'))}</span>
          <span class="badge ${improvedClass}">${esc(improvedLabel)}</span>
          <span class="badge ${continues ? 'satisfied' : 'needs-work'}">${esc(continues ? t('review.continue') : t('review.stop'))}</span>
        </div>
        <h2>${esc(continues ? t('review.addEvidenceTitle') : t('review.stoppedTitle'))}</h2>
        <div class="assessment-box"><strong>${esc(t('review.evaluatorReason'))}</strong>${esc(evaluation.reason || '')}</div>
        ${newEvidence.length ? `<div class="reasons-box"><h3>${esc(t('review.newEvidence'))}</h3>${listHtml(newEvidence, '')}</div>` : ''}
        ${repeated.length ? `<div class="reasons-box"><h3>${esc(t('review.repeated'))}</h3>${listHtml(repeated, '')}</div>` : ''}
        ${evaluation.source === 'fallback' ? `<p class="small muted">${esc(t('review.evalFallback'))}</p>` : ''}
      </article>`;
    }
    root.innerHTML = `
      ${finalHtml}
      ${followupCardHtml(data.job, data.run)}
      ${verdictHtml}
      ${evaluationHtml}
      <div class="review-grid">
        <section class="card">
          <div class="eyebrow">${esc(t('review.redTeamEyebrow'))}</div>
          <h2>${esc(t('review.redTeamTitle'))}</h2>
          <p class="lede">${esc(hasCritical ? (critical.summary || t('review.counterCollected')) : t('review.counterNotCollected'))}</p>
          <div class="subhead">${esc(t('review.counterEvidence', { n: counter.length }))}</div>
          ${counterHtml}
          <div class="subhead">${esc(t('review.disputedClaims', { n: disputes.length }))}</div>
          ${disputesHtml}
        </section>
        <section class="card">
          <div class="eyebrow">${esc(t('review.negativeResearch'))}</div>
          <h2>${esc(t('review.competitorsTitle'))}</h2>
          <div class="subhead">${esc(t('review.competitorsSubhead'))}</div>
          ${competitorsHtml}
          <div class="subhead">${esc(t('review.gapsSubhead'))}</div>
          ${listHtml(gaps, t('review.noGaps'))}
          <div class="subhead">${esc(t('review.unresolvedSubhead'))}</div>
          ${listHtml(unresolved, t('review.noUnresolved'))}
          <div class="subhead">${esc(t('review.failedAssumptionsSubhead'))}</div>
          ${listHtml(failedAssumptions, t('review.noFailedAssumptions'))}
        </section>
      </div>
    `;

    $$('[data-goto]', root).forEach((btn) => btn.addEventListener('click', () => setTab(btn.dataset.goto)));
    bindFinalCardActions(root);
  }

  // ---------- Request Evolution ----------
  function renderEvolution() {
    const root = $('#screen-evolution');
    const data = state.data;
    if (!data) { root.innerHTML = ''; return; }
    const run = data.run;
    const job = data.job;
    const version = data.version;
    const proposal = data.proposal;
    const report = data.report || {};
    const decision = report.decision || {};
    const spec = version.structured_spec || {};
    const runActive = run.status === 'running' || run.status === 'queued';
    const jobActive = job.status === 'running' || job.status === 'queued';
    const isRunning = runActive || jobActive;
    const versions = [...(job.versions || [])].sort((a, b) => a.version_no - b.version_no);
    const runs = job.runs || [];

    const listOrNone = (items) => (items && items.length
      ? `<ul>${items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>`
      : '<p class="muted">—</p>');
    const originLabel = (origin) => {
      const key = { original: 'evolution.originOriginal', revision: 'evolution.originRevision', manual: 'evolution.originManual', auto_revision: 'evolution.originAuto' }[origin];
      return key ? t(key) : (origin || t('evolution.originRequest'));
    };

    const currentCard = `<article class="card current-card">
      <div class="card-head" style="margin-bottom:10px">
        <div><div class="eyebrow">${esc(t('evolution.currentEyebrow', { n: version.version_no }))}</div><h2>${esc(spec.title || job.title || t('evolution.requestFallback'))}</h2></div>
        <div class="row"><span class="pill">v${version.version_no}</span><span class="badge ${version.origin === 'original' ? 'queued' : 'satisfied'}">${esc(originLabel(version.origin))}</span></div>
      </div>
      <div class="request-text">${esc(version.raw_request)}</div>
      ${version.change_reason ? `<p class="small muted" style="margin-top:9px"><strong>${esc(t('evolution.whyVersion'))}</strong> ${esc(version.change_reason)}</p>` : ''}
      ${spec.objective ? `<div class="spec-grid">
        <div class="spec-item wide"><h4>${esc(t('evolution.objective'))}</h4><p>${esc(spec.objective)}</p></div>
        <div class="spec-item"><h4>${esc(t('evolution.scope'))}</h4>${listOrNone(spec.scope)}</div>
        <div class="spec-item"><h4>${esc(t('evolution.exclusions'))}</h4>${listOrNone(spec.exclusions)}</div>
        <div class="spec-item"><h4>${esc(t('evolution.successCriteria'))}</h4>${listOrNone(spec.success_criteria)}</div>
        <div class="spec-item"><h4>${esc(t('evolution.requiredEvidence'))}</h4>${listOrNone(spec.required_evidence)}</div>
        <div class="spec-item"><h4>${esc(t('evolution.missingInfo'))}</h4>${listOrNone(spec.missing_information)}</div>
        <div class="spec-item"><h4>${esc(t('evolution.assumptions'))}</h4>${listOrNone(spec.assumptions)}</div>
        <div class="spec-item wide"><h4>${esc(t('evolution.searchPlan'))}</h4>${listOrNone(spec.search_plan)}</div>
        <div class="spec-item wide"><h4>${esc(t('evolution.timeframe'))}</h4><p>${esc(spec.timeframe || '—')}</p></div>
      </div>` : `<p class="small muted" style="margin-top:12px">${esc(t('evolution.architectPending'))}</p>`}
    </article>`;

    let actionHtml;
    if (isRunning) {
      const title = runActive ? t('evolution.runningThis') : t('evolution.runningOther');
      const detail = runActive
        ? t('evolution.runningThisDetail')
        : t('evolution.runningOtherDetail');
      actionHtml = `<div class="empty-state"><strong>${esc(title)}</strong>${esc(detail)}</div>`;
    } else if (proposal && proposal.status === 'proposed') {
      const reasons = proposal.reasons || [];
      const changes = proposal.changes || [];
      actionHtml = `<article class="card proposal-card">
        <div class="eyebrow">${esc(t('evolution.proposedEyebrow'))}</div>
        <h2>${esc(t('evolution.proposedTitle'))}</h2>
        <p class="small muted">${esc(t('evolution.proposedDetail'))}</p>
        ${reasons.length ? `<ol class="reasons">${reasons.map((reason) => `<li>${esc(reason)}</li>`).join('')}</ol>` : ''}
        <div class="compare-grid">
          <div class="compare-col"><h4>${esc(t('evolution.originalRequest', { n: version.version_no }))}</h4><div class="request-text">${esc(version.raw_request)}</div></div>
          <div class="compare-col"><h4>${esc(t('evolution.proposedEditable'))}</h4><textarea id="revised-draft" aria-label="${esc(t('evolution.proposedAria'))}">${esc(proposal.revised_request || '')}</textarea></div>
        </div>
        ${changes.length ? `<table class="changes-table"><thead><tr><th>${esc(t('evolution.aspect'))}</th><th>${esc(t('evolution.before'))}</th><th>${esc(t('evolution.after'))}</th></tr></thead><tbody>${changes.map((change) => `<tr><td>${esc(change.aspect || '')}</td><td>${esc(change.before || '—')}</td><td>${esc(change.after || '—')}</td></tr>`).join('')}</tbody></table>` : ''}
        <div class="proposal-actions">
          <button type="button" class="btn btn-primary" id="approve-btn">${esc(t('evolution.approve'))}</button>
          <button type="button" class="btn btn-secondary" id="dismiss-btn">${esc(t('evolution.keepCurrent'))}</button>
          <span class="small muted">${esc(t('evolution.approveNote'))}</span>
        </div>
        <p class="proposal-note" id="proposal-error" role="alert" hidden></p>
      </article>`;
    } else if (proposal && proposal.status === 'approved') {
      const newVersion = versions.find((item) => item.id === proposal.new_version_id);
      actionHtml = `<article class="card approved-card">
        <div class="eyebrow">${esc(t('evolution.approvedEyebrow'))}</div>
        <h2>${esc(t('evolution.approvedTitle', { version: newVersion ? `v${newVersion.version_no}` : '' }))}</h2>
        <p class="small muted" style="margin-bottom:10px">${esc(t('evolution.approvedDetail'))}</p>
        <div class="request-text">${esc(proposal.revised_request || '')}</div>
        <div class="proposal-actions">${proposal.new_run_id ? `<button type="button" class="btn btn-small btn-primary" data-open-run="${esc(proposal.new_run_id)}">${esc(t('evolution.openNewCycle'))}</button>` : ''}</div>
      </article>`;
    } else {
      let note;
      if (proposal && proposal.status === 'expired') {
        const why = job.final && job.final.note ? job.final.note : t('evolution.expiredFallback');
        const finalLink = job.final ? ` <button type="button" class="btn btn-small btn-secondary" data-open-final="${esc(job.final.run_id)}">${esc(t('evolution.openFinal'))}</button>` : '';
        note = `<div class="callout warn" style="margin-bottom:14px"><strong>${esc(t('evolution.expiredTitle'))}</strong> ${esc(why)}${finalLink}</div>`;
      } else if (proposal && proposal.status === 'dismissed') {
        note = `<div class="callout warn" style="margin-bottom:14px">${esc(t('evolution.dismissed'))}</div>`;
      } else if (decision.objective_satisfied) {
        note = `<div class="callout success" style="margin-bottom:14px">${t('evolution.satisfied')}</div>`;
      } else {
        note = `<div class="callout" style="margin-bottom:14px">${esc(t('evolution.noProposal'))}</div>`;
      }
      const autoNote = job.auto_continue ? ` ${t('evolution.autoStaysOn', { limit: Number(job.time_limit_minutes) || 15 })}` : '';
      actionHtml = `${note}<article class="card manual-card">
        <div class="eyebrow">${esc(t('evolution.startAnother'))}</div>
        <h2>${esc(t('evolution.reviseTitle'))}</h2>
        <p class="small muted" style="margin-bottom:9px">${esc(t('evolution.reviseDetail', { n: versions.length + 1 }))}${esc(autoNote)}</p>
        <label class="field"><span class="field-label">${esc(t('evolution.revisedRequest'))}</span><textarea id="manual-request" rows="6">${esc(version.raw_request)}</textarea></label>
        <div class="proposal-actions"><button type="button" class="btn btn-primary" id="manual-cycle-btn">${esc(t('evolution.startNewCycle'))}</button><span class="small muted" id="manual-error" role="alert" hidden></span></div>
      </article>`;
    }

    const timelineHtml = versions.map((item) => {
      const versionRuns = runs.filter((candidate) => candidate.version_id === item.id);
      const runButtons = versionRuns.map((candidate) => {
        const supported = candidate.claim_counts ? t('evolution.cycleSupported', { supported: Number(candidate.claim_counts.supported) || 0, total: Number(candidate.claim_counts.total) || 0 }) : '';
        const viewing = candidate.id === data.run.id ? t('evolution.cycleViewing') : '';
        return `<button type="button" class="run-chip-btn ${candidate.id === data.run.id ? 'active' : ''}" data-open-run="${esc(candidate.id)}">${esc(t('evolution.cycleChip', { version: item.version_no, status: statusLabel(candidate.status) }))}${esc(supported)}${esc(viewing)}</button>`;
      }).join('');
      const title = (item.structured_spec && item.structured_spec.title) || (item.version_no === 1 ? t('evolution.originalResearch') : t('evolution.researchRequest'));
      return `<div class="timeline-item ${item.id === version.id ? 'current' : ''}">
        <div class="timeline-node"><span class="timeline-dot">v${item.version_no}</span></div>
        <div class="timeline-body">
          <div class="row between"><span class="timeline-title">${esc(title)}</span><span class="pill">${esc(originLabel(item.origin))}</span></div>
          <div class="timeline-meta">${esc(fmtDateTime(item.created_at))}</div>
          ${item.change_reason ? `<div class="timeline-reason">${esc(item.change_reason)}</div>` : ''}
          <div class="timeline-req">${esc(clip(item.raw_request, 260))}</div>
          ${runButtons ? `<div class="timeline-runs">${runButtons}</div>` : ''}
        </div>
      </div>`;
    }).join('');

    const finalHtml = finalCardHtml(job.final, run.id, job.mode, true);
    root.innerHTML = `${finalHtml}${followupCardHtml(job, run)}${currentCard}${actionHtml}<h2 class="section-title">${esc(t('evolution.history'))}</h2><div class="timeline">${timelineHtml}</div>`;

    $$('[data-open-run]', root).forEach((btn) => btn.addEventListener('click', () => openRun(btn.dataset.openRun, 'room')));
    bindFinalCardActions(root);

    const approveBtn = $('#approve-btn', root);
    if (approveBtn) {
      approveBtn.addEventListener('click', async () => {
        const draftEl = $('#revised-draft', root);
        const errorEl = $('#proposal-error', root);
        const draft = draftEl.value.trim();
        if (!draft) { errorEl.hidden = false; errorEl.textContent = t('evolution.errorEmptyProposal'); return; }
        approveBtn.disabled = true;
        approveBtn.textContent = t('evolution.starting');
        try {
          const res = await api(`/api/runs/${encodeURIComponent(data.run.id)}/proposal/approve`, { method: 'POST', body: JSON.stringify({ revised_request: draft, language: I18N.lang }) });
          toast(t('evolution.toastApproved', { n: res.version_no }));
          await refreshJobs();
          await openRun(res.run_id, 'room');
        } catch (err) {
          errorEl.hidden = false;
          errorEl.textContent = err.message || t('evolution.errorApprove');
          approveBtn.disabled = false;
          approveBtn.textContent = t('evolution.approve');
        }
      });
    }

    const dismissBtn = $('#dismiss-btn', root);
    if (dismissBtn) {
      dismissBtn.addEventListener('click', async () => {
        dismissBtn.disabled = true;
        try {
          await api(`/api/runs/${encodeURIComponent(data.run.id)}/proposal/dismiss`, { method: 'POST', body: JSON.stringify({}) });
          toast(t('evolution.toastDismissed'));
          await refreshRunData();
        } catch (err) {
          toast(err.message || t('evolution.toastDismissError'));
          dismissBtn.disabled = false;
        }
      });
    }

    const manualBtn = $('#manual-cycle-btn', root);
    if (manualBtn) {
      manualBtn.addEventListener('click', async () => {
        const manualEl = $('#manual-request', root);
        const errorEl = $('#manual-error', root);
        const text = manualEl.value.trim();
        if (!text) { errorEl.hidden = false; errorEl.textContent = t('evolution.errorEmptyManual'); return; }
        manualBtn.disabled = true;
        manualBtn.textContent = t('evolution.starting');
        try {
          const res = await api(`/api/jobs/${encodeURIComponent(data.job.id)}/cycles`, { method: 'POST', body: JSON.stringify({ raw_request: text, language: I18N.lang }) });
          toast(t('evolution.toastNewCycle', { n: res.version_no }));
          await refreshJobs();
          await openRun(res.run_id, 'room');
        } catch (err) {
          errorEl.hidden = false;
          errorEl.textContent = err.message || t('evolution.errorManual');
          manualBtn.disabled = false;
          manualBtn.textContent = t('evolution.startNewCycle');
        }
      });
    }
  }

  // ---------- Data loading / polling ----------
  function stopPoll() {
    if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
  }

  function startPoll() {
    stopPoll();
    state.pollTimer = setInterval(async () => {
      if (!state.runId || state.polling) return;
      state.polling = true;
      try {
        const activeRunId = state.runId;
        const data = await api(`/api/runs/${encodeURIComponent(activeRunId)}`);
        if (state.runId !== activeRunId) return;
        const job = data.job || {};
        const latestId = job.latest_run_id;
        const jobActive = job.status === 'running' || job.status === 'queued';
        const runActive = data.run.status === 'running' || data.run.status === 'queued';
        if (state.followLatest && latestId && latestId !== activeRunId && jobActive) {
          // Auto-continue started a newer cycle: follow it without user input.
          const next = await api(`/api/runs/${encodeURIComponent(latestId)}`);
          if (state.runId !== activeRunId) return;
          state.data = next;
          state.runId = latestId;
          state.followLatest = true;
          toast(t('poll.autoStarted', { n: next.version.version_no }));
          await refreshJobs();
          renderAll();
          return;
        }
        state.data = data;
        renderHeader();
        renderStepper();
        if (state.tab === 'room') renderRoom();
        else if (state.tab === 'audit') renderAudit();
        else if (state.tab === 'review') renderReview();
        else if (state.tab === 'evolution' && data.run.status !== 'running' && data.run.status !== 'queued') renderEvolution();
        if (!runActive && !jobActive) {
          stopPoll();
          await refreshJobs();
          renderSidebar();
          renderHeader();
          renderStepper();
          if (state.tab === 'room') renderRoom();
          else if (state.tab === 'audit') renderAudit();
          else if (state.tab === 'review') renderReview();
          else if (state.tab === 'evolution') renderEvolution();
          else renderRequestSummary();
        }
      } catch (_) {
        /* Transient network errors: keep polling while the run is active. */
      } finally {
        state.polling = false;
      }
    }, 1500);
  }

  function setJobs(res) {
    state.jobs = (res && res.jobs) || [];
    const total = Number(res && res.total);
    state.jobsTotal = Number.isFinite(total) ? total : state.jobs.length;
  }

  async function refreshJobs() {
    try {
      setJobs(await api('/api/jobs'));
      renderSidebar();
    } catch (_) { /* The sidebar just keeps its current list. */ }
  }

  function markWaking() {
    if (state.server === 'waking') return;
    state.server = 'waking';
    renderServerState();
  }

  // Load health and the saved jobs. When the free server is asleep, retry for
  // about two minutes and show the wake-up banner. Safe to call more than
  // once: a running attempt is shared.
  async function connectServer() {
    if (wakePromise) return wakePromise;
    wakePromise = (async () => {
      try {
        const health = await getWithWake('/api/health', markWaking);
        state.health = health;
        updateModeOptions();
        applyAutoDefaults();
        try {
          setJobs(await getWithWake('/api/jobs', markWaking));
        } catch (err) {
          if (isWakeError(err)) throw err;
          /* The server answered, but the job list failed. Keep the current list. */
        }
        state.server = 'ready';
        renderServerState();
        renderSidebar();
        const notice = state.submitWakeNotice;
        state.submitWakeNotice = null;
        if (notice) {
          // The POST may have reached the server before the reply was lost.
          // If a new job with the same question exists, open it instead of
          // asking for a second submit.
          const created = state.jobs.find((job) => !notice.knownJobIds.has(job.id) && job.question === notice.question);
          if (created && created.latest_run_id) {
            hideFormError();
            fillRequestForm({ question: '', background: '', constraints: '', exclusions: '', success_criteria: '' });
            state.docs = [];
            state.priorContext = null;
            renderDocChips();
            toast(t('server.submittedAfterWake'));
            await openRun(created.latest_run_id, 'room');
            return true;
          }
          hideFormError();
          toast(t('server.readyToast'));
        }
        if (state.tab === 'request' && !state.data) renderRequestSummary();
        return true;
      } catch (_) {
        state.health = null;
        state.server = 'unreachable';
        if (state.submitWakeNotice) showFormError(t('server.unreachable'));
        renderServerState();
        return false;
      } finally {
        wakePromise = null;
      }
    })();
    return wakePromise;
  }

  function isActiveJob(job) {
    return job.status === 'running' || job.status === 'queued'
      || ['running', 'queued'].includes((job.latest_run || {}).status);
  }

  function resetWorkspace() {
    stopPoll();
    state.data = null;
    state.runId = null;
    state.jobId = null;
    state.followLatest = true;
    state.tab = 'request';
    state.priorContext = null;
  }

  async function deleteJob(jobId) {
    if (pendingDeletes.has(jobId)) return;
    const job = state.jobs.find((item) => item.id === jobId);
    if (!job) return;
    const title = clip(job.title || job.question || job.id, 90);
    const active = isActiveJob(job);
    if (!window.confirm(t(active ? 'sidebar.deleteRunningConfirm' : 'sidebar.deleteConfirm', { title }))) return;
    pendingDeletes.add(jobId);
    try {
      await api(`/api/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
      const wasOpen = state.jobId === jobId;
      if (wasOpen) resetWorkspace();
      await refreshJobs();
      if (wasOpen) renderAll();
      else if (state.tab === 'request') renderRequestSummary();
      toast(t('toast.deleted'));
    } catch (err) {
      toast(err.message || t('toast.deleteError'));
    } finally {
      pendingDeletes.delete(jobId);
    }
  }

  async function clearHistory() {
    if (!state.jobs.length && !state.jobsTotal) return;
    const total = state.jobsTotal || state.jobs.length;
    const active = state.jobs.some(isActiveJob);
    if (!window.confirm(t(active ? 'sidebar.clearAllConfirmActive' : 'sidebar.clearAllConfirm', { n: total }))) return;
    const btn = $('#clear-history-btn');
    if (btn) btn.disabled = true;
    try {
      const res = await api('/api/jobs', { method: 'DELETE' });
      resetWorkspace();
      await refreshJobs();
      renderAll();
      toast(t('toast.deletedAll', { n: Number(res && res.deleted_count) || 0 }));
    } catch (err) {
      toast(err.message || t('toast.deleteError'));
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function refreshRunData() {
    if (!state.runId) return;
    try {
      state.data = await api(`/api/runs/${encodeURIComponent(state.runId)}`);
      renderAll();
    } catch (err) { toast(err.message || t('poll.couldNotRefresh')); }
  }

  async function openRun(runId, tab = 'room') {
    stopPoll();
    try {
      const data = await api(`/api/runs/${encodeURIComponent(runId)}`);
      state.data = data;
      state.runId = runId;
      state.jobId = data.job.id;
      state.auditFilter = 'all';
      state.tab = tab || 'room';
      state.followLatest = Boolean(data.job.latest_run_id === runId);
      renderAll();
      window.scrollTo(0, 0);
      const jobActive = data.job.status === 'running' || data.job.status === 'queued';
      const runActive = data.run.status === 'running' || data.run.status === 'queued';
      if (runActive || jobActive) startPoll();
    } catch (err) {
      toast(err.message || t('poll.couldNotLoad'));
    }
  }

  // ---------- Request form ----------
  function hideFormError() {
    const el = $('#form-error');
    if (el) { el.hidden = true; el.textContent = ''; }
  }
  function showFormError(message) {
    const el = $('#form-error');
    if (el) { el.hidden = false; el.textContent = message; }
  }

  function fillRequestForm(values) {
    for (const [id, value] of Object.entries(values || {})) {
      const el = document.getElementById(id);
      if (el) el.value = value || '';
    }
  }

  function applyExample() {
    const example = I18N.example();
    fillRequestForm({
      question: example.question,
      background: example.background,
      constraints: example.constraints,
      exclusions: example.exclusions,
      success_criteria: example.success_criteria,
    });
    hideFormError();
    $('#question').focus();
  }

  function renderDocChips() {
    const el = $('#doc-chips');
    if (!el) return;
    if (!state.docs.length) { el.innerHTML = ''; return; }
    el.innerHTML = state.docs.map((doc, index) => `<span class="chip"><span>${esc(doc.name)}</span><span class="chip-meta">${esc(t('form.docChars', { n: doc.text.length.toLocaleString(langCode()) }))}</span><button type="button" data-remove-doc="${index}" aria-label="${esc(t('form.removeDoc', { name: doc.name }))}">×</button></span>`).join('');
    $$('[data-remove-doc]', el).forEach((btn) => btn.addEventListener('click', () => {
      state.docs.splice(Number(btn.dataset.removeDoc), 1);
      renderDocChips();
    }));
  }

  async function handleDocs(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    const room = 5 - state.docs.length;
    if (room <= 0) { toast(t('form.tooManyDocs')); return; }
    for (const file of files.slice(0, room)) {
      try {
        if (file.size > 400000) { toast(t('form.fileTooLarge', { name: file.name })); continue; }
        let text = await file.text();
        text = text.trim();
        if (!text) { toast(t('form.fileEmpty', { name: file.name })); continue; }
        const total = state.docs.reduce((sum, doc) => sum + doc.text.length, 0) + Math.min(text.length, 20000);
        if (total > 60000) { toast(t('form.notesTooLarge')); break; }
        state.docs.push({ name: file.name, text: text.slice(0, 20000) });
        renderDocChips();
      } catch (_) {
        toast(t('form.fileReadError', { name: file.name }));
      }
    }
  }

  function syncAutoControls() {
    const autoEl = $('#auto_continue');
    const limitEl = $('#time_limit_minutes');
    if (!autoEl || !limitEl) return;
    limitEl.disabled = !autoEl.checked;
    limitEl.closest('.field')?.classList.toggle('disabled', !autoEl.checked);
  }

  function applyAutoDefaults() {
    const h = state.health;
    const autoEl = $('#auto_continue');
    const limitEl = $('#time_limit_minutes');
    if (h && autoEl && !autoEl.dataset.touched) autoEl.checked = h.auto_continue !== false;
    if (h && limitEl && !limitEl.dataset.touched && h.time_limit_minutes) limitEl.value = String(h.time_limit_minutes);
    syncAutoControls();
  }

  async function handleSubmit(event) {
    event.preventDefault();
    hideFormError();
    const question = $('#question').value.trim();
    if (!question) { showFormError(t('form.questionRequired')); $('#question').focus(); return; }
    const autoEl = $('#auto_continue');
    const autoOn = autoEl ? autoEl.checked : true;
    const limitRaw = parseInt($('#time_limit_minutes')?.value, 10);
    const timeLimit = Number.isFinite(limitRaw) ? limitRaw : 15;
    if (timeLimit < 1 || timeLimit > 120) {
      showFormError(t('form.timeLimitError'));
      $('#time_limit_minutes')?.focus();
      return;
    }
    const btn = $('#start-btn');
    const label = $('.btn-label', btn);
    if (btn.disabled) return;
    btn.disabled = true;
    btn.dataset.busy = '1';
    state.submitWakeNotice = null;
    const knownJobIds = new Set(state.jobs.map((job) => job.id));
    label.textContent = t('form.starting');
    const payload = {
      question,
      background: $('#background').value.trim(),
      constraints: $('#constraints').value.trim(),
      exclusions: $('#exclusions').value.trim(),
      success_criteria: $('#success_criteria').value.trim(),
      documents: state.docs.map((doc) => ({ name: doc.name, text: doc.text })),
      mode: $('#mode').value,
      auto_continue: autoOn,
      time_limit_minutes: timeLimit,
      language: I18N.lang,
      prior_context: state.priorContext || undefined,
    };
    try {
      const res = await api('/api/jobs', { method: 'POST', body: JSON.stringify(payload) });
      fillRequestForm({ question: '', background: '', constraints: '', exclusions: '', success_criteria: '' });
      state.docs = [];
      state.priorContext = null;
      renderDocChips();
      delete btn.dataset.busy;
      label.textContent = t('request.start');
      syncStartButton();
      const modeName = res.mode === 'live' ? t('sidebar.modeLive') : t('sidebar.modeDemo');
      toast(autoOn
        ? t('form.toastAuto', { mode: modeName, limit: timeLimit })
        : t('form.toastSimple', { mode: modeName }));
      await refreshJobs();
      await openRun(res.run_id, 'room');
    } catch (err) {
      if (isWakeError(err)) {
        state.submitWakeNotice = { question, knownJobIds };
        showFormError(t('server.submitWake'));
      } else {
        showFormError(err.message || t('form.startError'));
      }
      delete btn.dataset.busy;
      label.textContent = t('request.start');
      syncStartButton();
    }
  }

  // ---------- Static events / init ----------
  function switchLanguage(lang) {
    if (lang === I18N.lang) return;
    I18N.set(lang);
    I18N.apply(document);
    renderServerState();
    updateModeOptions();
    renderDocChips();
    renderSidebar();
    if (state.data) {
      renderAll();
    } else {
      state.tab = 'request';
      renderHeader();
      renderStepper();
      renderRequestScreen();
    }
  }

  function bindStaticEvents() {
    $$('.lang-btn').forEach((btn) => btn.addEventListener('click', () => switchLanguage(btn.dataset.lang)));
    $('#new-research-btn').addEventListener('click', () => {
      resetWorkspace();
      renderAll();
      closeSidebar();
      window.scrollTo(0, 0);
    });
    $('#menu-toggle').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
    $('#stepper').addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-tab]');
      if (btn) setTab(btn.dataset.tab);
    });
    $('#job-list').addEventListener('click', (event) => {
      const deleteBtn = event.target.closest('[data-delete-job-id]');
      if (deleteBtn) {
        deleteJob(deleteBtn.dataset.deleteJobId);
        return;
      }
      const btn = event.target.closest('[data-job-id]');
      if (!btn) return;
      const job = state.jobs.find((item) => item.id === btn.dataset.jobId);
      if (job && job.latest_run_id) {
        openRun(job.latest_run_id, 'room');
        closeSidebar();
      }
    });
    const clearHistoryBtn = $('#clear-history-btn');
    if (clearHistoryBtn) clearHistoryBtn.addEventListener('click', clearHistory);
    $('#request-form').addEventListener('submit', handleSubmit);
    $('#example-btn').addEventListener('click', applyExample);
    $('#doc-input').addEventListener('change', handleDocs);
    $('#question').addEventListener('input', hideFormError);
    $('#auto_continue').addEventListener('change', (event) => {
      event.target.dataset.touched = '1';
      syncAutoControls();
    });
    $('#time_limit_minutes').addEventListener('input', (event) => {
      event.target.dataset.touched = '1';
    });
  }

  async function init() {
    I18N.set();
    I18N.apply(document);
    bindStaticEvents();
    const docsLink = $('#api-docs-link');
    if (docsLink) docsLink.href = apiPath('/docs');
    // Always start on the request tab after a load or refresh. Saved jobs stay
    // in the sidebar, and the resume card opens the latest run on demand.
    state.tab = 'request';
    renderHeader();
    renderStepper();
    renderRequestScreen();
    renderServerState();
    window.addEventListener('pageshow', (event) => {
      if (event.persisted || IS_WECHAT) returnToRequestTab();
    });
    if (IS_WECHAT) {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') returnToRequestTab();
      });
    }
    // Load health and saved jobs. If the free server is asleep, the banner
    // shows the wake-up and the page retries until the server answers.
    await connectServer();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
