# Security Policy

This document outlines the security policies, vulnerability reporting procedures, security architecture, and operational practices for the **Siddhant High School** repository.

---

## 1. Supported Components and Versions

The project consists of multiple interconnected modules. Security updates and patches are provided for the current active versions:

| Component | Directory | Active Version | Security Updates |
| :--- | :--- | :--- | :--- |
| **Backend API** | [`server/`](file:///d:/PC-Data/MERN/.Projects/10_Siddhant-High-School/server) | `1.0.0` | Supported |
| **Public Web Portal** | [`client/`](file:///d:/PC-Data/MERN/.Projects/10_Siddhant-High-School/client) | `1.0.0` | Supported |
| **Admin Management Console** | [`admin/`](file:///d:/PC-Data/MERN/.Projects/10_Siddhant-High-School/admin) | `1.0.0` | Supported |
| **Attendance Portal (GAS)** | [`Attendance-System/`](file:///d:/PC-Data/MERN/.Projects/10_Siddhant-High-School/Attendance-System) | Active | Supported |

---

## 2. Reporting a Vulnerability

We prioritize the safety, privacy, and confidentiality of student, parent, and institutional data. If you discover a security vulnerability, we request that you follow responsible disclosure guidelines.

> [!CAUTION]
> **Do not open public GitHub issues or public pull requests for suspected security vulnerabilities.** Disclosing potential exploits publicly puts institutional student records and administration systems at risk.

### Reporting Channels
1. **GitHub Private Vulnerability Reporting (Preferred)**:
   Navigate to the repository's security advisory portal:
   [Report a vulnerability via GitHub Security Advisories](https://github.com/Gautam69-Coder/Siddhant-High-School/security/advisories/new)
2. **Institutional Security Contact**:
   Alternatively, contact the repository maintainers or administrative tech team via email at `security@siddhanthighschool.edu.in` (or the school principal at `principal@siddhanthighschool.edu.in`).

### What to Include in Your Report
To help us triage and remediate the issue promptly, please include:
- **Component & Version**: Identify the affected module (`server`, `client`, `admin`, or `Attendance-System/gas`).
- **Description & Severity**: A concise summary of the issue and potential impact (e.g., unauthorized PII access, privilege escalation, bypass of upload validation).
- **Reproduction Steps**: Step-by-step instructions or a minimal, harmless Proof of Concept (PoC).
- **Remediation Ideas**: Any recommended patches or configurations that mitigate the vulnerability, if known.

### Response & Coordinated Disclosure Timeline
- **Initial Acknowledgment**: Within **48 to 72 hours** of receiving the report.
- **Triage & Assessment**: Confirmation of reproduction and severity ranking within **5 business days**.
- **Fix & Deployment**: Target fix delivery within **14 to 30 days**, depending on the vulnerability severity and complexity.
- **Coordinated Disclosure**: Public disclosure occurs only after a patch is released and deployed.

---

## 3. Implemented Security Controls & Architecture

The application enforces defense-in-depth across the API, administration console, and client interfaces:

### 3.1. Authentication, Sessions & Credentials
- **JSON Web Tokens (JWT)**: Cryptographically signed tokens (`HS256`) stored either in secure `HttpOnly` cookies (`accessToken`) or transmitted via `Authorization: Bearer <token>` headers ([`server/src/middlewares/auth.middleware.js`](file:///d:/PC-Data/MERN/.Projects/10_Siddhant-High-School/server/src/middlewares/auth.middleware.js)).
- **Password Hashing & Policy**: Admin passwords are salted and hashed using `bcryptjs` with 10 salt rounds. A minimum length of **12 characters** is strictly enforced, and UTF-8 byte length is capped at **72 bytes** to prevent silent truncation attacks ([`server/src/utils/adminPasswordPolicy.js`](file:///d:/PC-Data/MERN/.Projects/10_Siddhant-High-School/server/src/utils/adminPasswordPolicy.js)).
- **Account State Verification**: Authentication checks explicitly verify active account status (`is_active: true`) and return generic credential error messages to prevent account enumeration.
- **Admin Seeding**: Initial super administrator provisioning requires environment variables (`INITIAL_ADMIN_EMAIL`, `INITIAL_ADMIN_PASSWORD`, `INITIAL_ADMIN_FULL_NAME`) and does not rely on default hardcoded credentials ([`server/src/scripts/seedAdmin.js`](file:///d:/PC-Data/MERN/.Projects/10_Siddhant-High-School/server/src/scripts/seedAdmin.js)).

### 3.2. Role-Based Access Control (RBAC)
- Fine-grained permission enforcement via the `authorizeRoles(...)` middleware:
  - `SUPER_ADMIN`: Full governance over settings, audit logs, admissions, staff accounts, and CMS content.
  - `ADMISSIONS_OFFICER`: Access restricted to admission review, applicant document verification, and general parent enquiries.
  - `CMS_EDITOR`: Access restricted to news announcements, academic/cultural calendar events, faculty directory, and campus media gallery.
- Route endpoints without public exemptions reject non-authenticated and unauthorized requests with HTTP `401 Unauthorized` or `403 Forbidden`.

### 3.3. Cross-Site Request Forgery (CSRF) Protection
- State-changing administrative operations (`POST`, `PUT`, `PATCH`, `DELETE`) require a valid HMAC-SHA256 double-submit CSRF nonce ([`server/src/middlewares/csrf.middleware.js`](file:///d:/PC-Data/MERN/.Projects/10_Siddhant-High-School/server/src/middlewares/csrf.middleware.js)):
  - Production cookie: `__Host-shs_csrf_nonce` (`HttpOnly`, `Secure`, `SameSite=none`).
  - Development cookie: `shs_csrf_nonce` (`HttpOnly`, `SameSite=lax`).
  - Required request header: `X-CSRF-Token`.
  - Nonce signatures are cryptographically tied to the user's active session token and verified using timing-safe comparisons (`crypto.timingSafeEqual`).
- The admin single-page application automatically negotiates, attaches, and refreshes CSRF tokens via request/response interceptors ([`admin/src/services/api.js`](file:///d:/PC-Data/MERN/.Projects/10_Siddhant-High-School/admin/src/services/api.js)).

### 3.4. Input Validation & Request Hardening
- **Strict Payload Limits**: Request bodies are capped at `16kb` for JSON and URL-encoded forms to guard against memory exhaustion.
- **Payload Schema Validation**: All public endpoints (admissions, enquiries) and authenticated management endpoints validate schemas before hitting database controllers ([`server/src/validations/`](file:///d:/PC-Data/MERN/.Projects/10_Siddhant-High-School/server/src/validations)).
- **Regex Denial of Service (ReDoS) Protection**: Public and administrative search queries escape regex literals via `escapeRegexLiteral` ([`server/src/utils/searchText.js`](file:///d:/PC-Data/MERN/.Projects/10_Siddhant-High-School/server/src/utils/searchText.js)) before constructing MongoDB pattern matches.

### 3.5. File Upload & Document Privacy
- **Private Admission Documents**:
  - Student photos, birth certificates, and academic reports are saved to a protected directory outside the public static path ([`server/src/utils/admissionDocumentStorage.js`](file:///d:/PC-Data/MERN/.Projects/10_Siddhant-High-School/server/src/utils/admissionDocumentStorage.js)).
  - Direct URL access to applicant documents is blocked; documents are served solely through authenticated endpoints with `Content-Security-Policy: default-src 'none'; sandbox` and `Cache-Control: private, no-store`.
  - Allowed document formats (`JPEG`, `PNG`, `PDF`) are validated by inspecting file signatures (magic bytes) up to a `5 MB` limit.
- **Campus Gallery Media**:
  - Images (`JPEG`, `PNG`, `WEBP`) undergo binary header signature checks ([`server/src/middlewares/galleryUpload.middleware.js`](file:///d:/PC-Data/MERN/.Projects/10_Siddhant-High-School/server/src/middlewares/galleryUpload.middleware.js)) before persistence to prevent arbitrary file execution.
  - Upload sizes are capped at `10 MB` per file.

### 3.6. Rate Limiting & Denial of Service Protection
- Applied via `express-rate-limit` using real peer socket addresses:
  - **Login Rate Limiter**: 10 requests per 15-minute window per IP ([`server/src/middlewares/rateLimiter.middleware.js`](file:///d:/PC-Data/MERN/.Projects/10_Siddhant-High-School/server/src/middlewares/rateLimiter.middleware.js)).
  - **Public Admissions**: 10 submissions per 15-minute window per IP.
  - **Public Inquiries**: 20 submissions per 15-minute window per IP.

### 3.7. Attendance System Security (`Attendance-System/gas`)
- The Google Apps Script backend incorporates lock contention safety (`LockService`), role-based email matching against the `Users` tab, and passcode protection:
  - Deployments without active user email capture require a `PRINCIPAL_PIN` (stored in Google Apps Script `ScriptProperties`).
  - School administrators must change the default PIN (`2026`) upon initial setup as documented in [`Attendance-System/gas/README.md`](file:///d:/PC-Data/MERN/.Projects/10_Siddhant-High-School/Attendance-System/gas/README.md).

---

## 4. Operational & Deployment Hardening Checklist

When deploying this project to staging or production, maintainers should ensure the following environment configurations are set:

- [ ] **Secrets Management**:
  - `JWT_SECRET`: Must be a cryptographically strong, randomly generated secret (minimum 32 bytes).
  - `MONGODB_URI`: Use TLS/SSL-enabled connections with authenticated connection strings. Never expose credentials in repository files.
- [ ] **Environment Mode**:
  - Set `NODE_ENV=production` on the server so that cookie flags enforce `Secure`, stack traces are suppressed from error responses, and CSRF protection uses `__Host-` prefixes.
- [ ] **CORS Configuration**:
  - Explicitly define `CORS_ORIGIN` with comma-separated, trusted frontend origins (e.g. `https://siddhant-high-school.pages.dev,https://admin-shs.pages.dev`).
- [ ] **Reverse Proxy & Trust Settings**:
  - If placed behind a reverse proxy (e.g., Nginx, Cloudflare), verify `app.set("trust proxy", 1)` matches the actual hop count so that client IP identification and rate limiters work accurately.
- [ ] **Attendance Passcode Rotation**:
  - Change `DEFAULT_PRINCIPAL_PIN` in Google Apps Script Project Settings (`Script Properties`).

---

## 5. Scope & Exclusions

The following activities and scenarios are out of scope for security bug bounties or coordinated disclosures:
- Attacks requiring physical access to a user's unlocked device or active browser session.
- Volume-based Denial of Service (DoS/DDoS) against hosting providers or cloud endpoints.
- Social engineering, phishing, or physical attacks targeting school staff or students.
- Reports from automated vulnerability scanners that lack demonstration of practical exploitability or impact.
