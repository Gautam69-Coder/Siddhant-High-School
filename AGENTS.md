# Siddhant High School — Agent Guide

Repository guide for AI coding agents working across the **Siddhant High School** platform (`client/`, `admin/`, `server/`, and `Attendance-System/`).

## Repository Map

| Subproject | Purpose | Stack & Module Format | Default Port |
| :--- | :--- | :--- | :--- |
| `client/` | Public school website | React 19, Vite 8, Tailwind CSS v4 (`@tailwindcss/vite`), Framer Motion, Axios (ESM) | `5173` (`strictPort`) |
| `admin/` | Admin OS & CMS console | React 18, Vite 5, Tailwind CSS v3, Redux Toolkit, React Router v6, Lucide, Axios (ESM) | `5174` (`strictPort`) |
| `server/` | REST API & media/document backend | Node.js, Express 5, Mongoose 9 (MongoDB), Multer, JWT + HMAC CSRF (CommonJS) | `5000` |
| `Attendance-System/` | Standalone attendance UI + GAS backend | Static HTML/CSS/JS + Google Apps Script (`gas/Code.gs`, V8, `Asia/Kolkata`) | — |

## Toolchains & Commands

`client/.mise.toml` specifies `node = "22"` and `pnpm = "10.34.3"`. Lockfiles exist for both `pnpm` and `npm` in `client/` and `admin/`; `server/` uses `npm`.

### `client/`
- `pnpm dev` / `npm run dev` — Start Vite dev server on port `5173`
- `pnpm build` — Production build (`vite build`)
- `pnpm preview` — Preview production build
- `pnpm format` — Format code with `oxfmt`

### `admin/`
- `pnpm dev` / `npm run dev` — Start Vite dev server on port `5174`
- `pnpm build` — Production build (`vite build`)
- `pnpm lint` — Run ESLint (`eslint .`, configured in `admin/eslint.config.js`)
- `pnpm preview` — Preview production build
- `node --test test/csrfRetry.test.js` — Run CSRF retry unit tests (Node built-in test runner)

### `server/`
- `npm run dev` — Start API with `nodemon src/index.js`
- `npm start` — Start API with `node src/index.js`
- `npm run seed` — Run `src/scripts/seedAdmin.js` to provision the initial `SUPER_ADMIN`
- `node --test test/*.test.js` — Run backend security, CSRF, validation, and media tests (Node built-in test runner)

## Subproject Architecture & Conventions

### `client/` (Public Website)
- **Entry & Routing**: `src/main.jsx` -> `src/App.jsx`. Uses a custom client-side router (`src/routing/NavigationContext.jsx`, `src/routing/useClientNavigation.js`, `src/data/navigation.js`), not `react-router-dom`.
- **Feature & Data Layout**: Page views live in `src/features/<page>/`; static content/images/age criteria live in `src/data/`; API modules live in `src/services/`.
- **Styling**: Tailwind CSS v4 via `@tailwindcss/vite` (`@import 'tailwindcss';` in `src/index.css`). Keep global resets/element defaults inside `@layer base { ... }`.
- **Path Alias & Env**: `@` resolves to `client/src`. Uses `VITE_API_URL` and `VITE_SERVER_URL` (defaulting to `http://localhost:5000/api/v1` and `http://localhost:5000`).
- **Local Rule File**: `client/AGENTS.md` (and `client/CLAUDE.md`) also exist inside `client/`.

### `admin/` (Admin Console)
- **Entry & Routing**: `src/routes.jsx` uses React Router v6 (`createBrowserRouter`) with lazy-loaded pages under `src/pages/admin/` and route guard `src/features/admin/auth/ProtectedAdminRoute.jsx`.
- **State & Features**: Redux Toolkit store in `src/store/index.js` (`auth`, `ui`, `cms` slices); domain modules live under `src/features/admin/`.
- **Styling**: Tailwind CSS v3 (`admin/tailwind.config.js`) with semantic tokens (`canvas`, `surface`, `brand`, `accent`, `border`, `text`) and `Plus Jakarta Sans` / `Playfair Display` / `JetBrains Mono` fonts.
- **Auth & API**: `src/services/api.js` reads `shs_admin_token` from `localStorage`, sends `withCredentials: true` and `Authorization: Bearer ...`, fetches `/auth/csrf` for state-changing requests (excluding `/auth/login`), attaches `X-CSRF-Token`, and retries once on CSRF `403` via `src/services/csrfRetry.js`.
- **Path Alias & Env**: `@` resolves to `admin/src`. Uses `VITE_API_URL`, `VITE_SERVER_URL`, and `VITE_PUBLIC_SITE_URL`.

