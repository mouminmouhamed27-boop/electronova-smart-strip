# 📋 ElectroNova — SDLC Planning Phase
## Software Development Life Cycle — Phase 1: Planning & Requirements
> **Project:** ElectroNova Smart Power Strip v4.1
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
| 1 | Remote outlet control from anywhere | Latency < 500ms via MQTT |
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
        WebApp["🌐 Web Dashboard\n(HTML/JS + TailwindCSS)"]
        MobileApp["📱 Flutter App\n(Android/iOS)"]
        VoiceOnline["🎙️ Browser Voice\n(Web Speech API)"]
        VoiceOffline["🗣️ VC-02 Module\n(Offline Voice)"]
    end

    subgraph Cloud["☁️ Cloud Layer"]
        MQTT["MQTT Broker\n(EMQX / HiveMQ)\nWSS:8084"]
        Firebase["Firebase RTDB\n(Future)"]
        NTP["NTP Server\n(Time Sync)"]
    end

    subgraph Backend["🧠 Backend / Edge (ESP32)"]
        FW["ESP32 Firmware\n(Arduino C++)"]
        MQTTC["MQTT Client\n(Paho / PubSubClient)"]
        Scheduler["Task Scheduler\n(NTP-based)"]
        NVS["NVS Flash\n(Persistent State)"]
        SafetyEngine["Safety Engine\n(Overheat + Overload)"]
        LoadShedder["Load Shedding\n(Priority-based)"]
    end

    subgraph Hardware["⚡ Hardware Layer"]
        Relay4["4-Ch Relay Module\nGPIO 26,25,33,32"]
        TempSensor["DS18B20\nTemp Sensor"]
        PowerMeter["PZEM-004T v3\nPower Meter"]
        CurrentSensors["ACS712 x4\nPer-outlet Current"]
        Buttons["4 Push Buttons\nGPIO 13,12,14,27"]
    end

    subgraph Safety["🔒 Certified Safety (Off-the-shelf)"]
        MCB["MCB 16A"]
        RCBO["RCBO 30mA"]
        SPD["SPD Type 2"]
        OVP["OV/UV Protector"]
    end

    WebApp <-->|"WSS (MQTT over WebSocket)"| MQTT
    MobileApp <-->|"WSS / HTTPS"| MQTT
    VoiceOnline -->|"JS Speech API → MQTT cmd"| WebApp
    VoiceOffline -->|"UART (GPIO 4,2)"| FW
    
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
    FW -->|"ADC"| CurrentSensors
    Buttons -->|"INPUT_PULLUP"| FW
    
    Safety -->|"AC Mains Input"| Relay4
    Relay4 -->|"220V AC"| O1["🔌 Outlet 1 (P1 Critical)"]
    Relay4 -->|"220V AC"| O2["🔌 Outlet 2 (P2 High)"]
    Relay4 -->|"220V AC"| O3["🔌 Outlet 3 (P3 Medium)"]
    Relay4 -->|"220V AC"| O4["🔌 Outlet 4 (P4 Low)"]
