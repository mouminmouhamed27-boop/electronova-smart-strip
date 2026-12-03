#!/usr/bin/env node
/**
 * ElectroNova Virtual ESP32 Simulator (WSS Port 443 / Local WS)
 * Connects straight to Railway (or local server --local) on /ws/device
 * so you can test Google Home, Google Assistant, Alexa, and the Dashboard immediately.
 */

const readline = require('node:readline');
const { WebSocket } = require('ws');

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(`
ElectroNova Virtual ESP32 Simulator
Usage:
  node scripts/esp32_sim.js                  Connects to Railway live (/ws/device)
  node scripts/esp32_sim.js --local          Connects to ws://127.0.0.1:5000/ws/device
  node scripts/esp32_sim.js --url=ws://...   Custom WebSocket base URL
  node scripts/esp32_sim.js --id=EN_SIM1     Custom deviceId (default: EN_SIM1)
  node scripts/esp32_sim.js --token=SECRET   Optional DEVICE_AUTH_TOKEN
`);
  process.exit(0);
}

const getArgVal = (prefix, fallback = '') => {
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
};

const isLocal = args.includes('--local');
const deviceId = getArgVal('--id=', process.env.MQTT_DEVICE_ID || 'EN_SIM1');
const deviceToken = getArgVal('--token=', process.env.DEVICE_AUTH_TOKEN || '');
const baseWsUrl = getArgVal(
  '--url=',
  process.env.SIM_WS_URL || (isLocal ? 'ws://127.0.0.1:5000' : 'wss://electronova-smart-strip.up.railway.app')
).replace(/\/+$/, '');

const wsUrl = `${baseWsUrl}/ws/device?deviceId=${encodeURIComponent(deviceId)}${
  deviceToken ? `&token=${encodeURIComponent(deviceToken)}` : ''
}`;

const state = {
  temp: 29.5,
  volts: 220,
  outlets: [false, false, false, false],
  outletPriorities: [1, 2, 3, 4],
  outletProtected: [true, false, false, false],
  outletTripped: [false, false, false, false],
  loadAmps: [0.8, 1.4, 0.5, 2.2], // simulated load when each outlet turns ON
  kwh: [0, 0, 0, 0],
  sensorFault: false,
  thermalCut: false,
  overcurrentLatched: false,
  overcurrentTrips: 0,
  lastTripReason: null,
  lastTrip: null,
  shedStreak: 0,
  src: 'boot'
};

let ws = null;
let connected = false;
let shuttingDown = false;
let timers = [null, null, null, null];

function isLocked() {
  return state.sensorFault || state.thermalCut || state.overcurrentLatched;
}

function getOutletAmps(idx) {
  return state.outlets[idx] ? Number(state.loadAmps[idx].toFixed(2)) : 0;
}

function emitProtectionTrip(level, outletNum, current, limit, action) {
  const trip = {
    type: 'protection_trip',
    level,
    outlet: outletNum || null,
    current: Number(Number(current || 0).toFixed(2)),
    limit: Number(Number(limit || 0).toFixed(1)),
    action,
    ts: Math.floor(Date.now() / 1000)
  };
  state.lastTrip = trip;
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(trip));
  }
}

