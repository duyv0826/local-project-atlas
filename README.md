# Local Project Atlas

> Turn your messy local coding playground / `scratch/` folder into an offline visual atlas, health dashboard, unified launcher, and resume-ready portfolio — **zero npm, zero CDN, zero cloud upload**.

把你硬盘里堆满 AI 实验项目、原型与脚本的 `scratch/` / `playground/` 文件夹，一键变成**纯离线可视化项目图鉴 + 工程体检台 + 本地启动台 + 年度作品集 Markdown 生成器**。

## Highlights / 核心亮点

- **Zero Dependencies / 零依赖**：Scanner uses only Python 3 stdlib; dashboard uses pure HTML/CSS/SVG/JS (works straight from `file://`).
- **Read-Only & Safe / 只读零侵入**：Never modifies, moves, or deletes any file in scanned folders.
- **Privacy Mode / 双重隐私脱敏**：Run `scan_projects.py --privacy` on export, or toggle **「隐私脱敏」** in the UI before taking screenshots for social posts.
- **Smart Health Checks / 准确体检**：Checks README, Git, tests (`test_*` / `verify_*`), large files (> 20 MB), and uppercase comment-only `TODO`/`FIXME`/`HACK` (avoids CSS/HTML false positives).
- **Launcher & Portfolio / 启动台 & 作品集**：Detects clickable web entrypoints (`index.html`, `demo/index.html`, workbenches), test commands, latest Git commit, and auto-exports `PORTFOLIO.md`.

## Quick Start / 30 秒上手

```bash
# 1. Scan any folder of projects (read-only)
python scan_projects.py --root /path/to/your/projects --out .

# 2. Optional: export sanitized data safe for sharing screenshots
python scan_projects.py --root /path/to/your/projects --out . --privacy

# 3. Open index.html directly in your browser (no server needed)
```

Optional category overrides: copy `atlas.config.example.json` to `atlas.config.json` and customize `category_overrides` or `ignore_dirs`.

## GitHub Pages Demo Deployment

Push this repo to GitHub and enable **Settings → Pages → GitHub Actions**. The included `.github/workflows/pages.yml` automatically publishes the sanitized sample dashboard.

> ⚠️ **Privacy Warning**: Never commit your real personal `data.json`, `atlas-data.js`, or `PORTFOLIO.md` to a public repo unless you ran `--privacy` and reviewed the output.

## Files

| File | Description |
| :--- | :--- |
| `scan_projects.py` | Read-only Python 3 stdlib scanner & health checker |
| `index.html` / `styles.css` / `app.js` | Offline interactive dashboard |
| `data.json` / `atlas-data.js` | Sample sanitized dataset (8 fictional demo projects) |
| `PORTFOLIO_SAMPLE.md` | Example auto-generated portfolio summary |
| `atlas.config.example.json` | Optional category override config template |

## License

[MIT](./LICENSE)