```

---

## 3. 📊 Current State Analysis (As-Is)

### 3.1 What's Already Built

| Component | Status | Technology | Notes |
|-----------|--------|------------|-------|
| Web Dashboard | ✅ Working | Single HTML file, Tailwind, Chart.js | 1238 lines, all-in-one |
| MQTT Communication | ✅ Working | Paho MQTT over WSS | EMQX broker, auto-reconnect |
| 4-Outlet Control | ✅ Working | MQTT pub/sub JSON | Individual + master ON/OFF |
| Real-time Telemetry | ✅ Working | JSON payload (temp, amps, watts, kWh) | Live chart + KPIs |
| Voice Control (Browser) | ✅ Working | Web Speech API (English) | Continuous listening, fuzzy matching |
| NTP Time Sync | ✅ Working | ESP32 NTP → web display | UTC+2 |
| Daily Scheduling | ✅ Working | Per-outlet on/off time | Stored on ESP32 |
| Countdown Timers | ✅ Working | Quick timer (10s to 1h) | Per outlet |
| Safety: Overheat Lock | ✅ Working | > 65°C → all OFF + lock ON commands | UI reflects lock state |
| Safety: Overload Block | ✅ Working | > 16A → block ON, allow OFF | Load shedding by priority |
| Energy Metering | ✅ Working | kWh counter + cost (1.25 EGP/kWh) | NVS flash persistent |
| ESP32 Heartbeat | ✅ Working | LWT + packet age watchdog | 20s timeout |
| Settings Modal | ✅ Working | Configurable broker, port, SSL, topics | EMQX/HiveMQ presets |

### 3.2 Key Gap: Everything in One HTML File

> [!WARNING]
> The entire frontend (1238 lines of HTML + CSS + JS) is a **single monolithic file** with no backend separation. While functional, this violates every software engineering principle for scalability, maintainability, and security.

### 3.3 Problems with Current Architecture

| # | Problem | Impact | Severity |
|---|---------|--------|----------|
| 1 | No backend server — all logic is client-side | Zero security, any user can send MQTT commands | 🔴 Critical |
| 2 | MQTT credentials exposed in HTML source | Anyone can inspect and hijack the device | 🔴 Critical |
| 3 | No user authentication | No way to restrict who controls the outlets | 🔴 Critical |
| 4 | Single HTML file for entire frontend | Impossible to maintain at scale | 🟡 Major |
| 5 | No database for telemetry history | Data lost on page refresh | 🟡 Major |
| 6 | No REST API for mobile app integration | Flutter app can't communicate | 🟡 Major |
| 7 | No CI/CD pipeline | Manual deployment only | 🟠 Moderate |
| 8 | No testing framework | Bugs caught manually | 🟠 Moderate |

---

## 4. 🎯 Requirements Specification (To-Be)

### 4.1 Functional Requirements (FR)

#### FR-100: User Management & Authentication
| ID | Requirement | Priority | Method |
|----|-------------|----------|--------|
| FR-101 | User registration with email/password | P1 | Firebase Auth / JWT |
| FR-102 | Login with session persistence | P1 | Access + Refresh tokens |
| FR-103 | Multi-device sharing (invite by email) | P2 | Role-based: Owner, Member, Viewer |
| FR-104 | Password reset | P2 | Email link |
| FR-105 | OAuth login (Google) | P3 | Firebase Auth provider |

#### FR-200: Device / Outlet Control
| ID | Requirement | Priority | Method |
|----|-------------|----------|--------|
| FR-201 | Turn individual outlet ON/OFF | P1 | MQTT → ESP32 |
| FR-202 | Turn all outlets ON/OFF | P1 | MQTT broadcast |
| FR-203 | View real-time outlet state | P1 | MQTT subscription |
| FR-204 | Rename outlets | P2 | Backend API → DB |
| FR-205 | Set outlet priority (P1-P4) | P2 | Backend API → ESP32 |
| FR-206 | Set power restore behavior per outlet | P2 | NVS configuration |

#### FR-300: Scheduling & Automation
| ID | Requirement | Priority | Method |
|----|-------------|----------|--------|
| FR-301 | Daily schedule (on-time / off-time) per outlet | P1 | NTP on ESP32 |
| FR-302 | Countdown timer per outlet | P1 | ESP32 timer |
| FR-303 | Weekly schedule (day selection) | P2 | Backend cron → MQTT |
| FR-304 | Scene presets ("Night Mode", "Away") | P3 | Backend stored scenes |

#### FR-400: Energy Monitoring & Billing
| ID | Requirement | Priority | Method |
|----|-------------|----------|--------|
| FR-401 | Real-time wattage (total) | P1 | PZEM-004T |
| FR-402 | Per-outlet current draw | P1 | ACS712 × 4 |
| FR-403 | Cumulative kWh + cost (EGP) | P1 | NVS Flash |
| FR-404 | Historical energy data (daily/weekly/monthly) | P2 | Backend DB |
| FR-405 | Energy usage export (CSV) | P3 | Backend API |
| FR-406 | Electricity tariff configuration | P2 | Backend API |

#### FR-500: Safety & Protection
| ID | Requirement | Priority | Method |
|----|-------------|----------|--------|
| FR-501 | Overheat auto-shutdown (> 65°C) | P1 | DS18B20 → ESP32 relay off |
| FR-502 | Overheat lock (block ON until < 60°C) | P1 | Firmware + UI lock |
| FR-503 | Overload detection (> 16A total) | P1 | PZEM + ACS712 |
| FR-504 | Priority-based load shedding | P1 | Firmware logic |
| FR-505 | Sequential power restore (anti-inrush) | P1 | 3s delay between outlets |
| FR-506 | Emergency alert push notification | P2 | FCM via backend |

#### FR-600: Voice Control
| ID | Requirement | Priority | Method |
|----|-------------|----------|--------|
| FR-601 | Browser voice commands (English) | P1 | Web Speech API ✅ Done |
| FR-602 | Offline voice commands (Arabic/English) | P2 | VC-02 AI-Thinker module |
| FR-603 | Alexa / Google Assistant integration | P3 | ESP RainMaker / Sinric Pro |
| FR-604 | Audio feedback (beep on command) | P1 | Web Audio API ✅ Done |

#### FR-700: Notifications & Alerts
| ID | Requirement | Priority | Method |
|----|-------------|----------|--------|
| FR-701 | In-app safety alerts (overheat/overload) | P1 | UI banner ✅ Done |
| FR-702 | Push notifications to mobile | P2 | Firebase Cloud Messaging |
| FR-703 | Email alerts for critical events | P3 | Backend email service |
| FR-704 | Event log / audit trail | P2 | Backend DB |

### 4.2 Non-Functional Requirements (NFR)

| ID | Category | Requirement | Target |
|----|----------|-------------|--------|
| NFR-01 | Performance | MQTT command latency | < 500ms end-to-end |
| NFR-02 | Performance | Web dashboard initial load | < 3 seconds |
| NFR-03 | Performance | ESP32 telemetry publish interval | Every 2-5 seconds |
| NFR-04 | Availability | ESP32 uptime | > 99.5% (auto-reconnect) |
| NFR-05 | Availability | Cloud MQTT broker | > 99.9% (EMQX managed) |
| NFR-06 | Security | MQTT over TLS/WSS | Mandatory |
| NFR-07 | Security | API authentication | JWT tokens |
| NFR-08 | Security | No credentials in client code | Server-side proxy |
| NFR-09 | Scalability | Support multiple strips per user | Multi-device architecture |
| NFR-10 | Usability | Mobile-responsive web UI | Works on 360px+ screens |
| NFR-11 | Usability | RTL Arabic support | ✅ Already implemented |
| NFR-12 | Maintainability | Modular codebase (components) | Frontend framework + Backend API |
| NFR-13 | Reliability | Persistent state across power cycles | NVS Flash + DB sync |
| NFR-14 | Safety | Hardware safety independent of software | MCB + RCBO (certified) |

---

## 5. 🏗️ Proposed Backend Architecture

### 5.1 Technology Stack Recommendation

```mermaid
flowchart LR
    subgraph Frontend["Frontend (Web)"]
        direction TB
        React["React.js / Next.js\n(Component-based)"]
        TW["Tailwind CSS\n(Already using CDN)"]
        ChartJS["Chart.js\n(Already using)"]
        PahoJS["Paho MQTT.js\n(Already using)"]
    end

    subgraph Backend["Backend API Server"]
        direction TB
        Node["Node.js + Express\n(or NestJS)"]
        MQTTB["MQTT.js Client\n(Server-side broker proxy)"]
        JWT["JWT Auth\n(jsonwebtoken)"]
        Prisma["Prisma ORM\n(Database access)"]
    end

    subgraph Database["Database Layer"]
        direction TB
        PostgreSQL["PostgreSQL\n(Users, Devices, Schedules)"]
        InfluxDB["InfluxDB / TimescaleDB\n(Telemetry time-series)"]
        Redis["Redis\n(Session cache, real-time state)"]
    end

    subgraph Infra["Infrastructure"]
        direction TB
        EMQX["EMQX Cloud\n(MQTT Broker)"]
        Firebase2["Firebase\n(Auth + FCM Push)"]
        Deploy["Railway / Render\n(Backend hosting)"]
    end

    Frontend <--> Backend
    Backend <--> Database
    Backend <--> Infra
