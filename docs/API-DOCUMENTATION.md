# ElectroNova IoT Smart Power Strip — REST & WebSocket API Specification
**Version:** 1.0.0 (Standard Enterprise Edition)  
**Standard:** OpenAPI 3.0 / RFC 7231 / RFC 6455  
**Institution:** Faculty of Engineering, Al-Azhar University  
**Base URL:** `http://localhost:5000/api`  
**WebSocket Stream:** `ws://localhost:5000/ws/telemetry`  
**Interactive Swagger UI:** `http://localhost:5000/api-docs`  

---

## 1. Global Conventions & Protocol Architecture
- **Transport Security:** HTTP/1.1 (Dev) / TLS 1.3 HTTPS (Prod).
- **Authentication Scheme:** HTTP Bearer Authentication (`Authorization: Bearer <JWT_TOKEN>`).
- **Data Exchange Format:** `application/json; charset=utf-8`.
- **Response Structure:** Strict envelope with boolean `success`, descriptive `message`, and typed payload.

### Standard Response Envelope
```json
{
  "success": true,
  "message": "Operation completed successfully",
  "data": { ... }
}
```

### Standard Error Envelope
```json
{
  "success": false,
  "message": "Action rejected: Overheat lock is active (>65°C)!",
  "error": "SAFETY_LOCK_OVERHEAT"
}
```

---

## 2. Authentication & Session Module

### 2.1 User Login
- **Endpoint:** `POST /api/auth/login`
- **Auth:** Public
- **Request Body:**
```json
{
  "email": "admin@electronova.local",
  "password": "your_password"
}
```
- **Response (200 OK):**
```json
{
  "success": true,
  "message": "Authentication successful",
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": "admin_1",
    "name": "Project Lead",
    "email": "admin@electronova.local",
    "role": "owner"
  }
}
```
- **Error Codes:** `400 Bad Request` (Missing fields), `401 Unauthorized` (Invalid credentials).

### 2.2 Register User
- **Endpoint:** `POST /api/auth/register`
- **Auth:** Public
- **Request Body:**
```json
{
  "name": "Ahmed Salem",
  "email": "ahmed@example.com",
  "password": "secure_password"
}
```
- **Response (201 Created):**
```json
{
  "success": true,
  "message": "Account created successfully",
  "token": "eyJhbGciOi...",
  "user": {
    "id": "usr_1732",
    "name": "Ahmed Salem",
    "email": "ahmed@example.com",
    "role": "member"
  }
}
```

### 2.3 Current Session Profile
- **Endpoint:** `GET /api/auth/me`
- **Auth:** Bearer Token
- **Response (200 OK):**
```json
{
  "success": true,
  "user": {
    "id": "admin_1",
    "name": "Project Lead",
    "email": "admin@electronova.local",
    "role": "owner"
  }
}
```

---

## 3. Outlets & Device Control Subsystem

### 3.1 Get All Outlets
- **Endpoint:** `GET /api/outlets`
- **Auth:** Bearer Token
- **Response (200 OK):**
```json
{
  "success": true,
  "outlets": [
    {
      "id": 1,
      "name": "Router (P1 Critical)",
      "priority": 1,
      "state": true,
      "currentAmps": 1.1,
      "currentWatts": 242,
      "totalKwh": 0.450
    },
    {
      "id": 2,
      "name": "Workstation (P2 High)",
      "priority": 2,
      "state": false,
      "currentAmps": 0.0,
      "currentWatts": 0,
      "totalKwh": 1.200
    },
    {
      "id": 3,
      "name": "Lab Lighting (P3 Medium)",
      "priority": 3,
      "state": true,
      "currentAmps": 0.5,
      "currentWatts": 110,
      "totalKwh": 0.150
    },
    {
      "id": 4,
      "name": "Auxiliary/Chargers (P4 Low)",
      "priority": 4,
      "state": false,
      "currentAmps": 0.0,
      "currentWatts": 0,
      "totalKwh": 0.080
    }
  ],
  "safety": {
    "temperatureC": 28.4,
    "totalAmps": 1.6,
    "totalWatts": 352,
    "isOverheatLocked": false,
    "alert": "OK"
  }
}
```

### 3.2 Control Specific Outlet
- **Endpoint:** `POST /api/outlets/:id` (`:id` = 1..4)
- **Auth:** Bearer Token
- **Request Body:**
```json
{
  "state": true
}
```
- **Response (200 OK):**
```json
{
  "success": true,
  "message": "Outlet 1 set to ON",
  "outlet": {
    "id": 1,
    "state": true
  }
}
```
- **Safety Violation (403 Forbidden):**
```json
{
  "success": false,
  "message": "🚫 Action rejected: Overheat lock is active (>65°C)!"
}
```

### 3.3 Master Power Switch (All Outlets)
- **Endpoint:** `POST /api/outlets/all`
- **Auth:** Bearer Token
- **Request Body:**
```json
{
  "state": false
}
```
- **Response (200 OK):**
```json
{
  "success": true,
  "message": "All outlets set to OFF"
}
```

### 3.4 Arm Countdown Timer
- **Endpoint:** `POST /api/outlets/:id/timer`
- **Auth:** Bearer Token
- **Request Body:**
```json
{
  "delaySec": 60
}
```
- **Response (200 OK):**
```json
{
  "success": true,
  "message": "Countdown timer set for Outlet 2: 60 seconds"
}
```

---

## 4. Voice Natural Language Command Processing