### `server/` (Express + MongoDB API)
- **Mount & Health**: `src/index.js` connects to MongoDB and starts `src/app.js`. Health endpoint is `GET /api/v1/health`. Routes mount under `/api/v1` via `src/routes/index.js` (`/auth`, `/admissions`, `/enquiries`, `/faculty`, `/calendar-events`, `/news-announcements` with `/news` alias, `/gallery`, `/settings`).
- **CORS & Payloads**: `src/app.js` allows `http://localhost:5173`, `http://localhost:5174`, production Cloudflare Pages origins, and `CORS_ORIGIN`. JSON and URL-encoded body limits are `16kb`.
- **Auth, RBAC & CSRF**:
  - `src/middlewares/auth.middleware.js` (`verifyJWT`, `optionalVerifyJWT`, `authorizeRoles`) accepts `accessToken` / `shs_admin_token` cookies or `Authorization: Bearer` headers.
  - `src/middlewares/csrf.middleware.js` enforces HMAC-SHA256 double-submit CSRF tokens (`__Host-shs_csrf_nonce` in production, `shs_csrf_nonce` in dev) for cookie-authenticated sessions.
  - Canonical roles (`SUPER_ADMIN`, `ADMISSIONS_OFFICER`, `CMS_EDITOR`) and shared domain enums live in `src/constants/enums.js` (`src/constants/roles.js` is currently empty).
- **Password Policy & Seeding**: `src/utils/adminPasswordPolicy.js` requires `>= 12` characters and `<= 72` UTF-8 bytes (to avoid `bcryptjs` truncation). Never hardcode or commit admin credentials; provision via `INITIAL_ADMIN_EMAIL`, `INITIAL_ADMIN_PASSWORD`, and `INITIAL_ADMIN_FULL_NAME` when running `npm run seed`.
- **Media & Private Files**: Public gallery images are served from `/uploads/gallery` with a MongoDB binary fallback (`GalleryMedia.image_data`) in `src/app.js`. Admission documents are private and must never be exposed statically.

### `Attendance-System/`
- Contains a standalone HTML/CSS/JS attendance prototype at `Attendance-System/` (`index.html`, `script.js`, `style.css`) and a Google Apps Script web app in `Attendance-System/gas/` (`Code.gs`, `index.html`, `style.html`, `script.html`, `appsscript.json`).
- The GAS backend uses `Asia/Kolkata`, V8 runtime, and Google Sheets tabs (`Students`, `Users`, `Daily_Summary`, and `Att_<Class><Division>`), with principal PIN stored in Script Properties (`PRINCIPAL_PIN`).

## Cross-Cutting Rules for Agents

1. **Respect subproject boundaries**: Do not mix ESM (`client/`, `admin/`) with CommonJS (`server/`), and do not mix Tailwind v4 (`client/`) syntax with Tailwind v3 (`admin/`) config/classes.
2. **Keep shared enums & validations aligned**: Before changing admission statuses, enquiry categories, news/event/gallery categories, faculty departments, or `CLASS_AGE_CRITERIA`, check `server/src/constants/enums.js`, `server/src/validations/*.validation.js`, and matching frontend definitions (e.g., `client/src/data/admission.js`, `admin/src/features/admin/`).
3. **Preserve security invariants**: Keep CSRF checks, `verifyJWT`/`authorizeRoles` guards, `16kb` body limits, private admission document handling, and password byte-length validation intact.
4. **Never commit secrets or local artifacts**: Do not commit `.env`, credentials, or uploaded test files.
5. **Verify in scope**: After editing a subproject, run its relevant checks (`node --test` for `server/` or `admin/`, `pnpm lint` / `pnpm build` for `admin/`, `pnpm build` for `client/`).