```

### 5.2 Backend API Design (REST + MQTT Proxy)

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

#### Outlet Control (via Backend → MQTT)
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/devices/:id/outlets` | Get all 4 outlet states |
| `PUT` | `/api/devices/:id/outlets/:n` | Set outlet state `{state: true/false}` |
| `PUT` | `/api/devices/:id/outlets/all` | Master ON/OFF |
| `PUT` | `/api/devices/:id/outlets/:n/name` | Rename outlet |
| `PUT` | `/api/devices/:id/outlets/:n/priority` | Set priority (P1-P4) |

#### Scheduling
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/devices/:id/schedules` | List schedules |
| `POST` | `/api/devices/:id/schedules` | Create schedule |
| `PUT` | `/api/devices/:id/schedules/:sid` | Update schedule |
| `DELETE` | `/api/devices/:id/schedules/:sid` | Delete schedule |

#### Telemetry & Energy
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/devices/:id/telemetry/live` | Current readings (cached) |
| `GET` | `/api/devices/:id/telemetry/history` | Historical data (query params: from, to, resolution) |
| `GET` | `/api/devices/:id/energy/summary` | Daily/weekly/monthly kWh + cost |
| `POST` | `/api/devices/:id/energy/reset` | Reset energy counter |

#### Sharing & Permissions
| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/devices/:id/members` | List shared users |
| `POST` | `/api/devices/:id/members` | Invite user (email + role) |
| `DELETE` | `/api/devices/:id/members/:uid` | Revoke access |

### 5.3 MQTT Topic Structure (Standardized)

```
electronova/{device_id}/status      ← ESP32 publishes telemetry (JSON)
electronova/{device_id}/cmd         ← Backend publishes commands (JSON)
electronova/{device_id}/lwt         ← ESP32 Last Will & Testament
electronova/{device_id}/config      ← Backend pushes config changes
electronova/{device_id}/ota         ← OTA firmware update trigger
```

### 5.4 Database Schema (ERD)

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
        string alert "OK, OVERHEAT_SHUTDOWN, LOAD_SHEDDING_P4"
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

### 6.1 Current vs Proposed Security

| Aspect | Current (❌) | Proposed (✅) |
|--------|-------------|--------------|
| MQTT Access | Public broker, no auth | Backend proxy with ACL |
| API Auth | None | JWT (access + refresh tokens) |
| Credentials | Hardcoded in HTML | Environment variables on server |
| Data Transit | WSS ✅ | WSS + HTTPS (double layer) |
| Client Code | All logic exposed | API calls only, logic on server |
| Device Pairing | Anyone can subscribe | Device registration with secret token |
| Rate Limiting | None | Express rate-limiter middleware |

### 6.2 Security Flow

```mermaid
sequenceDiagram
    actor User
    participant Web as Web/App
    participant API as Backend API
    participant MQTT as MQTT Broker
    participant ESP as ESP32

    User->>Web: Login (email + password)
    Web->>API: POST /api/auth/login
    API->>API: Validate credentials
    API-->>Web: JWT Access Token + Refresh Token
    
    User->>Web: Toggle Outlet 1 ON
    Web->>API: PUT /api/devices/:id/outlets/1 {state: true}
    Note right of Web: Authorization: Bearer <JWT>
    API->>API: Verify JWT + check permissions
    API->>MQTT: Publish to electronova/{id}/cmd {o:1, s:1}
    MQTT->>ESP: Deliver command
    ESP->>ESP: Set Relay 1 HIGH
    ESP->>MQTT: Publish status update
    MQTT->>API: Backend receives confirmation
    API-->>Web: 200 OK {confirmed: true}
