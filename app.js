(function () {
  "use strict";

  const CATEGORY_COLORS = {
    "游戏与交互": "#f59e0b",
    "AI 与工程": "#38bdf8",
    "研究与文档": "#a78bfa",
    "创作与视觉": "#f43f5e",
    "缓存与临时": "#64748b",
  };

  const LANG_COLORS = [
    "#38bdf8",
    "#f59e0b",
    "#10b981",
    "#a78bfa",
    "#f43f5e",
    "#fb923c",
  ];

  const state = {
    data: null,
    selectedCategory: "全部",
    selectedDate: null,
    searchQuery: "",
    sortBy: "recent",
    showTemp: true,
    onlyLaunchable: false,
    privacyMode: false,
    catMode: "count", // "count" | "size"
    activeProjectName: null,
  };

  function maskPath(pathStr, projectName) {
    if (!state.privacyMode) return pathStr || "";
    if (projectName) return `~/projects/${projectName}`;
    return "~/projects";
  }

  function maskText(str) {
    if (!state.privacyMode || str === null || str === undefined) return str || "";
    let out = String(str);
    // Windows absolute path (e.g. C:\path\to\project)
    out = out.replace(/[A-Za-z]:\\[^\s"'`）)，,。；;]+/g, "<local-path>");
    // Unix 用户目录路径
    out = out.replace(/\/(?:Users|home)\/[^\s"'`）)，,。；;]+/g, "<local-path>");
    // 作者 / 姓名 / 学号 / 小号 / UID 等隐私字段
    out = out.replace(/作者[：:\s]*[^\s（(，,。；;]+/g, "作者：[已脱敏]");
    out = out.replace(/学号[：:\s]*\d+/g, "学号：[已脱敏]");
    out = out.replace(/uid[：:\s]*\d+/gi, "uid [已脱敏]");
    // 独立 8 位以上长数字 ID
    out = out.replace(/\b\d{8,}\b/g, "[ID]");
    return out;
  }

  function updatePrivacyUI() {
    const btn = document.getElementById("btn-privacy-mode");
    if (btn) {
      btn.textContent = state.privacyMode ? "隐私脱敏：已开启" : "隐私脱敏：关";
      btn.classList.toggle("privacy-on", state.privacyMode);
    }
    document.body.classList.toggle("privacy-active", state.privacyMode);
    const eyebrowSpan = document.querySelector(".eyebrow span:last-child");
    if (eyebrowSpan) {
      eyebrowSpan.textContent = state.privacyMode
        ? "隐私脱敏模式已开启 · 可安心截图分享"
        : "离线只读示例 · 零依赖本地启动台";
    }
  }

  let toastTimer = null;

  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + " MB";
    return (n / (1024 * 1024 * 1024)).toFixed(2) + " GB";
  }

  function formatNumber(num) {
    return (Number(num) || 0).toLocaleString("zh-CN");
  }

  function getCategoryColor(cat) {
    return CATEGORY_COLORS[cat] || "#38bdf8";
  }

  function getHealthMeta(score) {
    if (score === null || score === undefined) {
      return { text: "缓存", cls: "health-na" };
    }
    if (score >= 80) return { text: String(score), cls: "health-good" };
    if (score >= 60) return { text: String(score), cls: "health-mid" };
    return { text: String(score), cls: "health-low" };
  }

  function showToast(message) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove("show");
    }, 2200);
  }

  function copyText(text, successMsg) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard
        .writeText(text)
        .then(() => showToast(successMsg || "已复制到剪贴板"))
        .catch(() => fallbackCopy(text, successMsg));
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    try {
      const ok = document.execCommand("copy");
      showToast(ok ? successMsg || "已复制到剪贴板" : "复制失败，请手动复制");
    } catch (_err) {
      showToast("复制失败，请手动复制");
    } finally {
      document.body.removeChild(ta);
    }
  }

  async function loadData() {
    if (window.SCRATCH_ATLAS_DATA) {
      return window.SCRATCH_ATLAS_DATA;
    }
    const resp = await fetch("./data.json", { cache: "no-store" });
    if (!resp.ok) throw new Error("无法读取 data.json");
    return resp.json();
  }

  function renderHeader() {
    const d = state.data;
    document.getElementById("meta-generated").textContent = d.generated_at || "—";
    const rootEl = document.getElementById("meta-root");
    const shownRoot = maskPath(d.root_path);
    rootEl.textContent = shownRoot || "—";
    rootEl.title = shownRoot || "";

    const monthText = d.activity_month ? d.activity_month.split("-")[1] + " 月" : "本月";
    document.getElementById("activity-title").textContent = monthText + "创作脉搏";
    updatePrivacyUI();
  }

  function renderKPIs() {
    const s = state.data.summary;
    const cards = [
      {
        label: "有效创作项目",
        value: formatNumber(s.active_projects),
        sub: `另含 ${s.temp_projects} 临时目录 · 共 ${s.total_projects}`,
        accent: "var(--amber)",
      },
      {
        label: "累计代码与文档行",
        value: formatNumber(s.total_loc),
        sub: `跨 ${formatNumber(s.total_files)} 个文件（非空行）`,
        accent: "var(--sky)",
      },
      {
        label: "总磁盘占用",
        value: `${(s.total_mb / 1024 >= 1 ? (s.total_mb / 1024).toFixed(2) + " GB" : s.total_mb.toFixed(1) + " MB")}`,
        sub: `有效创作 ${s.active_mb.toFixed(1)} MB`,
        accent: "var(--rose)",
      },
      {
        label: "Git 版本覆盖率",
        value: `${s.git_pct}%`,
        sub: `${s.git_count} / ${s.active_projects} 个有效项目已建仓`,
        accent: "var(--emerald)",
      },
      {
        label: "README 文档覆盖",
        value: `${s.readme_pct}%`,
        sub: `${s.readme_count} / ${s.active_projects} 个含 README`,
        accent: "var(--violet)",
      },
      {
        label: "平均工程健康度",
        value: `${s.avg_health}`,
        sub: `测试覆盖 ${s.test_count} 个 · TODO ${s.total_todos} 处`,
        accent: s.avg_health >= 75 ? "var(--emerald)" : "var(--amber)",
      },
    ];

    document.getElementById("kpi-grid").innerHTML = cards
      .map(
        (c) => `
      <div class="kpi-card" style="--kpi-accent:${c.accent}">
        <div class="kpi-label">${escapeHtml(c.label)}</div>
        <div class="kpi-value">${escapeHtml(c.value)}</div>
        <div class="kpi-sub" title="${escapeHtml(c.sub)}">${escapeHtml(c.sub)}</div>
      </div>`
      )
      .join("");
  }

  function renderActivityChart() {
    const container = document.getElementById("activity-chart");
    const days = state.data.daily_activity || [];
    const clearBtn = document.getElementById("clear-date-filter");
    clearBtn.classList.toggle("hidden", !state.selectedDate);

    if (!days.length) {
      container.innerHTML = `<div class="empty-state">暂无活跃时间轴数据</div>`;
      return;
    }

    const width = 760;
    const height = 220;
    const pad = { top: 20, right: 14, bottom: 34, left: 30 };
    const innerW = width - pad.left - pad.right;
    const innerH = height - pad.top - pad.bottom;
    const maxCount = Math.max(1, ...days.map((d) => d.count));
    const step = innerW / days.length;
    const barW = Math.max(8, step * 0.62);

    const gridLines = [];
    const yTicks = Math.min(4, maxCount);
    for (let i = 0; i <= yTicks; i++) {
      const val = Math.round((maxCount * i) / yTicks);
      const y = pad.top + innerH - (val / maxCount) * innerH;
      gridLines.push(`
        <line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}"
              stroke="rgba(255,255,255,0.06)" stroke-dasharray="${i === 0 ? "none" : "3 4"}" />
        <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="#6e7b8e" font-size="11"
              font-family="var(--font-mono)">${val}</text>
      `);
    }

    const bars = days
      .map((d, idx) => {
        const x = pad.left + idx * step + (step - barW) / 2;
        const h = d.count > 0 ? Math.max(6, (d.count / maxCount) * innerH) : 2;
        const y = pad.top + innerH - h;
        const isSelected = state.selectedDate === d.date;
        const hasActivity = d.count > 0;
        const fill = isSelected
          ? "#f59e0b"
          : hasActivity
          ? "#38bdf8"
          : "rgba(255,255,255,0.08)";
        const opacity = state.selectedDate && !isSelected ? 0.35 : hasActivity ? 0.88 : 0.7;
        const tipProjects = d.projects.length ? d.projects.join("、") : "无项目更新";
        const showLabel = d.day === 1 || d.day % 5 === 0 || d.day === days.length || isSelected;
        return `
          <g class="bar-group" data-date="${escapeHtml(d.date)}" data-count="${d.count}">
            <title>${escapeHtml(d.date)}：${d.count} 个项目活跃 (${escapeHtml(tipProjects)})</title>
            <rect x="${x - 2}" y="${pad.top}" width="${barW + 4}" height="${innerH}" fill="transparent"></rect>
            <rect class="bar-rect" x="${x}" y="${y}" width="${barW}" height="${h}" rx="4"
                  fill="${fill}" opacity="${opacity}"></rect>
            ${
              d.count > 0
                ? `<text x="${x + barW / 2}" y="${y - 5}" text-anchor="middle"
                         fill="${isSelected ? "#fde68a" : "#9aa7b8"}" font-size="10.5"
                         font-family="var(--font-mono)">${d.count}</text>`
                : ""
            }
            ${
              showLabel
                ? `<text x="${x + barW / 2}" y="${height - 12}" text-anchor="middle"
                         fill="${isSelected ? "#f59e0b" : "#6e7b8e"}" font-size="10.5"
                         font-family="var(--font-mono)">${d.day}</text>`
                : ""
            }
          </g>
        `;
      })
      .join("");

    container.innerHTML = `
      <svg class="activity-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="每日活跃项目柱状图">
        ${gridLines.join("")}
        ${bars}
      </svg>
    `;

    container.querySelectorAll(".bar-group").forEach((g) => {
      g.addEventListener("click", () => {
        const date = g.getAttribute("data-date");
        const count = Number(g.getAttribute("data-count") || 0);
        if (!count && state.selectedDate !== date) {
          showToast(`${date} 当天无项目更新`);
          return;
        }
        state.selectedDate = state.selectedDate === date ? null : date;
        renderActivityChart();
        renderProjects();
      });
    });
  }

  function renderCategoryChart() {
    const container = document.getElementById("category-chart");
    const stats = state.data.category_stats || [];
    const isSize = state.catMode === "size";

    const values = stats.map((c) => (isSize ? c.total_bytes : c.count));
    const total = values.reduce((a, b) => a + b, 0) || 1;
    const centerMain = isSize
      ? (state.data.summary.total_mb / 1024 >= 1
          ? `${(state.data.summary.total_mb / 1024).toFixed(2)}G`
          : `${state.data.summary.total_mb.toFixed(0)}M`)
      : String(state.data.summary.total_projects);
    const centerSub = isSize ? "总占用" : "总项目";

    const cx = 84;
    const cy = 84;
    const r = 64;
    const circ = 2 * Math.PI * r;
    let offset = 0;

    const slices = stats
      .map((c) => {
        const val = isSize ? c.total_bytes : c.count;
        const pct = val / total;
        const len = Math.max(pct * circ - 1.5, 0);
        const color = getCategoryColor(c.category);
        const dash = `${len} ${circ - len}`;
        const curOffset = -offset;
        offset += pct * circ;
        return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}"
                        stroke-width="20" stroke-dasharray="${dash}" stroke-dashoffset="${curOffset}"
                        transform="rotate(-90 ${cx} ${cy})" opacity="0.92">
                  <title>${escapeHtml(c.category)}：${isSize ? c.total_mb.toFixed(1) + " MB" : c.count + " 个"} (${(pct * 100).toFixed(1)}%)</title>
                </circle>`;
      })
      .join("");

    const legend = stats
      .map((c) => {
        const val = isSize ? c.total_bytes : c.count;
        const pct = ((val / total) * 100).toFixed(1);
        const color = getCategoryColor(c.category);
        const labelVal = isSize ? `${c.total_mb.toFixed(1)} MB` : `${c.count} 个`;
        return `
          <div class="cat-legend-item" data-cat="${escapeHtml(c.category)}">
            <span class="cat-dot" style="background:${color}"></span>
            <span class="cat-legend-name">${escapeHtml(c.category)}</span>
            <span class="cat-legend-val">${escapeHtml(labelVal)} · ${pct}%</span>
          </div>
        `;
      })
      .join("");

    container.innerHTML = `
      <div class="cat-chart-layout">
        <svg viewBox="0 0 168 168" width="168" height="168" role="img" aria-label="分类环形分布图">
          <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="20"></circle>
          ${slices}
          <text x="${cx}" y="${cy - 2}" text-anchor="middle" fill="#e6edf3" font-size="22"
                font-weight="700" font-family="var(--font-mono)">${escapeHtml(centerMain)}</text>
          <text x="${cx}" y="${cy + 16}" text-anchor="middle" fill="#6e7b8e" font-size="11">${escapeHtml(centerSub)}</text>
        </svg>
        <div class="cat-legend">${legend}</div>
      </div>
    `;

    container.querySelectorAll(".cat-legend-item").forEach((item) => {
      item.addEventListener("click", () => {
        const cat = item.getAttribute("data-cat");
        state.selectedCategory = state.selectedCategory === cat ? "全部" : cat;
        if (state.selectedCategory === "缓存与临时") {
          state.showTemp = true;
          document.getElementById("show-temp-toggle").checked = true;
        }
        renderCategoryPills();
        renderProjects();
      });
    });
  }

  function renderInsights() {
    const ins = state.data.insights || {};
    const topSpace = ins.top_space || [];
    const maxBytes = Math.max(1, ...topSpace.map((x) => x.total_bytes));

    document.getElementById("top-space-list").innerHTML = topSpace
      .map((item) => {
        const w = Math.max(2, (item.total_bytes / maxBytes) * 100);
        const color = getCategoryColor(item.category);
        return `
          <div class="space-row" data-project="${escapeHtml(item.name)}" title="点击查看 ${escapeHtml(item.name)} 详情">
            <div class="space-row-top">
              <span class="space-name">${escapeHtml(item.name)}</span>
              <span class="space-size">${item.total_mb.toFixed(1)} MB (${item.pct}%)</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${w}%;background:${color}"></div>
            </div>
          </div>
        `;
      })
      .join("");

    document.querySelectorAll(".space-row").forEach((row) => {
      row.addEventListener("click", () => openDrawer(row.getAttribute("data-project")));
    });

    const recs = ins.recommendations || [];
    document.getElementById("recommendations-list").innerHTML = recs
      .map(
        (text, idx) => `
        <div class="rec-item">
          <span class="rec-badge">${idx + 1}</span>
          <span>${escapeHtml(text)}</span>
        </div>
      `
      )
      .join("");

    const loose = state.data.loose_files || [];
    const looseBar = document.getElementById("loose-files-bar");
    if (loose.length) {
      const names = loose.map((f) => `${f.name} (${formatBytes(f.bytes)})`).join("、");
      looseBar.textContent = `根目录散落独立文件 (${loose.length})：${names}`;
      looseBar.classList.remove("hidden");
    } else {
      looseBar.classList.add("hidden");
    }
  }

  function renderCategoryPills() {
    const projects = state.data.projects || [];
    const counts = { "全部": projects.length };
    projects.forEach((p) => {
      counts[p.category] = (counts[p.category] || 0) + 1;
    });

    const cats = ["全部", ...(state.data.category_stats || []).map((c) => c.category)];
    const el = document.getElementById("category-pills");
    el.innerHTML = cats
      .map((cat) => {
        const active = state.selectedCategory === cat;
        const dot =
          cat === "全部"
            ? ""
            : `<span style="width:7px;height:7px;border-radius:50%;background:${getCategoryColor(cat)};display:inline-block"></span>`;
        return `
          <button type="button" class="pill-btn ${active ? "active" : ""}" data-cat="${escapeHtml(cat)}">
            ${dot}
            <span>${escapeHtml(cat)}</span>
            <span class="pill-count">${counts[cat] || 0}</span>
          </button>
        `;
      })
      .join("");

    el.querySelectorAll(".pill-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cat = btn.getAttribute("data-cat");
        state.selectedCategory = cat;
        if (cat === "缓存与临时") {
          state.showTemp = true;
          document.getElementById("show-temp-toggle").checked = true;
        }
        renderCategoryPills();
        renderProjects();
      });
    });
  }

  function getFilteredProjects() {
    const q = state.searchQuery.trim().toLowerCase();
    let list = (state.data.projects || []).filter((p) => {
      if (!state.showTemp && p.is_temp_or_cache) return false;
      if (state.onlyLaunchable && !p.launch_href) return false;
      if (state.selectedCategory !== "全部" && p.category !== state.selectedCategory) return false;
      if (state.selectedDate && p.last_modified_date !== state.selectedDate) return false;
      if (q) {
        const langs = (p.languages || []).map((l) => l.name).join(" ");
        const hay = `${p.name} ${p.category} ${p.summary} ${langs}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list = list.slice();
    list.sort((a, b) => {
      switch (state.sortBy) {
        case "size":
          return b.total_bytes - a.total_bytes;
        case "loc":
          return b.loc - a.loc;
        case "files":
          return b.file_count - a.file_count;
        case "health":
          return (b.health_score ?? -1) - (a.health_score ?? -1);
        case "health-asc":
          return (a.health_score ?? 999) - (b.health_score ?? 999);
        case "recent":
        default:
          return b.last_modified.localeCompare(a.last_modified);
      }
    });
    return list;
  }

  function renderProjects() {
    const list = getFilteredProjects();
    const total = (state.data.projects || []).length;
    document.getElementById("result-summary").textContent =
      `当前展示 ${list.length} / ${total} 个项目`;

    const tag = document.getElementById("active-filter-tag");
    if (state.selectedDate) {
      tag.textContent = `日期筛选：${state.selectedDate}`;
      tag.classList.remove("hidden");
    } else {
      tag.classList.add("hidden");
    }

    const grid = document.getElementById("project-grid");
    if (!list.length) {
      grid.innerHTML = `<div class="empty-state">没有匹配当前筛选条件的项目，试试清空搜索词或切换分类。</div>`;
      return;
    }

    grid.innerHTML = list
      .map((p) => {
        const catColor = getCategoryColor(p.category);
        const hMeta = getHealthMeta(p.health_score);
        const langSegments = (p.languages || []).length
          ? p.languages
              .slice(0, 5)
              .map(
                (l, i) =>
                  `<div title="${escapeHtml(l.name)} ${l.pct}%" style="width:${Math.max(l.pct, 3)}%;background:${LANG_COLORS[i % LANG_COLORS.length]}"></div>`
              )
              .join("")
          : `<div style="width:100%;background:rgba(255,255,255,0.06)"></div>`;

        return `
          <article class="project-card" role="button" tabindex="0" data-project="${escapeHtml(p.name)}">
            <div class="card-top">
              <div class="card-title-wrap">
                <span class="cat-badge" style="color:${catColor};background:${catColor}1f;border:1px solid ${catColor}44">
                  ${escapeHtml(p.category)}
                </span>
                <h3 class="card-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</h3>
              </div>
              <span class="health-pill ${hMeta.cls}" title="工程健康度评分">${escapeHtml(hMeta.text)}</span>
            </div>

            <p class="card-summary" title="${escapeHtml(maskText(p.summary))}">${escapeHtml(maskText(p.summary))}</p>

            <div class="lang-bar" aria-label="语言构成">${langSegments}</div>

            <div class="card-metrics">
              <div class="metric-cell">
                <span class="metric-label">体积</span>
                <span class="metric-val">${p.total_mb >= 1 ? p.total_mb.toFixed(1) + " MB" : formatBytes(p.total_bytes)}</span>
              </div>
              <div class="metric-cell">
                <span class="metric-label">文件数</span>
                <span class="metric-val">${formatNumber(p.file_count)}</span>
              </div>
              <div class="metric-cell">
                <span class="metric-label">代码行</span>
                <span class="metric-val">${p.is_temp_or_cache ? "—" : formatNumber(p.loc)}</span>
              </div>
            </div>

            <div class="card-footer">
              <div class="flag-group">
                <span class="flag ${p.has_git ? "on" : ""}">GIT</span>
                <span class="flag ${p.has_readme ? "on" : ""}">README</span>
                <span class="flag ${p.has_tests ? "on" : ""}">TEST</span>
                ${p.todo_count > 0 ? `<span class="flag todo">TODO ${p.todo_count}</span>` : ""}
              </div>
              <div class="card-footer-right">
                ${p.launch_href ? `<a class="launch-link" href="${escapeHtml(p.launch_href)}" target="_blank" rel="noopener" title="打开 ${escapeHtml(p.launch_entry)}">▶ 打开</a>` : ""}
                <span class="card-date">${escapeHtml(p.last_modified_date)}</span>
              </div>
            </div>
          </article>
        `;
      })
      .join("");

    grid.querySelectorAll(".launch-link").forEach((lnk) => {
      lnk.addEventListener("click", (e) => {
        e.stopPropagation();
      });
    });

    grid.querySelectorAll(".project-card").forEach((card) => {
      const name = card.getAttribute("data-project");
      card.addEventListener("click", () => openDrawer(name));
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openDrawer(name);
        }
      });
    });
  }

  function openDrawer(projectName) {
    const p = (state.data.projects || []).find((x) => x.name === projectName);
    if (!p) return;
    state.activeProjectName = p.name;

    const catColor = getCategoryColor(p.category);
    const hMeta = getHealthMeta(p.health_score);
    const displayPath = maskPath(p.path, p.name);
    const vscodeCmd = `code "${displayPath}"`;
    const gitInitCmd = `git -C "${displayPath}" init -b main`;
    const runTestCmd = p.test_cmd ? `cd "${displayPath}"; ${p.test_cmd}` : "";

    document.getElementById("drawer-title").textContent = p.name;
    document.getElementById("drawer-badges").innerHTML = `
      <span class="cat-badge" style="margin:0;color:${catColor};background:${catColor}1f;border:1px solid ${catColor}44">
        ${escapeHtml(p.category)}
      </span>
      <span class="health-pill ${hMeta.cls}">健康度：${escapeHtml(hMeta.text)}</span>
    `;

    const langHtml = (p.languages || []).length
      ? p.languages
          .map(
            (l, i) => `
          <div class="lang-row">
            <span style="display:flex;align-items:center;gap:8px">
              <span style="width:9px;height:9px;border-radius:3px;background:${LANG_COLORS[i % LANG_COLORS.length]}"></span>
              <span>${escapeHtml(l.name)}</span>
              <span style="color:var(--text-dim);font-size:11.5px">(${l.files} 文件)</span>
            </span>
            <span style="font-family:var(--font-mono);color:var(--text-muted)">${formatNumber(l.lines)} 行 · ${l.pct}%</span>
          </div>`
          )
          .join("")
      : `<div class="note-item note-info">${p.is_temp_or_cache ? "缓存/临时目录跳过源码行统计" : "未识别到常见源码或文档后缀"}</div>`;

    const topFilesHtml = (p.top_files || []).length
      ? p.top_files
          .map(
            (f) => `
          <div class="file-row">
            <code title="${escapeHtml(f.path)}">${escapeHtml(f.path)}</code>
            <span style="font-family:var(--font-mono);color:var(--text-muted);white-space:nowrap">${formatBytes(f.bytes)}</span>
          </div>`
          )
          .join("")
      : `<div class="note-item note-info">无文件记录</div>`;

    const notesHtml = (p.health_notes || [])
      .map((n) => `<div class="note-item note-${escapeHtml(n.level)}">${escapeHtml(n.text)}</div>`)
      .join("");

    const todosHtml = (p.todos || []).length
      ? p.todos
          .map(
            (t) => `
          <div class="todo-item">
            <div class="todo-loc">[${escapeHtml(t.tag)}] ${escapeHtml(t.file)}:${t.line}</div>
            <div class="todo-text">${escapeHtml(t.text)}</div>
          </div>`
          )
          .join("")
      : `<div class="note-item note-ok">未检测到 TODO / FIXME / HACK 标记</div>`;

    const entriesHtml = (p.top_entries || [])
      .map(
        (e) => `<span class="entry-tag ${e.type === "dir" ? "is-dir" : ""}">${e.type === "dir" ? "📁 " : ""}${escapeHtml(e.name)}</span>`
      )
      .join("");

    document.getElementById("drawer-body").innerHTML = `
      <section class="drawer-section">
        <h3>项目简介</h3>
        <p class="drawer-summary">${escapeHtml(maskText(p.summary))}</p>
      </section>

      <section class="drawer-section">
        <h3>快捷操作</h3>
        <div class="path-box">${escapeHtml(displayPath)}</div>
        <div class="btn-row">
          ${p.launch_href ? `<a class="action-btn primary" href="${escapeHtml(p.launch_href)}" target="_blank" rel="noopener">▶ 打开 ${escapeHtml(p.launch_entry)}</a>` : ""}
          <button type="button" class="action-btn ${p.launch_href ? "" : "primary"}" id="btn-copy-path">复制项目路径</button>
          <button type="button" class="action-btn" id="btn-copy-code">复制 code 命令</button>
          ${p.test_cmd ? `<button type="button" class="action-btn" id="btn-copy-test">复制验证命令</button>` : ""}
          ${!p.has_git && !p.is_temp_or_cache ? `<button type="button" class="action-btn" id="btn-copy-git">复制 git init 命令</button>` : ""}
        </div>
        ${p.git_last_commit ? `<div class="git-commit-box">最新提交：${escapeHtml(maskText(p.git_last_commit))}</div>` : ""}
      </section>

      <section class="drawer-section">
        <h3>核心指标</h3>
        <div class="kv-grid">
          <div class="kv-card"><span>磁盘体积</span><strong>${p.total_mb.toFixed(2)} MB</strong></div>
          <div class="kv-card"><span>文件 / 子目录</span><strong>${formatNumber(p.file_count)} / ${formatNumber(p.dir_count)}</strong></div>
          <div class="kv-card"><span>非空代码/文档行</span><strong>${p.is_temp_or_cache ? "—" : formatNumber(p.loc)}</strong></div>
          <div class="kv-card"><span>最近修改时间</span><strong>${escapeHtml(p.last_modified.replace("T", " "))}</strong></div>
        </div>
      </section>

      <section class="drawer-section">
        <h3>体检检查明细</h3>
        <div class="note-list">${notesHtml}</div>
      </section>

      <section class="drawer-section">
        <h3>语言构成 Top 6</h3>
        <div class="lang-list">${langHtml}</div>
      </section>

      <section class="drawer-section">
        <h3>体积最大文件 Top 5</h3>
        <div class="file-list">${topFilesHtml}</div>
      </section>

      <section class="drawer-section">
        <h3>顶层结构快照</h3>
        <div class="entries-wrap">${entriesHtml || `<span class="entry-tag">空目录</span>`}</div>
      </section>

      ${
        p.is_temp_or_cache
          ? ""
          : `<section class="drawer-section">
               <h3>TODO / FIXME 摘录 ${p.todo_count > 10 ? `(共 ${p.todo_count} 条，展示前 10 条)` : `(${p.todo_count})`}</h3>
               <div class="todo-list">${todosHtml}</div>
             </section>`
      }
    `;

    document.getElementById("btn-copy-path").addEventListener("click", () => {
      copyText(p.path, "已复制项目绝对路径");
    });
    document.getElementById("btn-copy-code").addEventListener("click", () => {
      copyText(vscodeCmd, `已复制：${vscodeCmd}`);
    });
    const testBtn = document.getElementById("btn-copy-test");
    if (testBtn && runTestCmd) {
      testBtn.addEventListener("click", () => {
        copyText(runTestCmd, "已复制验证命令");
      });
    }
    const gitBtn = document.getElementById("btn-copy-git");
    if (gitBtn) {
      gitBtn.addEventListener("click", () => {
        copyText(gitInitCmd, "已复制 git init 命令");
      });
    }

    const backdrop = document.getElementById("drawer-backdrop");
    const drawer = document.getElementById("detail-drawer");
    backdrop.classList.add("open");
    drawer.classList.add("open");
    backdrop.setAttribute("aria-hidden", "false");
    drawer.setAttribute("aria-hidden", "false");
  }

  function closeDrawer() {
    state.activeProjectName = null;
    const backdrop = document.getElementById("drawer-backdrop");
    const drawer = document.getElementById("detail-drawer");
    backdrop.classList.remove("open");
    drawer.classList.remove("open");
    backdrop.setAttribute("aria-hidden", "true");
    drawer.setAttribute("aria-hidden", "true");
  }

  function buildPortfolioMarkdown() {
    const d = state.data;
    const s = d.summary;
    const lines = [
      "# Local Project Portfolio",
      "",
      `> 生成时间：${d.generated_at} ｜ 有效项目 ${s.active_projects} 个 ｜ ${formatNumber(s.total_loc)} 行源码与文档 ｜ 可打开入口 ${s.launchable_count || 0} 个`,
      "",
    ];
    ["游戏与交互", "AI 与工程", "研究与文档", "创作与视觉"].forEach((cat) => {
      const items = (d.projects || []).filter((p) => p.category === cat && !p.is_temp_or_cache);
      if (!items.length) return;
      lines.push(`## ${cat}（${items.length} 项）`);
      lines.push("");
      items.forEach((p) => {
        const lang = (p.languages && p.languages[0] && p.languages[0].name) || "综合资产";
        const tags = [lang, `${formatNumber(p.loc)} 行`, `${p.total_mb.toFixed(1)} MB`, p.last_modified_date];
        if (p.launch_entry) tags.push(`入口: \`${p.launch_entry}\``);
        if (p.has_tests) tags.push("含测试");
        lines.push(`- **\`${p.name}\`**（${tags.join(" · ")}）：${maskText(p.summary)}`);
      });
      lines.push("");
    });
    return lines.join("\n").trim() + "\n";
  }

  function bindEvents() {
    document.getElementById("btn-privacy-mode").addEventListener("click", () => {
      state.privacyMode = !state.privacyMode;
      renderHeader();
      renderProjects();
      if (state.activeProjectName) {
        openDrawer(state.activeProjectName);
      }
      showToast(state.privacyMode ? "已开启隐私脱敏模式（路径/姓名/UID 已遮罩）" : "已关闭隐私脱敏模式");
    });

    document.getElementById("btn-copy-portfolio").addEventListener("click", () => {
      copyText(buildPortfolioMarkdown(), "已复制作品集 Markdown");
    });

    document.getElementById("search-input").addEventListener("input", (e) => {
      state.searchQuery = e.target.value || "";
      renderProjects();
    });

    document.getElementById("sort-select").addEventListener("change", (e) => {
      state.sortBy = e.target.value;
      renderProjects();
    });

    document.getElementById("only-launchable-toggle").addEventListener("change", (e) => {
      state.onlyLaunchable = e.target.checked;
      renderProjects();
    });

    document.getElementById("show-temp-toggle").addEventListener("change", (e) => {
      state.showTemp = e.target.checked;
      renderProjects();
    });

    document.getElementById("clear-date-filter").addEventListener("click", () => {
      state.selectedDate = null;
      renderActivityChart();
      renderProjects();
    });

    document.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.catMode = btn.getAttribute("data-cat-mode") || "count";
        renderCategoryChart();
      });
    });

    document.getElementById("drawer-close").addEventListener("click", closeDrawer);
    document.getElementById("drawer-backdrop").addEventListener("click", closeDrawer);

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && state.activeProjectName) {
        closeDrawer();
      }
    });
  }

  async function init() {
    try {
      state.data = await loadData();
      renderHeader();
      renderKPIs();
      renderActivityChart();
      renderCategoryChart();
      renderInsights();
      renderCategoryPills();
      renderProjects();
      bindEvents();
    } catch (err) {
      document.getElementById("project-grid").innerHTML = `
        <div class="empty-state">
          加载看板数据失败：${escapeHtml(err && err.message ? err.message : String(err))}<br />
          请先运行 <code>python scan_scratch.py</code> 生成 <code>atlas-data.js</code> 与 <code>data.json</code>。
        </div>`;
    }
  }

  init();
})();