### 4.1 Process Voice Command
- **Endpoint:** `POST /api/voice/command`
- **Auth:** Bearer Token
- **Description:** Resolves speech transcripts via backend NLP heuristics. Supports Arabic (Modern & Egyptian vernacular) and English.
- **Request Body:**
```json
{
  "transcript": "شغل الراوتر",
  "language": "ar"
}
```
- **Response (200 OK):**
```json
{
  "success": true,
  "message": "تم تشغيل مخرج 1 بنجاح",
  "feedbackSpeech": "تم تشغيل مخرج 1 بنجاح",
  "command": {
    "type": "outlet",
    "id": 1,
    "state": true
  }
}
```
- **Device Aliases Supported:**
  - `الراوتر` / `النت` / `router` ➔ Outlet 1
  - `الكمبيوتر` / `الشاشة` / `بي سي` / `computer` ➔ Outlet 2
  - `النور` / `الإضاءة` / `اللمبة` / `light` ➔ Outlet 3
  - `الشاحن` / `الشواحن` / `charger` ➔ Outlet 4
  - `الكل` / `كله` / `all` ➔ Master All Outlets

---

## 5. Hardware Safety, Lockout & Inrush Mitigation

### 5.1 Safety Status & Thresholds
- **Endpoint:** `GET /api/safety/status`
- **Auth:** Public
- **Response (200 OK):**
```json
{
  "success": true,
  "safety": {
    "temperatureC": 28.5,
    "totalAmps": 3.4,
    "totalWatts": 748,
    "isOverheatLocked": false,
    "isOverloadBlocked": false,
    "alert": "OK",
    "thresholds": {
      "overheatTripTempC": 65.0,
      "overheatResetTempC": 60.0,
      "maxRatedAmps": 16.0,
      "loadShedThresholdAmps": 15.5
    }
  }
}
```

### 5.2 Manual Safety Lock Release
- **Endpoint:** `POST /api/safety/unlock`
- **Auth:** Bearer Token
- **Response (200 OK):**
```json
{
  "success": true,
  "message": "Safety lock manually reset."
}
```
- **Precondition (400 Bad Request):** Fails if current temperature is >= 60.0°C.

### 5.3 Sequential Power Restore (Anti-Inrush Current)
- **Endpoint:** `POST /api/safety/sequential-restore`
- **Auth:** Bearer Token
- **Request Body:**
```json
{
  "delayMs": 3000
}
```
- **Response (200 OK):**
```json
{
  "success": true,
  "message": "Sequential power restore initiated (3000ms delay between outlets)."
}
```

---

## 6. Telemetry, Energy Analytics & Billing

### 6.1 Real-Time Telemetry
- **Endpoint:** `GET /api/telemetry/live`
- **Auth:** Public
- **Response (200 OK):**
```json
{
  "success": true,
  "device": {
    "id": "strip_azhar_01",
    "name": "المشترك الذكي - معمل الأزهر",
    "isOnline": true,
    "lastHeartbeat": "2026-11-22T18:00:00Z",
    "safety": { ... },
    "outlets": [ ... ]
  }
}
```

### 6.2 Energy & Financial Billing Analytics
- **Endpoint:** `GET /api/analytics/energy`
- **Auth:** Bearer Token
- **Response (200 OK):**
```json
{
  "success": true,
  "data": {
    "tariffPerKwh": 1.25,
    "currency": "EGP",
    "cumulativeKwh": 12.456,
    "totalCostEgp": 15.57,
    "metrics": {
      "peakWattsRecorded": 2800,
      "averageWatts": 1050,
      "projectedMonthlyKwh": 756.0,
      "projectedMonthlyCostEgp": 945.0
    },
    "outlets": [
      {
        "id": 1,
        "name": "Router",
        "totalKwh": 3.2,
        "costEgp": 4.0,
        "sharePercentage": 25.7
      }
    ]
  }
}
```

---

## 7. WebSocket Real-Time Telemetry Streaming

- **URI:** `ws://localhost:5000/ws/telemetry`
- **Protocol:** Standard RFC 6455
- **Lifecycle:**
  1. Client connects via WebSocket.
  2. Server immediately dispatches `{ "type": "init", "data": { ...deviceState } }`.
  3. Server broadcasts `{ "type": "telemetry_update", "data": { ...deviceState } }` on every incoming MQTT frame from hardware.

---

## 8. Mobile Integration Reference (Flutter / Dart Client)

```dart
import 'dart:convert';
import 'package:http/http.dart' as http;

class ElectroNovaAPI {
  static const String baseUrl = 'http://192.168.1.100:5000/api';
  String? authToken;

  Future<bool> login(String email, String password) async {
    final response = await http.post(
      Uri.parse('$baseUrl/auth/login'),
      headers: {'Content-Type': 'application/json'},
      body: jsonEncode({'email': email, 'password': password}),
    );

    if (response.statusCode == 200) {
      final json = jsonDecode(response.body);
      authToken = json['token'];
      return true;
    }
    return false;
  }

  Future<bool> setOutlet(int outletId, bool state) async {
    final response = await http.post(
      Uri.parse('$baseUrl/outlets/$outletId'),
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer $authToken',
      },
      body: jsonEncode({'state': state}),
    );
    return response.statusCode == 200;
  }

  Future<String?> sendVoiceCommand(String transcript) async {
    final response = await http.post(
      Uri.parse('$baseUrl/voice/command'),
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer $authToken',
      },
      body: jsonEncode({'transcript': transcript, 'language': 'ar'}),
    );

    if (response.statusCode == 200) {
      final json = jsonDecode(response.body);
      return json['feedbackSpeech'];
    }
    return null;
  }
}
```