```

---

## 7. 📱 Frontend Refactoring Plan

### 7.1 From Monolith HTML → Modern Stack

| Layer | Current | Proposed |
|-------|---------|----------|
| Framework | Vanilla JS (1238 lines) | React.js + TypeScript |
| Styling | Tailwind CDN | Tailwind with PostCSS (tree-shaken) |
| State | Global JS variables | React Context / Zustand |
| MQTT | Paho.js direct | Custom React hook `useMQTT()` |
| Charts | Chart.js direct | react-chartjs-2 wrapper |
| Voice | Web Speech API direct | Custom hook `useVoiceControl()` |
| Routing | Single page (no routes) | React Router (Dashboard, Settings, History) |
| Build | None | Vite (fast HMR + optimized build) |

### 7.2 Component Tree

```
App
├── AuthProvider (JWT context)
├── MQTTProvider (connection + subscriptions)
├── Layout
│   ├── Header (logo, clock, ESP status, connection badge)
│   ├── AlertBanner (overheat/overload)
│   ├── Router
│   │   ├── /dashboard
│   │   │   ├── KPIGrid (temp, amps, watts, energy)
│   │   │   ├── MasterControls (all on/off + voice bar)
│   │   │   ├── OutletGrid
│   │   │   │   └── OutletCard × 4 (state, metrics, schedule, timer)
│   │   │   ├── PowerChart
│   │   │   └── EventLog
│   │   ├── /history (energy history charts)
│   │   ├── /settings (broker config, device management)
│   │   └── /login
│   └── Footer
└── SettingsModal
```

---

## 8. 📅 Implementation Roadmap

### 8.1 Sprint Plan (Agile — 2-week sprints)

```mermaid
flowchart LR
    S1["🏃 Sprint 1\n(Week 1-2)\n━━━━━━━━━\n✅ Backend scaffolding\n✅ Database schema\n✅ Auth API (register/login)\n✅ Device CRUD API\n✅ MQTT proxy service"]
    
    S2["🏃 Sprint 2\n(Week 3-4)\n━━━━━━━━━\n✅ Outlet control API\n✅ Scheduling API\n✅ Telemetry ingestion\n✅ WebSocket real-time\n✅ ESP32 firmware update"]
    
    S3["🏃 Sprint 3\n(Week 5-6)\n━━━━━━━━━\n✅ React frontend setup\n✅ Dashboard components\n✅ Voice control hook\n✅ Chart components\n✅ Auth UI (login/register)"]
    
    S4["🏃 Sprint 4\n(Week 7-8)\n━━━━━━━━━\n✅ Energy history page\n✅ Push notifications\n✅ Device sharing\n✅ Flutter app MVP\n✅ Integration testing"]
    
    S5["🏃 Sprint 5\n(Week 9-10)\n━━━━━━━━━\n✅ Security hardening\n✅ Performance optimization\n✅ Deployment (Railway)\n✅ Documentation\n✅ Final demo prep"]

    S1 --> S2 --> S3 --> S4 --> S5
