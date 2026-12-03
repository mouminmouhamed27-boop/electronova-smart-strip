<div align="center">

# ⚡ ElectroNova — IoT Smart Power Strip Platform
### النظام المتكامل للمشترك الكهربائي الذكي — جامعة الأزهر (كلية الهندسة)

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.0-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-4.21-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![ESP32](https://img.shields.io/badge/ESP32-WSS%20Port%20443-E7352C?style=for-the-badge&logo=espressif&logoColor=white)](#)
[![Google Home & Alexa](https://img.shields.io/badge/Assistants-Google%20%26%20Alexa%20Direct-4285F4?style=for-the-badge&logo=google-assistant&logoColor=white)](#-روابط-الإنتاج-والمساعدات-الذكية)
[![Voice AI](https://img.shields.io/badge/Voice%20AI-Gemini%20%2B%20Instant%20NLP-8E75B2?style=for-the-badge&logo=google-gemini&logoColor=white)](#-هيكل-المشروع)
[![License: MIT](https://img.shields.io/badge/License-MIT-22d3ee?style=for-the-badge)](./package.json)

**Full-Stack IoT Smart Power Strip** combining **Node.js + Express**, **EMQX Cloud SSL**, a **Port-443 ESP32 WebSocket Gateway (`/ws/device`)**, **4× ACS712 + DS18B20 Hardware Safety Engine**, **OAuth 2.0 Direct Google Assistant & Amazon Alexa Webhooks**, **Gemini Conversational Voice AI + Dual-Language NLP Fallback**, and a **Modular Vanilla ES Dashboard**.

[Live Deployment](https://electronova-smart-strip.up.railway.app/) · [Swagger API Docs](https://electronova-smart-strip.up.railway.app/api-docs) · [Health Status](https://electronova-smart-strip.up.railway.app/health) · [Direct Assistants Guide](./docs/DIRECT_ASSISTANTS_GUIDE.md)

</div>

---

## 📑 Table of Contents

- **Part I — Production Platform & Developer Guide**
  - [📁 هيكل المشروع (Project Structure)](#-هيكل-المشروع-project-structure)
  - [🌐 روابط الإنتاج والمساعدات الذكية](#-روابط-الإنتاج-والمساعدات-الذكية)
  - [🚀 التشغيل محلياً والمحاكي (Quickstart)](#-التشغيل-محلياً-والمحاكي-quickstart)
  - [🧪 تشغيل الاختبارات (Testing)](#-تشغيل-الاختبارات-testing)
  - [🔌 إضافة Transport جديد](#-إضافة-transport-جديد)
  - [📡 بروتوكول الاتصال الموحد وقواعد الأمان](#-بروتوكول-الاتصال-الموحد-وقواعد-الأمان)
- **Part II — ElectroNova SDLC Planning Phase (Complete Engineering Specification)**
  - [1. 🎯 Project Vision & Objectives](#1--project-vision--objectives)
  - [2. 🏛️ System Architecture Overview](#2-%EF%B8%8F-system-architecture-overview)
  - [3. 📊 Current State Analysis (As-Is & Evolution)](#3--current-state-analysis-as-is)
  - [4. 🎯 Requirements Specification (FR & NFR)](#4--requirements-specification-to-be)
  - [5. 🏗️ Proposed Backend Architecture & ERD](#5-%EF%B8%8F-proposed-backend-architecture)
  - [6. 🔐 Security Architecture](#6--security-architecture)
  - [7. 📱 Frontend Refactoring Plan](#7--frontend-refactoring-plan)
  - [8. 📅 Implementation Roadmap & Team Assignment](#8--implementation-roadmap)
  - [9. 🧪 Quality Assurance Strategy](#9--quality-assurance-strategy)
  - [10. 🚀 Deployment Architecture](#10--deployment-architecture)
  - [11. 📏 Risk Assessment](#11--risk-assessment)
  - [12. 📋 Deliverables Checklist](#12--deliverables-checklist)
  - [13. 💰 Infrastructure Cost Estimate](#13--infrastructure-cost-estimate-monthly)

---

# Part I — Production Platform & Developer Guide

## 📁 هيكل المشروع (Project Structure)

```text
electronova-smart-power-strip/
├─ src/
│  ├─ app.js                       # Express app (/oauth mounted before static & SPA fallback)
│  ├─ server.js                    # HTTP + WebSocket upgrades (/ws/telemetry & /ws/device)
│  ├─ config/index.js              # Environment config (MQTT, Gemini, OAuth2, Alexa, Tariff)
│  ├─ controllers/                 # Auth, Outlets, Telemetry, Schedules, Safety, Voice, Assistants
│  ├─ middlewares/                 # JWT auth guard & centralized error handler
│  ├─ routes/                      # REST API (/api/*) & OAuth 2.0 (/oauth/authorize, /oauth/token)
│  ├─ services/
│  │  ├─ deviceGateway.js          # Secure Port-443 WSS gateway for ESP32 (/ws/device)
│  │  ├─ mqttService.js            # EMQX SSL broker + unified command router + safety checks
│  │  ├─ safetyService.js          # >65°C thermal lock, >10A per-outlet, >16A priority shedding
│  │  ├─ voiceService.js           # Gemini Voice AI + zero-latency Arabic/English NLP fallback
│  │  ├─ assistantOAuthService.js  # Built-in OAuth 2.0 server (zero third-party hops)
│  │  ├─ assistantWebhookService.js# Google Smart Home SYNC/QUERY/EXECUTE & Alexa v3/Custom Skill
│  │  ├─ smartnestBridgeService.js # Optional Smartnest cloud bridge
│  │  └─ storageService.js         # State persistence, telemetry normalization & event logs
│  └─ docs/swagger.json            # OpenAPI / Swagger interactive specification
├─ public/                         # Modular Static Frontend (zero build step)
│  ├─ index.html                   # RTL Arabic Dashboard + Voice Dock + Settings
│  ├─ css/                         # tokens.css, base.css, components.css
│  └─ js/                          # core/, transport/ (backend, mock, mqtt, ws), voice/, ui/
├─ scripts/
│  └─ esp32_sim.js                 # Interactive terminal ESP32 hardware simulator (WSS/WS)
├─ tests/
│  ├─ parser.test.mjs              # Voice parser & safety rule tests
│  ├─ unified_system.test.mjs      # /ws/device + 4x ACS712 + Safety + Smartnest E2E test
│  └─ assistants_and_voice.test.mjs# Gemini Voice + instant fallback + OAuth2 + Google/Alexa tests
├─ docs/                           # SDLC planning, API specs, direct assistant setup guide
├─ railway.json / nixpacks.toml    # Railway production deployment config (Node.js 22)
└─ package.json
```

---

## 🌐 روابط الإنتاج والمساعدات الذكية

| الخدمة / المسار | الرابط / Endpoint | الوظيفة |
|---|---|---|
| **Web Dashboard** | `https://electronova-smart-strip.up.railway.app/` | لوحة التحكم المباشرة والمحادثة الصوتية |
| **Health Check** | `GET /health` | حالة السيرفر، اتصال ESP32 (`ws`/`mqtt`/`offline`)، وحالة محرك الصوت |
| **Swagger Docs** | `GET /api-docs` | توثيق تفاعلي لجميع نقاط النهاية |
| **ESP32 Device WSS** | `WSS /ws/device?deviceId=EN_SIM1` | اتصال ESP32 المشفّر عبر المنفذ `443` |
| **Live App Stream** | `WSS /ws/telemetry` | بث حي للقراءات والأحداث للمتصفح وتطبيق الموبايل |
| **OAuth Authorize / Token** | `/oauth/authorize` · `/oauth/token` | ربط الحساب المباشر OAuth 2.0 مع Google Home و Alexa |
| **Google Fulfillment** | `POST /api/assistants/google` | استقبال `SYNC / QUERY / EXECUTE / DISCONNECT` من Google |
| **Alexa Fulfillment** | `POST /api/assistants/alexa` | دعم Alexa Custom Skill (HTTPS) و Smart Home v3 |
| **Voice AI Endpoints** | `POST /api/voice/command` · `/converse` | التحكم الصوتي (Gemini + محلل محلي فوري بدون تأخير) |

> [!NOTE]
> تفاصيل إعداد **Google Home Developer Console** و **Amazon Alexa Developer Console** خطوة بخطوة موجودة في [docs/DIRECT_ASSISTANTS_GUIDE.md](./docs/DIRECT_ASSISTANTS_GUIDE.md).

---

## 🚀 التشغيل محلياً والمحاكي (Quickstart)

### 1) تشغيل Full-Stack (Backend + Frontend معاً):
```bash
npm install
npm start
```
- الداشبورد: `http://localhost:5000/`
- محاكي الواجهة بدون ESP32 أو Backend: `http://localhost:5000/?mock=1`
- توثيق API التفاعلي (Swagger): `http://localhost:5000/api-docs`

### 2) تشغيل محاكي ESP32 من الطرفية (`npm run sim`):
يتصل مباشرة بالسيرفر الحي على Railway (أو محلياً مع `--local`) عبر `/ws/device` لتجربة الأوامر من الداشبورد و Google Assistant و Alexa فوراً:
```bash
npm run sim
# أو ضد السيرفر المحلي:
node scripts/esp32_sim.js --local
```
أوامر متاحة داخل المحاكي: `on 1..4` · `off 1..4` · `all on/off` · `temp 70` · `amps 1 11.5` · `fault on/off` · `unlock` · `status`

### 3) تشغيل الواجهة Static فقط (للتجربة مع Mock أو MQTT مباشر):
```bash
npx serve public
# أو
python -m http.server 8080 --directory public
```
ثم افتح `http://localhost:8080/?mock=1` واختبر الحماية من الـ Console:
```js
window.__mock.setTemp(70);     // يفعّل قفل الحرارة >= 65°C ويمنع ON
window.__mock.setTemp(55);     // يفك القفل < 60°C
window.__mock.setLoad(2, 18);  // يفعّل فصل الأحمال الزائدة > 16A
```

---

## 🧪 تشغيل الاختبارات (Testing)

```bash
npm test
# أو لتشغيل اختبارات البارسنج فقط:
node --test tests/parser.test.mjs
```

---

## 🔌 إضافة Transport جديد

كل محول اتصال في `public/js/transport/` يرجّع نفس الواجهة القياسية:

```js
export function createCustomTransport(config, handlers) {
  return {
    type: 'custom',
    connect() {
      // استدعِ handlers.onStatus('connecting' | 'connected' | 'disconnected')
      // عند وصول قراءة: handlers.onMessage({ kind: 'telemetry' | 'lwt', data, text, retained })
    },
    disconnect() {},
    publish(cmdObj) { return true; },
    isConnected() { return true; }
  };
}
```
أضفه في `public/js/transport/index.js` وفي قائمة `#cfgTransport` في `public/index.html`.

---

## 📡 بروتوكول الاتصال الموحد وقواعد الأمان

- **MQTT Topics:** `electronova/{deviceId}/cmd` | `electronova/{deviceId}/state` | `electronova/{deviceId}/status`
- **WebSocket Gateway:** `wss://<host>/ws/device?deviceId={deviceId}` (Port `443` — يتجاوز حظر منافذ MQTT على الشبكات العامة والجامعية)
- **الأوامر المدعومة:**
  `{"type":"outlet","id":1,"state":true}` · `{"type":"all","state":false}` · `{"type":"sync"}` · `{"type":"schedule","id":1,"enabled":true,"on":"08:00","off":"23:00"}` · `{"type":"timer","id":1,"state":true,"delaySec":60}` · `{"type":"resetEnergy"}` · `{"type":"unlock"}`
- **قواعد الأمان:**
  - فصل تلقائي عند حرارة **≥ 65°C** مع منع التشغيل حتى تنخفض عن **< 60°C**.
  - فصل فوري لأي مخرج يتخطى **10A** لحماية الريليهات (`SRD-05VDC-SL-C`).
  - فصل الأحمال بالتدريج حسب الأولوية عند تجاوز التيار الكلي **16A** (`P4 ← P3 ← P2` مع حماية `P1`).
  - قفل أمان بعد **3** فصلات متتالية (`OVERCURRENT_LATCHED`) وفصل كامل عند عطل أي حساس (`SENSOR_FAULT`).
  - أوامر الفصل (`OFF`) مسموحة دائماً حتى أثناء القفل الحراري أو زيادة الحمل.

---

# Part II — 📋 ElectroNova — SDLC Planning Phase
## Software Development Life Cycle — Phase 1: Planning & Requirements
> **Project:** ElectroNova Smart Power Strip v4.1 (Planning Baseline) → **Current Platform v4.2.0**
> **Team:** 5 Engineers — Al-Azhar University, Faculty of Engineering
> **Date:** November 2026
> **Document Version:** 1.0

---

## 1. 🎯 Project Vision & Objectives

### 1.1 Vision Statement
> Build a **production-grade IoT Smart Power Strip** that combines hardware engineering, embedded firmware, cloud connectivity, voice control, and a modern web/mobile interface — suitable for commercialization in the Egyptian market.

### 1.2 Business Objectives

| # | Objective | Measurable KPI |
|---|-----------|---------------|
| 1 | Remote outlet control from anywhere | Latency < 500ms via MQTT / WSS |
| 2 | Real-time energy monitoring per outlet | Accuracy ±2% vs calibrated meter |
| 3 | Safety auto-shutdown (overheat + overload) | Response time < 100ms |
| 4 | Voice control (online + offline) | > 90% command recognition rate |
| 5 | Scheduling & automation | Support daily schedules + countdown timers |
| 6 | Commercial-ready product | Unit cost < 2,500 EGP, BOM optimized |

---

## 2. 🏛️ System Architecture Overview

```mermaid
flowchart TD
    subgraph Clients["🖥️ Client Layer"]
        WebApp["🌐 Web Dashboard\n(HTML/JS + Modular ES)"]
        MobileApp["📱 Flutter App\n(Android/iOS)"]
        VoiceOnline["🎙️ Browser Voice\n(Web Speech + Gemini AI)"]
        VoiceOffline["🗣️ VC-02 Module\n(Offline Voice)"]
    end

    subgraph Cloud["☁️ Cloud Layer"]
        MQTT["MQTT Broker / WSS Gateway\n(EMQX SSL + Railway :443)"]
        Firebase["Firebase RTDB\n(Future)"]
        NTP["NTP Server\n(Time Sync)"]
    end

    subgraph Backend["🧠 Backend / Edge (ESP32)"]
        FW["ESP32 Firmware\n(Arduino C++)"]
        MQTTC["MQTT / WSS Client\n(WebSocketsClient / PubSubClient)"]
        Scheduler["Task Scheduler\n(NTP-based)"]
        NVS["NVS Flash\n(Persistent State)"]
        SafetyEngine["Safety Engine\n(Overheat + Overload)"]
        LoadShedder["Load Shedding\n(Priority-based)"]
    end

    subgraph Hardware["⚡ Hardware Layer"]
        Relay4["4-Ch Relay Module\nGPIO 13,21,19,22"]
        TempSensor["DS18B20\nTemp Sensor (GPIO 4)"]
        PowerMeter["PZEM-004T v3\nPower Meter"]
        CurrentSensors["ACS712 x4\nGPIO 34,35,36,39"]
        Buttons["4 Push / Touch Buttons\nGPIO 25,26,27,32"]
    end

    subgraph Safety["🔒 Certified Safety (Off-the-shelf)"]
        MCB["MCB 16A"]
        RCBO["RCBO 30mA"]
        SPD["SPD Type 2"]
        OVP["OV/UV Protector"]
    end

    WebApp <-->|"HTTPS / WSS"| MQTT
    MobileApp <-->|"HTTPS / WSS"| MQTT
    VoiceOnline -->|"Speech / Audio → Backend"| WebApp
    VoiceOffline -->|"UART"| FW
    
    MQTT <-->|"TLS / WSS"| MQTTC
    NTP -->|"UDP"| FW
    
    MQTTC --> FW
    FW --> Scheduler
    FW --> NVS
    FW --> SafetyEngine
    SafetyEngine --> LoadShedder
    
    FW -->|"GPIO"| Relay4
    FW -->|"1-Wire"| TempSensor
    FW -->|"UART2"| PowerMeter
    FW -->|"ADC1"| CurrentSensors
    Buttons -->|"INPUT_PULLUP / PULLDOWN"| FW
    
    Safety -->|"AC Mains Input"| Relay4
    Relay4 -->|"220V AC"| O1["🔌 Outlet 1 (P1 Critical)"]
    Relay4 -->|"220V AC"| O2["🔌 Outlet 2 (P2 High)"]
    Relay4 -->|"220V AC"| O3["🔌 Outlet 3 (P3 Medium)"]
    Relay4 -->|"220V AC"| O4["🔌 Outlet 4 (P4 Low)"]
```

---

## 3. 📊 Current State Analysis (As-Is)

> [!NOTE]
> **Architecture Upgrade Completed:** The initial Planning Phase baseline documented below (the 1,238-line single HTML prototype) has now been refactored into the production **Node.js + Express backend (`src/`)** and **modular ES frontend (`public/`)** in this repository, eliminating hardcoded broker credentials, adding JWT authentication, Event/Telemetry storage, OAuth 2.0 Google Home & Alexa webhooks, and automated E2E tests. Sections 3–13 below retain the full SDLC Phase 1 engineering baseline alongside the live specs.

### 3.1 What's Already Built (Planning Baseline)

| Component | Status | Technology | Notes |
|-----------|--------|------------|-------|
| Web Dashboard | ✅ Working | Single HTML file, Tailwind, Chart.js | 1238 lines, all-in-one (Refactored into modular `public/` + `src/`) |
| MQTT Communication | ✅ Working | Paho MQTT over WSS | EMQX broker, auto-reconnect + Backend `/ws/device` gateway |
| 4-Outlet Control | ✅ Working | MQTT pub/sub JSON | Individual + master ON/OFF |
| Real-time Telemetry | ✅ Working | JSON payload (temp, amps, watts, kWh) | Live chart + KPIs |
| Voice Control (Browser) | ✅ Working | Web Speech API (English & Arabic) | Continuous listening, fuzzy matching + Gemini Interactions API |
| NTP Time Sync | ✅ Working | ESP32 NTP → web display | UTC+2 |
| Daily Scheduling | ✅ Working | Per-outlet on/off time | Stored on ESP32 NVS & Backend |
| Countdown Timers | ✅ Working | Quick timer (10s to 1h) | Per outlet |
| Safety: Overheat Lock | ✅ Working | >= 65°C → all OFF + lock ON commands | UI & Backend reflect lock state |
| Safety: Overload Block | ✅ Working | > 16A → block ON, allow OFF | Load shedding by priority + 10A relay limit |
| Energy Metering | ✅ Working | kWh counter + cost (1.25 EGP/kWh) | NVS flash persistent |
| ESP32 Heartbeat | ✅ Working | LWT + packet age watchdog | 20s timeout |
| Settings Modal | ✅ Working | Configurable broker, port, SSL, topics | Server-managed presets & OAuth status |

### 3.2 Key Gap in Initial Prototype: Everything in One HTML File

> [!WARNING]
> In the initial prototype, the entire frontend (1238 lines of HTML + CSS + JS) was a **single monolithic file** with no backend separation. While functional for early demos, it violated software engineering principles for scalability, maintainability, and security — which drove the migration to the separated `src/` Backend + `public/` Frontend architecture.

### 3.3 Problems Identified in Initial Architecture (Resolved via Backend Migration)

| # | Problem | Impact | Severity |
|---|---------|--------|----------|
| 1 | No backend server — all logic was client-side | Zero security, any user could send MQTT commands | 🔴 Critical |
| 2 | MQTT credentials exposed in HTML source | Anyone could inspect and hijack the device | 🔴 Critical |
| 3 | No user authentication | No way to restrict who controls the outlets | 🔴 Critical |
| 4 | Single HTML file for entire frontend | Difficult to maintain at scale | 🟡 Major |
| 5 | No persistence for telemetry history | Data lost on page refresh | 🟡 Major |
| 6 | No REST API for mobile app integration | Flutter app couldn't communicate | 🟡 Major |
| 7 | No CI/CD pipeline | Manual deployment only | 🟠 Moderate |
| 8 | No testing framework | Bugs caught manually (`node --test` added in v4.2) | 🟠 Moderate |

---

## 4. 🎯 Requirements Specification (To-Be)

### 4.1 Functional Requirements (FR)

#### FR-100: User Management & Authentication
| ID | Requirement | Priority | Method |
|----|-------------|----------|--------|
| FR-101 | User registration with email/password | P1 | JWT + bcrypt (`POST /api/auth/register`) |
| FR-102 | Login with session persistence | P1 | Access + Refresh tokens |
| FR-103 | Multi-device sharing (invite by email) | P2 | Role-based: Owner, Member, Viewer |
| FR-104 | Password reset | P2 | Email link |
| FR-105 | OAuth 2.0 linking (Google / Alexa) | P3 | Built-in `/oauth/authorize` & `/oauth/token` |

#### FR-200: Device / Outlet Control
| ID | Requirement | Priority | Method |
|----|-------------|----------|--------|
| FR-201 | Turn individual outlet ON/OFF | P1 | Backend → WSS / MQTT → ESP32 |
| FR-202 | Turn all outlets ON/OFF | P1 | Backend broadcast |
| FR-203 | View real-time outlet state | P1 | `/ws/telemetry` & MQTT subscription |
| FR-204 | Rename outlets | P2 | `PATCH /api/outlets/:id` → Store |
| FR-205 | Set outlet priority (P1-P4) | P2 | `PATCH /api/outlets/:id` |
| FR-206 | Set power restore behavior per outlet | P2 | NVS configuration |

#### FR-300: Scheduling & Automation
| ID | Requirement | Priority | Method |
|----|-------------|----------|--------|
| FR-301 | Daily schedule (on-time / off-time) per outlet | P1 | NTP on ESP32 + Cron backend |
| FR-302 | Countdown timer per outlet | P1 | ESP32 non-blocking timer |
| FR-303 | Weekly schedule (day selection) | P2 | Backend cron → MQTT/WS |
| FR-304 | Scene presets ("Night Mode", "Away") | P3 | Backend stored scenes |

#### FR-400: Energy Monitoring & Billing
| ID | Requirement | Priority | Method |
|----|-------------|----------|--------|
| FR-401 | Real-time wattage (total) | P1 | PZEM-004T / 4x ACS712 |
| FR-402 | Per-outlet current draw | P1 | ACS712 × 4 |
| FR-403 | Cumulative kWh + cost (EGP) | P1 | NVS Flash + Store |
| FR-404 | Historical energy data (daily/weekly/monthly) | P2 | Backend telemetry history & analytics |
| FR-405 | Energy usage export (CSV) | P3 | Dashboard / Backend API |
| FR-406 | Electricity tariff configuration | P2 | Backend API (`tariffEgp`) |

#### FR-500: Safety & Protection
| ID | Requirement | Priority | Method |
|----|-------------|----------|--------|
| FR-501 | Overheat auto-shutdown (≥ 65°C) | P1 | DS18B20 → ESP32 relay off |
| FR-502 | Overheat lock (block ON until < 60°C) | P1 | Firmware + Backend Safety Engine + UI lock |
| FR-503 | Overload detection (> 16A total & > 10A per outlet) | P1 | 4x ACS712 + 3-Trip Overcurrent Latch |
| FR-504 | Priority-based load shedding | P1 | Safety Engine (`P4 → P3 → P2`, `P1` protected) |
| FR-505 | Sequential power restore (anti-inrush) | P1 | Staged delay between outlets (`boot` & API) |
| FR-506 | Emergency alert push notification | P2 | FCM / Real-time telemetry alerts |

#### FR-600: Voice Control
| ID | Requirement | Priority | Method |
|----|-------------|----------|--------|
| FR-601 | Browser voice commands (Arabic & English) | P1 | Web Speech API + Gemini + NLP ✅ Done |
| FR-602 | Offline voice commands (Arabic/English) | P2 | VC-02 AI-Thinker module |
| FR-603 | Alexa / Google Assistant integration | P3 | Direct Cloud-to-Cloud OAuth2 + Webhooks ✅ Done |
| FR-604 | Audio feedback (beep / TTS reply) | P1 | Web Audio API & Gemini TTS ✅ Done |

#### FR-700: Notifications & Alerts
| ID | Requirement | Priority | Method |
|----|-------------|----------|--------|
| FR-701 | In-app safety alerts (overheat/overload/sensor fault) | P1 | UI banner + Fault LED + Buzzer ✅ Done |
| FR-702 | Push notifications to mobile | P2 | Firebase Cloud Messaging |
| FR-703 | Email alerts for critical events | P3 | Backend email service |
| FR-704 | Event log / audit trail | P2 | `/api/telemetry/logs` ✅ Done |

### 4.2 Non-Functional Requirements (NFR)

| ID | Category | Requirement | Target |
|----|----------|-------------|--------|
| NFR-01 | Performance | MQTT / WSS command latency | < 500ms end-to-end |
| NFR-02 | Performance | Web dashboard initial load | < 3 seconds |
| NFR-03 | Performance | ESP32 telemetry publish interval | Every 2-5 seconds |
| NFR-04 | Availability | ESP32 uptime | > 99.5% (auto-reconnect) |
| NFR-05 | Availability | Cloud MQTT broker | > 99.9% (EMQX managed) |
| NFR-06 | Security | Transport over TLS/WSS | Mandatory |
| NFR-07 | Security | API authentication | JWT tokens |
| NFR-08 | Security | No credentials in client code | Server-side proxy |
| NFR-09 | Scalability | Support multiple strips per user | Multi-device architecture |
| NFR-10 | Usability | Mobile-responsive web UI | Works on 360px+ screens |
| NFR-11 | Usability | RTL Arabic support | ✅ Already implemented |
| NFR-12 | Maintainability | Modular codebase (components) | Modular ES Frontend + Express Backend API |
| NFR-13 | Reliability | Persistent state across power cycles | NVS Flash + Store sync |
| NFR-14 | Safety | Hardware safety independent of software | MCB + RCBO (certified) |

---

## 5. 🏗️ Proposed Backend Architecture

### 5.1 Technology Stack & Evolution

```mermaid
flowchart LR
    subgraph Frontend["Frontend (Web)"]
        direction TB
        React["React.js / Modular ES\n(Component-based)"]
        TW["CSS Design Tokens / Tailwind"]
        ChartJS["SVG Chart / Chart.js"]
        PahoJS["WebSocket / Paho MQTT"]
    end

    subgraph Backend["Backend API Server"]
        direction TB
        Node["Node.js + Express\n(REST + WSS Gateway)"]
        MQTTB["MQTT.js + DeviceGateway\n(Server-side proxy)"]
        JWT["JWT Auth + OAuth 2.0\n(jsonwebtoken)"]
        Prisma["Storage / Prisma ORM\n(Persistence layer)"]
    end

    subgraph Database["Database Layer"]
        direction TB
        PostgreSQL["PostgreSQL / JSON Store\n(Users, Devices, Schedules)"]
        InfluxDB["InfluxDB / Time-Series\n(Telemetry history)"]
        Redis["Redis\n(Session cache, real-time state)"]
    end

    subgraph Infra["Infrastructure"]
        direction TB
        EMQX["EMQX Cloud\n(MQTT Broker)"]
        Assistants["Google Home & Alexa\n(Direct Webhooks + Gemini AI)"]
        Deploy["Railway / Render\n(Backend hosting)"]
    end

    Frontend <--> Backend
    Backend <--> Database
    Backend <--> Infra
```

### 5.2 Backend API Design (REST + MQTT/WSS Proxy)

> **Note:** Routes below include both the original SDLC API blueprint (`/api/devices/:id/...`) and the live implemented routes documented in `/api-docs`.

#### Authentication Endpoints
| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/auth/register` | Create new account |
| `POST` | `/api/auth/login` | Login → JWT tokens |
| `POST` | `/api/auth/refresh` | Refresh access token |
| `POST` | `/api/auth/logout` | Invalidate session |
| `POST` | `/api/auth/forgot-password` | Send reset email |

#### Device Management
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/devices` | List user's devices |
| `POST` | `/api/devices` | Register new strip |
| `GET` | `/api/devices/:id` | Get device details + status |
| `PUT` | `/api/devices/:id` | Update device config (name, tariff) |
| `DELETE` | `/api/devices/:id` | Unregister device |

#### Outlet Control (via Backend → WSS / MQTT)
| Method | Endpoint (Planned / Live) | Description |
|--------|----------|-------------|
| `GET` | `/api/devices/:id/outlets` · `GET /api/outlets` | Get all 4 outlet states |
| `PUT/POST` | `/api/devices/:id/outlets/:n` · `POST /api/outlets/:id` | Set outlet state `{state: true/false}` |
| `PUT/POST` | `/api/devices/:id/outlets/all` · `POST /api/outlets/all` | Master ON/OFF |
| `PATCH` | `/api/outlets/:id` | Rename outlet & update priority / protection flag |
| `POST` | `/api/outlets/:id/timer` | Countdown timer per outlet |

#### Scheduling & Safety
| Method | Endpoint (Planned / Live) | Description |
|--------|----------|-------------|
| `GET` | `/api/devices/:id/schedules` · `GET /api/schedules` | List schedules |
| `POST` | `/api/devices/:id/schedules` · `POST /api/schedules/:id` | Create / update schedule |
| `PUT` | `/api/devices/:id/schedules/:sid` | Update schedule |
| `DELETE` | `/api/devices/:id/schedules/:sid` | Delete schedule |
| `POST` | `/api/safety/unlock` · `/api/safety/sequential-restore` | Admin safety unlock & staggered restore |

#### Telemetry, Energy & Voice/Assistants
| Method | Endpoint (Planned / Live) | Description |
|--------|----------|-------------|
| `GET` | `/api/devices/:id/telemetry/live` · `GET /api/telemetry/live` | Current readings (cached) |
| `GET` | `/api/devices/:id/telemetry/history` · `GET /api/telemetry/history` | Historical telemetry data |
| `GET` | `/api/devices/:id/energy/summary` · `GET /api/analytics/energy` | Daily/weekly/monthly kWh + cost |
| `POST` | `/api/devices/:id/energy/reset` · `POST /api/telemetry/energy/reset` | Reset energy counter |
| `POST` | `/api/voice/command` · `/api/voice/converse` | Voice AI command & conversational audio reply |
| `POST` | `/api/assistants/google` · `/api/assistants/alexa` | Direct Google Home & Alexa webhooks |

#### Sharing & Permissions
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/devices/:id/members` | List shared users |
| `POST` | `/api/devices/:id/members` | Invite user (email + role) |
| `DELETE` | `/api/devices/:id/members/:uid` | Revoke access |

### 5.3 MQTT Topic Structure (Standardized)

```text
electronova/{device_id}/state       ← ESP32 publishes telemetry (JSON)
electronova/{device_id}/cmd         ← Backend publishes commands (JSON)
electronova/{device_id}/status      ← ESP32 Last Will & Testament ('online' / 'offline')
electronova/{device_id}/config      ← Backend pushes config changes
electronova/{device_id}/ota         ← OTA firmware update trigger
```

### 5.4 Database Schema (Target ERD)

```mermaid
erDiagram
    USER {
        uuid id PK
        string email UK
        string password_hash
        string name
        datetime created_at
        datetime last_login
    }
    
    DEVICE {
        uuid id PK
        string mqtt_device_id UK
        string name
        uuid owner_id FK
        float tariff_per_kwh
        string firmware_version
        datetime registered_at
        boolean is_online
    }
    
    OUTLET {
        uuid id PK
        uuid device_id FK
        int number "1-4"
        string name
        int priority "1=Critical 4=Low"
        string restore_behavior "OFF, ON, LAST_STATE"
        boolean current_state
    }
    
    SCHEDULE {
        uuid id PK
        uuid outlet_id FK
        boolean enabled
        string on_time "HH:MM"
        string off_time "HH:MM"
        string days "MON,TUE,WED..."
        string type "daily, timer, scene"
    }
    
    TELEMETRY {
        bigint id PK
        uuid device_id FK
        datetime timestamp
        float temperature_c
        float total_amps
        float total_watts
        float total_kwh
        json per_outlet_amps "array of 4 floats"
        string alert "OK, OVERHEAT, OVERLOAD, SENSOR_FAULT"
    }
    
    DEVICE_MEMBER {
        uuid id PK
        uuid device_id FK
        uuid user_id FK
        string role "owner, admin, member, viewer"
        datetime invited_at
    }
    
    EVENT_LOG {
        bigint id PK
        uuid device_id FK
        uuid user_id FK "nullable for ESP32 events"
        datetime timestamp
        string source "web, app, voice, button, esp32, schedule"
        string action "outlet_on, outlet_off, overheat, overload"
        json details
    }

    USER ||--o{ DEVICE : "owns"
    USER ||--o{ DEVICE_MEMBER : "has access"
    DEVICE ||--o{ DEVICE_MEMBER : "shared with"
    DEVICE ||--|{ OUTLET : "has 4"
    OUTLET ||--o{ SCHEDULE : "has"
    DEVICE ||--o{ TELEMETRY : "generates"
    DEVICE ||--o{ EVENT_LOG : "records"
    USER ||--o{ EVENT_LOG : "triggers"
```

---

## 6. 🔐 Security Architecture

### 6.1 Initial vs Production Security

| Aspect | Initial Prototype (❌) | Current & Proposed (✅) |
|--------|-------------|--------------|
| MQTT / Device Access | Public broker, no auth | Backend proxy (`/ws/device` + `DEVICE_AUTH_TOKEN` + EMQX TLS) |
| API Auth | None | JWT (access tokens) + OAuth 2.0 Authorization Code flow |
| Credentials | Hardcoded in HTML | Environment variables on server |
| Data Transit | WSS only | WSS + HTTPS (Port 443 TLS) |
| Client Code | All logic exposed | API calls only, safety & routing enforced on server + ESP32 |
| Device Pairing | Anyone can subscribe | Device ID verification + WPA2 SoftAP (`ElectroNova@2026`) |
| Rate Limiting | None | Express rate-limiter middleware |

### 6.2 Security Flow

```mermaid
sequenceDiagram
    actor User
    participant Web as Web/App
    participant API as Backend API
    participant GW as Device Gateway / MQTT
    participant ESP as ESP32

    User->>Web: Login (email + password)
    Web->>API: POST /api/auth/login
    API->>API: Validate credentials
    API-->>Web: JWT Access Token
    
    User->>Web: Toggle Outlet 1 ON
    Web->>API: POST /api/outlets/1 {state: true}
    Note right of Web: Authorization: Bearer <JWT>
    API->>API: Verify JWT + safety checks (online/temp/load)
    API->>GW: Send {type:"outlet", id:1, state:true}
    GW->>ESP: Deliver command over WSS / MQTT
    ESP->>ESP: Set Relay 1 ON
    ESP->>GW: Publish telemetry confirmation
    GW->>API: Backend updates state & broadcasts /ws/telemetry
    API-->>Web: 200 OK {confirmed: true}
```

---

## 7. 📱 Frontend Refactoring Plan

### 7.1 From Monolith HTML → Modular Architecture

| Layer | Initial Monolith | Current / Target Stack |
|-------|------------------|------------------------|
| Structure | Single 1,238-line HTML file | Modular ES Modules (`core/`, `transport/`, `voice/`, `ui/`) + Optional React/Vite migration |
| Styling | Tailwind CDN inline | CSS Design Tokens (`tokens.css`, `base.css`, `components.css`) |
| State | Global JS variables | Store module (`public/js/core/store.js`) |
| Transport | Paho.js direct in HTML | Unified adapter interface (`backend.js`, `mock.js`, `mqtt.js`, `ws.js`) |
| Charts | Chart.js CDN | Zero-dependency responsive SVG Chart (`public/js/ui/chart.js`) |
| Voice | Web Speech API inline | Dual-language NLP + Gemini Interactions API (`public/js/voice/`) |
| Navigation | Single flat scroll | Multi-screen router (Dashboard, Energy, Logs, Settings) |

### 7.2 Component Tree

```text
App
├── AuthProvider (JWT context)
├── Transport / Telemetry Stream (/ws/telemetry)
├── Layout
│   ├── Header (logo, clock, ESP status, connection badge)
│   ├── AlertBanner (overheat / overload / sensor fault)
│   ├── Router
│   │   ├── #home (KPIGrid, MasterControls, Scene presets, System Health & Activity Drawer)
│   │   ├── #outlets (OutletCard × 4: state, metrics, schedule, countdown timer)
│   │   ├── #energy (energy analytics, cost breakdown, SVG chart & CSV export)
│   │   └── #settings (assistant webhooks, voice config, broker & device management)
│   └── Footer & VoiceDock
└── Confirmation & Schedule Modals
```

---

## 8. 📅 Implementation Roadmap

### 8.1 Sprint Plan (Agile — 2-week sprints)

```mermaid
flowchart LR
    S1["🏃 Sprint 1\n(Week 1-2)\n━━━━━━━━━\n✅ Backend scaffolding\n✅ Data schema & persistence\n✅ Auth API (register/login)\n✅ Device & safety API\n✅ MQTT / WSS proxy service"]
    
    S2["🏃 Sprint 2\n(Week 3-4)\n━━━━━━━━━\n✅ Outlet control API\n✅ Scheduling API\n✅ Telemetry ingestion\n✅ WebSocket real-time\n✅ ESP32 firmware update"]
    
    S3["🏃 Sprint 3\n(Week 5-6)\n━━━━━━━━━\n✅ Modular frontend refactor\n✅ Dashboard components\n✅ Voice AI & NLP engine\n✅ SVG Charts\n✅ Auth & Settings UI"]
    
    S4["🏃 Sprint 4\n(Week 7-8)\n━━━━━━━━━\n✅ Energy & Logs pages\n✅ Direct Google & Alexa\n✅ OAuth 2.0 server\n✅ Flutter APK build\n✅ Integration testing"]
    
    S5["🏃 Sprint 5\n(Week 9-10)\n━━━━━━━━━\n✅ Security hardening\n✅ Wokwi simulation v3.1\n✅ Deployment (Railway)\n✅ Documentation & Swagger\n✅ Final demo prep"]

    S1 --> S2 --> S3 --> S4 --> S5
```

### 8.2 Team Task Assignment

| Member | Role | Sprint 1-2 | Sprint 3-4 | Sprint 5 |
|--------|------|------------|------------|----------|
| **Engineer 1** | Backend Lead | Node.js + Express setup, Auth API, MQTT & WSS gateway | Telemetry ingestion, Energy API, Google/Alexa OAuth2 | Security audit, Railway deployment |
| **Engineer 2** | Frontend Lead | UI specification & token design | Modular dashboard, Voice dock, SVG charts | Performance & UX optimization |
| **Engineer 3** | Firmware Lead | ESP32 firmware v3.x (WSS port 443, 4x ACS712, DS18B20) | Wokwi circuit & integration testing | Bug fixes, HTTPS OTA |
| **Engineer 4** | Mobile Lead | Mobile API contract alignment | Flutter app (Dart), REST + WS integration | APK verification & polish |
| **Engineer 5** | QA + DevOps | Test plan, E2E suites, environment setup | Load & safety scenario testing | Documentation, final demo |

---

## 9. 🧪 Quality Assurance Strategy

### 9.1 Testing Pyramid

```mermaid
flowchart TD
    E2E["🔺 E2E Tests (10%)\nNode Test Runner\nFull WS + OAuth + Safety flows"]
    Integration["🔶 Integration Tests (30%)\nREST + WebSocket + Safety Engine\nAPI + DeviceGateway + Bridge"]
    Unit["🟩 Unit Tests (60%)\nnode --test\nVoice parser, safety rules, protocol"]
    
    E2E --> Integration --> Unit
```

### 9.2 Test Coverage Targets

| Layer | Tool | Coverage Target |
|-------|------|----------------|
| Backend API & E2E | `node --test` (`tests/*.test.mjs`) | > 80% critical paths |
| Voice Parser & Protocol | `tests/parser.test.mjs` | > 90% commands & safety |
| ESP32 Firmware | Wokwi Simulation + Serial CLI | Safety, WDT, WSS & hardware scenarios |
| Flutter App | `flutter_test` | > 70% |
| Live Cloud Endpoints | Railway HTTPS / WSS smoke checks | Health, OAuth2, Google, Alexa, `/ws/device` |

### 9.3 Key Test Scenarios

| ID | Scenario | Type |
|----|----------|------|
| TS-01 | User registers → logs in → accesses authenticated controls | E2E |
| TS-02 | Toggle outlet → verify `/ws/device` dispatch → verify UI update | Integration |
| TS-03 | Overheat (≥ 65°C) → all OFF → ON locked → temp drops < 60°C → unlocked | Integration |
| TS-04 | Overload (> 16A) / Per-outlet (> 10A) → load shedding & 3-trip latch | Integration |
| TS-05 | Power restore → sequential staggered delay | Firmware |
| TS-06 | Voice: `"turn on all"` / `"شغل الراوتر"` → fuzzy/NLP match → command executed | Unit |
| TS-07 | Schedule: daily ON at 08:00, OFF at 23:00 | Integration |
| TS-08 | Invalid JWT → `401 Unauthorized` · Wrong `DEVICE_AUTH_TOKEN` → WS `401` | Integration |
| TS-09 | Concurrent commands from web, app & Google/Alexa → serialized through router | E2E |
| TS-10 | ESP32 offline → WS disconnect / LWT → UI shows `offline` & blocks ON (`503`) | E2E |

---

## 10. 🚀 Deployment Architecture

```mermaid
flowchart LR
    subgraph Dev["👨‍💻 Development"]
        Code["Source Code\n(GitHub main)"]
        Tests["Node Test Suite\n(npm test)"]
    end

    subgraph Simulation["🧪 Hardware Simulation"]
        Wokwi["Wokwi ESP32 Circuit\n(DS18B20 + 4x Relays + Pots)"]
        TermSim["CLI Virtual ESP32\n(npm run sim)"]
    end

    subgraph Production["🌍 Production (Railway)"]
        ProdAPI["Express Server + Frontend\n(Port 443 HTTPS & WSS)"]
        Store["State Persistence\n& Telemetry History"]
    end

    subgraph External["☁️ External Cloud"]
        EMQXCloud["EMQX Cloud\n(MQTT Broker)"]
        Assistants2["Google Home Cloud\n& Amazon Alexa"]
        GeminiAPI["Google Gemini API\n(Optional Voice AI)"]
    end

    Code -->|"git push"| ProdAPI
    Tests -->|"verified"| Code
    Wokwi <-->|"WSS :443 /ws/device"| ProdAPI
    TermSim <-->|"WSS :443 /ws/device"| ProdAPI
    ProdAPI <--> Store
    ProdAPI <--> EMQXCloud
    Assistants2 <-->|"OAuth 2.0 + Webhooks"| ProdAPI
    ProdAPI -.->|"Voice AI (with local fallback)"| GeminiAPI
```

---

## 11. 📏 Risk Assessment

| # | Risk | Probability | Impact | Mitigation |
|---|------|-------------|--------|------------|
| 1 | Public MQTT ports blocked by ISP / university Wi-Fi | High | High | Primary ESP32 transport uses **Port 443 WSS (`/ws/device`)**, with EMQX Cloud SSL fallback |
| 2 | ESP32 Wi-Fi disconnects frequently | Medium | High | Auto-reconnect + NVS state recovery + LWT + Task Watchdog |
| 3 | 220V hardware accident | Low | Critical | Test on 5V / Series Lamp first, certified MCB/RCBO/SPD/Thermal Fuse, supervised wiring |
| 4 | MQTT / API spoofing | High | High | Backend proxy + JWT Auth + `DEVICE_AUTH_TOKEN` + OAuth 2.0 + Alexa signature verifier |
| 5 | Gemini API key missing or slow network | Medium | Medium | Built-in zero-latency bilingual NLP fallback activates automatically in `< 1ms` |
| 6 | Scope creep (too many features) | High | Medium | Strict MVP scope → iterate in sprints |
| 7 | Hosting sleep / cold start | Medium | Medium | Self-hosted `keepAliveService` pinging `/health` every 5 minutes |

---

## 12. 📋 Deliverables Checklist

### Phase 1 — Core Platform

- [x] Backend API server (Node.js + Express)
- [x] User authentication (register/login/JWT + bcrypt)
- [x] Device registration, WSS `/ws/device` gateway & MQTT proxy
- [x] Outlet control API (individual, master & timers)
- [x] Scheduling API (daily schedules + countdown timers)
- [x] Telemetry ingestion, logs & energy analytics API
- [x] Modular web dashboard (refactored from 1,238-line monolith)
- [x] Voice control integration (Browser mic + Gemini Interactions API + fast NLP fallback)
- [x] ESP32 firmware v3.1 (Port 443 WSS, 4x ACS712, DS18B20, NVS, safety engine & Wokwi sim)
- [x] Deployment to Railway (`electronova-smart-strip.up.railway.app`)
- [x] Test suite (`npm test` passing across parser, unified gateway & voice/assistant E2E)
- [x] API documentation (`/api-docs` Swagger/OpenAPI)
- [ ] PostgreSQL / TimescaleDB migration for multi-tenant cloud storage
- [ ] CI/CD pipeline (GitHub Actions)
- [ ] Final demo video & full hardware enclosure tests

### Phase 2 — Enhancements & Hardware Integration

- [x] Direct Google Assistant & Amazon Alexa integration (built-in OAuth 2.0 + webhooks)
- [ ] VC-02 offline voice module UART integration on final PCB
- [ ] Multi-device & multi-user sharing management UI
- [ ] Signed production OTA firmware rollout workflow
- [ ] 3D printed enclosure & commercial packaging

---

## 13. 💰 Infrastructure Cost Estimate (Monthly)

| Service | Plan | Cost |
|---------|------|------|
| Railway (Backend + DB / Full-Stack) | Hobby | $5/month |
| EMQX Cloud (MQTT) | Free tier | $0 (1M messages) |
| Vercel (Frontend CDN) | Free tier | $0 |
| Firebase Auth | Free tier | $0 (50K users) |
| Firebase Cloud Messaging | Free | $0 |
| Redis (Upstash) | Free tier | $0 (10K commands/day) |
| Wokwi (ESP32 Simulation) | Free tier | $0 |
| Google Home / Alexa Consoles | Free | $0 |
| Domain (salemfornet.art) | Already owned | $0 |
| **Total** | | **~$5/month** |

> [!TIP]
> Total monthly running cost is approximately **$5** (around 250 EGP) on Railway's Hobby plan. Everything else is free tier (and direct Google/Alexa integration + fallback NLP require zero paid middleware).

---

*📅 SDLC Planning Baseline: November 22, 2026 | Platform Updated: December 2026*
*🏷️ ElectroNova Smart Power Strip — v4.2.0*
*🎓 Al-Azhar University — Faculty of Engineering*