function evaluateSafety(source = 'hb') {
  state.src = source;
  if (state.sensorFault) {
    const wasAnyOn = state.outlets.some(Boolean);
    state.outlets = [false, false, false, false];
    state.outletTripped = [true, true, true, true];
    state.lastTripReason = 'SENSOR_FAULT';
    if (wasAnyOn) emitProtectionTrip('sensor_fault', null, 0, 0, 'all_off');
    return;
  }
  if (state.temp >= 65.0 && !state.thermalCut) {
    state.thermalCut = true;
    state.outlets = [false, false, false, false];
    state.outletTripped = [true, true, true, true];
    state.lastTripReason = 'OVERHEAT';
    console.log(`\n🚨 [SAFETY] Thermal shutdown triggered (${state.temp}°C >= 65°C)`);
    emitProtectionTrip('overheat', null, state.temp, 65.0, 'all_off');
  } else if (state.thermalCut && state.temp < 58.0) {
    state.thermalCut = false;
    console.log(`\n✅ [SAFETY] Temperature cooled (${state.temp}°C < 58°C), lock released`);
  }

  for (let i = 0; i < 4; i++) {
    if (state.outlets[i] && state.loadAmps[i] > 7.0) {
      const limit = state.loadAmps[i] > 10.0 ? 10.0 : 7.0;
      const measured = state.loadAmps[i];
      state.outlets[i] = false;
      state.outletTripped[i] = true;
      state.lastTripReason = 'OUTLET_OVERCURRENT';
      console.log(`\n⚡ [SAFETY] Outlet ${i + 1} exceeded ${limit}A (${measured}A) -> turned OFF`);
      emitProtectionTrip('outlet_overcurrent', i + 1, measured, limit, 'outlet_off');
    }
  }

  let totalAmps = state.outlets.reduce((sum, _, idx) => sum + getOutletAmps(idx), 0);
  if (totalAmps > 16.0 && !state.overcurrentLatched) {
    const captured = totalAmps;
    state.overcurrentTrips += 1;
    state.outlets = [false, false, false, false];
    state.outletTripped = [true, true, true, true];
    if (state.overcurrentTrips >= 3) {
      state.overcurrentLatched = true;
      state.lastTripReason = 'OVERCURRENT_LATCHED';
    } else {
      state.lastTripReason = 'OVERLOAD';
    }
    console.log(`\n⚡ [SAFETY] Total overload (${captured.toFixed(2)}A > 16A) trip ${state.overcurrentTrips}/3`);
    emitProtectionTrip('strip_overload', null, captured, 16.0, 'all_off');
  } else if (totalAmps > 12.8 && totalAmps <= 16.0) {
    state.shedStreak += 1;
    if (state.shedStreak >= 2) {
      const candidates = [0, 1, 2, 3]
        .filter((i) => state.outlets[i] && !state.outletProtected[i] && state.outletPriorities[i] > 1)
        .sort((a, b) => state.outletPriorities[b] - state.outletPriorities[a]);
      if (candidates.length > 0) {
        const idx = candidates[0];
        const captured = totalAmps;
        state.outlets[idx] = false;
        state.outletTripped[idx] = true;
        state.shedStreak = 0;
        state.lastTripReason = 'OVERLOAD_SHED';
        console.log(`\n⚡ [SAFETY] Level 2 priority shed: Outlet ${idx + 1} (P${state.outletPriorities[idx]}, ${captured.toFixed(2)}A > 12.8A)`);
        emitProtectionTrip('priority_shed', idx + 1, captured, 12.8, 'shed_outlet');
      }
    }
  } else {
    state.shedStreak = 0;
  }
}

function buildTelemetry() {
  const outletAmps = state.outlets.map((_, idx) => getOutletAmps(idx));
  const totalAmps = Number(outletAmps.reduce((s, a) => s + a, 0).toFixed(2));
  const totalWatts = Math.round(totalAmps * state.volts);
  const totalKwh = Number(state.kwh.reduce((s, k) => s + k, 0).toFixed(4));

  let alert = 'OK';
  if (state.sensorFault) alert = 'SENSOR_FAULT';
  else if (state.overcurrentLatched) alert = 'OVERCURRENT_LATCHED';
  else if (state.thermalCut) alert = 'OVERHEAT';
  else if (totalAmps > 16.0) alert = 'OVERLOAD';

  return {
    type: 'telemetry',
    src: state.src,
    tm: new Date().toTimeString().slice(0, 8),
    ntp: true,
    temp: Number(state.temp.toFixed(1)),
    volts: state.volts,
    amps: totalAmps,
    watts: totalWatts,
    kwh: totalKwh,
    rssi: -46,
    ip: '127.0.0.1-sim',
    firmwareVersion: '3.2.0-unified-sim',
    bootSelfTest: !state.sensorFault,
    sensorFault: state.sensorFault,
    tempSensorFault: state.sensorFault,
    currentSensorFault: false,
    thermalCut: state.thermalCut,
    overcurrentLatched: state.overcurrentLatched,
    overcurrentTrips: state.overcurrentTrips,
    lastTripReason: state.lastTripReason,
    lastTrip: state.lastTrip,
    outletTripped: [...state.outletTripped],
    alert,
    outlets: [...state.outlets],
    outletAmps,
    outletKwh: state.kwh.map((k) => Number(k.toFixed(4)))
  };
}

function pushTelemetry(source = 'hb') {
  evaluateSafety(source);
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(buildTelemetry()));
    state.src = 'hb';
  }
}

function setOutlet(idx, nextState, source = 'cmd') {
  if (idx < 0 || idx > 3) return;
  if (nextState && isLocked()) {
    console.log(`\n🚫 [SAFETY] Blocked Outlet ${idx + 1} ON (${state.lastTripReason})`);
    pushTelemetry('prot');
    return;
  }
  const willBeOn = Boolean(nextState);
  state.outlets[idx] = willBeOn;
  if (willBeOn) state.outletTripped[idx] = false;
  console.log(`\n🔌 [SIM] Outlet ${idx + 1} -> ${state.outlets[idx] ? 'ON' : 'OFF'} (${source})`);
  pushTelemetry(source);
}