```

### 8.2 Team Task Assignment

| Member | Role | Sprint 1-2 | Sprint 3-4 | Sprint 5 |
|--------|------|------------|------------|----------|
| **Engineer 1** | Backend Lead | Node.js + Express + Prisma setup, Auth API, MQTT proxy | Telemetry ingestion, Energy API, Push notifications | Security audit, deployment |
| **Engineer 2** | Frontend Lead | — | React dashboard, Voice hook, Charts | Performance optimization |
| **Engineer 3** | Firmware Lead | ESP32 firmware refactor (match new MQTT topics), Auth handshake | Integration testing | Bug fixes, OTA |
| **Engineer 4** | Mobile Lead | — | Flutter app (Dart), API integration | App store prep |
| **Engineer 5** | QA + DevOps | Test plan, CI/CD pipeline, DB setup | Integration testing, Load testing | Documentation, demo |

---

## 9. 🧪 Quality Assurance Strategy

### 9.1 Testing Pyramid

```mermaid
flowchart TD
    E2E["🔺 E2E Tests (10%)\nCypress / Playwright\nFull user flows"]
    Integration["🔶 Integration Tests (30%)\nSupertest + Jest\nAPI + MQTT + DB"]
    Unit["🟩 Unit Tests (60%)\nJest / Vitest\nBusiness logic, utils, hooks"]
    
    E2E --> Integration --> Unit
```

### 9.2 Test Coverage Targets

| Layer | Tool | Coverage Target |
|-------|------|----------------|
| Backend API | Jest + Supertest | > 80% |
| Frontend Components | Vitest + React Testing Library | > 70% |
| ESP32 Firmware | PlatformIO Unity | > 60% (testable logic) |
| Flutter App | flutter_test | > 70% |
| E2E Flows | Cypress | 10 critical paths |

### 9.3 Key Test Scenarios

| ID | Scenario | Type |
|----|----------|------|
| TS-01 | User registers → logs in → sees dashboard | E2E |
| TS-02 | Toggle outlet → verify MQTT published → verify UI updated | Integration |
| TS-03 | Overheat (> 65°C) → all OFF → ON locked → temp drops → unlocked | Integration |
| TS-04 | Overload (> 16A) → load shedding by priority | Integration |
| TS-05 | Power restore → sequential delay (3s each) | Firmware |
| TS-06 | Voice: "turn on all" → fuzzy match → command executed | Unit |
| TS-07 | Schedule: daily ON at 08:00, OFF at 23:00 | Integration |
| TS-08 | Invalid JWT → 401 Unauthorized → redirect to login | Integration |
| TS-09 | Concurrent commands from web + app → no race condition | Load |
| TS-10 | ESP32 offline → LWT → UI shows "disconnected" → auto-reconnect | E2E |

---

## 10. 🚀 Deployment Architecture

```mermaid
flowchart LR
    subgraph Dev["👨‍💻 Development"]
        Code["Source Code\n(GitHub)"]
        CI["GitHub Actions\n(CI/CD)"]
    end

    subgraph Staging["🧪 Staging"]
        StagingAPI["API Server\n(Railway Dev)"]
        StagingDB["PostgreSQL\n(Railway Dev)"]
    end

    subgraph Production["🌍 Production"]
        ProdAPI["API Server\n(Railway Prod)"]
        ProdDB["PostgreSQL\n(Railway Prod)"]
        ProdRedis["Redis\n(Upstash)"]
        CDN["Static Files\n(Vercel / Netlify)"]
    end

    subgraph External["☁️ External Services"]
        EMQXCloud["EMQX Cloud\n(MQTT Broker)"]
        FirebaseAuth["Firebase Auth"]
        FCM["Firebase Cloud\nMessaging"]
    end

    Code -->|"push"| CI
    CI -->|"test + build"| Staging
    CI -->|"deploy"| Production
    ProdAPI <--> ProdDB
    ProdAPI <--> ProdRedis
    ProdAPI <--> EMQXCloud
    ProdAPI <--> FirebaseAuth
    ProdAPI --> FCM
    CDN -->|"API calls"| ProdAPI
