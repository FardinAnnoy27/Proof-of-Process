// @ts-nocheck
/* DOM-preserving application engine extracted from the reference UI. */
// =========================================================================
    // 1. PURE EMPTY APPLICATION STATE (ZERO HARDCODED OWNER CLUTTER)
    // =========================================================================
    const params = new URLSearchParams(window.location.search);
    const initialUserParam = params.get('user') || '';
    const initialRepoParam = params.get('repo') || '';
    const initialEmailParam = params.get('email') || '';
    const initialLiveParam = params.get('live') || '';
    const initialPayloadParam = params.get('p') || '';

    const VOUCH_STORAGE_KEY = 'pop_ide_vouches_v1';
    const PAT_SESSION_KEY = 'pop_ide_github_pat_v1';

    function loadPersistedVouches() {
      try {
        return JSON.parse(localStorage.getItem(VOUCH_STORAGE_KEY) || '{}') || {};
      } catch (e) {
        return {};
      }
    }

    function savePersistedVouches(map) {
      try {
        localStorage.setItem(VOUCH_STORAGE_KEY, JSON.stringify(map));
      } catch (e) {}
    }

    const state = {
      isVisitorMode: Boolean(initialUserParam || initialRepoParam || initialPayloadParam),
      profileUsername: '',
      userProfile: null,
      profileRepos: [],
      repoFilterQuery: '',
      repoDataCache: {},
      repoSlug: '',
      repoMeta: null,
      commits: [],
      pulseCommitsMap: {}, // sha -> { sha, fullSha, repoSlug, headline, dateIso, dayKey, htmlUrl }
      selectedPulseDay: '',
      languages: {},
      treeFiles: [],
      treeLoaded: false,
      treeLoading: false,
      archNodes: [],
      activeCommitSha: '',
      activeFilter: 'All',
      searchQuery: '',
      diffSplitMode: true,
      patchCache: {},
      activePatchFileIdx: 0,
      activeArchNodeIdx: 0,
      activeInspTab: 'tab-diff-adr',
      sandboxViewport: 'desktop',
      discoveredEmail: initialEmailParam,
      discoveredEmailSource: initialEmailParam ? 'Shared Dossier Link' : '',
      customEmail: initialEmailParam,
      customLiveUrl: initialLiveParam,
      customBuilderName: '',
      customAdrs: {},
      activeInquiryType: 'Full-Time / Intern',
      vouches: loadPersistedVouches(),
      githubToken: sessionStorage.getItem(PAT_SESSION_KEY) || '',
      demoSnapshot: false,
      chatHistory: []
    };

    // =========================================================================
    // 2. CORE UTILITIES, ESCAPING, TOASTS & CLIPBOARD
    // =========================================================================
    function esc(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    let toastTimer = null;
    function showToast(msg) {
      const box = document.getElementById('toast-box');
      const text = document.getElementById('toast-text');
      if (!box || !text) return;
      text.textContent = msg;
      box.classList.remove('opacity-0', 'translate-y-2');
      box.classList.add('opacity-100', 'translate-y-0');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        box.classList.add('opacity-0', 'translate-y-2');
        box.classList.remove('opacity-100', 'translate-y-0');
      }, 2600);
    }

    function copyToClipboard(text, successMsg = 'Copied to clipboard') {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (ok) {
          showToast(successMsg);
          return;
        }
      } catch (e) {}
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard
          .writeText(text)
          .then(() => showToast(successMsg))
          .catch(() => showToast('Copy failed — select text manually'));
      }
    }

    function toLocalDayKey(dateInput) {
      const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
      if (Number.isNaN(d.getTime())) return '';
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    }

    function isValidPublicEmail(email) {
      const e = String(email || '').trim().toLowerCase();
      if (!e || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return false;
      if (e.includes('noreply.github.com') || e.endsWith('@github.com') || e.includes('example.com')) {
        return false;
      }
      return true;
    }

    function applyModeVisibility() {
      const builderToolbar = document.getElementById('builder-toolbar');
      const visitorBtn = document.getElementById('btn-visitor-create-own');
      const footerMode = document.getElementById('footer-mode-label');

      if (state.isVisitorMode) {
        if (builderToolbar) builderToolbar.classList.add('hidden');
        if (visitorBtn) {
          visitorBtn.classList.remove('hidden');
          visitorBtn.classList.add('inline-flex');
        }
        if (footerMode) footerMode.textContent = 'VISITOR DOSSIER (READ-ONLY)';
      } else {
        if (builderToolbar) builderToolbar.classList.remove('hidden');
        if (visitorBtn) {
          visitorBtn.classList.add('hidden');
          visitorBtn.classList.remove('inline-flex');
        }
        if (footerMode) footerMode.textContent = 'RECRUITER IDE';
      }
    }

    // =========================================================================
    // 3. GITHUB TARGET PARSING, COMMIT CLASSIFIER & ARCHITECTURE SYNTHESIZER
    // =========================================================================
    function parseGitHubTarget(input) {
      const trimmed = String(input || '').trim().replace(/\/+$/, '');
      if (!trimmed) return null;

      const urlMatch = trimmed.match(/github\.com\/([^/\s#?]+)(?:\/([^/\s#?]+))?/i);
      if (urlMatch && urlMatch[1]) {
        const owner = urlMatch[1].replace(/^@/, '');
        const repo = urlMatch[2] ? urlMatch[2].replace(/\.git$/i, '') : '';
        if (['settings', 'notifications', 'explore', 'marketplace', 'pulls', 'issues', 'orgs'].includes(owner.toLowerCase())) {
          return null;
        }
        return repo ? { type: 'repo', owner, repo, slug: `${owner}/${repo}` } : { type: 'user', username: owner };
      }

      const clean = trimmed.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
      if (/^[^/\s]+\/[^/\s]+$/.test(clean)) {
        const [owner, repo] = clean.split('/');
        return { type: 'repo', owner: owner.replace(/^@/, ''), repo, slug: `${owner.replace(/^@/, '')}/${repo}` };
      }

      const userOnly = clean.replace(/^@/, '');
      if (/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/.test(userOnly)) {
        return { type: 'user', username: userOnly };
      }

      return null;
    }

    function updateInputDetectionBadge(rawValue) {
      const badge = document.getElementById('input-detect-badge');
      if (!badge) return;
      const parsed = parseGitHubTarget(rawValue);
      if (!parsed) {
        badge.className = 'px-2 py-0.5 rounded bg-[#16161A] border border-[#27272A] font-mono text-[10px] text-zinc-400';
        badge.textContent = 'Supports @username or owner/repo';
        return;
      }
      if (parsed.type === 'user') {
        badge.className = 'px-2 py-0.5 rounded bg-[#10B981]/12 border border-[#10B981]/35 font-mono text-[10px] font-semibold text-[#10B981]';
        badge.textContent = `Full Profile (@${parsed.username})`;
      } else {
        badge.className = 'px-2 py-0.5 rounded bg-[#38BDF8]/12 border border-[#38BDF8]/35 font-mono text-[10px] font-semibold text-[#38BDF8]';
        badge.textContent = `Single Repo (${parsed.slug})`;
      }
    }

    function classifyCommit(rawMsg) {
      const lines = String(rawMsg || '').split('\n').map((l) => l.trim()).filter(Boolean);
      const headline = lines[0] || 'Repository commit';
      const bodyLines = lines.slice(1);
      const lower = headline.toLowerCase();

      let category = 'Feature';
      if (/^(fix|bug|hotfix|patch|resolve|repair)\b|fix(ed|es|ing)?\b|bug\b|crash|error|broken/i.test(lower)) {
        category = 'Fix';
      } else if (/^(refactor|arch|chore|build|ci|perf|optimi[sz]e|migrate|restructure|upgrade)\b|architect|schema|pipeline|database|cache|config/i.test(lower)) {
        category = 'Architecture';
      }

      const explicitAdrLine = bodyLines.find((l) => /^(adr|decision|why|context|trade-?off|impact):/i.test(l));
      const adrNote = explicitAdrLine
        ? explicitAdrLine.replace(/^(adr|decision|why|context|trade-?off|impact):\s*/i, '')
        : bodyLines.join(' ');

      return {
        headline,
        category,
        hasExplicitAdr: Boolean(explicitAdrLine),
        adrNote
      };
    }

    function buildArchitectureFromTree(treeFiles, languages, repoMeta) {
      const files = Array.isArray(treeFiles) ? treeFiles : [];
      const langKeys = Object.keys(languages || {});
      const primaryLang = (repoMeta && repoMeta.language) || langKeys[0] || 'Web Stack';

      const uiFiles = files.filter((f) => /(src\/components|pages\/|app\/|views\/|index\.html|\.tsx$|\.jsx$|\.vue$|\.svelte$)/i.test(f));
      const apiFiles = files.filter((f) => /(api\/|server\/|routes\/|controllers\/|services\/|middleware\/|graphql|worker)/i.test(f));
      const dataFiles = files.filter((f) => /(prisma|drizzle|schema|models\/|db\/|supabase|firebase|store\/|state|context|lib\/)/i.test(f));
      const infraFiles = files.filter((f) => /(package\.json|tsconfig|vite\.config|next\.config|dockerfile|\.github\/workflows|vercel\.json|tailwind)/i.test(f));

      return [
        {
          name: '01. Client / Edge Layer',
          stack: uiFiles.some((f) => /\.tsx$|\.jsx$/i.test(f)) ? 'React / Component UI' : primaryLang,
          budget: '< 50ms TTI',
          fallback: 'Static HTML / Responsive Error Boundary',
          detectedFiles: uiFiles.slice(0, 4),
          tradeoff: uiFiles.length
            ? `Detected ${uiFiles.length} frontend interface files handling user state and responsive rendering.`
            : `Single-entry client interface built with ${primaryLang} for fast zero-overhead load.`
        },
        {
          name: '02. Application Logic',
          stack: apiFiles.length ? 'Service / API Handlers' : `${primaryLang} Modules`,
          budget: '< 180ms RTT',
          fallback: 'Graceful Retry & Local Cache',
          detectedFiles: apiFiles.slice(0, 4),
          tradeoff: apiFiles.length
            ? `Isolated ${apiFiles.length} service/route modules to decouple business logic from UI views.`
            : `Client-first execution model minimizes server roundtrips and external runtime costs.`
        },
        {
          name: '03. Data & Storage',
          stack: dataFiles.some((f) => /prisma|drizzle|sql/i.test(f)) ? 'Typed Schema / DB' : 'Structured State / Storage',
          budget: '< 15ms Read',
          fallback: 'Deterministic In-Memory State',
          detectedFiles: dataFiles.slice(0, 4),
          tradeoff: dataFiles.length
            ? `Structured ${dataFiles.length} data/library files for predictable state transitions and serialization.`
            : `Lightweight JSON & browser storage persistence eliminates database cold-start latency.`
        },
        {
          name: '04. Infra & CI/CD',
          stack: infraFiles.some((f) => /workflows/i.test(f)) ? 'GitHub Actions + Edge' : 'Modern Bundler / Edge',
          budget: '99.9% Uptime',
          fallback: 'Immutable Git Commit Rollback',
          detectedFiles: infraFiles.slice(0, 4),
          tradeoff: infraFiles.length
            ? `Configured with ${infraFiles.length} build/deployment manifests (${infraFiles.slice(0, 2).join(', ')}) for reproducible releases.`
            : `Zero-config static/edge deployment pipeline directly coupled to GitHub commits.`
        }
      ];
    }

    function formatRelativeTime(isoString) {
      if (!isoString) return '';
      const diffSec = Math.max(1, Math.floor((Date.now() - new Date(isoString).getTime()) / 1000));
      if (diffSec < 60) return `${diffSec}s ago`;
      const min = Math.floor(diffSec / 60);
      if (min < 60) return `${min}m ago`;
      const hr = Math.floor(min / 60);
      if (hr < 24) return `${hr}h ago`;
      const days = Math.floor(hr / 24);
      if (days < 30) return `${days}d ago`;
      const months = Math.floor(days / 30);
      return `${months}mo ago`;
    }

    const API_CACHE_KEY = 'pop_ide_gh_cache_v1';
    const API_CACHE_TTL_MS = 30 * 60 * 1000;

    function readApiCache() {
      try {
        const parsed = JSON.parse(localStorage.getItem(API_CACHE_KEY) || '{}');
        return parsed && parsed.entries ? parsed : { entries: {} };
      } catch (e) {
        return { entries: {} };
      }
    }

    function writeApiCache(cache) {
      const entries = cache.entries || {};
      try {
        localStorage.setItem(API_CACHE_KEY, JSON.stringify({ entries }));
        return;
      } catch (e) {}

      // Storage quota is user-controlled. Evict the oldest response until the
      // current cache can be written, while retaining recent API work.
      const keys = Object.keys(entries).sort((a, b) => (entries[a].storedAt || 0) - (entries[b].storedAt || 0));
      while (keys.length) {
        delete entries[keys.shift()];
        try {
          localStorage.setItem(API_CACHE_KEY, JSON.stringify({ entries }));
          return;
        } catch (quotaError) {}
      }
    }

    function cacheRequestKey(url) {
      return `${state.githubToken ? 'auth' : 'anon'}:${url}`;
    }

    function noteRateLimit(headers) {
      const remaining = headers && headers.get ? headers.get('X-RateLimit-Remaining') : '';
      const limit = headers && headers.get ? headers.get('X-RateLimit-Limit') : '';
      const statusEl = document.getElementById('footer-api-status');
      if (statusEl && remaining && limit) statusEl.textContent = `GitHub API: ${remaining}/${limit} rem`;
    }

    function showRateLimitRecovery(headers) {
      const remaining = headers && headers.get ? headers.get('X-RateLimit-Remaining') : '';
      if (String(remaining) !== '0') return;
      const resetValue = headers.get('X-RateLimit-Reset');
      const resetMs = Number(resetValue) * 1000;
      const resetText = Number.isFinite(resetMs) && resetMs > Date.now()
        ? `Rate limit resets in ${Math.max(1, Math.ceil((resetMs - Date.now()) / 60000))}m`
        : 'GitHub rate limit exhausted';
      const statusBox = document.getElementById('analyzer-status-box');
      if (statusBox) {
        statusBox.classList.remove('hidden');
        statusBox.textContent = `${resetText}. Add a Personal Access Token below to continue.`;
      }
      const detailsEl = document.querySelector('#modal-analyzer details');
      if (detailsEl) detailsEl.open = true;
      openAnalyzerModal(Boolean(state.repoSlug));
      const reopenedStatus = document.getElementById('analyzer-status-box');
      if (reopenedStatus) {
        reopenedStatus.classList.remove('hidden');
        reopenedStatus.textContent = `${resetText}. Add a Personal Access Token below to continue.`;
      }
      showToast(resetText);
    }

    async function githubJson(url, forceRefresh = false) {
      const key = cacheRequestKey(url);
      const cache = readApiCache();
      const hit = cache.entries[key];
      if (!forceRefresh && hit && Date.now() - hit.storedAt < API_CACHE_TTL_MS) {
        return {
          ok: hit.ok !== false,
          status: hit.status || 200,
          fromCache: true,
          headers: { get: (name) => (hit.headers || {})[String(name).toLowerCase()] || null },
          json: async () => hit.data
        };
      }
      if (hit) {
        delete cache.entries[key];
        writeApiCache(cache);
      }

      const response = await fetch(url, { headers: getGitHubHeaders() });
      noteRateLimit(response.headers);
      if (response.status === 403 && !(isStarterSnapshotUrl(url) && !state.githubToken)) showRateLimitRecovery(response.headers);
      let data = null;
      try {
        data = await response.json();
      } catch (e) {}

      if (response.ok && data !== null) {
        const headers = {
          'x-ratelimit-remaining': response.headers.get('X-RateLimit-Remaining') || '',
          'x-ratelimit-limit': response.headers.get('X-RateLimit-Limit') || '',
          'x-ratelimit-reset': response.headers.get('X-RateLimit-Reset') || ''
        };
        const nextCache = readApiCache();
        nextCache.entries[key] = { storedAt: Date.now(), status: response.status, ok: true, headers, data };
        writeApiCache(nextCache);
      }

      return {
        ok: response.ok,
        status: response.status,
        fromCache: false,
        headers: response.headers,
        json: async () => data
      };
    }

    function getGitHubHeaders() {
      const headers = { Accept: 'application/vnd.github+json' };
      if (state.githubToken) {
        headers.Authorization = `Bearer ${state.githubToken}`;
      }
      return headers;
    }

    function isStarterSnapshotUrl(url) {
      return /api\.github\.com\/users\/sindresorhus(?:\/|\?|$)|api\.github\.com\/repos\/(?:shadcn-ui\/ui|tiangolo\/fastapi)(?:\/|\?|$)/i.test(url);
    }

    function makeDemoCommit(repoSlug, index, headline, category, daysAgo) {
      const fullSha = `${repoSlug.replace(/[^a-z0-9]/gi, '').toLowerCase()}demo${String(index + 1).padStart(2, '0')}abcdef1234567890`.slice(0, 40);
      const dateIso = new Date(Date.now() - daysAgo * 86400000).toISOString();
      return {
        sha: fullSha.slice(0, 7),
        fullSha,
        headline,
        rawMessage: `${headline}\n\nADR: Keeps the client boundary explicit and the change easy to verify.`,
        category,
        hasExplicitAdr: true,
        adrNote: 'Keeps the client boundary explicit and the change easy to verify.',
        author: repoSlug.split('/')[0],
        dateIso,
        relativeTime: formatRelativeTime(dateIso),
        htmlUrl: `https://github.com/${repoSlug}/commit/${fullSha}`
      };
    }

    function makeDemoPatch(commit, repoSlug) {
      const filename = repoSlug.includes('fastapi') ? 'app/main.py' : repoSlug.includes('shadcn') ? 'packages/ui/src/button.tsx' : 'source/index.js';
      const rawPatch = `@@ -1,4 +1,6 @@\n import runtime from './runtime';\n-const mode = 'legacy';\n+const mode = 'verified';\n+const commit = '${commit.sha}';\n export function boot() {\n   return runtime(mode);\n }`;
      const parsedRows = [
        { type: 'hunk', oldNum: '@@', newNum: '@@', text: '@@ -1,4 +1,6 @@' },
        { type: 'ctx', oldNum: 1, newNum: 1, text: "import runtime from './runtime';" },
        { type: 'del', oldNum: 2, newNum: '', text: "const mode = 'legacy';" },
        { type: 'add', oldNum: '', newNum: 2, text: "const mode = 'verified';" },
        { type: 'add', oldNum: '', newNum: 3, text: `const commit = '${commit.sha}';` },
        { type: 'ctx', oldNum: 3, newNum: 4, text: 'export function boot() {' },
        { type: 'ctx', oldNum: 4, newNum: 5, text: '  return runtime(mode);' },
        { type: 'ctx', oldNum: 5, newNum: 6, text: '}' }
      ];
      return {
        filename,
        status: 'modified',
        additions: 2,
        deletions: 1,
        rawPatch,
        parsedRows,
        beforeOnly: [{ num: 2, text: "const mode = 'legacy';" }],
        afterOnly: [{ num: 2, text: "const mode = 'verified';" }, { num: 3, text: `const commit = '${commit.sha}';` }]
      };
    }

    function loadDemoSnapshot(rawTarget) {
      const parsed = parseGitHubTarget(rawTarget);
      const targetSlug = parsed && parsed.type === 'repo'
        ? parsed.slug
        : parsed && parsed.type === 'user'
          ? 'sindresorhus/modern-node-toolkit'
          : 'shadcn-ui/ui';
      const owner = targetSlug.split('/')[0];
      const isFastApi = /fastapi/i.test(targetSlug);
      const isShadcn = /shadcn/i.test(targetSlug);
      const repoName = targetSlug.split('/')[1];
      const repoMeta = {
        full_name: targetSlug,
        name: repoName,
        description: isFastApi ? 'Modern, fast web framework for building APIs with Python.' : isShadcn ? 'Beautifully designed components built with Radix UI and Tailwind CSS.' : 'Small, focused tools for modern JavaScript workflows.',
        language: isFastApi ? 'Python' : 'TypeScript',
        default_branch: 'main',
        stargazers_count: isFastApi ? 78000 : isShadcn ? 92000 : 18000,
        forks_count: isFastApi ? 7000 : 4200,
        topics: ['typescript', 'developer-tools', 'open-source'],
        license: { spdx_id: 'MIT' },
        homepage: '',
        owner: { login: owner, avatar_url: `https://github.com/${owner}.png`, html_url: `https://github.com/${owner}` },
        html_url: `https://github.com/${targetSlug}`
      };
      const commitSpecs = [
        ['Add verified runtime boundary', 'Feature', 2],
        ['Fix edge-case parsing in loader', 'Fix', 8],
        ['Refactor module graph for clarity', 'Architecture', 15],
        ['Add typed contributor contract', 'Feature', 24],
        ['Fix fallback state restoration', 'Fix', 39],
        ['Document deployment trade-offs', 'Architecture', 61]
      ];
      const commits = commitSpecs.map((item, index) => makeDemoCommit(targetSlug, index, item[0], item[1], item[2]));
      const treeFiles = isFastApi
        ? ['app/main.py', 'app/api/routes.py', 'app/models.py', 'tests/test_main.py', 'pyproject.toml', '.github/workflows/test.yml', 'README.md']
        : isShadcn
          ? ['packages/ui/src/button.tsx', 'packages/ui/src/dialog.tsx', 'apps/www/app/page.tsx', 'packages/ui/package.json', 'tailwind.config.ts', '.github/workflows/ci.yml', 'README.md']
          : ['source/index.js', 'source/runtime.js', 'test/index.test.js', 'package.json', 'tsconfig.json', '.github/workflows/ci.yml', 'README.md'];
      const languages = isFastApi ? { Python: 72000, HTML: 8000, Shell: 3000 } : { TypeScript: 68000, JavaScript: 21000, CSS: 9000, HTML: 4000 };
      state.isVisitorMode = Boolean(initialUserParam || initialRepoParam || initialPayloadParam) || state.isVisitorMode;
      state.demoSnapshot = true;
      state.profileUsername = parsed && parsed.type === 'user' ? owner : '';
      state.userProfile = { login: owner, name: owner, bio: repoMeta.description, public_repos: 24, followers: 1200, avatar_url: repoMeta.owner.avatar_url, html_url: repoMeta.owner.html_url, email: null };
      state.profileRepos = parsed && parsed.type === 'user'
        ? [repoMeta, { ...repoMeta, full_name: `${owner}/node-tooling`, name: 'node-tooling', language: 'JavaScript' }, { ...repoMeta, full_name: `${owner}/eslint-config`, name: 'eslint-config', language: 'TypeScript' }]
        : [];
      state.repoSlug = targetSlug;
      state.repoMeta = repoMeta;
      state.languages = languages;
      state.treeFiles = treeFiles;
      state.treeLoaded = true;
      state.archNodes = buildArchitectureFromTree(treeFiles, languages, repoMeta);
      state.commits = commits;
      state.activeCommitSha = commits[0].sha;
      state.pulseCommitsMap = {};
      state.patchCache = {};
      commits.forEach((commit) => {
        addCommitToPulseMap({ fullSha: commit.fullSha, repoSlug: targetSlug, headline: commit.headline, dateIso: commit.dateIso, htmlUrl: commit.htmlUrl });
        state.patchCache[commit.fullSha] = [makeDemoPatch(commit, targetSlug)];
      });
      state.repoDataCache[targetSlug] = { repoMeta, commits, languages, treeFiles, archNodes: state.archNodes };
      const footer = document.getElementById('footer-api-status');
      if (footer) {
        footer.textContent = 'Demo Snapshot (GitHub Rate Limit Reached — Add PAT for Live Sync)';
        footer.classList.add('text-amber-400');
      }
      initGroundedChat();
      renderAll();
      const demoFooter = document.getElementById('footer-api-status');
      if (demoFooter) {
        demoFooter.textContent = 'Demo Snapshot (GitHub Rate Limit Reached — Add PAT for Live Sync)';
        demoFooter.classList.add('text-amber-400');
      }
      closeAllModals();
      showToast('Loaded Demo Snapshot — add a PAT for live GitHub sync');
    }

    function encodeCompressedDossier() {
      const payload = {
        u: state.profileUsername,
        r: state.repoSlug,
        e: state.customEmail || state.discoveredEmail,
        l: state.customLiveUrl,
        n: state.customBuilderName,
        a: state.customAdrs
      };
      const json = JSON.stringify(payload);
      if (typeof LZString !== 'undefined' && LZString.compressToEncodedURIComponent) {
        return LZString.compressToEncodedURIComponent(json);
      }
      return btoa(unescape(encodeURIComponent(json)));
    }

    function decodeCompressedDossier(encoded) {
      if (!encoded) return null;
      try {
        let json = null;
        if (typeof LZString !== 'undefined' && LZString.decompressFromEncodedURIComponent) {
          json = LZString.decompressFromEncodedURIComponent(encoded);
        }
        if (!json) {
          json = decodeURIComponent(escape(atob(encoded)));
        }
        return JSON.parse(json);
      } catch (e) {
        return null;
      }
    }

    // =========================================================================
    // 4. 3-LAYER AUTOMATIC EMAIL DISCOVERY & 112-DAY PROFILE PULSE ENGINE
    // =========================================================================
    function addCommitToPulseMap(item) {
      if (!item || !item.fullSha || !item.dateIso) return;
      const dayKey = toLocalDayKey(item.dateIso);
      if (!dayKey) return;
      if (!state.pulseCommitsMap[item.fullSha]) {
        state.pulseCommitsMap[item.fullSha] = {
          sha: item.fullSha.slice(0, 7),
          fullSha: item.fullSha,
          repoSlug: item.repoSlug,
          headline: item.headline || 'Commit update',
          dateIso: item.dateIso,
          dayKey,
          htmlUrl: item.htmlUrl || `https://github.com/${item.repoSlug}/commit/${item.fullSha}`
        };
      }
    }

    async function enrichCandidateIdentityAndPulse(ownerUsername, candidateRepos = [], options = {}) {
      if (!ownerUsername) return;
      const headers = getGitHubHeaders();
      const sinceIso = new Date(Date.now() - 112 * 86400000).toISOString();
      const deepScan = Boolean(options.deepScan || state.githubToken);
      const forceRefresh = Boolean(options.forceRefresh);

      try {
        // Fetch user profile (if not yet fetched) & public events in parallel
        const [userRes, eventsRes] = await Promise.all([
          state.userProfile && state.userProfile.login.toLowerCase() === ownerUsername.toLowerCase()
            ? Promise.resolve(null)
            : githubJson(`https://api.github.com/users/${encodeURIComponent(ownerUsername)}`, forceRefresh),
          githubJson(`https://api.github.com/users/${encodeURIComponent(ownerUsername)}/events/public?per_page=100`, forceRefresh)
        ]);

        if (userRes && userRes.ok) {
          state.userProfile = await userRes.json();
        }

        // Layer 1: GitHub Profile public email
        if (!state.discoveredEmail && state.userProfile && isValidPublicEmail(state.userProfile.email)) {
          state.discoveredEmail = state.userProfile.email.trim();
          state.discoveredEmailSource = 'Auto-discovered via GitHub Profile';
        }

        // Layer 2: Public PushEvents commit author metadata + 112-day pulse commits
        if (eventsRes && eventsRes.ok) {
          const events = await eventsRes.json();
          if (Array.isArray(events)) {
            events.forEach((ev) => {
              if (ev.type === 'PushEvent' && ev.payload && Array.isArray(ev.payload.commits)) {
                const evRepo = (ev.repo && ev.repo.name) || '';
                ev.payload.commits.forEach((c) => {
                  const authorEmail = c.author && c.author.email;
                  if (!state.discoveredEmail && isValidPublicEmail(authorEmail)) {
                    state.discoveredEmail = authorEmail.trim();
                    state.discoveredEmailSource = 'Auto-discovered via Commit Metadata';
                  }
                  if (c.sha && ev.created_at) {
                    addCommitToPulseMap({
                      fullSha: c.sha,
                      repoSlug: evRepo,
                      headline: String(c.message || '').split('\n')[0] || 'Push commit',
                      dateIso: ev.created_at,
                      htmlUrl: evRepo ? `https://github.com/${evRepo}/commit/${c.sha}` : ''
                    });
                  }
                });
              }
            });
          }
        }

        // Anonymous searches use the active repository's already-fetched commit
        // list plus public events. A PAT (or the explicit button) opts into the
        // deeper six-repository scan.
        const reposToScan = (candidateRepos.length > 0 ? candidateRepos : state.profileRepos).slice(0, 6);
        if (deepScan && reposToScan.length > 0) {
          const repoCommitFetches = reposToScan.map((r) =>
            githubJson(`https://api.github.com/repos/${r.full_name}/commits?since=${encodeURIComponent(sinceIso)}&per_page=40`, forceRefresh)
              .then((res) => (res.ok ? res.json() : []))
              .then((list) => ({ repoSlug: r.full_name, list }))
              .catch(() => ({ repoSlug: r.full_name, list: [] }))
          );

          const results = await Promise.all(repoCommitFetches);
          results.forEach(({ repoSlug, list }) => {
            if (!Array.isArray(list)) return;
            list.forEach((c) => {
              const authorLogin = c.author && c.author.login;
              // Include commits authored by the candidate or directly on their owned repo
              const isOwnedRepo = repoSlug.toLowerCase().startsWith(`${ownerUsername.toLowerCase()}/`);
              const isCandidateAuthor =
                authorLogin && authorLogin.toLowerCase() === ownerUsername.toLowerCase();

              const rawEmail = c.commit && c.commit.author && c.commit.author.email;
              if (!state.discoveredEmail && (isOwnedRepo || isCandidateAuthor) && isValidPublicEmail(rawEmail)) {
                state.discoveredEmail = rawEmail.trim();
                state.discoveredEmailSource = 'Auto-discovered via Commit Metadata';
              }

              const dateIso = c.commit && c.commit.author && c.commit.author.date;
              if (c.sha && dateIso && (isOwnedRepo || isCandidateAuthor)) {
                addCommitToPulseMap({
                  fullSha: c.sha,
                  repoSlug,
                  headline: String((c.commit && c.commit.message) || '').split('\n')[0] || 'Commit update',
                  dateIso,
                  htmlUrl: c.html_url || `https://github.com/${repoSlug}/commit/${c.sha}`
                });
              }
            });
          });
        } else if (!state.githubToken && state.repoMeta && Array.isArray(state.commits)) {
          state.commits.forEach((commit) => addCommitToPulseMap({
            fullSha: commit.fullSha,
            repoSlug: state.repoSlug,
            headline: commit.headline,
            dateIso: commit.dateIso,
            htmlUrl: commit.htmlUrl
          }));
        }

        if (state.discoveredEmail && !state.customEmail) {
          state.customEmail = state.discoveredEmail;
        }
      } catch (e) {}
    }

    // =========================================================================
    // 5. LIVE GITHUB REST API ENGINE (FULL PROFILE + SINGLE REPOSITORY)
    // =========================================================================
    async function analyzeGitHubInput(rawInput, preferredRepoSlug = '') {
      const parsed = parseGitHubTarget(rawInput);
      if (!parsed) {
        showToast('Enter a valid GitHub profile URL, @username, or owner/repo');
        return;
      }

      // Reset discovery state for fresh inspection
      state.discoveredEmail = initialEmailParam || '';
      state.discoveredEmailSource = initialEmailParam ? 'Shared Dossier Link' : '';
      state.customEmail = initialEmailParam || '';
      state.pulseCommitsMap = {};
      state.selectedPulseDay = '';
      state.demoSnapshot = false;
      const liveFooter = document.getElementById('footer-api-status');
      if (liveFooter) liveFooter.classList.remove('text-amber-400');

      if (parsed.type === 'user') {
        await analyzeGitHubProfile(parsed.username, preferredRepoSlug);
      } else {
        state.profileUsername = '';
        state.userProfile = null;
        state.profileRepos = [];
        await analyzeGitHubRepository(parsed.slug, true);
        await enrichCandidateIdentityAndPulse(parsed.owner, state.repoMeta ? [state.repoMeta] : []);
        renderAll();
      }
    }

    async function analyzeGitHubProfile(username, preferredRepoSlug = '') {
      const statusBox = document.getElementById('analyzer-status-box');
      const genBtn = document.getElementById('btn-generate-dossier');
      statusBox.classList.remove('hidden');
      statusBox.textContent = `Fetching @${username} profile, repositories & 112-day activity from GitHub API...`;
      genBtn.disabled = true;
      genBtn.textContent = 'Verifying Profile & Repos...';

      const headers = getGitHubHeaders();

      try {
        const [userRes, reposRes] = await Promise.all([
          githubJson(`https://api.github.com/users/${encodeURIComponent(username)}`),
          githubJson(`https://api.github.com/users/${encodeURIComponent(username)}/repos?sort=pushed&per_page=30`)
        ]);

        if (userRes.status === 404) {
          throw new Error(`GitHub user "@${username}" not found.`);
        }
        if (userRes.status === 403 || reposRes.status === 403) {
          throw new Error('GitHub API rate limit reached (60/hr). Add an optional Personal Access Token below to continue.');
        }
        if (!userRes.ok || !reposRes.ok) {
          throw new Error(`GitHub API error (HTTP ${userRes.status}).`);
        }

        const userData = await userRes.json();
        const rawRepos = await reposRes.json();
        const allRepos = Array.isArray(rawRepos) ? rawRepos : [];

        // Prioritize non-fork repositories sorted by stars then recent push
        const curatedRepos = [...allRepos].sort((a, b) => {
          if (Boolean(a.fork) !== Boolean(b.fork)) return a.fork ? 1 : -1;
          const starDiff = (b.stargazers_count || 0) - (a.stargazers_count || 0);
          if (starDiff !== 0) return starDiff;
          return new Date(b.pushed_at || b.updated_at || 0).getTime() - new Date(a.pushed_at || a.updated_at || 0).getTime();
        });

        if (curatedRepos.length === 0) {
          throw new Error(`@${username} has no public repositories available to inspect.`);
        }

        state.profileUsername = userData.login || username;
        state.userProfile = userData;
        state.profileRepos = curatedRepos;
        state.repoFilterQuery = '';

        if (!state.customBuilderName) {
          state.customBuilderName = userData.name || userData.login || username;
        }

        const initialTarget =
          (preferredRepoSlug && curatedRepos.find((r) => r.full_name.toLowerCase() === preferredRepoSlug.toLowerCase())) ||
          curatedRepos[0];

        await analyzeGitHubRepository(initialTarget.full_name, true, false);
        await enrichCandidateIdentityAndPulse(state.profileUsername, curatedRepos);
        renderAll();
        showToast(`Verified @${state.profileUsername} (${curatedRepos.length} repositories)`);
      } catch (err) {
        if (!state.githubToken && /rate limit|HTTP 403/i.test(String(err.message || ''))) {
          loadDemoSnapshot(username);
          return;
        }
        statusBox.textContent = err.message || 'Failed to fetch GitHub profile.';
        showToast('Could not fetch GitHub profile');
      } finally {
        genBtn.disabled = false;
        genBtn.textContent = 'Verify Candidate & Generate Dossier →';
      }
    }

    async function ensureRepositoryTree(forceRefresh = false) {
      if (!state.repoSlug || state.demoSnapshot || state.treeLoaded) return;
      if (state.treeLoading) return;
      state.treeLoading = true;
      const branch = (state.repoMeta && state.repoMeta.default_branch) || 'main';
      try {
        const treeRes = await githubJson(
          `https://api.github.com/repos/${state.repoSlug}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
          forceRefresh
        );
        if (treeRes.ok) {
          const treeJson = await treeRes.json();
          state.treeFiles = (treeJson.tree || [])
            .filter((item) => item.type === 'blob')
            .map((item) => item.path)
            .slice(0, 250);
          state.archNodes = buildArchitectureFromTree(state.treeFiles, state.languages, state.repoMeta);
          state.treeLoaded = true;
          if (state.repoDataCache[state.repoSlug]) {
            state.repoDataCache[state.repoSlug].treeFiles = state.treeFiles;
            state.repoDataCache[state.repoSlug].archNodes = state.archNodes;
          }
          renderPane1();
          renderArchitectureTab();
        }
      } catch (e) {
        showToast('File tree unavailable — GitHub may be rate limited');
      } finally {
        state.treeLoading = false;
      }
    }

    async function analyzeGitHubRepository(rawSlug, closeModalOnSuccess = true, forceRefresh = false) {
      const parsed = parseGitHubTarget(rawSlug);
      const slug = parsed && parsed.type === 'repo' ? parsed.slug : String(rawSlug || '').trim();
      if (!slug || !slug.includes('/')) {
        showToast('Enter a valid GitHub URL or owner/repo slug');
        return;
      }
      state.demoSnapshot = false;
      const liveFooter = document.getElementById('footer-api-status');
      if (liveFooter) liveFooter.classList.remove('text-amber-400');

      if (!forceRefresh && state.repoDataCache[slug]) {
        const cached = state.repoDataCache[slug];
        state.repoSlug = slug;
        state.repoMeta = cached.repoMeta;
        state.commits = cached.commits;
        state.languages = cached.languages;
        state.treeFiles = cached.treeFiles;
        state.treeLoaded = Array.isArray(cached.treeFiles) && cached.treeFiles.length > 0;
        state.treeLoading = false;
        state.archNodes = cached.archNodes;
        state.activePatchFileIdx = 0;
        state.activeArchNodeIdx = 0;
        state.activeCommitSha = state.commits[0] ? state.commits[0].sha : '';
        initGroundedChat();
        renderAll();
        if (state.commits[0]) await fetchCommitPatch(state.commits[0]);
        return;
      }

      const statusBox = document.getElementById('analyzer-status-box');
      const genBtn = document.getElementById('btn-generate-dossier');
      if (statusBox) {
        statusBox.classList.remove('hidden');
        statusBox.textContent = `Fetching metadata, commits & languages for ${slug}...`;
      }
      if (genBtn) {
        genBtn.disabled = true;
        genBtn.textContent = 'Fetching Live GitHub Data...';
      }
      document.getElementById('footer-api-status').textContent = `Syncing ${slug}...`;

      try {
        const [repoRes, commitsRes, langsRes] = await Promise.all([
          githubJson(`https://api.github.com/repos/${slug}`, forceRefresh),
          githubJson(`https://api.github.com/repos/${slug}/commits?per_page=20`, forceRefresh),
          githubJson(`https://api.github.com/repos/${slug}/languages`, forceRefresh)
        ]);

        if (repoRes.status === 404) {
          throw new Error(`Repository "${slug}" not found or is private.`);
        }
        if (repoRes.status === 403) {
          throw new Error('GitHub API rate limit reached (60/hr). Add an optional Personal Access Token below to continue.');
        }
        if (!repoRes.ok || !commitsRes.ok) {
          throw new Error(`GitHub API error (HTTP ${repoRes.status}).`);
        }

        const repoData = await repoRes.json();
        const commitsData = await commitsRes.json();
        const langsData = langsRes.ok ? await langsRes.json() : {};

        const treeFiles = [];

        state.repoSlug = repoData.full_name || slug;
        state.repoMeta = repoData;
        state.languages = langsData;
        state.treeFiles = treeFiles;
        state.treeLoaded = false;
        state.treeLoading = false;
        state.activePatchFileIdx = 0;
        state.activeArchNodeIdx = 0;

        if (!state.customBuilderName) {
          state.customBuilderName =
            (state.userProfile && state.userProfile.name) ||
            (repoData.owner && repoData.owner.login) ||
            slug.split('/')[0];
        }

        state.commits = (Array.isArray(commitsData) ? commitsData : []).map((c) => {
          const fullSha = c.sha || '';
          const sha7 = fullSha.slice(0, 7);
          const rawMsg = (c.commit && c.commit.message) || 'Commit update';
          const parsedCommit = classifyCommit(rawMsg);
          const authorName =
            (c.author && c.author.login) ||
            (c.commit && c.commit.author && c.commit.author.name) ||
            'contributor';
          const dateIso = (c.commit && c.commit.author && c.commit.author.date) || '';
          const rawEmail = c.commit && c.commit.author && c.commit.author.email;

          // Layer 3 email discovery from repository commit metadata
          if (!state.discoveredEmail && isValidPublicEmail(rawEmail)) {
            state.discoveredEmail = rawEmail.trim();
            state.discoveredEmailSource = 'Auto-discovered via Commit Metadata';
            if (!state.customEmail) state.customEmail = state.discoveredEmail;
          }

          const commitObj = {
            sha: sha7,
            fullSha,
            headline: parsedCommit.headline,
            rawMessage: rawMsg,
            category: parsedCommit.category,
            hasExplicitAdr: parsedCommit.hasExplicitAdr,
            adrNote: parsedCommit.adrNote,
            author: authorName,
            dateIso,
            relativeTime: formatRelativeTime(dateIso),
            htmlUrl: c.html_url || `https://github.com/${state.repoSlug}/commit/${fullSha}`
          };

          addCommitToPulseMap({
            fullSha,
            repoSlug: state.repoSlug,
            headline: parsedCommit.headline,
            dateIso,
            htmlUrl: commitObj.htmlUrl
          });

          return commitObj;
        });

        state.archNodes = [];
        state.activeCommitSha = state.commits[0] ? state.commits[0].sha : '';

        state.repoDataCache[state.repoSlug] = {
          repoMeta: state.repoMeta,
          commits: state.commits,
          languages: state.languages,
          treeFiles: state.treeFiles,
          archNodes: state.archNodes
        };

        initGroundedChat();
        renderAll();
        if (closeModalOnSuccess) {
          closeAllModals();
          showToast(`Loaded ${state.commits.length} live commits from ${state.repoSlug}`);
        }

        if (state.commits[0]) {
          await fetchCommitPatch(state.commits[0], forceRefresh);
        }
      } catch (err) {
        if (!state.githubToken && /rate limit|HTTP 403/i.test(String(err.message || ''))) {
          loadDemoSnapshot(slug);
          return;
        }
        if (statusBox) {
          statusBox.textContent = err.message || 'Failed to fetch repository data.';
        }
        showToast(err.message || 'Could not fetch repository');
      } finally {
        if (genBtn) {
          genBtn.disabled = false;
          genBtn.textContent = 'Verify Candidate & Generate Dossier →';
        }
      }
    }

    async function fetchCommitPatch(commitObj, forceRefresh = false) {
      if (!commitObj || !commitObj.fullSha || !state.repoSlug) return;
      if (!forceRefresh && state.patchCache[commitObj.fullSha]) {
        renderPane3();
        return;
      }

      const diffBody = document.getElementById('diff-viewer-body');
      diffBody.innerHTML = `<div class="p-6 text-center text-xs font-mono text-[#38BDF8]">Fetching real multi-file patch for #${esc(commitObj.sha)} from GitHub API...</div>`;

      try {
        const res = await githubJson(
          `https://api.github.com/repos/${state.repoSlug}/commits/${commitObj.fullSha}`,
          forceRefresh
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const files = (Array.isArray(data.files) ? data.files : []).map((f) => {
          const patchText = f.patch || '@@ Binary file or empty diff @@';
          const lines = patchText.split('\n');
          let oldLn = 0;
          let newLn = 0;
          const parsedRows = [];
          const beforeOnly = [];
          const afterOnly = [];

          lines.forEach((rawLine) => {
            const hunkMatch = rawLine.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
            if (hunkMatch) {
              oldLn = parseInt(hunkMatch[1], 10);
              newLn = parseInt(hunkMatch[2], 10);
              parsedRows.push({ type: 'hunk', oldNum: '@@', newNum: '@@', text: rawLine });
              return;
            }
            if (rawLine.startsWith('-')) {
              const code = rawLine.slice(1);
              parsedRows.push({ type: 'del', oldNum: oldLn++, newNum: '', text: code });
              beforeOnly.push({ num: oldLn - 1, text: code });
            } else if (rawLine.startsWith('+')) {
              const code = rawLine.slice(1);
              parsedRows.push({ type: 'add', oldNum: '', newNum: newLn++, text: code });
              afterOnly.push({ num: newLn - 1, text: code });
            } else {
              const code = rawLine.startsWith(' ') ? rawLine.slice(1) : rawLine;
              parsedRows.push({ type: 'ctx', oldNum: oldLn++, newNum: newLn++, text: code });
              beforeOnly.push({ num: oldLn - 1, text: code });
              afterOnly.push({ num: newLn - 1, text: code });
            }
          });

          return {
            filename: f.filename,
            status: f.status || 'modified',
            additions: f.additions || 0,
            deletions: f.deletions || 0,
            rawPatch: patchText,
            parsedRows,
            beforeOnly,
            afterOnly
          };
        });

        state.patchCache[commitObj.fullSha] = files;
        state.activePatchFileIdx = 0;
        renderPane3();
      } catch (err) {
        state.patchCache[commitObj.fullSha] = [];
        renderPane3();
      }
    }

    // =========================================================================
    // 6. PANE 1 RENDERER: PROFILE, MULTI-REPO SWITCHER, 112-DAY PULSE & DNA
    // =========================================================================
    function getLanguageDotColor(lang) {
      const map = {
        TypeScript: 'bg-sky-400',
        JavaScript: 'bg-amber-400',
        Python: 'bg-emerald-400',
        HTML: 'bg-orange-400',
        CSS: 'bg-indigo-400',
        Go: 'bg-cyan-400',
        Rust: 'bg-rose-400',
        Java: 'bg-red-400',
        'C++': 'bg-pink-400'
      };
      return map[lang] || 'bg-zinc-400';
    }

    function renderPane1RepoList() {
      const listEl = document.getElementById('pane1-repo-list');
      const countEl = document.getElementById('pane1-repo-count');
      const searchEl = document.getElementById('pane1-repo-search');
      const loadAllBtn = document.getElementById('btn-load-all-owner-repos');

      const ownerLogin =
        (state.userProfile && state.userProfile.login) ||
        (state.repoMeta && state.repoMeta.owner && state.repoMeta.owner.login) ||
        (state.repoSlug ? state.repoSlug.split('/')[0] : '');

      const repos = state.profileRepos.length > 0 ? state.profileRepos : state.repoMeta ? [state.repoMeta] : [];
      countEl.textContent = repos.length;

      if (state.profileRepos.length > 1) {
        searchEl.classList.remove('hidden');
        loadAllBtn.classList.add('hidden');
      } else {
        searchEl.classList.add('hidden');
        if (ownerLogin && state.repoMeta) {
          loadAllBtn.textContent = `Load All @${ownerLogin} ↗`;
          loadAllBtn.classList.remove('hidden');
        } else {
          loadAllBtn.classList.add('hidden');
        }
      }

      if (repos.length === 0) {
        listEl.innerHTML = `<div class="text-[11px] font-mono text-zinc-500">Enter a GitHub profile or repo to list projects.</div>`;
        return;
      }

      const q = state.repoFilterQuery.trim().toLowerCase();
      const filtered = repos.filter(
        (r) => !q || `${r.name} ${r.description || ''} ${r.language || ''}`.toLowerCase().includes(q)
      );

      listEl.innerHTML = '';
      if (filtered.length === 0) {
        listEl.innerHTML = `<div class="text-[11px] font-mono text-zinc-500 py-1">No matching repositories.</div>`;
        return;
      }

      filtered.forEach((repo) => {
        const isActive = repo.full_name.toLowerCase() === state.repoSlug.toLowerCase();
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `w-full text-left px-2.5 py-2 rounded-lg border transition-colors cursor-pointer ${
          isActive
            ? 'bg-[#38BDF8]/12 border-[#38BDF8]/45 text-zinc-100'
            : 'bg-[#16161A]/75 hover:bg-[#16161A] border-[#27272A] text-zinc-300'
        }`;
        btn.innerHTML = `
          <div class="flex items-center justify-between gap-1.5">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="w-2 h-2 rounded-full shrink-0 ${getLanguageDotColor(repo.language)}"></span>
              <span class="font-mono text-[11px] font-semibold truncate ${isActive ? 'text-[#38BDF8]' : 'text-zinc-200'}">
                ${esc(repo.name)}
              </span>
              ${
                repo.fork
                  ? `<span class="px-1 py-0.2 rounded bg-white/[0.06] border border-[#27272A] font-mono text-[9px] text-zinc-400 shrink-0">FORK</span>`
                  : ''
              }
            </div>
            <span class="font-mono text-[10px] text-zinc-400 tabular-nums shrink-0">★ ${repo.stargazers_count || 0}</span>
          </div>
          ${
            repo.description
              ? `<div class="text-[10.5px] text-zinc-400 truncate mt-0.5">${esc(repo.description)}</div>`
              : ''
          }
        `;
        btn.addEventListener('click', () => {
          if (!isActive) {
            analyzeGitHubRepository(repo.full_name, false);
          }
        });
        listEl.appendChild(btn);
      });
    }

    function renderPane1() {
      const meta = state.repoMeta;
      const user = state.userProfile;
      if (!meta && !user) return;

      const avatar =
        (user && user.avatar_url) ||
        (meta && meta.owner && meta.owner.avatar_url) ||
        'https://placehold.co/64x64/16161A/38BDF8?text=GH';
      const ownerLogin =
        (user && user.login) ||
        (meta && meta.owner && meta.owner.login) ||
        state.repoSlug.split('/')[0];

      document.getElementById('repo-owner-avatar').src = avatar;
      document.getElementById('repo-display-name').textContent =
        state.customBuilderName || (user && user.name) || (meta && meta.name) || state.repoSlug;
      const ownerLink = document.getElementById('repo-owner-link');
      ownerLink.textContent = `@${ownerLogin}`;
      ownerLink.href = (user && user.html_url) || (meta && meta.owner && meta.owner.html_url) || `https://github.com/${ownerLogin}`;

      document.getElementById('repo-bio-text').textContent =
        (user && user.bio) ||
        (meta && meta.description) ||
        `Public GitHub repository (${state.repoSlug}) inspected via Proof of Process.`;

      // Render Location / Company / Social links
      const metaTagsEl = document.getElementById('pane1-meta-tags');
      const tags = [];
      if (user && user.company) tags.push(`<span class="px-1.5 py-0.5 rounded bg-[#16161A] border border-[#27272A]">⌘ ${esc(user.company)}</span>`);
      if (user && user.location) tags.push(`<span class="px-1.5 py-0.5 rounded bg-[#16161A] border border-[#27272A]">⌖ ${esc(user.location)}</span>`);
      if (user && user.blog) {
        const blogUrl = user.blog.startsWith('http') ? user.blog : `https://${user.blog}`;
        tags.push(`<a href="${esc(blogUrl)}" target="_blank" rel="noopener noreferrer" class="px-1.5 py-0.5 rounded bg-[#16161A] hover:border-[#38BDF8]/40 border border-[#27272A] text-[#38BDF8]">Website ↗</a>`);
      }
      if (user && user.twitter_username) {
        tags.push(`<a href="https://x.com/${esc(user.twitter_username)}" target="_blank" rel="noopener noreferrer" class="px-1.5 py-0.5 rounded bg-[#16161A] hover:border-[#38BDF8]/40 border border-[#27272A] text-[#38BDF8]">@${esc(user.twitter_username)} ↗</a>`);
      }
      metaTagsEl.innerHTML = tags.join('');

      const stars = (meta && meta.stargazers_count) || 0;
      const forks = (meta && meta.forks_count) || 0;
      document.getElementById('pane1-stars').textContent = `★ ${stars.toLocaleString()}`;
      document.getElementById('pane1-forks').textContent = `⑂ ${forks.toLocaleString()}`;
      document.getElementById('pane1-followers').textContent = user
        ? `${user.public_repos || 0} repos • ${user.followers || 0} followers`
        : `${(meta && meta.language) || 'Code'}`;

      // Discovered Email Pill in Pane 1 + Header Dot
      const activeEmail = state.customEmail || state.discoveredEmail;
      const emailTextEl = document.getElementById('pane1-email-text');
      const headerDot = document.getElementById('header-email-dot');
      if (activeEmail) {
        emailTextEl.textContent = `✉ ${activeEmail}`;
        emailTextEl.className = 'font-mono text-[10.5px] text-zinc-200 truncate';
        if (headerDot) headerDot.classList.remove('hidden');
      } else {
        emailTextEl.textContent = 'Private GitHub email (Social / Manual)';
        emailTextEl.className = 'font-mono text-[10.5px] text-amber-300/90 truncate';
        if (headerDot) headerDot.classList.add('hidden');
      }

      renderPane1RepoList();

      document.getElementById('header-repo-slug').textContent = state.profileUsername
        ? `@${state.profileUsername} / ${meta.name}`
        : state.repoSlug;
      document.getElementById('header-repo-pill').href = (meta && meta.html_url) || `https://github.com/${state.repoSlug}`;
      document.getElementById('header-repo-stats').textContent = `★ ${stars} • ⑂ ${forks}`;
      document.getElementById('footer-branch').textContent = `⎇ ${(meta && meta.default_branch) || 'main'}`;
      document.getElementById('footer-repo-name').textContent = state.repoSlug;
      document.getElementById('footer-api-status').textContent = `${state.commits.length} Repo Commits • ${Object.keys(state.pulseCommitsMap).length} 112d Pulse Commits`;

      // Compute Dynamic 4-Axis Repo DNA Radar
      const totalCommits = Math.max(1, state.commits.length);
      const archCount = state.commits.filter((c) => c.category === 'Architecture').length;
      const fixCount = state.commits.filter((c) => c.category === 'Fix').length;
      const featCount = state.commits.filter((c) => c.category === 'Feature').length;
      const langCount = Object.keys(state.languages).length;

      const archScore = Math.min(98, Math.max(64, 68 + archCount * 7 + langCount * 3));
      const velScore = Math.min(99, Math.max(66, 65 + totalCommits * 2));
      const polScore = Math.min(98, Math.max(65, 70 + featCount * 3 + (meta && meta.homepage ? 6 : 0)));
      const hardScore = Math.min(98, Math.max(64, 68 + fixCount * 6));
      const overall = Math.round((archScore + velScore + polScore + hardScore) / 4);

      document.getElementById('dna-overall-score').textContent = `${overall}%`;

      const rTop = 69 * (archScore / 100);
      const rRight = 74 * (velScore / 100);
      const rBottom = 69 * (polScore / 100);
      const rLeft = 74 * (hardScore / 100);

      const pTop = `120,${(93 - rTop).toFixed(1)}`;
      const pRight = `${(120 + rRight).toFixed(1)},93`;
      const pBottom = `120,${(93 + rBottom).toFixed(1)}`;
      const pLeft = `${(120 - rLeft).toFixed(1)},93`;

      document.getElementById('dna-polygon').setAttribute('points', `${pTop} ${pRight} ${pBottom} ${pLeft}`);
      document.getElementById('dna-pt-top').setAttribute('cy', (93 - rTop).toFixed(1));
      document.getElementById('dna-pt-right').setAttribute('cx', (120 + rRight).toFixed(1));
      document.getElementById('dna-pt-bottom').setAttribute('cy', (93 + rBottom).toFixed(1));
      document.getElementById('dna-pt-left').setAttribute('cx', (120 - rLeft).toFixed(1));

      document.getElementById('dna-lbl-top').textContent = `ARCH ${archScore}%`;
      document.getElementById('dna-lbl-right').textContent = `VEL ${velScore}%`;
      document.getElementById('dna-lbl-bottom').textContent = `POL ${polScore}%`;
      document.getElementById('dna-lbl-left').textContent = `HARD ${hardScore}%`;

      renderCommitHeatmap();

      const langEntries = Object.entries(state.languages || {});
      const totalBytes = langEntries.reduce((acc, [, bytes]) => acc + bytes, 0);
      document.getElementById('lang-count-badge').textContent = `${langEntries.length} LANGS`;
      const langBox = document.getElementById('language-bars-container');

      if (langEntries.length === 0 || totalBytes === 0) {
        langBox.innerHTML = `<div class="text-[11px] font-mono text-zinc-500">No language bytes reported by GitHub.</div>`;
      } else {
        const barColors = ['bg-[#38BDF8]', 'bg-[#10B981]', 'bg-amber-400', 'bg-purple-400', 'bg-rose-400'];
        langBox.innerHTML = langEntries
          .slice(0, 5)
          .map(([lang, bytes], idx) => {
            const pct = ((bytes / totalBytes) * 100).toFixed(1);
            return `
              <div class="space-y-1">
                <div class="flex items-center justify-between font-mono text-[10.5px]">
                  <span class="text-zinc-200">${esc(lang)}</span>
                  <span class="text-zinc-400 tabular-nums">${pct}%</span>
                </div>
                <div class="w-full h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                  <div class="h-full rounded-full ${barColors[idx % barColors.length]}" style="width: ${Math.max(4, pct)}%"></div>
                </div>
              </div>
            `;
          })
          .join('');
      }
    }

    function renderCommitHeatmap() {
      const grid = document.getElementById('commit-heatmap-grid');
      grid.innerHTML = '';

      const commitsByDay = {};
      const activeWeeksSet = new Set();
      let total112Commits = 0;

      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const startDate = new Date(today.getTime() - 111 * 86400000);
      const startKey = toLocalDayKey(startDate);
      const endKey = toLocalDayKey(today);

      Object.values(state.pulseCommitsMap).forEach((item) => {
        if (!item.dayKey || item.dayKey < startKey || item.dayKey > endKey) return;
        if (!commitsByDay[item.dayKey]) commitsByDay[item.dayKey] = [];
        commitsByDay[item.dayKey].push(item);
        total112Commits++;
        const dayOffset = Math.floor((new Date(item.dayKey + 'T00:00:00').getTime() - startDate.getTime()) / 86400000);
        activeWeeksSet.add(Math.floor(dayOffset / 7));
      });

      document.getElementById('heatmap-active-weeks').textContent =
        `${activeWeeksSet.size}w active • ${total112Commits} commits`;
      const deepScanBtn = document.getElementById('btn-deep-scan-pulse');
      if (deepScanBtn) {
        deepScanBtn.classList.toggle('hidden', Boolean(state.githubToken) || state.profileRepos.length <= 1);
      }

      for (let i = 111; i >= 0; i--) {
        const d = new Date(today.getTime() - i * 86400000);
        const dayKey = toLocalDayKey(d);
        const dayCommits = commitsByDay[dayKey] || [];
        const count = dayCommits.length;
        const isSelected = state.selectedPulseDay === dayKey;

        const colorCls =
          count === 0
            ? 'bg-white/[0.06]'
            : count === 1
              ? 'bg-emerald-500/40'
              : count <= 3
                ? 'bg-emerald-500/75'
                : 'bg-[#10B981]';

        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = `w-2.5 h-2.5 rounded-[2px] hover:ring-1 hover:ring-white cursor-pointer transition-transform ${colorCls} ${
          isSelected ? 'ring-2 ring-[#38BDF8] scale-110' : ''
        }`;

        const repoNames = [...new Set(dayCommits.map((c) => c.repoSlug.split('/').pop()).filter(Boolean))];
        const hoverSummary =
          count === 0
            ? `${dayKey}: 0 commits`
            : `${dayKey}: ${count} commit${count === 1 ? '' : 's'} (${repoNames.slice(0, 2).join(', ')})`;

        cell.addEventListener('mouseenter', () => {
          document.getElementById('heatmap-hover-label').textContent = hoverSummary;
        });

        cell.addEventListener('click', () => {
          state.selectedPulseDay = dayKey;
          renderCommitHeatmap();
          openHeatmapDayDrawer(dayKey, dayCommits);
        });

        grid.appendChild(cell);
      }

      if (state.selectedPulseDay) {
        openHeatmapDayDrawer(state.selectedPulseDay, commitsByDay[state.selectedPulseDay] || []);
      }
    }

    function openHeatmapDayDrawer(dayKey, dayCommits) {
      const drawer = document.getElementById('heatmap-day-drawer');
      const titleEl = document.getElementById('heatmap-day-title');
      const listEl = document.getElementById('heatmap-day-list');

      drawer.classList.remove('hidden');
      titleEl.textContent = `${dayKey} (${dayCommits.length} commit${dayCommits.length === 1 ? '' : 's'})`;

      if (dayCommits.length === 0) {
        listEl.innerHTML = `<div class="text-[10.5px] font-mono text-zinc-500 py-1">No public commits recorded on this date.</div>`;
        return;
      }

      const sorted = [...dayCommits].sort((a, b) => new Date(b.dateIso).getTime() - new Date(a.dateIso).getTime());
      listEl.innerHTML = '';

      sorted.forEach((c) => {
        const row = document.createElement('div');
        row.className = 'p-2 rounded bg-[#111114] border border-[#27272A] space-y-1';
        const shortRepo = c.repoSlug ? c.repoSlug.split('/').pop() : 'repo';

        row.innerHTML = `
          <div class="flex items-center justify-between gap-1 font-mono text-[10px]">
            <span class="px-1.5 py-0.2 rounded bg-white/[0.06] text-zinc-300 truncate max-w-[130px]">${esc(shortRepo)}</span>
            <button
              type="button"
              class="pulse-jump-sha text-[#38BDF8] hover:underline font-bold tabular-nums cursor-pointer shrink-0"
            >
              #${esc(c.sha)} →
            </button>
          </div>
          <div class="text-[11px] text-zinc-200 leading-snug line-clamp-2">${esc(c.headline)}</div>
        `;

        row.querySelector('.pulse-jump-sha').addEventListener('click', async () => {
          if (c.repoSlug && c.repoSlug.toLowerCase() !== state.repoSlug.toLowerCase()) {
            await analyzeGitHubRepository(c.repoSlug, false);
          }
          const found = state.commits.find((item) => item.sha === c.sha || item.fullSha === c.fullSha);
          if (found) {
            state.activeCommitSha = found.sha;
            state.activePatchFileIdx = 0;
            renderPane2();
            renderPane3();
            await fetchCommitPatch(found);
            switchInspectorTab('tab-diff-adr');
            switchMobilePane('pane-inspector');
          } else if (c.htmlUrl) {
            window.open(c.htmlUrl, '_blank', 'noopener,noreferrer');
          }
        });

        listEl.appendChild(row);
      });
    }

    // =========================================================================
    // 7. PANE 2 RENDERER: CENTER COMMIT GRAPH
    // =========================================================================
    function getFilteredCommits() {
      const q = state.searchQuery.trim().toLowerCase();
      return state.commits.filter((c) => {
        if (state.activeFilter === 'ADR' && !c.hasExplicitAdr) return false;
        if (state.activeFilter !== 'All' && state.activeFilter !== 'ADR' && c.category !== state.activeFilter) {
          return false;
        }
        if (q) {
          const hay = `${c.sha} ${c.headline} ${c.author} ${c.category}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    function renderPane2() {
      const branch = (state.repoMeta && state.repoMeta.default_branch) || 'main';
      document.getElementById('pane2-branch-badge').textContent = `⎇ ${branch}`;
      document.getElementById('pane2-commit-count').textContent = `${state.commits.length} commits fetched`;

      const liveUrl = state.customLiveUrl || (state.repoMeta && state.repoMeta.homepage) || '';
      const liveBadge = document.getElementById('pane2-live-badge');
      if (liveUrl) {
        liveBadge.href = liveUrl;
        liveBadge.classList.remove('hidden');
        liveBadge.classList.add('inline-flex');
      } else {
        liveBadge.classList.add('hidden');
        liveBadge.classList.remove('inline-flex');
      }

      const filters = ['All', 'Feature', 'Fix', 'Architecture', 'ADR'];
      const pillsBox = document.getElementById('commit-filter-pills');
      pillsBox.innerHTML = '';

      filters.forEach((f) => {
        const active = state.activeFilter === f;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `h-6 px-2 rounded font-mono text-[10.5px] font-semibold cursor-pointer shrink-0 transition-colors ${
          active
            ? 'bg-[#38BDF8]/15 border border-[#38BDF8]/45 text-[#38BDF8]'
            : 'bg-[#16161A] hover:bg-white/[0.06] border border-[#27272A] text-zinc-400'
        }`;
        btn.textContent = f;
        btn.addEventListener('click', () => {
          state.activeFilter = f;
          renderPane2();
        });
        pillsBox.appendChild(btn);
      });

      const listEl = document.getElementById('commit-timeline-list');
      listEl.innerHTML = '';
      const visibleCommits = getFilteredCommits();

      if (visibleCommits.length === 0) {
        listEl.innerHTML = `<div class="p-4 rounded-xl bg-[#111114] border border-[#27272A] text-xs font-mono text-zinc-400 text-center">No commits match current filter.</div>`;
        return;
      }

      visibleCommits.forEach((c) => {
        const isSelected = c.sha === state.activeCommitSha;
        const vouchKey = `${state.repoSlug}:${c.sha}`;
        const vouchCount = state.vouches[vouchKey] || 0;
        const catColor =
          c.category === 'Architecture'
            ? 'bg-[#38BDF8]/12 text-[#38BDF8] border-[#38BDF8]/30'
            : c.category === 'Fix'
              ? 'bg-[#F43F5E]/12 text-[#F43F5E] border-[#F43F5E]/30'
              : 'bg-[#10B981]/12 text-[#10B981] border-[#10B981]/30';

        const card = document.createElement('div');
        card.className = `relative pl-6 py-2.5 pr-3 rounded-lg border transition-all cursor-pointer ${
          isSelected
            ? 'bg-[#16161A] border-[#38BDF8]/50 border-l-[3px] border-l-[#38BDF8]'
            : 'bg-[#111114] hover:bg-[#16161A]/75 border-[#27272A]'
        }`;

        card.innerHTML = `
          <span class="absolute left-2.5 top-0 bottom-0 w-px bg-[#27272A]" aria-hidden="true"></span>
          <span class="absolute left-[7px] top-4 w-2 h-2 rounded-full ${isSelected ? 'bg-[#38BDF8] ring-4 ring-[#38BDF8]/20' : 'bg-[#10B981]'}"></span>

          <div class="flex items-center justify-between gap-1.5 font-mono text-[10px]">
            <div class="flex items-center gap-1.5">
              <span class="text-[#38BDF8] font-bold tabular-nums">#${esc(c.sha)}</span>
              <span class="px-1.5 py-0.5 rounded border font-semibold ${catColor}">${esc(c.category)}</span>
            </div>
            <span class="text-zinc-500 tabular-nums">${esc(c.relativeTime)}</span>
          </div>

          <div class="text-xs font-semibold text-zinc-100 mt-1 leading-snug">${esc(c.headline)}</div>

          <div class="flex items-center justify-between gap-2 mt-2 font-mono text-[10px] text-zinc-400">
            <span class="truncate">@${esc(c.author)}</span>
            <button
              type="button"
              class="vouch-btn px-2 py-0.5 rounded bg-[#16161A] hover:bg-[#10B981]/15 border border-[#27272A] text-zinc-300 hover:text-[#10B981] tabular-nums cursor-pointer shrink-0"
            >
              + Vouch${vouchCount > 0 ? ` (${vouchCount})` : ''}
            </button>
          </div>
        `;

        card.addEventListener('click', (e) => {
          if (e.target.closest('.vouch-btn')) return;
          state.activeCommitSha = c.sha;
          state.activePatchFileIdx = 0;
          renderPane2();
          renderPane3();
          fetchCommitPatch(c);
          switchMobilePane('pane-inspector');
        });

        card.querySelector('.vouch-btn').addEventListener('click', (e) => {
          e.stopPropagation();
          state.vouches[vouchKey] = (state.vouches[vouchKey] || 0) + 1;
          savePersistedVouches(state.vouches);
          renderPane2();
          showToast(`Vouched commit #${c.sha}`);
        });

        listEl.appendChild(card);
      });
    }

    // =========================================================================
    // 8. PANE 3 RENDERER: 4-TAB INSPECTOR (DIFF/ADR, ARCH MAP, SANDBOX, AI)
    // =========================================================================
    function getActiveCommit() {
      return state.commits.find((c) => c.sha === state.activeCommitSha) || state.commits[0] || null;
    }

    function getCommitAdrFields(commit) {
      if (!commit) {
        return { problem: '', decision: '', delta: '', badge: 'VERIFIED COMMIT' };
      }
      const files = state.patchCache[commit.fullSha];
      const totalAdd = Array.isArray(files) ? files.reduce((s, f) => s + f.additions, 0) : null;
      const totalDel = Array.isArray(files) ? files.reduce((s, f) => s + f.deletions, 0) : null;
      const fileCount = Array.isArray(files) ? files.length : null;

      const measuredImpact =
        fileCount !== null
          ? `${fileCount} file(s) changed (+${totalAdd} additions / -${totalDel} deletions) on ${state.repoSlug}.`
          : `Verified commit #${commit.sha} authored by @${commit.author}.`;

      return {
        problem: `Addressed "${commit.headline}" within ${state.repoSlug}.`,
        decision:
          commit.adrNote ||
          `Implemented ${commit.category.toLowerCase()} update in commit #${commit.sha} to improve repository stability and maintainability.`,
        delta: measuredImpact,
        badge: fileCount !== null ? `VERIFIED • +${totalAdd} / -${totalDel}` : `VERIFIED • ${commit.category.toUpperCase()}`
      };
    }

    function renderPane3() {
      const commit = getActiveCommit();
      if (commit) {
        document.getElementById('insp-sha-badge').textContent = `#${commit.sha}`;
        document.getElementById('insp-cat-badge').textContent = `✓ ${commit.category}`;
        document.getElementById('insp-author-meta').textContent = `@${commit.author} • ${commit.relativeTime}`;
        document.getElementById('insp-commit-title').textContent = commit.headline;
        document.getElementById('insp-github-commit-link').href = commit.htmlUrl;

        const adr = getCommitAdrFields(commit);
        document.getElementById('adr-impact-badge').textContent = adr.badge;
        document.getElementById('adr-problem-text').textContent = adr.problem;
        document.getElementById('adr-decision-text').textContent = adr.decision;
        document.getElementById('adr-delta-text').textContent = adr.delta;

        renderPatchViewer(commit);
      }

      renderArchitectureTab();
      renderSandboxTab();
    }

    function renderPatchViewer(commit) {
      const files = state.patchCache[commit.fullSha];
      const pillsBox = document.getElementById('patch-file-pills');
      const diffBody = document.getElementById('diff-viewer-body');

      if (files === undefined) {
        pillsBox.innerHTML = '';
        return;
      }

      if (!Array.isArray(files) || files.length === 0) {
        pillsBox.innerHTML = '';
        document.getElementById('diff-active-filename').textContent = 'No text diff returned';
        document.getElementById('diff-active-stats').textContent = '+0 / -0';
        diffBody.innerHTML = `<div class="p-6 text-center text-xs font-mono text-zinc-400">GitHub returned no line-by-line text patch for commit #${esc(commit.sha)}.</div>`;
        return;
      }

      const activeFile = files[state.activePatchFileIdx] || files[0];
      document.getElementById('diff-active-filename').textContent = activeFile.filename;
      document.getElementById('diff-active-stats').textContent = `+${activeFile.additions} / -${activeFile.deletions}`;
      document.getElementById('btn-toggle-diff-mode').textContent = state.diffSplitMode ? 'Split View' : 'Unified View';

      pillsBox.innerHTML = files
        .map(
          (f, idx) => `
          <button
            type="button"
            data-file-idx="${idx}"
            class="patch-file-tab px-2.5 py-1 rounded font-mono text-[10.5px] cursor-pointer shrink-0 transition-colors ${
              idx === state.activePatchFileIdx
                ? 'bg-[#38BDF8]/15 border border-[#38BDF8]/40 text-[#38BDF8] font-semibold'
                : 'bg-[#16161A] hover:bg-white/[0.06] border border-[#27272A] text-zinc-400'
            }"
          >
            ${esc(f.filename.split('/').pop())} <span class="text-[#10B981]">+${f.additions}</span>/<span class="text-[#F43F5E]">-${f.deletions}</span>
          </button>
        `
        )
        .join('');

      pillsBox.querySelectorAll('.patch-file-tab').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.activePatchFileIdx = Number(btn.getAttribute('data-file-idx'));
          renderPatchViewer(commit);
        });
      });

      if (state.diffSplitMode) {
        const beforeHtml = (activeFile.beforeOnly.length ? activeFile.beforeOnly : [{ num: '-', text: '// No lines removed in this file' }])
          .map(
            (r) => `
            <div class="diff-del px-2.5 py-0.5 flex items-start gap-2 whitespace-pre">
              <span class="w-7 text-right text-zinc-500 select-none shrink-0 tabular-nums">${esc(r.num)}</span>
              <span class="text-[#F43F5E] select-none shrink-0">-</span>
              <span class="text-rose-200">${esc(r.text)}</span>
            </div>
          `
          )
          .join('');

        const afterHtml = (activeFile.afterOnly.length ? activeFile.afterOnly : [{ num: '-', text: '// No lines added in this file' }])
          .map(
            (r) => `
            <div class="diff-add px-2.5 py-0.5 flex items-start gap-2 whitespace-pre">
              <span class="w-7 text-right text-zinc-500 select-none shrink-0 tabular-nums">${esc(r.num)}</span>
              <span class="text-[#10B981] select-none shrink-0">+</span>
              <span class="text-emerald-200">${esc(r.text)}</span>
            </div>
          `
          )
          .join('');

        diffBody.innerHTML = `
          <div class="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-[#27272A]">
            <div>
              <div class="px-3 py-1.5 bg-[#F43F5E]/8 border-b border-[#27272A] text-[10px] font-semibold text-[#F43F5E]">
                - REMOVED LINES (-${activeFile.deletions})
              </div>
              <div class="p-1.5 space-y-0.5 overflow-x-auto ide-scroll max-h-[380px]">${beforeHtml}</div>
            </div>
            <div>
              <div class="px-3 py-1.5 bg-[#10B981]/8 border-b border-[#27272A] text-[10px] font-semibold text-[#10B981]">
                + ADDED LINES (+${activeFile.additions})
              </div>
              <div class="p-1.5 space-y-0.5 overflow-x-auto ide-scroll max-h-[380px]">${afterHtml}</div>
            </div>
          </div>
        `;
      } else {
        const unifiedHtml = activeFile.parsedRows
          .map((r) => {
            if (r.type === 'hunk') {
              return `<div class="px-3 py-1 bg-[#38BDF8]/10 text-[#38BDF8] text-[11px]">${esc(r.text)}</div>`;
            }
            const cls = r.type === 'del' ? 'diff-del text-rose-200' : r.type === 'add' ? 'diff-add text-emerald-200' : 'diff-ctx text-zinc-300';
            const sign = r.type === 'del' ? '-' : r.type === 'add' ? '+' : ' ';
            const signColor = r.type === 'del' ? 'text-[#F43F5E]' : r.type === 'add' ? 'text-[#10B981]' : 'text-zinc-600';
            return `
              <div class="${cls} px-2.5 py-0.5 flex items-start gap-2 whitespace-pre">
                <span class="w-6 text-right text-zinc-500 select-none shrink-0 tabular-nums">${esc(r.oldNum)}</span>
                <span class="w-6 text-right text-zinc-500 select-none shrink-0 tabular-nums">${esc(r.newNum)}</span>
                <span class="${signColor} select-none shrink-0">${sign}</span>
                <span>${esc(r.text)}</span>
              </div>
            `;
          })
          .join('');

        diffBody.innerHTML = `<div class="p-1.5 space-y-0.5 overflow-x-auto ide-scroll max-h-[400px]">${unifiedHtml}</div>`;
      }
    }

    function renderArchitectureTab() {
      document.getElementById('arch-tree-count').textContent = `${state.treeFiles.length} Repo Files Scanned`;
      const grid = document.getElementById('arch-nodes-grid');
      const detail = document.getElementById('arch-node-detail-card');

      if (!state.archNodes || state.archNodes.length === 0) {
        grid.innerHTML = '';
        detail.innerHTML = `<div class="text-xs font-mono text-zinc-400">Analyze a repository to generate the 4-node file-tree architecture map.</div>`;
        return;
      }

      grid.innerHTML = '';
      state.archNodes.forEach((node, idx) => {
        const active = idx === state.activeArchNodeIdx;
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `text-left p-3 rounded-xl border transition-all cursor-pointer ${
          active
            ? 'bg-[#38BDF8]/12 border-[#38BDF8]/50'
            : 'bg-[#16161A] hover:bg-white/[0.06] border-[#27272A]'
        }`;
        card.innerHTML = `
          <div class="flex items-center justify-between gap-1 font-mono text-[10px]">
            <span class="${active ? 'text-[#38BDF8] font-bold' : 'text-zinc-400'} truncate">${esc(node.stack)}</span>
            <span class="text-[#10B981] shrink-0 tabular-nums">${esc(node.budget)}</span>
          </div>
          <div class="text-xs font-bold text-zinc-100 mt-1">${esc(node.name)}</div>
          <div class="text-[10.5px] font-mono text-zinc-400 mt-1 truncate">${esc((node.detectedFiles && node.detectedFiles[0]) || 'Root entry')}</div>
        `;
        card.addEventListener('click', () => {
          state.activeArchNodeIdx = idx;
          renderArchitectureTab();
        });
        grid.appendChild(card);
      });

      const cur = state.archNodes[state.activeArchNodeIdx] || state.archNodes[0];
      detail.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[#27272A] pb-2">
          <span class="font-mono text-xs font-bold text-[#38BDF8]">${esc(cur.name)}</span>
          <span class="px-2 py-0.5 rounded bg-[#10B981]/12 font-mono text-[10px] font-semibold text-[#10B981]">
            Latency Budget: ${esc(cur.budget)}
          </span>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div class="p-2.5 rounded-lg bg-[#111114] border border-[#27272A]">
            <div class="text-[10px] font-mono text-zinc-400">STACK CHOICE</div>
            <div class="font-semibold text-zinc-100 mt-0.5">${esc(cur.stack)}</div>
          </div>
          <div class="p-2.5 rounded-lg bg-[#111114] border border-[#27272A]">
            <div class="text-[10px] font-mono text-zinc-400">FAILURE FALLBACK</div>
            <div class="font-semibold text-[#10B981] mt-0.5">${esc(cur.fallback)}</div>
          </div>
          <div class="p-2.5 rounded-lg bg-[#111114] border border-[#27272A]">
            <div class="text-[10px] font-mono text-zinc-400">DETECTED FILES</div>
            <div class="font-mono text-[11px] text-[#38BDF8] mt-0.5 break-all">${esc((cur.detectedFiles || []).join(', ') || 'Root entry')}</div>
          </div>
          <div class="p-2.5 rounded-lg bg-[#111114] border border-[#27272A]">
            <div class="text-[10px] font-mono text-zinc-400">TRADE-OFF ANALYSIS</div>
            <div class="text-zinc-300 mt-0.5 leading-relaxed">${esc(cur.tradeoff)}</div>
          </div>
        </div>
      `;
    }

    function renderSandboxTab() {
      const liveUrl = state.customLiveUrl || (state.repoMeta && state.repoMeta.homepage) || '';
      const urlLabel = document.getElementById('sandbox-url-label');
      const openTabBtn = document.getElementById('btn-sandbox-open-tab');
      const emptyBox = document.getElementById('sandbox-empty-state');
      const frameWrap = document.getElementById('sandbox-frame-wrapper');
      const xframeNote = document.getElementById('sandbox-xframe-note');
      const iframe = document.getElementById('sandbox-iframe');

      if (!liveUrl) {
        urlLabel.textContent = 'No Live Demo URL configured';
        openTabBtn.href = state.repoMeta ? state.repoMeta.html_url : '#';
        emptyBox.classList.remove('hidden');
        frameWrap.classList.add('hidden');
        xframeNote.classList.add('hidden');
        return;
      }

      urlLabel.textContent = liveUrl;
      openTabBtn.href = liveUrl;
      emptyBox.classList.add('hidden');
      frameWrap.classList.remove('hidden');
      xframeNote.classList.remove('hidden');

      if (state.activeInspTab === 'tab-live-sandbox' && iframe.src !== liveUrl) {
        iframe.src = liveUrl;
      }

      if (state.sandboxViewport === 'mobile') {
        frameWrap.style.maxWidth = '390px';
        document.getElementById('btn-sandbox-mobile').className =
          'h-7 px-2.5 rounded bg-[#38BDF8]/15 border border-[#38BDF8]/40 font-mono text-[11px] font-semibold text-[#38BDF8] cursor-pointer';
        document.getElementById('btn-sandbox-desktop').className =
          'h-7 px-2.5 rounded bg-[#111114] border border-[#27272A] font-mono text-[11px] font-semibold text-zinc-300 cursor-pointer';
      } else {
        frameWrap.style.maxWidth = '100%';
        document.getElementById('btn-sandbox-desktop').className =
          'h-7 px-2.5 rounded bg-[#38BDF8]/15 border border-[#38BDF8]/40 font-mono text-[11px] font-semibold text-[#38BDF8] cursor-pointer';
        document.getElementById('btn-sandbox-mobile').className =
          'h-7 px-2.5 rounded bg-[#111114] border border-[#27272A] font-mono text-[11px] font-semibold text-zinc-300 cursor-pointer';
      }
    }

    // =========================================================================
    // 9. GROUNDED ASK BUILDER AI (CITES REAL [SHA], FILES & ADRS)
    // =========================================================================
    function initGroundedChat() {
      state.chatHistory = [
        {
          role: 'ai',
          text: `Grounded in ${state.repoSlug} (${state.commits.length} commits, ${state.treeFiles.length} scanned files). Ask any technical question—I cite real [#SHA] hashes, repository files, and ADRs.`
        }
      ];
      renderChatFeed();
    }

    function renderChatFeed() {
      const feed = document.getElementById('ai-chat-feed');
      feed.innerHTML = state.chatHistory
        .map((m) =>
          m.role === 'user'
            ? `<div class="flex justify-end"><div class="max-w-[85%] px-3 py-2 rounded-xl bg-[#38BDF8]/15 border border-[#38BDF8]/35 text-xs text-zinc-100">${esc(m.text)}</div></div>`
            : `<div class="flex justify-start"><div class="max-w-[92%] px-3.5 py-2.5 rounded-xl bg-[#111114] border border-[#27272A] text-xs text-zinc-200 leading-relaxed whitespace-pre-wrap">${esc(m.text)}</div></div>`
        )
        .join('');
      feed.scrollTop = feed.scrollHeight;
    }

    function buildGroundedReply(question) {
      const q = question.toLowerCase();
      const c0 = getActiveCommit() || state.commits[0];
      const langs = Object.entries(state.languages || {});
      const totalBytes = langs.reduce((s, [, b]) => s + b, 0) || 1;
      const langSummary = langs
        .slice(0, 4)
        .map(([l, b]) => `${l} (${((b / totalBytes) * 100).toFixed(1)}%)`)
        .join(', ');

      if (q.includes('language') || q.includes('stack') || q.includes('composition')) {
        return `Tech Stack & Language Composition for ${state.repoSlug}:\n• Detected Languages: ${langSummary || 'Not specified'}.\n• Architecture Pipeline: ${state.archNodes.map((n) => `${n.name} [${n.stack}]`).join(' → ')}.\n• Total Files Indexed: ${state.treeFiles.length}.`;
      }

      if (q.includes('architecture') || q.includes('file') || q.includes('structure')) {
        return `4-Node Architecture Breakdown for ${state.repoSlug}:\n${state.archNodes
          .map((n) => `• ${n.name} (${n.stack}): Key files include ${(n.detectedFiles || []).slice(0, 3).join(', ') || 'root'}.`)
          .join('\n')}`;
      }

      if (q.includes('fix') || q.includes('recent') || q.includes('notable') || q.includes('commit')) {
        const top3 = state.commits
          .slice(0, 3)
          .map((c) => `• [#${c.sha}] (${c.category}) ${c.headline} — @${c.author} (${c.relativeTime})`)
          .join('\n');
        return `Most recent verified commits on ${state.repoSlug}:\n${top3}`;
      }

      if (c0) {
        const adr = getCommitAdrFields(c0);
        return `Active Commit [#${c0.sha}] on ${state.repoSlug}:\n• Headline: ${c0.headline}\n• Decision: ${adr.decision}\n• Measured Impact: ${adr.delta}`;
      }

      return `Repository ${state.repoSlug} has ${state.commits.length} indexed commits and ${state.treeFiles.length} scanned files.`;
    }

    async function handleAiSubmit(question) {
      if (!question.trim() || !state.repoSlug) return;
      state.chatHistory.push({ role: 'user', text: question.trim() });
      renderChatFeed();

      const provider = document.getElementById('byok-provider').value;
      const apiKey = document.getElementById('byok-key-input').value.trim();

      if (provider !== 'grounded' && apiKey) {
        const context = `Repository: ${state.repoSlug}. Description: ${(state.repoMeta && state.repoMeta.description) || ''}. Languages: ${Object.keys(state.languages).join(', ')}. Recent commits: ${state.commits
          .slice(0, 8)
          .map((c) => `[#${c.sha}] ${c.headline}`)
          .join(' ; ')}`;

        try {
          let reply = '';
          if (provider === 'gemini') {
            const res = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [{ parts: [{ text: `Answer concisely citing [#SHA] hashes from this repo context:\n${context}\n\nQuestion: ${question}` }] }]
                })
              }
            );
            const data = await res.json();
            reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          } else if (provider === 'groq') {
            const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${apiKey}`
              },
              body: JSON.stringify({
                model: 'llama-3.3-70b-versatile',
                messages: [
                  { role: 'system', content: `Answer concisely citing [#SHA] hashes from this repo context: ${context}` },
                  { role: 'user', content: question }
                ]
              })
            });
            const data = await res.json();
            reply = data?.choices?.[0]?.message?.content || '';
          }

          if (reply) {
            state.chatHistory.push({ role: 'ai', text: reply });
            renderChatFeed();
            return;
          }
        } catch (e) {
          showToast('BYOK call failed — falling back to Grounded Engine');
        }
      }

      state.chatHistory.push({ role: 'ai', text: buildGroundedReply(question) });
      renderChatFeed();
    }

    // =========================================================================
    // 10. SHARE URLS, MODALS, COMMAND PALETTE & DIRECT OUTREACH WITH FALLBACK
    // =========================================================================
    function getShortShareUrl() {
      const base = window.location.origin + window.location.pathname;
      const q = new URLSearchParams();
      if (state.profileUsername) {
        q.set('user', state.profileUsername);
        if (state.repoSlug) q.set('repo', state.repoSlug);
      } else {
        q.set('repo', state.repoSlug);
      }
      const activeEmail = state.customEmail || state.discoveredEmail;
      if (activeEmail) q.set('email', activeEmail);
      if (state.customLiveUrl) q.set('live', state.customLiveUrl);
      return `${base}?${q.toString()}`;
    }

    function getCompressedShareUrl() {
      const base = window.location.origin + window.location.pathname;
      return `${base}?p=${encodeCompressedDossier()}`;
    }

    function openModal(id) {
      const el = document.getElementById(id);
      if (!el) return;
      if (el.parentElement !== document.body) document.body.appendChild(el);
      el.classList.remove('hidden');
      el.classList.add('flex');
    }

    function closeAllModals() {
      [
        'modal-analyzer',
        'modal-publish',
        'modal-hire',
        'modal-cmd',
        'modal-shortcuts'
      ].forEach((id) => {
        const el = document.getElementById(id);
        if (el) {
          el.classList.add('hidden');
          el.classList.remove('flex');
        }
      });
    }

    function openAnalyzerModal(allowDismiss = false) {
      const closeBtn = document.getElementById('btn-close-analyzer');
      if (allowDismiss && state.repoSlug) {
        closeBtn.classList.remove('hidden');
        closeBtn.classList.add('inline-flex');
      } else {
        closeBtn.classList.add('hidden');
        closeBtn.classList.remove('inline-flex');
      }
      document.getElementById('analyzer-status-box').classList.add('hidden');
      document.getElementById('input-github-pat').value = state.githubToken || '';
      openModal('modal-analyzer');
      setTimeout(() => document.getElementById('input-repo-url').focus(), 40);
    }

    function openCustomizeModal() {
      if (!state.repoSlug) {
        openAnalyzerModal(false);
        return;
      }
      const commit = getActiveCommit();
      const adr = getCommitAdrFields(commit);
      document.getElementById('cust-builder-name').value = state.customBuilderName || '';
      document.getElementById('cust-builder-email').value = state.customEmail || state.discoveredEmail || '';
      document.getElementById('cust-live-url').value = state.customLiveUrl || (state.repoMeta && state.repoMeta.homepage) || '';
      document.getElementById('cust-commit-label').textContent = commit
        ? `Custom ADR Notes for Commit #${commit.sha}`
        : 'Custom ADR Notes';
      document.getElementById('cust-adr-problem').value = adr.problem;
      document.getElementById('cust-adr-decision').value = adr.decision;
      document.getElementById('cust-adr-delta').value = adr.delta;
      openModal('modal-customize');
    }

    function openPublishModal() {
      if (!state.repoSlug) {
        openAnalyzerModal(false);
        return;
      }
      const shortUrl = getShortShareUrl();
      const compUrl = getCompressedShareUrl();
      document.getElementById('share-short-label').textContent = state.profileUsername
        ? `1. ULTRA-SHORT PROFILE & REPO URL (?user=${state.profileUsername})`
        : '1. ULTRA-SHORT LIVE REPO URL (?repo=...)';
      document.getElementById('share-short-url').value = shortUrl;
      document.getElementById('share-compressed-url').value = compUrl;
      document.getElementById('share-compressed-size').textContent = `${compUrl.length} chars`;
      openModal('modal-publish');
    }

    function getActiveRecipientEmail() {
      const manualInput = document.getElementById('hire-manual-recipient');
      const manualVal = manualInput ? manualInput.value.trim() : '';
      return manualVal || state.customEmail || state.discoveredEmail || '';
    }

    function syncHireMailtoLinks() {
      const targetEmail = getActiveRecipientEmail();
      const builderName = state.customBuilderName || (state.repoSlug ? state.repoSlug.split('/')[0] : 'Developer');
      const senderName = document.getElementById('hire-sender-name').value.trim() || 'Recruiter / Collaborator';
      const msg = document.getElementById('hire-message-box').value.trim();

      const subject = `[Proof of Process] ${state.activeInquiryType} — ${state.repoSlug || 'Engineering Inquiry'} (from ${senderName})`;
      const body = [
        `Hi ${builderName},`,
        ``,
        msg || `I reviewed your engineering activity and repository (${state.repoSlug}) on Proof of Process and would love to connect regarding a ${state.activeInquiryType} opportunity.`,
        ``,
        `---`,
        `Verified Dossier: ${window.location.href}`
      ].join('\n');

      const href = `mailto:${encodeURIComponent(targetEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      document.getElementById('hire-mailto-fallback').href = href;
      document.getElementById('hire-mailto-banner-btn').href = href;
    }

    function openCleanHireModal() {
      const builderName = state.customBuilderName || (state.repoSlug ? state.repoSlug.split('/')[0] : 'the Developer');
      const ownerLogin =
        (state.userProfile && state.userProfile.login) ||
        (state.repoMeta && state.repoMeta.owner && state.repoMeta.owner.login) ||
        (state.repoSlug ? state.repoSlug.split('/')[0] : '');

      const discoveredEmail = state.customEmail || state.discoveredEmail;

      document.getElementById('hire-modal-title').textContent = `Contact ${builderName}`;
      document.getElementById('hire-status-banner').classList.add('hidden');

      const badgeEl = document.getElementById('hire-discovery-badge');
      const discoveredRow = document.getElementById('hire-discovered-row');
      const emailValEl = document.getElementById('hire-discovered-email-val');
      const fallbackBox = document.getElementById('hire-private-fallback-box');
      const socialRow = document.getElementById('hire-social-links-row');

      if (discoveredEmail) {
        badgeEl.className = 'px-2 py-0.5 rounded bg-[#10B981]/12 border border-[#10B981]/30 font-mono text-[10px] font-semibold text-[#10B981]';
        badgeEl.textContent = state.discoveredEmailSource || 'Auto-discovered via GitHub';
        discoveredRow.classList.remove('hidden');
        emailValEl.textContent = discoveredEmail;
        fallbackBox.classList.add('hidden');
        document.getElementById('hire-modal-subtitle').textContent =
          `Direct message routed straight to ${builderName}'s discovered email inbox.`;
      } else {
        badgeEl.className = 'px-2 py-0.5 rounded bg-amber-500/12 border border-amber-500/35 font-mono text-[10px] font-semibold text-amber-300';
        badgeEl.textContent = 'Private GitHub Email';
        discoveredRow.classList.add('hidden');
        fallbackBox.classList.remove('hidden');
        document.getElementById('hire-modal-subtitle').textContent =
          `Enter a recipient email manually or connect via ${builderName}'s public GitHub links.`;

        // Render clickable outreach links from GitHub profile
        const user = state.userProfile;
        const links = [];
        if (user && user.blog) {
          const blogUrl = user.blog.startsWith('http') ? user.blog : `https://${user.blog}`;
          links.push(`<a href="${esc(blogUrl)}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-lg bg-[#09090B] hover:border-[#38BDF8]/50 border border-[#27272A] font-mono text-[11px] text-[#38BDF8]">Personal Website / Portfolio ↗</a>`);
        }
        if (user && user.twitter_username) {
          links.push(`<a href="https://x.com/${esc(user.twitter_username)}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-lg bg-[#09090B] hover:border-[#38BDF8]/50 border border-[#27272A] font-mono text-[11px] text-[#38BDF8]">X / Twitter (@${esc(user.twitter_username)}) ↗</a>`);
        }
        if (ownerLogin) {
          links.push(`<a href="https://github.com/${esc(ownerLogin)}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-lg bg-[#09090B] hover:border-[#38BDF8]/50 border border-[#27272A] font-mono text-[11px] text-zinc-200">GitHub Profile (@${esc(ownerLogin)}) ↗</a>`);
        }
        socialRow.innerHTML = links.join('');
      }

      syncHireMailtoLinks();
      openModal('modal-hire');
    }

    async function handleDirectHireSubmit(e) {
      e.preventDefault();
      const name = document.getElementById('hire-sender-name').value.trim();
      const email = document.getElementById('hire-sender-email').value.trim();
      const message = document.getElementById('hire-message-box').value.trim();
      const recipientEmail = getActiveRecipientEmail();

      if (!name || !email || !message) return;
      if (!recipientEmail) {
        showToast('Enter a recipient email or use the public profile links above');
        const manualInp = document.getElementById('hire-manual-recipient');
        if (manualInp) manualInp.focus();
        return;
      }

      syncHireMailtoLinks();
      const btn = document.getElementById('btn-hire-submit');
      btn.disabled = true;
      btn.textContent = 'Sending...';

      let delivered = false;
      try {
        const res = await fetch(`https://formsubmit.co/ajax/${encodeURIComponent(recipientEmail)}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({
            _subject: `[Proof of Process] ${state.activeInquiryType} from ${name} (${state.repoSlug})`,
            _template: 'table',
            _captcha: 'false',
            inquiry_type: state.activeInquiryType,
            sender_name: name,
            sender_email: email,
            repository: state.repoSlug,
            message
          })
        });
        if (res.ok) delivered = true;
      } catch (err) {
        delivered = false;
      }

      const banner = document.getElementById('hire-status-banner');
      const statusMsg = document.getElementById('hire-status-msg');
      statusMsg.textContent = delivered
        ? `✓ Dispatched directly to ${recipientEmail}!`
        : `✓ Inquiry ready! Click "Open in Mail App (mailto:)" to send immediately.`;
      banner.classList.remove('hidden');
      btn.disabled = false;
      btn.textContent = 'Send Direct Message';
      showToast(delivered ? 'Direct message delivered' : 'Ready to open in Mail App');
    }

    function openCommandPalette() {
      openModal('modal-cmd');
      const input = document.getElementById('cmd-input');
      input.value = '';
      renderCommandResults('');
      setTimeout(() => input.focus(), 30);
    }

    function renderCommandResults(query) {
      const q = query.trim().toLowerCase();
      const items = [];

      state.profileRepos.forEach((r) => {
        if (r.full_name.toLowerCase() === state.repoSlug.toLowerCase()) return;
        items.push({
          tag: 'PROJECT',
          title: `Switch to ${r.name}`,
          sub: `${r.language || 'Repo'} • ★ ${r.stargazers_count || 0} • ${r.description || r.full_name}`,
          action: () => analyzeGitHubRepository(r.full_name, false)
        });
      });

      state.commits.forEach((c) => {
        items.push({
          tag: `#${c.sha}`,
          title: c.headline,
          sub: `${c.category} • @${c.author} • ${c.relativeTime}`,
          action: () => {
            state.activeCommitSha = c.sha;
            state.activePatchFileIdx = 0;
            renderPane2();
            renderPane3();
            fetchCommitPatch(c);
            switchInspectorTab('tab-diff-adr');
          }
        });
      });

      state.archNodes.forEach((n, idx) => {
        items.push({
          tag: 'ARCH',
          title: n.name,
          sub: `${n.stack} • ${(n.detectedFiles || []).slice(0, 2).join(', ')}`,
          action: () => {
            state.activeArchNodeIdx = idx;
            switchInspectorTab('tab-arch-map');
            renderArchitectureTab();
          }
        });
      });

      items.push(
        { tag: 'OUTREACH', title: 'Hire / Collab — Contact Candidate', sub: state.customEmail || state.discoveredEmail || 'Open outreach & social links', action: openCleanHireModal },
        { tag: 'SANDBOX', title: 'Open Live App Sandbox', sub: state.customLiveUrl || 'Preview repository deployment', action: () => switchInspectorTab('tab-live-sandbox') },
        { tag: 'AI Q&A', title: 'Ask Builder AI', sub: 'Grounded Q&A citing real commits & files', action: () => switchInspectorTab('tab-ask-ai') }
      );

      if (!state.isVisitorMode) {
        items.push(
          { tag: 'GITHUB', title: 'Change Profile or Repository', sub: 'Inspect another @username or owner/repo', action: () => openAnalyzerModal(true) },
          { tag: 'SHARE', title: 'Share Read-Only Recruiter Link', sub: 'Copy ?user=, ?repo=, or compressed ?p= URL', action: openPublishModal }
        );
      }

      const matches = items.filter((it) => !q || `${it.tag} ${it.title} ${it.sub}`.toLowerCase().includes(q));
      const box = document.getElementById('cmd-results');
      box.innerHTML = '';

      matches.slice(0, 14).forEach((it) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'w-full text-left px-3 py-2 rounded-lg hover:bg-[#16161A] flex items-center justify-between gap-2 cursor-pointer';
        btn.innerHTML = `
          <div class="min-w-0">
            <div class="text-xs font-semibold text-zinc-100 truncate">${esc(it.title)}</div>
            <div class="text-[10px] font-mono text-zinc-400 truncate">${esc(it.sub)}</div>
          </div>
          <span class="px-1.5 py-0.5 rounded bg-[#38BDF8]/12 font-mono text-[10px] text-[#38BDF8] shrink-0">${esc(it.tag)}</span>
        `;
        btn.addEventListener('click', () => {
          closeAllModals();
          it.action();
        });
        box.appendChild(btn);
      });
    }

    // =========================================================================
    // 11. NAVIGATION & FULL RENDER ORCHESTRATION
    // =========================================================================
    function switchMobilePane(paneId) {
      if (window.innerWidth >= 1024) return;
      document.querySelectorAll('.workspace-pane').forEach((pane) => {
        pane.classList.add('hidden');
        pane.classList.remove('flex');
      });
      const target = document.getElementById(paneId);
      if (target) {
        target.classList.remove('hidden');
        target.classList.add('flex');
      }
      document.querySelectorAll('.mobile-pane-btn').forEach((btn) => {
        const active = btn.getAttribute('data-mobile-pane') === paneId;
        btn.className = active
          ? 'mobile-pane-btn flex-1 h-7 rounded text-[11px] font-mono font-semibold bg-[#38BDF8]/15 border border-[#38BDF8]/40 text-[#38BDF8] cursor-pointer'
          : 'mobile-pane-btn flex-1 h-7 rounded text-[11px] font-mono font-semibold bg-[#16161A] border border-[#27272A] text-zinc-400 cursor-pointer';
      });
    }

    function switchInspectorTab(tabId) {
      state.activeInspTab = tabId;
      document.querySelectorAll('.insp-tab-panel').forEach((panel) => {
        panel.classList.toggle('hidden', panel.id !== tabId);
      });
      document.querySelectorAll('.insp-tab-btn').forEach((btn) => {
        const active = btn.getAttribute('data-insp-tab') === tabId;
        btn.className = active
          ? 'insp-tab-btn h-8 px-3 rounded-md bg-[#38BDF8]/15 border border-[#38BDF8]/40 text-[#38BDF8] font-mono text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0'
          : 'insp-tab-btn h-8 px-3 rounded-md bg-[#16161A] hover:bg-white/[0.06] border border-[#27272A] text-zinc-400 font-mono text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0';
      });
      if (tabId === 'tab-live-sandbox') {
        renderSandboxTab();
      }
      if (tabId === 'tab-arch-map' || tabId === 'tab-ask-ai') {
        ensureRepositoryTree().then(() => {
          if (tabId === 'tab-ask-ai') initGroundedChat();
          renderPane3();
        });
      }
    }

    function renderAll() {
      applyModeVisibility();
      renderPane1();
      renderPane2();
      renderPane3();
    }

    // =========================================================================
    // 12. EVENT LISTENERS & GUARDED KEYBOARD SHORTCUTS
    // =========================================================================
    function bindEvents() {
      document.getElementById('btn-brand-reset').addEventListener('click', () => {
        if (state.isVisitorMode) {
          window.location.href = window.location.origin + window.location.pathname;
        } else {
          openAnalyzerModal(Boolean(state.repoSlug));
        }
      });

      document.getElementById('btn-visitor-create-own').addEventListener('click', () => {
        window.history.replaceState({}, '', window.location.origin + window.location.pathname);
        state.isVisitorMode = false;
        applyModeVisibility();
        openAnalyzerModal(Boolean(state.repoSlug));
      });

      document.querySelectorAll('.mobile-pane-btn').forEach((btn) => {
        btn.addEventListener('click', () => switchMobilePane(btn.getAttribute('data-mobile-pane')));
      });

      document.querySelectorAll('.insp-tab-btn').forEach((btn) => {
        btn.addEventListener('click', () => switchInspectorTab(btn.getAttribute('data-insp-tab')));
      });

      // Analyzer Modal
      document.getElementById('btn-switch-repo').addEventListener('click', () => openAnalyzerModal(Boolean(state.repoSlug)));
      document.getElementById('btn-close-analyzer').addEventListener('click', closeAllModals);
      document.getElementById('analyzer-backdrop').addEventListener('click', () => {
        if (state.repoSlug) closeAllModals();
      });

      document.getElementById('input-repo-url').addEventListener('input', (e) => {
        updateInputDetectionBadge(e.target.value);
      });

      document.querySelectorAll('.starter-repo-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          const target = chip.getAttribute('data-starter-target');
          document.getElementById('input-repo-url').value = target;
          updateInputDetectionBadge(target);
          const pat = document.getElementById('input-github-pat').value.trim();
          state.githubToken = pat;
          if (pat) sessionStorage.setItem(PAT_SESSION_KEY, pat);
          else sessionStorage.removeItem(PAT_SESSION_KEY);
          state.customBuilderName = '';
          state.customLiveUrl = '';
          state.customAdrs = {};
          analyzeGitHubInput(target);
        });
      });

      document.getElementById('form-analyze-repo').addEventListener('submit', (e) => {
        e.preventDefault();
        const rawInput = document.getElementById('input-repo-url').value;
        const pat = document.getElementById('input-github-pat').value.trim();
        state.githubToken = pat;
        if (pat) sessionStorage.setItem(PAT_SESSION_KEY, pat);
        else sessionStorage.removeItem(PAT_SESSION_KEY);
        state.customBuilderName = '';
        state.customLiveUrl = '';
        state.customAdrs = {};
        analyzeGitHubInput(rawInput);
      });

      // Pane 1 Repo Filter, Email Pill & Load All @owner
      document.getElementById('pane1-email-pill').addEventListener('click', openCleanHireModal);
      document.getElementById('pane1-repo-search').addEventListener('input', (e) => {
        state.repoFilterQuery = e.target.value;
        renderPane1RepoList();
      });
      document.getElementById('btn-load-all-owner-repos').addEventListener('click', () => {
        const owner =
          (state.repoMeta && state.repoMeta.owner && state.repoMeta.owner.login) ||
          (state.repoSlug ? state.repoSlug.split('/')[0] : '');
        if (owner) {
          analyzeGitHubProfile(owner, state.repoSlug);
        }
      });

      document.getElementById('btn-deep-scan-pulse').addEventListener('click', async () => {
        const owner = state.profileUsername || (state.repoSlug ? state.repoSlug.split('/')[0] : '');
        if (!owner || !state.profileRepos.length) return;
        const button = document.getElementById('btn-deep-scan-pulse');
        button.disabled = true;
        button.textContent = 'Scanning...';
        await enrichCandidateIdentityAndPulse(owner, state.profileRepos, { deepScan: true });
        button.disabled = false;
        button.textContent = 'Deep Scan All Repos';
        renderAll();
        showToast('Deep 112-day repository scan complete');
      });

      // Heatmap Day Drawer Close
      document.getElementById('btn-close-day-drawer').addEventListener('click', () => {
        state.selectedPulseDay = '';
        document.getElementById('heatmap-day-drawer').classList.add('hidden');
        renderCommitHeatmap();
      });

      // Commit Search & Refresh
      document.getElementById('commit-search-input').addEventListener('input', (e) => {
        state.searchQuery = e.target.value;
        renderPane2();
      });
      document.getElementById('btn-refresh-commits').addEventListener('click', async () => {
        if (!state.repoSlug) return;
        await analyzeGitHubRepository(state.repoSlug, false, true);
        const owner = state.profileUsername || state.repoSlug.split('/')[0];
        await enrichCandidateIdentityAndPulse(owner, state.profileRepos.length ? state.profileRepos : [state.repoMeta], { forceRefresh: true });
        renderAll();
      });

      // Share Link Modal
      document.getElementById('btn-open-publish').addEventListener('click', openPublishModal);
      document.getElementById('btn-copy-short-url').addEventListener('click', () => {
        copyToClipboard(document.getElementById('share-short-url').value, 'Copied short shareable URL');
      });
      document.getElementById('btn-copy-compressed-url').addEventListener('click', () => {
        copyToClipboard(document.getElementById('share-compressed-url').value, 'Copied full compressed Dossier URL');
      });

      // Diff Mode Toggle & Copy Patch
      document.getElementById('btn-toggle-diff-mode').addEventListener('click', () => {
        state.diffSplitMode = !state.diffSplitMode;
        const commit = getActiveCommit();
        if (commit) renderPatchViewer(commit);
      });
      document.getElementById('btn-copy-patch').addEventListener('click', () => {
        const commit = getActiveCommit();
        if (!commit) return;
        const files = state.patchCache[commit.fullSha] || [];
        const activeFile = files[state.activePatchFileIdx] || files[0];
        if (activeFile && activeFile.rawPatch) {
          copyToClipboard(activeFile.rawPatch, `Copied patch for ${activeFile.filename}`);
        }
      });

      // Sandbox Controls
      document.getElementById('btn-sandbox-desktop').addEventListener('click', () => {
        state.sandboxViewport = 'desktop';
        renderSandboxTab();
      });
      document.getElementById('btn-sandbox-mobile').addEventListener('click', () => {
        state.sandboxViewport = 'mobile';
        renderSandboxTab();
      });
      document.getElementById('btn-sandbox-reload').addEventListener('click', () => {
        const liveUrl = state.customLiveUrl || (state.repoMeta && state.repoMeta.homepage) || '';
        if (liveUrl) {
          document.getElementById('sandbox-iframe').src = liveUrl;
          showToast('Reloaded Live App Sandbox');
        }
      });
      document.getElementById('form-sandbox-inline-url').addEventListener('submit', (e) => {
        e.preventDefault();
        const val = document.getElementById('input-sandbox-inline-url').value.trim();
        if (val) {
          state.customLiveUrl = val;
          renderPane2();
          renderSandboxTab();
          showToast('Live Demo URL loaded into Sandbox');
        }
      });

      // Ask Builder AI
      document.getElementById('btn-toggle-byok').addEventListener('click', () => {
        document.getElementById('byok-drawer').classList.toggle('hidden');
      });
      document.querySelectorAll('.ai-preset-btn').forEach((btn) => {
        btn.addEventListener('click', () => handleAiSubmit(btn.getAttribute('data-ai-prompt')));
      });
      document.getElementById('ai-chat-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = document.getElementById('ai-chat-input');
        const q = inp.value;
        inp.value = '';
        handleAiSubmit(q);
      });

      // Hire / Collab Modal
      document.getElementById('btn-open-hire').addEventListener('click', openCleanHireModal);
      document.getElementById('btn-copy-candidate-email').addEventListener('click', () => {
        const email = getActiveRecipientEmail();
        if (email) copyToClipboard(email, `Copied ${email}`);
      });

      document.querySelectorAll('.hire-tpl-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const tpl = btn.getAttribute('data-hire-tpl');
          state.activeInquiryType = tpl;
          document.querySelectorAll('.hire-tpl-btn').forEach((b) => {
            const active = b === btn;
            b.className = active
              ? 'hire-tpl-btn px-2.5 py-1 rounded-md bg-[#38BDF8]/15 border border-[#38BDF8]/40 font-mono text-[10.5px] font-semibold text-[#38BDF8] cursor-pointer'
              : 'hire-tpl-btn px-2.5 py-1 rounded-md bg-[#16161A] hover:bg-white/[0.08] border border-[#27272A] font-mono text-[10.5px] text-zinc-200 cursor-pointer';
          });
          const box = document.getElementById('hire-message-box');
          if (tpl === 'Full-Time / Intern') {
            box.value = `Hi! I reviewed your engineering dossier for ${state.repoSlug} and was impressed by your commit history and architecture. Are you open to discussing a Software Engineering / Internship role?`;
          } else if (tpl === 'Freelance / 48h MVP') {
            box.value = `Hi! We are looking for a fast-shipping builder for a 48-hour MVP sprint. After reviewing ${state.repoSlug}, we'd love to discuss scope and availability.`;
          } else {
            box.value = `Hi! I explored ${state.repoSlug} on Proof of Process and would love to collaborate on open-source features or technical architecture.`;
          }
          syncHireMailtoLinks();
        });
      });

      document.getElementById('hire-manual-recipient').addEventListener('input', syncHireMailtoLinks);
      document.getElementById('hire-sender-name').addEventListener('input', syncHireMailtoLinks);
      document.getElementById('hire-message-box').addEventListener('input', syncHireMailtoLinks);
      document.getElementById('form-hire-direct').addEventListener('submit', handleDirectHireSubmit);

      // Command Palette & Shortcuts
      document.getElementById('btn-open-cmd').addEventListener('click', openCommandPalette);
      document.getElementById('cmd-input').addEventListener('input', (e) => renderCommandResults(e.target.value));
      document.getElementById('btn-open-shortcuts').addEventListener('click', () => openModal('modal-shortcuts'));

      document.querySelectorAll('[data-close-modal]').forEach((el) => {
        el.addEventListener('click', closeAllModals);
      });

      // Guarded IDE Keyboard Shortcuts
      document.addEventListener('keydown', (e) => {
        const tag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
        const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select';

        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault();
          openCommandPalette();
          return;
        }

        if (e.key === 'Escape') {
          if (state.repoSlug) closeAllModals();
          return;
        }

        if (isTyping) return;

        if (e.key === '?') {
          e.preventDefault();
          openModal('modal-shortcuts');
        } else if (e.key === '1') {
          switchInspectorTab('tab-diff-adr');
        } else if (e.key === '2') {
          switchInspectorTab('tab-arch-map');
        } else if (e.key === '3') {
          switchInspectorTab('tab-live-sandbox');
        } else if (e.key === '4') {
          switchInspectorTab('tab-ask-ai');
        } else if (e.key.toLowerCase() === 'j' || e.key === 'ArrowDown') {
          const list = getFilteredCommits();
          if (!list.length) return;
          e.preventDefault();
          const idx = list.findIndex((c) => c.sha === state.activeCommitSha);
          const next = list[Math.min(list.length - 1, idx + 1)];
          if (next) {
            state.activeCommitSha = next.sha;
            state.activePatchFileIdx = 0;
            renderPane2();
            renderPane3();
            fetchCommitPatch(next);
          }
        } else if (e.key.toLowerCase() === 'k' || e.key === 'ArrowUp') {
          const list = getFilteredCommits();
          if (!list.length) return;
          e.preventDefault();
          const idx = list.findIndex((c) => c.sha === state.activeCommitSha);
          const prev = list[Math.max(0, idx - 1)];
          if (prev) {
            state.activeCommitSha = prev.sha;
            state.activePatchFileIdx = 0;
            renderPane2();
            renderPane3();
            fetchCommitPatch(prev);
          }
        }
      });
    }

    // =========================================================================
    // 13. BOOTSTRAP
    // =========================================================================
    export function bootLegacy(): void {
      bindEvents();
      applyModeVisibility();

      if (initialPayloadParam) {
        const decoded = decodeCompressedDossier(initialPayloadParam);
        if (decoded && (decoded.u || decoded.r)) {
          state.customEmail = decoded.e || '';
          state.discoveredEmail = decoded.e || '';
          state.discoveredEmailSource = decoded.e ? 'Shared Dossier Link' : '';
          state.customLiveUrl = decoded.l || '';
          state.customBuilderName = decoded.n || '';
          state.customAdrs = decoded.a || {};
          if (decoded.u) {
            analyzeGitHubProfile(decoded.u, decoded.r || '');
          } else {
            analyzeGitHubRepository(decoded.r).then(() => {
              const owner = decoded.r.split('/')[0];
              enrichCandidateIdentityAndPulse(owner, state.repoMeta ? [state.repoMeta] : []).then(renderAll);
            });
          }
          return;
        }
      }

      if (initialUserParam) {
        analyzeGitHubProfile(initialUserParam, initialRepoParam);
        return;
      }

      if (initialRepoParam) {
        analyzeGitHubRepository(initialRepoParam).then(() => {
          const owner = initialRepoParam.split('/')[0];
          enrichCandidateIdentityAndPulse(owner, state.repoMeta ? [state.repoMeta] : []).then(renderAll);
        });
        return;
      }

      openAnalyzerModal(false);
    }

