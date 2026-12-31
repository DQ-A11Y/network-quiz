(() => {
  'use strict';

  const STORAGE_KEY = 'network_quiz_state_v1';
  const DEFAULT_LOCAL = { answered: {}, wrong: {}, favorites: {}, settings: { scope: 'all', type: 'all', count: '20', random: true } };
  const CHAPTER_COLORS = ['#1558d6', '#0e9f5a', '#d36a00', '#7651d8', '#0b8f9c', '#c0436e', '#5967d8'];
  const CHAPTER_SOFT = ['#eaf2ff', '#e8f8ef', '#fff0df', '#f0ebff', '#e5f8fa', '#fdebf2', '#eef0ff'];

  const state = {
    meta: null,
    questions: [],
    byId: new Map(),
    view: 'home',
    settings: { ...DEFAULT_LOCAL.settings },
    local: loadLocal(),
    session: null,
    wrongQuery: '',
    favQuery: '',
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const toastEl = $('#toast');
  let toastTimer = null;

  function loadLocal() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return structuredClone(DEFAULT_LOCAL);
      return {
        answered: raw.answered && typeof raw.answered === 'object' ? raw.answered : {},
        wrong: raw.wrong && typeof raw.wrong === 'object' ? raw.wrong : {},
        favorites: raw.favorites && typeof raw.favorites === 'object' ? raw.favorites : {},
        settings: { ...DEFAULT_LOCAL.settings, ...(raw.settings || {}) },
      };
    } catch {
      return structuredClone(DEFAULT_LOCAL);
    }
  }

  function saveLocal() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.local));
  }

  function saveSettings() {
    state.local.settings = { ...state.settings };
    saveLocal();
  }

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function nl2br(value) {
    return esc(value).replace(/\n/g, '<br>');
  }

  function stemHtml(question) {
    return nl2br(question.stem).replace(/\{\{blank\}\}/g, '<span class="blank" aria-label="填空"></span>');
  }

  function imagesHtml(question) {
    const images = question.images || (question.image ? [question.image] : []);
    if (!images.length) return '';
    return `<div class="question-images">${images.map((name, index) => `
      <img class="question-image" src="assets/img/${esc(name)}" alt="第${question.seq}题题图${index + 1}" loading="lazy">
    `).join('')}</div>`;
  }

  function tablesHtml(question) {
    if (!question.tables || !question.tables.length) return '';
    return question.tables.map((table) => `
      <div class="question-table-wrap">
        ${table.title ? `<div class="table-title">${esc(table.title)}</div>` : ''}
        <table class="data-table">
          <thead><tr>${table.columns.map((col) => `<th>${esc(col)}</th>`).join('')}</tr></thead>
          <tbody>${table.rows.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>
      </div>`).join('');
  }

  function originChip(question) {
    if (question.origin === '扩展题库') return '<span class="chip extra">扩展题</span>';
    if (question.origin === '操作复习题') return '<span class="chip extra">操作复习</span>';
    if (question.origin === '网络复习') return '<span class="chip extra">网络复习</span>';
    if (question.origin === '练习题') return '<span class="chip extra">练习题</span>';
    return '';
  }

  function shuffle(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function formatTime(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(sec)}` : `${pad2(m)}:${pad2(sec)}`;
  }

  function toast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
  }

  function chapterOf(order) {
    return state.meta?.chapters.find((c) => c.order === Number(order));
  }

  function getChapter(question) {
    return chapterOf(question.chapter_order);
  }

  function getWrongQuestions() {
    const now = Date.now();
    return Object.entries(state.local.wrong)
      .map(([id, info]) => ({ q: state.byId.get(Number(id)), info }))
      .filter((x) => x.q)
      .sort((a, b) => (b.info.lastAt || 0) - (a.info.lastAt || 0))
      .map((x) => x.q);
  }

  function getFavQuestions() {
    return Object.keys(state.local.favorites)
      .map((id) => state.byId.get(Number(id)))
      .filter(Boolean);
  }

  function getStats() {
    const answered = Object.values(state.local.answered);
    const practiced = answered.length;
    const correct = answered.filter((a) => a.correct).length;
    const accuracy = practiced ? Math.round((correct / practiced) * 100) : 0;
    return {
      practiced,
      correct,
      accuracy,
      wrong: getWrongQuestions().length,
      fav: Object.keys(state.local.favorites).length,
    };
  }

  function updateBadges() {
    const s = getStats();
    $('#wrongBadge').textContent = s.wrong;
    $('#favBadge').textContent = s.fav;
    $('#homeWrong').textContent = s.wrong;
    $('#homeFav').textContent = s.fav;
    $('#homePracticed').textContent = s.practiced;
    $('#homeAccuracy').textContent = `${s.accuracy}%`;
    $('#statPracticed').textContent = s.practiced;
    $('#statWrong').textContent = s.wrong;
    $('#statFav').textContent = s.fav;
    const total = state.meta?.total || state.questions.length || 0;
    ['heroTotal', 'heroTotalFoot', 'practicedTotal', 'statTotal'].forEach((id) => {
      const el = $(`#${id}`);
      if (el) el.textContent = total;
    });
    const chapterHint = $('#chapterHint');
    if (chapterHint && state.meta) chapterHint.textContent = `共 ${state.meta.chapters.length} 个知识域`;
    $('#homeRing').style.setProperty('--progress', s.accuracy);
  }

  function chapterStats(ch) {
    const qs = state.questions.filter((q) => q.chapter_order === ch.order);
    const done = qs.filter((q) => state.local.answered[String(q.id)]);
    const correct = done.filter((q) => state.local.answered[String(q.id)].correct).length;
    return {
      total: qs.length,
      done: done.length,
      accuracy: done.length ? Math.round((correct / done.length) * 100) : 0,
    };
  }

  function populateSelects() {
    const scope = $('#scopeSelect');
    const type = $('#typeSelect');
    if (!state.meta) return;
    scope.innerHTML = [`<option value="all">全部知识域（${state.meta.total} 题）</option>`]
      .concat(state.meta.chapters.map((c) => `<option value="${c.order}">${esc(c.label)}（${c.count} 题）</option>`))
      .join('');
    type.innerHTML = [`<option value="all">全部题型（${state.meta.total} 题）</option>`]
      .concat(state.meta.types.map((t) => `<option value="${esc(t.name)}">${esc(t.name)}（${t.count} 题）</option>`))
      .join('');
    const s = state.settings;
    if (![...scope.options].some((o) => o.value === String(s.scope))) s.scope = 'all';
    if (![...type.options].some((o) => o.value === String(s.type))) s.type = 'all';
    if (![...$('#countSelect').options].some((o) => o.value === String(s.count))) s.count = '20';
    scope.value = String(s.scope);
    type.value = String(s.type);
    $('#countSelect').value = String(s.count);
    $('#randomToggle').checked = Boolean(s.random);
  }

  function renderChapters() {
    const grid = $('#chapterGrid');
    if (!grid) return;
    grid.innerHTML = state.meta.chapters.map((c, index) => {
      const s = chapterStats(c);
      const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
      const color = CHAPTER_COLORS[index % CHAPTER_COLORS.length];
      const soft = CHAPTER_SOFT[index % CHAPTER_SOFT.length];
      return `
        <article class="chapter-card card" style="--chapter-color:${color};--chapter-soft:${soft}">
          <div class="chapter-top">
            <div>
              <div class="chapter-title">${esc(c.label)}</div>
              <p class="chapter-sub">${c.count} 题 · 已练 ${s.done} 题 · 正确率 ${s.accuracy}%</p>
            </div>
            <span class="chapter-chip">${esc(c.short)}</span>
          </div>
          <div class="chapter-meta-row"><span>完成进度</span><span>${pct}%</span></div>
          <div class="chapter-progress"><span style="width:${pct}%"></span></div>
          <div class="chapter-actions">
            <button class="btn btn-ghost btn-small start-chapter" data-chapter="${c.order}" type="button">进入设备</button>
          </div>
        </article>`;
    }).join('');
    $$('.start-chapter', grid).forEach((btn) => {
      btn.addEventListener('click', () => startChapter(Number(btn.dataset.chapter)));
    });
  }

  function renderRecentWrong() {
    const section = $('#recentSection');
    const list = $('#recentWrongList');
    const wrong = getWrongQuestions().slice(0, 3);
    if (!wrong.length) {
      section.classList.remove('show');
      return;
    }
    section.classList.add('show');
    list.innerHTML = wrong.map((q) => `
      <div class="recent-item">
        <div style="min-width:0">
          <p>${stemHtml(q).replace(/<br>/g, ' ')}</p>
          <small>第 ${q.seq} 题 · ${esc(q.chapter_short)} · ${esc(q.type)}</small>
        </div>
        <button class="btn btn-ghost btn-small recent-redo" data-id="${q.id}" type="button">回炉</button>
      </div>`).join('');
    $$('.recent-redo', list).forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = state.byId.get(Number(btn.dataset.id));
        if (q) startSession([q], '错题回炉', 'wrong', '单题回炉');
      });
    });
  }

  function renderFinalReview() {
    const chapter = chapterOf(6);
    if (!chapter) return;
    const stats = chapterStats(chapter);
    const text = $('#finalReviewProgressText');
    if (text) text.textContent = `已练 ${stats.done} / ${stats.total} 题 · 正确率 ${stats.accuracy}%`;
    const bar = $('#finalReviewProgressBar');
    if (bar) bar.style.width = `${stats.total ? Math.round((stats.done / stats.total) * 100) : 0}%`;
  }

  function renderHome() {
    if (!state.meta) return;
    updateBadges();
    renderChapters();
    renderFinalReview();
    renderRecentWrong();
  }

  function renderWrongList() {
    const count = getWrongQuestions().length;
    $('#wrongCountText').textContent = `${count} 题`;
    const list = $('#wrongList');
    const query = state.wrongQuery.trim().toLowerCase();
    const items = getWrongQuestions().filter((q) => {
      if (!query) return true;
      return `${q.stem} ${q.answer} ${q.explanation} ${q.chapter} ${q.topic || ''}`.toLowerCase().includes(query);
    });
    if (!items.length) {
      list.innerHTML = `<div class="empty-box">${count ? '没有匹配的错题。' : '还没有错题。开始刷题后，答错的题会自动出现在这里。'}</div>`;
      return;
    }
    list.innerHTML = items.map((q) => reviewCard(q, 'wrong')).join('');
    bindReviewActions(list);
  }

  function renderFavList() {
    const count = getFavQuestions().length;
    $('#favCountText').textContent = `${count} 题`;
    const list = $('#favList');
    const query = state.favQuery.trim().toLowerCase();
    const items = getFavQuestions().filter((q) => {
      if (!query) return true;
      return `${q.stem} ${q.answer} ${q.explanation} ${q.chapter} ${q.topic || ''}`.toLowerCase().includes(query);
    });
    if (!items.length) {
      list.innerHTML = `<div class="empty-box">${count ? '没有匹配的收藏。' : '还没有收藏。点击题目右上角的星号，把重点题留在这里。'}</div>`;
      return;
    }
    list.innerHTML = items.map((q) => reviewCard(q, 'fav')).join('');
    bindReviewActions(list);
  }

  function reviewCard(q, kind) {
    const optionsHTML = q.options.length
      ? `<div class="options">${q.options.map((o) => `<div class="option" style="cursor:default"><span class="option-key">${esc(o.key)}</span><span class="option-text">${esc(o.text)}</span></div>`).join('')}</div>`
      : '';
    const answerHTML = q.type === '操作题'
      ? `<div><strong>参考命令</strong><pre class="sql-block">${esc(q.answer)}</pre></div>`
      : `<div><strong>标准答案</strong>${esc(q.answer)}</div>`;
    const review = q.review_status && q.review_status !== '正确'
      ? `<div class="platform-note"><strong>平台复核：</strong>${esc(q.review_status)}<br>${esc(q.review_note || '')}</div>`
      : '';
    return `
      <details class="review-card" data-id="${q.id}">
        <summary>
          <span class="seq">${q.seq}</span>
          <p>${stemHtml(q).replace(/<br>/g, ' ')}</p>
        </summary>
        <div class="review-body">
          <div class="chips" style="margin-bottom:12px">
            <span class="chip type">${esc(q.type)}</span>
            <span class="chip">${esc(q.chapter_short)}</span>
            ${q.topic ? `<span class="chip">${esc(q.topic)}</span>` : ''}
            ${q.source_ref ? `<span class="chip">原题 ${esc(q.source_ref)}</span>` : ''}
            ${originChip(q)}
          </div>
          ${tablesHtml(q)}
          ${imagesHtml(q)}
          ${optionsHTML}
          <div class="review-answer">
            ${answerHTML}
            ${q.origin === '平台作业' ? `<div><strong>原作业作答</strong>${esc(q.original_answer || '（未作答）')}</div>` : `<div><strong>来源</strong>${esc(q.origin || '扩展题库')}</div>`}
          </div>
          <div class="explanation">
            <h4>详细解析</h4>
            <p>${nl2br(q.explanation)}</p>
          </div>
          ${review}
          <div class="review-actions">
            <button class="btn btn-primary btn-small review-practice" data-id="${q.id}" type="button">练这题</button>
            <button class="btn btn-ghost btn-small review-remove" data-kind="${kind}" data-id="${q.id}" type="button">${kind === 'wrong' ? '移出错题本' : '取消收藏'}</button>
          </div>
        </div>
      </details>`;
  }

  function bindReviewActions(root) {
    $$('.review-practice', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = state.byId.get(Number(btn.dataset.id));
        if (q) startSession([q], '单题练习', 'review', '单题');
      });
    });
    $$('.review-remove', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.id);
        if (btn.dataset.kind === 'wrong') delete state.local.wrong[String(id)];
        else delete state.local.favorites[String(id)];
        saveLocal();
        updateBadges();
        renderWrongList();
        renderFavList();
        renderHome();
        toast('已更新');
      });
    });
  }

  function switchView(view, force = false) {
    if (state.session && !state.session.finished && state.view === 'practice' && view !== 'practice' && !force) {
      if (!window.confirm('退出当前练习？已作答记录会保留到本机统计。')) return;
      state.session = null;
    }
    state.view = view;
    $$('.view').forEach((el) => el.classList.remove('active'));
    $(`#${view}View`)?.classList.add('active');
    $$('.nav-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.view === view));
    if (view === 'home') renderHome();
    if (view === 'wrong') renderWrongList();
    if (view === 'fav') renderFavList();
    updateTerminalPrompt();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function startBySettings() {
    let list = state.questions.slice();
    if (state.settings.scope !== 'all') list = list.filter((q) => q.chapter_order === Number(state.settings.scope));
    if (state.settings.type !== 'all') list = list.filter((q) => q.type === state.settings.type);
    if (state.settings.random) list = shuffle(list);
    if (state.settings.count !== 'all') list = list.slice(0, Number(state.settings.count));
    if (!list.length) {
      toast('这个筛选条件下没有题目');
      return;
    }
    const scopeLabel = state.settings.scope === 'all' ? '全部章节' : chapterOf(state.settings.scope)?.label || '章节';
    const typeLabel = state.settings.type === 'all' ? '全部题型' : state.settings.type;
    startSession(list, `${scopeLabel} · ${typeLabel}`, 'practice', state.settings.random ? '随机顺序' : '顺序练习');
  }

  function startChapter(order) {
    state.settings.scope = String(order);
    state.settings.type = 'all';
    state.settings.count = '20';
    state.settings.random = true;
    saveSettings();
    populateSelects();
    startBySettings();
  }

  function startFinalReview(count = 'all', random = false) {
    let list = state.questions.filter((q) => q.chapter_range === 'exam');
    if (random) list = shuffle(list);
    if (count !== 'all') list = list.slice(0, Number(count));
    startSession(list, '期末复习 · 《计算机网络》练习题', 'practice', random ? '随机顺序' : '顺序练习');
  }

  function startSession(list, title, mode, modeLabel) {
    if (!list.length) {
      toast('没有可练习的题目');
      return;
    }
    state.session = {
      list,
      title,
      mode,
      modeLabel,
      index: 0,
      answers: {},
      drafts: {},
      startedAt: Date.now(),
      finished: false,
    };
    switchView('practice', true);
    renderPractice();
  }

  function currentQuestion() {
    return state.session?.list[state.session.index];
  }

  function currentDraft(q) {
    if (!state.session.drafts[q.id]) {
      state.session.drafts[q.id] = { selected: [], text: '' };
    }
    return state.session.drafts[q.id];
  }

  function normalizeText(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[【】\[\]{}()（）\s,，、;；:："'“”‘’]/g, '')
      .replace(/[。.!！?？]/g, '');
  }

  function answerIsCorrect(q, selected) {
    const selectedSet = new Set(selected);
    if (q.type === '判断题') return selectedSet.size === 1 && selectedSet.has(q.answer.trim());
    if (q.type === '单选题') return selectedSet.size === 1 && selectedSet.has(q.answer.trim());
    if (q.type === '多选题') {
      if (selectedSet.size !== q.answer_keys.length) return false;
      return q.answer_keys.every((key) => selectedSet.has(key));
    }
    return false;
  }

  function recordResult(q, correct, selected, text) {
    const id = String(q.id);
    const previous = state.local.answered[id];
    state.local.answered[id] = {
      correct: Boolean(correct),
      attempts: (previous?.attempts || 0) + 1,
      lastAt: Date.now(),
      selected: Array.isArray(selected) ? selected : [],
      text: text || '',
    };
    if (!correct) {
      state.local.wrong[id] = {
        count: (state.local.wrong[id]?.count || 0) + 1,
        lastAt: Date.now(),
      };
    } else {
      delete state.local.wrong[id];
    }
    saveLocal();
    updateBadges();
  }

  function renderPractice() {
    const session = state.session;
    if (!session) return;
    const q = currentQuestion();
    if (!q) return;
    const answeredCount = Object.values(session.answers).filter((a) => a && a.correct !== null && a.revealed).length;
    $('#practiceTitle').textContent = session.title;
    $('#practiceSub').textContent = `${session.list.length} 题 · ${session.modeLabel}`;
    $('#practiceProgressText').textContent = `第 ${session.index + 1} / ${session.list.length} 题`;
    $('#practiceAnsweredText').textContent = `已答 ${answeredCount} 题`;
    $('#practiceProgressFill').style.width = `${((session.index + 1) / session.list.length) * 100}%`;
    $('#sheetCount').textContent = `${session.list.length} 题`;
    renderAnswerSheet();
    renderQuestion();
    updateTimer();
    updateTerminalPrompt();
  }

  function renderAnswerSheet() {
    const session = state.session;
    const sheet = $('#answerSheet');
    sheet.innerHTML = session.list.map((q, index) => {
      const a = session.answers[q.id];
      const cls = index === session.index ? 'current' : (a?.correct === true ? 'correct' : (a?.correct === false ? 'wrong' : ''));
      return `<button class="sheet-btn ${cls}" data-index="${index}" type="button">${index + 1}</button>`;
    }).join('');
    $$('.sheet-btn', sheet).forEach((btn) => {
      btn.addEventListener('click', () => {
        session.index = Number(btn.dataset.index);
        renderPractice();
      });
    });
  }

  function optionList(q) {
    if (q.type === '判断题') {
      return [
        { key: '正确', text: '正确' },
        { key: '错误', text: '错误' },
      ];
    }
    return q.options || [];
  }

  function renderQuestion() {
    const session = state.session;
    const q = currentQuestion();
    if (!q) return;
    const answer = session.answers[q.id];
    const revealed = Boolean(answer?.revealed);
    const draft = currentDraft(q);
    const selected = answer?.selected || draft.selected || [];
    const selectedSet = new Set(selected);
    const fav = Boolean(state.local.favorites[String(q.id)]);
    const options = optionList(q);
    const isOperation = q.type === '操作题';
    const isSubjective = q.type === '填空题' || q.type === '简答题' || q.type === '主观题' || isOperation;
    const optionsHTML = options.length ? `
      <div class="options">
        ${options.map((o) => {
          const isSelected = selectedSet.has(o.key);
          const isCorrectKey = revealed && q.answer_keys.includes(o.key);
          const isWrongSelected = revealed && isSelected && !q.answer_keys.includes(o.key);
          const cls = [isCorrectKey ? 'correct' : '', isWrongSelected ? 'wrong' : '', isSelected && !revealed ? 'selected' : ''].filter(Boolean).join(' ');
          return `<button class="option ${cls}" data-key="${esc(o.key)}" type="button" ${revealed ? 'disabled' : ''}>
            <span class="option-key">${esc(o.key)}</span>
            <span class="option-text">${esc(o.text)}</span>
          </button>`;
        }).join('')}
      </div>` : '';

    let inputHTML = '';
    if (isSubjective) {
      const value = answer?.text ?? draft.text ?? '';
      const inputClass = isOperation ? 'answer-input sql-input' : 'answer-input';
      const placeholder = q.type === '填空题'
        ? '输入你的答案（多个空可用逗号分隔）'
        : (isOperation ? '在这里输入你的 SQL，提交后与参考命令对照' : '写出你的答案，提交后与参考答案对照');
      const hint = q.type === '填空题'
        ? '填空题提交后由你对照参考答案自评；系统会尝试自动识别等价写法。'
        : (isOperation ? '操作题提交后展示参考命令，由你对照执行结果自评。' : '主观题提交后展示参考答案，由你对照自评。');
      inputHTML = `
        <textarea class="${inputClass}" id="subjectiveInput" placeholder="${placeholder}">${esc(value)}</textarea>
        <p class="answer-hint">${hint}</p>`;
    }

    const reviewChip = q.review_status && q.review_status !== '正确'
      ? `<span class="chip danger">${esc(q.review_status)}</span>`
      : '';

    let feedbackHTML = '';
    if (revealed) {
      const isCorrect = answer?.correct;
      const isUnjudged = answer?.correct === null;
      const feedbackClass = isCorrect === true ? 'correct' : (isCorrect === false ? 'wrong' : 'muted');
      const title = isCorrect === true ? '回答正确' : (isCorrect === false ? '回答错误' : (isOperation ? '请对照参考命令自评' : '参考答案'));
      const answerIsBlock = isOperation || q.type === '主观题';
      const answerLabel = isOperation ? '参考命令' : '标准答案';
      const answerContent = answerIsBlock
        ? `<pre class="sql-block">${esc(q.answer)}</pre>`
        : esc(q.answer);
      const selfEval = isSubjective && isUnjudged
        ? `<div class="self-eval">
            <button class="good" id="selfGood" type="button">我答对了</button>
            <button class="bad" id="selfBad" type="button">没答对</button>
          </div>`
        : '';
      feedbackHTML = `
        <div class="feedback ${feedbackClass}">
          <div class="feedback-title">${title}</div>
          <div class="answer-grid">
            <div class="answer-item"><strong>${answerLabel}</strong>${answerIsBlock ? answerContent : `<span>${answerContent}</span>`}</div>
            <div class="answer-item"><strong>你的本次答案</strong><span>${esc((answer?.text || answer?.selected?.join(', ') || '（未作答）'))}</span></div>
          </div>
          ${selfEval}
          <div class="explanation">
            <h4>详细解析</h4>
            <p>${nl2br(q.explanation)}</p>
          </div>
          ${q.review_status && q.review_status !== '正确' ? `<div class="platform-note"><strong>原平台复核备注：</strong>${esc(q.review_status)}${q.review_note ? `<br>${esc(q.review_note)}` : ''}</div>` : ''}
        </div>`;
    } else if (q.review_status && q.review_status !== '正确') {
      feedbackHTML = `<div class="platform-note" style="margin-top:18px"><strong>题库备注：</strong>${esc(q.review_status)}${q.review_note ? `<br>${esc(q.review_note)}` : ''}</div>`;
    }

    const answered = Boolean(revealed);
    const submitLabel = isOperation ? '提交并查看参考命令' : (isSubjective ? '提交并查看参考答案' : '提交答案');
    const revealLabel = isOperation ? '不会，查看参考命令' : '不会，查看答案';
    const qImage = imagesHtml(q);
    $('#questionCard').innerHTML = `
      <div class="question-head">
        <div class="chips">
          <span class="chip type">${esc(q.type)}</span>
          <span class="chip">第 ${q.seq} 题</span>
          <span class="chip">${esc(q.chapter_short)}</span>
          ${q.topic ? `<span class="chip">${esc(q.topic)}</span>` : ''}
          ${q.source_ref ? `<span class="chip">原题 ${esc(q.source_ref)}</span>` : ''}
          ${originChip(q)}
          ${reviewChip}
        </div>
        <button class="fav-btn ${fav ? 'on' : ''}" id="favQuestion" type="button" title="${fav ? '取消收藏' : '收藏本题'}">★</button>
      </div>
      <div class="question-stem">${stemHtml(q)}</div>
      ${tablesHtml(q)}
      ${qImage}
      ${optionsHTML}
      ${isSubjective ? inputHTML : ''}
      ${!answered ? `
        <div class="actions-row">
          <button class="btn btn-primary" id="submitAnswer" type="button">${submitLabel}</button>
          <button class="btn btn-ghost" id="revealAnswer" type="button">${revealLabel}</button>
          <span class="spacer"></span>
          <button class="btn btn-ghost" id="prevQuestion" type="button" ${session.index === 0 ? 'disabled' : ''}>上一题</button>
          <button class="btn btn-ghost" id="nextQuestion" type="button">${session.index === session.list.length - 1 ? '完成' : '下一题'}</button>
        </div>` : `
        <div class="actions-row">
          <button class="btn btn-ghost" id="prevQuestion" type="button" ${session.index === 0 ? 'disabled' : ''}>上一题</button>
          <span class="spacer"></span>
          <button class="btn btn-primary" id="nextQuestion" type="button">${session.index === session.list.length - 1 ? '查看结果' : '下一题'}</button>
        </div>`}
      ${feedbackHTML}`;

    bindQuestionEvents(q);
  }

  function bindQuestionEvents(q) {
    const session = state.session;
    const card = $('#questionCard');
    $$('.option', card).forEach((btn) => {
      btn.addEventListener('click', () => {
        if (session.answers[q.id]?.revealed) return;
        const draft = currentDraft(q);
        const key = btn.dataset.key;
        if (q.type === '多选题') {
          if (draft.selected.includes(key)) draft.selected = draft.selected.filter((k) => k !== key);
          else draft.selected = [...draft.selected, key];
        } else {
          draft.selected = [key];
        }
        renderQuestion();
      });
    });
    const input = $('#subjectiveInput', card);
    if (input) {
      input.addEventListener('input', () => { currentDraft(q).text = input.value; });
    }
    $('#favQuestion')?.addEventListener('click', () => {
      const id = String(q.id);
      if (state.local.favorites[id]) delete state.local.favorites[id];
      else state.local.favorites[id] = true;
      saveLocal();
      updateBadges();
      renderQuestion();
      renderHome();
    });
    $('#submitAnswer')?.addEventListener('click', () => submitCurrent());
    $('#revealAnswer')?.addEventListener('click', () => revealCurrent());
    $('#prevQuestion')?.addEventListener('click', () => { if (session.index > 0) { session.index--; renderPractice(); } });
    $('#nextQuestion')?.addEventListener('click', () => nextQuestion());
    $('#selfGood')?.addEventListener('click', () => selfEvaluate(true));
    $('#selfBad')?.addEventListener('click', () => selfEvaluate(false));
  }

  function submitCurrent() {
    const q = currentQuestion();
    const session = state.session;
    if (!q) return;
    const draft = currentDraft(q);
    if (q.type === '填空题' || q.type === '简答题' || q.type === '主观题' || q.type === '操作题') {
      const text = draft.text.trim();
      if (!text) { toast('先输入答案或命令，或点击“不会，查看答案”'); return; }
      const autoCorrect = q.type === '填空题' && normalizeText(text) === normalizeText(q.answer);
      if (autoCorrect) {
        const answer = { selected: [], text, correct: true, revealed: true };
        session.answers[q.id] = answer;
        recordResult(q, true, [], text);
        renderPractice();
        toast('回答正确');
      } else {
        session.answers[q.id] = { selected: [], text, correct: null, revealed: true };
        renderQuestion();
        toast(q.type === '操作题' ? '请对照参考命令自评' : '请对照参考答案自评');
      }
      return;
    }
    const selected = draft.selected;
    if (!selected.length) { toast('请先选择答案'); return; }
    const correct = answerIsCorrect(q, selected);
    session.answers[q.id] = { selected: selected.slice(), text: '', correct, revealed: true };
    recordResult(q, correct, selected, '');
    renderPractice();
    toast(correct ? '回答正确' : '回答错误，已加入错题本');
  }

  function revealCurrent() {
    const q = currentQuestion();
    const session = state.session;
    if (!q) return;
    const draft = currentDraft(q);
    session.answers[q.id] = {
      selected: draft.selected ? draft.selected.slice() : [],
      text: draft.text || '',
      correct: null,
      revealed: true,
    };
    renderPractice();
  }

  function selfEvaluate(correct) {
    const q = currentQuestion();
    const session = state.session;
    if (!q || !session) return;
    const answer = session.answers[q.id];
    if (!answer) return;
    answer.correct = Boolean(correct);
    recordResult(q, Boolean(correct), answer.selected || [], answer.text || '');
    renderPractice();
    toast(correct ? '已记为答对' : '已加入错题本');
  }

  function nextQuestion() {
    const session = state.session;
    if (!session) return;
    if (session.index < session.list.length - 1) {
      session.index++;
      renderPractice();
    } else {
      finishSession();
    }
  }

  function finishSession() {
    const session = state.session;
    if (!session) return;
    const entries = Object.values(session.answers).filter((a) => a && a.correct !== null && a.revealed);
    if (!entries.length) {
      toast('还没有作答任何题目');
      return;
    }
    session.finished = true;
    session.finishedAt = Date.now();
    renderResult();
    switchView('result', true);
  }

  function renderResult() {
    const session = state.session;
    if (!session) return;
    const answers = Object.values(session.answers).filter((a) => a && a.correct !== null && a.revealed);
    const correctCount = answers.filter((a) => a.correct).length;
    const wrongCount = answers.length - correctCount;
    const accuracy = answers.length ? Math.round((correctCount / answers.length) * 100) : 0;
    const seconds = Math.floor(((session.finishedAt || Date.now()) - session.startedAt) / 1000);
    $('#resultRing').style.setProperty('--progress', accuracy);
    $('#resultAccuracy').textContent = `${accuracy}%`;
    $('#resultTotal').textContent = answers.length;
    $('#resultCorrect').textContent = correctCount;
    $('#resultWrong').textContent = wrongCount;
    $('#resultTime').textContent = formatTime(seconds);
    $('#resultTitle').textContent = accuracy >= 90 ? '稳了，继续保持' : accuracy >= 80 ? '不错，再巩固一下' : accuracy >= 60 ? '基础在，错题回炉' : '别急，再刷一轮';
    $('#resultSub').textContent = `本次共作答 ${answers.length} 题，答对 ${correctCount} 题，答错 ${wrongCount} 题。错误的题已自动加入错题本。`;
    const wrongQuestions = session.list.filter((q) => session.answers[q.id]?.correct === false);
    const list = $('#resultWrongList');
    list.innerHTML = wrongQuestions.length
      ? `<h3>本次错题</h3>${wrongQuestions.map((q) => `
        <div class="wrong-mini">
          <p>${stemHtml(q).replace(/<br>/g, ' ')}</p>
          <small>${q.type === '操作题' ? '参考命令' : '标准答案'}：${esc(q.answer)}</small>
        </div>`).join('')}`
      : '<div class="empty-box">本次没有错题，漂亮。</div>';
    $('#redoWrongBtn').style.display = wrongQuestions.length ? '' : 'none';
  }

  function restartSession(shuffleAgain = false) {
    const session = state.session;
    if (!session) return;
    const list = shuffleAgain ? shuffle(session.list) : session.list.slice();
    startSession(list, session.title, session.mode, session.modeLabel);
  }

  function redoSessionWrong() {
    const session = state.session;
    if (!session) return;
    const wrongList = session.list.filter((q) => session.answers[q.id]?.correct === false);
    if (!wrongList.length) {
      toast('本次没有错题');
      return;
    }
    startSession(wrongList, '本次错题回炉', 'wrong', '只练错题');
  }

  function startWrongPractice() {
    const list = shuffle(getWrongQuestions());
    if (!list.length) { toast('错题本还是空的'); return; }
    startSession(list, '错题本回炉', 'wrong', '随机错题');
  }

  function startFavPractice() {
    const list = shuffle(getFavQuestions());
    if (!list.length) { toast('还没有收藏题目'); return; }
    startSession(list, '收藏题练习', 'fav', '随机收藏');
  }

  function updateTimer() {
    const session = state.session;
    if (!session || state.view !== 'practice') return;
    const el = $('#timer');
    if (el) el.textContent = formatTime((Date.now() - session.startedAt) / 1000);
  }

  function termWrite(text, cls = '') {
    const output = $('#terminalOutput');
    if (!output) return;
    const line = document.createElement('div');
    line.className = `terminal-line ${cls}`.trim();
    line.textContent = text;
    output.appendChild(line);
    output.scrollTop = output.scrollHeight;
  }

  function updateTerminalPrompt() {
    const prompt = $('#terminalPrompt');
    if (!prompt) return;
    const q = state.view === 'practice' ? currentQuestion() : null;
    prompt.textContent = q ? `NetLab[${q.chapter_short}]>` : 'NetLab>';
  }

  function terminalHelp() {
    termWrite('可用命令：', 'muted');
    termWrite('  help / ?                    显示命令列表');
    termWrite('  topo                        查看拓扑设备与题目数量');
    termWrite('  use <pc|sw|r|srv|lab|exam|review|all>   切换知识域');
    termWrite('  type <single|multi|judge|fill|subjective|all>  切换题型');
    termWrite('  start [数量|all]            按当前筛选开始练习');
    termWrite('  next / prev                 下一题 / 上一题');
    termWrite('  answer                      查看当前题答案');
    termWrite('  hint                        查看当前题提示');
    termWrite('  progress                    查看本机进度');
    termWrite('  wrong / fav / home          打开错题本 / 收藏 / 首页');
    termWrite('  clear                        清屏');
    termWrite('  reset                        重置本机进度');
  }

  function terminalUse(value) {
    const v = String(value || '').toLowerCase();
    const map = { pc: 1, sw: 2, r: 3, srv: 4, lab: 5, exam: 6, review: 6 };
    let order;
    if (v === 'all') order = 'all';
    else if (map[v]) order = String(map[v]);
    else if (/^[1-6]$/.test(v)) order = v;
    else {
      termWrite('设备不存在。可用：pc / sw / r / srv / lab / review / all');
      return;
    }
    state.settings.scope = order;
    saveSettings();
    populateSelects();
    if (state.view === 'home') renderHome();
    const label = order === 'all' ? '全部知识域' : chapterOf(order)?.label || order;
    termWrite(`已切换知识域：${label}`);
  }

  function terminalType(value) {
    const v = String(value || '').toLowerCase();
    const map = {
      single: '单选题', multi: '多选题', judge: '判断题', fill: '填空题',
      subjective: '主观题', all: 'all',
    };
    const t = map[v] || (['单选题', '多选题', '判断题', '填空题', '主观题'].includes(value) ? value : null);
    if (!t) {
      termWrite('题型不存在。可用：single / multi / judge / fill / subjective / all');
      return;
    }
    state.settings.type = t;
    saveSettings();
    populateSelects();
    if (state.view === 'home') renderHome();
    termWrite(`已切换题型：${t === 'all' ? '全部题型' : t}`);
  }

  function handleTerminal(raw) {
    const command = raw.trim();
    if (!command) return;
    const [name, ...args] = command.split(/\s+/);
    const arg = args.join(' ');
    switch (name.toLowerCase()) {
      case 'help':
      case '?':
        terminalHelp();
        break;
      case 'topo':
        termWrite('拓扑设备：', 'muted');
        state.meta.chapters.forEach((c) => termWrite(`  ${c.short}  ${c.label}  ${c.count} 题  ${c.hint || ''}`));
        break;
      case 'use':
        terminalUse(arg);
        break;
      case 'type':
        terminalType(arg);
        break;
      case 'start':
        if (arg) {
          const count = arg.toLowerCase() === 'all' ? 'all' : String(Number(arg) || '');
          if (!count) { termWrite('用法：start [数量|all]'); break; }
          state.settings.count = count;
          saveSettings();
          populateSelects();
        }
        startBySettings();
        termWrite('开始练习。输入 next 下一题，answer 查看答案。');
        break;
      case 'next':
        if (state.view !== 'practice' || !state.session) { termWrite('当前没有进行中的练习。'); break; }
        nextQuestion();
        break;
      case 'prev':
        if (state.view !== 'practice' || !state.session) { termWrite('当前没有进行中的练习。'); break; }
        if (state.session.index > 0) { state.session.index--; renderPractice(); }
        break;
      case 'answer':
        if (state.view !== 'practice' || !state.session) { termWrite('当前没有进行中的练习。'); break; }
        if (!state.session.answers[currentQuestion().id]?.revealed) revealCurrent();
        termWrite(`答案：${currentQuestion().answer}`, 'success');
        termWrite(`解析：${currentQuestion().explanation}`);
        break;
      case 'hint':
        if (state.view !== 'practice' || !state.session) { termWrite('当前没有进行中的练习。'); break; }
        termWrite(`题型：${currentQuestion().type}；知识域：${currentQuestion().chapter_short}。先回忆相关协议或命令，再作答。`);
        break;
      case 'progress': {
        const s = getStats();
        termWrite(`总题数 ${state.meta.total}｜已练 ${s.practiced}｜正确率 ${s.accuracy}%｜错题 ${s.wrong}｜收藏 ${s.fav}`);
        break;
      }
      case 'wrong':
        switchView('wrong');
        break;
      case 'fav':
        switchView('fav');
        break;
      case 'home':
        switchView('home');
        break;
      case 'clear':
        $('#terminalOutput').innerHTML = '';
        break;
      case 'reset':
        if (window.confirm('重置本机全部刷题进度、错题本和收藏？')) {
          localStorage.removeItem(STORAGE_KEY);
          location.reload();
        }
        break;
      case 'ping':
        termWrite('本终端是刷题控制台，不执行真实网络命令。可用 help 查看刷题命令。');
        break;
      default:
        termWrite(`未知命令：${name}。输入 help 查看命令列表。`, 'error');
    }
    updateTerminalPrompt();
  }

  function bindTerminal() {
    const form = $('#terminalForm');
    const input = $('#terminalInput');
    const output = $('#terminalOutput');
    if (!form || !input) return;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const value = input.value;
      if (!value.trim()) return;
      const history = state.terminalHistory || (state.terminalHistory = []);
      if (history[history.length - 1] !== value.trim()) history.push(value.trim());
      state.terminalIndex = null;
      termWrite(`NetLab> ${value}`, 'command');
      input.value = '';
      handleTerminal(value);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      const history = state.terminalHistory || (state.terminalHistory = []);
      if (!history.length) return;
      if (e.key === 'ArrowUp') state.terminalIndex = Math.min(history.length - 1, (state.terminalIndex ?? history.length) - 1);
      else state.terminalIndex = Math.min(history.length - 1, (state.terminalIndex ?? -1) + 1);
      input.value = history[state.terminalIndex] || '';
      e.preventDefault();
    });
    termWrite('NetLab CLI 已启动。输入 help 查看命令。', 'muted');
    termWrite('提示：use pc|sw|r|srv|lab 切换知识域，start 20 开始练习。', 'muted');
    updateTerminalPrompt();
  }

  function bindTopology() {
    $$('.topo-node').forEach((btn) => {
      btn.addEventListener('click', () => {
        const order = Number(btn.dataset.order);
        startChapter(order);
        const c = chapterOf(order);
        termWrite(`已进入设备：${c?.label || btn.innerText.replace(/\s+/g, ' ')}`, 'success');
      });
    });
  }

  function bindEvents() {
    $('#finalReviewStart').addEventListener('click', () => startFinalReview('all', false));
    $('#finalReviewRandom').addEventListener('click', () => startFinalReview('20', true));
    $('#heroStartBtn').addEventListener('click', startBySettings);
    $('#startBtn').addEventListener('click', startBySettings);
    $('#heroRandomBtn').addEventListener('click', () => {
      state.settings.scope = 'all';
      state.settings.type = 'all';
      state.settings.count = '20';
      state.settings.random = true;
      saveSettings();
      populateSelects();
      startBySettings();
    });
    $('#scopeSelect').addEventListener('change', (e) => { state.settings.scope = e.target.value; saveSettings(); });
    $('#typeSelect').addEventListener('change', (e) => { state.settings.type = e.target.value; saveSettings(); });
    $('#countSelect').addEventListener('change', (e) => { state.settings.count = e.target.value; saveSettings(); });
    $('#randomToggle').addEventListener('change', (e) => { state.settings.random = e.target.checked; saveSettings(); });
    $('#brandHome').addEventListener('click', () => switchView('home'));
    $$('.nav-btn').forEach((btn) => btn.addEventListener('click', () => switchView(btn.dataset.view)));
    $('#exitPractice').addEventListener('click', () => {
      if (window.confirm('退出当前练习？')) {
        state.session = null;
        switchView('home', true);
      }
    });
    $('#finishSessionBtn').addEventListener('click', finishSession);
    $('#againBtn').addEventListener('click', () => restartSession(false));
    $('#redoWrongBtn').addEventListener('click', redoSessionWrong);
    $('#resultHomeBtn').addEventListener('click', () => { state.session = null; switchView('home', true); });
    $('#practiceWrongBtn').addEventListener('click', startWrongPractice);
    $('#practiceFavBtn').addEventListener('click', startFavPractice);
    $('#clearWrongBtn').addEventListener('click', () => {
      if (!getWrongQuestions().length) { toast('错题本已是空的'); return; }
      if (window.confirm('清空整个错题本？')) {
        state.local.wrong = {};
        saveLocal(); updateBadges(); renderWrongList(); renderHome(); toast('错题本已清空');
      }
    });
    $('#clearFavBtn').addEventListener('click', () => {
      if (!getFavQuestions().length) { toast('收藏已是空的'); return; }
      if (window.confirm('清空所有收藏？')) {
        state.local.favorites = {};
        saveLocal(); updateBadges(); renderFavList(); renderHome(); toast('收藏已清空');
      }
    });
    $('#resetAllBtn').addEventListener('click', () => {
      if (window.confirm('重置全部刷题进度、错题本和收藏？')) {
        localStorage.removeItem(STORAGE_KEY);
        state.local = structuredClone(DEFAULT_LOCAL);
        state.settings = { ...DEFAULT_LOCAL.settings };
        saveSettings();
        populateSelects();
        updateBadges();
        renderHome();
        renderWrongList();
        renderFavList();
        toast('本机进度已重置');
      }
    });
    $('#wrongSearch').addEventListener('input', (e) => { state.wrongQuery = e.target.value; renderWrongList(); });
    $('#favSearch').addEventListener('input', (e) => { state.favQuery = e.target.value; renderFavList(); });
    $('#recentWrongMore').addEventListener('click', () => switchView('wrong'));

    bindTopology();
    bindTerminal();

    document.addEventListener('keydown', (e) => {
      if (state.view !== 'practice' || !state.session) return;
      const tag = (e.target && e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      const q = currentQuestion();
      if (!q) return;
      const answer = state.session.answers[q.id];
      if (!answer?.revealed) {
        const options = optionList(q);
        let index = -1;
        if (/^[1-9]$/.test(e.key)) index = Number(e.key) - 1;
        else if (/^[a-zA-Z]$/.test(e.key)) index = 'abcdefgh'.indexOf(e.key.toLowerCase());
        if (index >= 0 && index < options.length) {
          e.preventDefault();
          const draft = currentDraft(q);
          const key = options[index].key;
          if (q.type === '多选题') {
            if (draft.selected.includes(key)) draft.selected = draft.selected.filter((k) => k !== key);
            else draft.selected = [...draft.selected, key];
          } else {
            draft.selected = [key];
          }
          renderQuestion();
          return;
        }
        if (e.key === 'Enter') { e.preventDefault(); submitCurrent(); }
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        e.preventDefault(); nextQuestion();
      } else if (e.key === 'ArrowLeft') {
        if (state.session.index > 0) { state.session.index--; renderPractice(); }
      }
    });
  }

  async function fetchJson(candidates) {
    let lastError = null;
    for (const url of candidates) {
      try {
        const response = await fetch(url, { cache: 'no-store' });
        if (response.ok) return await response.json();
        lastError = new Error(`${url}: HTTP ${response.status}`);
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError || new Error('接口请求失败');
  }

  async function boot() {
    try {
      const payload = await fetchJson(['./data/questions.json', 'data/questions.json', '/data/questions.json']);
      state.meta = payload.meta;
      state.questions = payload.questions || [];
      state.byId = new Map(state.questions.map((q) => [q.id, q]));
      state.settings = { ...DEFAULT_LOCAL.settings, ...(state.local.settings || {}) };
      populateSelects();
      bindEvents();
      updateBadges();
      renderHome();
      renderWrongList();
      renderFavList();
      switchView('home', true);
      setInterval(updateTimer, 1000);
    } catch (err) {
      console.error(err);
      document.body.innerHTML = '<div style="max-width:700px;margin:80px auto;padding:24px;font-family:Segoe UI,Microsoft YaHei,sans-serif;"><h2>题库加载失败</h2><p>请确认 Docker 容器正在运行，并刷新页面。</p></div>';
    }
  }

  boot();
})();