```

---

## 11. 📏 Risk Assessment

| # | Risk | Probability | Impact | Mitigation |
|---|------|-------------|--------|------------|
| 1 | Public MQTT broker rate limits / downtime | Medium | High | Use EMQX Cloud free tier with fallback to HiveMQ |
| 2 | ESP32 Wi-Fi disconnects frequently | Medium | High | Auto-reconnect + offline queue + LWT |
| 3 | 220V hardware accident | Low | Critical | Test on 5V first, certified MCB/RCBO, supervised by electrician |
| 4 | MQTT message spoofing | High | High | Backend proxy eliminates direct client-to-broker |
| 5 | Team member unavailable | Medium | Medium | Cross-training, documented architecture |
| 6 | Scope creep (too many features) | High | Medium | Strict MVP scope → iterate in sprints |
| 7 | Performance bottleneck on free hosting | Medium | Medium | Redis caching, optimized queries |

---

## 12. 📋 Deliverables Checklist

### Phase 1 — MVP (10 Weeks)

- [ ] Backend API server (Node.js + Express)
- [ ] PostgreSQL database with schema
- [ ] User authentication (register/login/JWT)
- [ ] Device registration & MQTT proxy
- [ ] Outlet control API (individual + master)
- [ ] Scheduling API (daily schedules + timers)
- [ ] Telemetry ingestion & history API
- [ ] React.js web dashboard (refactored from monolith)
- [ ] Voice control integration (browser)
- [ ] Flutter mobile app (Android MVP)
- [ ] ESP32 firmware update (new MQTT topic structure + auth)
- [ ] CI/CD pipeline (GitHub Actions)
- [ ] Deployment to Railway
- [ ] Test suite (> 70% coverage)
- [ ] API documentation (Swagger/OpenAPI)
- [ ] User guide & demo video

### Phase 2 — Enhancements (Post-MVP)

- [ ] Google Assistant / Alexa integration (ESP RainMaker)
- [ ] VC-02 offline voice module integration
- [ ] Energy usage analytics & reports
- [ ] Multi-device support (multiple strips)
- [ ] OTA firmware updates
- [ ] 3D printed enclosure
- [ ] Commercial packaging & branding

---

## 13. 💰 Infrastructure Cost Estimate (Monthly)

| Service | Plan | Cost |
|---------|------|------|
| Railway (Backend + DB) | Hobby | \$5/month |
| EMQX Cloud (MQTT) | Free tier | \$0 (1M messages) |
| Vercel (Frontend CDN) | Free tier | \$0 |
| Firebase Auth | Free tier | \$0 (50K users) |
| Firebase Cloud Messaging | Free | \$0 |
| Redis (Upstash) | Free tier | \$0 (10K commands/day) |
| Domain (salemfornet.art) | Already owned | \$0 |
| **Total** | | **~\$5/month** |

> [!TIP]
> Total monthly running cost is approximately **\$5** (around 250 EGP) on Railway's Hobby plan. Everything else is free tier.

---

*📅 Document prepared: November 22, 2026*
*🏷️ ElectroNova Smart Power Strip — Planning Phase v1.0*
*🎓 Al-Azhar University — Faculty of Engineering*