function handleCommand(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'outlet') {
    setOutlet((msg.id || 0) - 1, Boolean(msg.state), 'cmd');
  } else if (msg.type === 'all') {
    const next = Boolean(msg.state);
    if (next && isLocked()) {
      pushTelemetry('prot');
      return;
    }
    state.outlets = [next, next, next, next];
    if (next) state.outletTripped = [false, false, false, false];
    console.log(`\n🔌 [SIM] ALL outlets -> ${next ? 'ON' : 'OFF'} (cmd)`);
    pushTelemetry('cmd');
  } else if (msg.type === 'config') {
    if (Array.isArray(msg.priorities)) {
      msg.priorities.forEach((p, idx) => {
        if (idx < 4 && p >= 1 && p <= 4) state.outletPriorities[idx] = p;
      });
    }
    if (Array.isArray(msg.protectedFlags)) {
      msg.protectedFlags.forEach((f, idx) => {
        if (idx < 4) state.outletProtected[idx] = Boolean(f);
      });
    }
  } else if (msg.type === 'sync') {
    pushTelemetry('sync');
  } else if (msg.type === 'timer' && msg.id >= 1 && msg.id <= 4) {
    const idx = msg.id - 1;
    clearTimeout(timers[idx]);
    const delayMs = Math.max(0, Number(msg.delaySec || 0) * 1000);
    timers[idx] = setTimeout(() => setOutlet(idx, Boolean(msg.state), 'timer'), delayMs);
  } else if (msg.type === 'resetEnergy') {
    state.kwh = [0, 0, 0, 0];
    pushTelemetry('cmd');
  } else if (msg.type === 'unlock') {
    if (!state.sensorFault && state.temp < 58.0) {
      state.overcurrentLatched = false;
      state.thermalCut = false;
      state.overcurrentTrips = 0;
      state.outletTripped = [false, false, false, false];
      state.shedStreak = 0;
      state.lastTripReason = null;
      state.lastTrip = null;
      console.log('\n🔓 [SIM] Safety unlock applied by server');
      pushTelemetry('cmd');
    }
  }
}

function connect() {
  if (shuttingDown) return;
  console.log(`🔌 Connecting Virtual ESP32 (${deviceId}) -> ${wsUrl}`);
  ws = new WebSocket(wsUrl);

  ws.on('open', () => {
    connected = true;
    console.log(`✅ Online on ${baseWsUrl}! Google Home & Dashboard can control relays now.`);
    pushTelemetry('boot');
  });

  ws.on('message', (raw) => {
    try {
      handleCommand(JSON.parse(raw.toString()));
    } catch (_) {}
  });

  ws.on('close', (code) => {
    if (connected) console.log(`\n🔴 Disconnected (code ${code})`);
    connected = false;
    if (!shuttingDown) {
      setTimeout(connect, 3000);
    }
  });

  ws.on('error', (err) => {
    console.error(`\n⚠️ WebSocket error: ${err.message}`);
  });
}

setInterval(() => {
  for (let i = 0; i < 4; i++) {
    if (state.outlets[i]) {
      state.kwh[i] += (getOutletAmps(i) * state.volts * (2 / 3600)) / 1000;
    }
  }
  pushTelemetry('hb');
}, 2000).unref();

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
console.log('Commands: on <1-4> | off <1-4> | all on/off | temp <C> | amps <1-4> <A> | fault on/off | unlock | status | quit');
rl.on('line', (line) => {
  const parts = line.trim().split(/\s+/);
  const cmd = (parts[0] || '').toLowerCase();
  if (!cmd) return;
  if (cmd === 'quit' || cmd === 'exit') {
    shuttingDown = true;
    if (ws) ws.close();
    process.exit(0);
  } else if (cmd === 'status') {
    console.log(buildTelemetry());
  } else if (cmd === 'all') {
    const next = parts[1] === 'on';
    if (next && isLocked()) console.log('🚫 Locked');
    else {
      state.outlets = [next, next, next, next];
      pushTelemetry('btn');
    }
  } else if (cmd === 'on' || cmd === 'off') {
    setOutlet(parseInt(parts[1], 10) - 1, cmd === 'on', 'btn');
  } else if (cmd === 'temp') {
    state.temp = parseFloat(parts[1]);
    pushTelemetry('sim');
  } else if (cmd === 'amps') {
    const idx = parseInt(parts[1], 10) - 1;
    const val = parseFloat(parts[2]);
    if (idx >= 0 && idx < 4 && Number.isFinite(val) && val >= 0) {
      state.loadAmps[idx] = val;
      pushTelemetry('sim');
    }
  } else if (cmd === 'fault') {
    state.sensorFault = parts[1] !== 'off';
    pushTelemetry('prot');
  } else if (cmd === 'unlock') {
    state.sensorFault = false;
    state.thermalCut = false;
    state.overcurrentLatched = false;
    state.overcurrentTrips = 0;
    state.lastTripReason = null;
    if (state.temp >= 58) state.temp = 29.5;
    pushTelemetry('sim');
  } else {
    console.log('Commands: on <1-4> | off <1-4> | all on/off | temp <C> | amps <1-4> <A> | fault on/off | unlock | status | quit');
  }
});

connect();
