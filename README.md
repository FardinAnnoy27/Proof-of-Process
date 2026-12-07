# Proof of Process // Recruiter-First Git IDE

A recruiter-first, 3-pane IDE Git inspector designed to audit real commit history, architectural decisions, and line-by-line code diffs—turning raw GitHub activity into verifiable engineering proof.

**Live Demo:** [proof-of-process-ide.vercel.app](https://proof-of-process-ide.vercel.app)

---

## Key Features

- **3-Pane IDE Interface:** Developer-grade layout featuring a Profile & Repository Explorer (left), Commit Timeline (center), and Code Diff & ADR Inspector (right).
- **16-Week Commit Pulse:** Visual activity heatmap tracking active coding days and recent commit velocity across repositories.
- **Smart Commit Filtering:** Instant filtering by engineering intent (`Feature`, `Fix`, `Architecture`, `ADR`) alongside quick search (`Ctrl+K`).
- **Automated ADR Breakdown:** Structures commit history into **Context / Problem**, **Decision**, and **Trade-off / Impact** cards for rapid technical evaluation.
- **Interactive Diff Viewer:** File-by-file patch inspection with **Split View** and one-click patch copying.
- **Zero-Backend GitHub Integration:** Fetches live public profile, repository, and commit data directly via the GitHub REST API with real-time rate-limit tracking.

---

## Tech Stack

- **Frontend:** React, TypeScript, Vite
- **Styling:** Tailwind CSS
- **Data Source:** GitHub REST API
- **Deployment:** Vercel

---

## Local Setup

```bash
git clone [https://github.com/FardinAnnoy27/Proof-of-Process.git](https://github.com/FardinAnnoy27/Proof-of-Process.git)
cd Proof-of-Process
npm install
npm run dev
```
